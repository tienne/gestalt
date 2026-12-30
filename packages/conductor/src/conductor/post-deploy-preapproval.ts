import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import { findRepoPath } from '#core/utils/repo-paths.js';
import type { EngineDeps, TickReport } from './engine.js';
import { isAwaitingDeploy } from './jira.js';
import { execRunner } from './launcher.js';
import { defaultBranchCommit, registerPostDeployCommands } from './post-deploy-commands.js';
import { readPostDeployCommands } from './post-deploy-config.js';
import { postDeployContext, type PostDeployContext } from './post-deploy-record.js';
import type { ConductorStore } from './store.js';

/**
 * 배포 뒤 확인 명령을 배포 전에 승인 대기 목록에 올린다.
 *
 * 머지되는 길이 여럿이라 머지하는 자리마다 끼우지 않고 배포를 기다리는 주문을 tick에서 찾는다. 명령은 돌리지
 * 않고 판정도 남기지 않는다. 배포 신호가 오면 그때의 커밋에서 다시 읽고 다시 판정한다.
 */

/** 배포를 기다리는데 아직 미리 올리지 않은 주문을 레포 경로별로 모은다 */
function unpreparedOrders({ store, deps }: PostDeployContext): Map<string, string[]> {
  const byRepo = new Map<string, string[]>();
  for (const order of store.orders()) {
    if (!isAwaitingDeploy(order) || order.postDeployPreparedAt !== undefined) continue;
    const repoPath = findRepoPath(deps.config.repoPaths, order.repo);
    if (repoPath) byRepo.set(repoPath, [...(byRepo.get(repoPath) ?? []), order.id]);
  }
  return byRepo;
}

/** 레포 하나의 확인 명령을 판정해 올린다. 커밋을 못 읽어서 다음 tick에 다시 해야 하면 거짓이다 */
async function registerRepo(
  ctx: PostDeployContext,
  repoPath: string,
  orderIds: string[],
): Promise<boolean> {
  const { deps, report } = ctx;
  const label = orderIds.join(', ');
  const commit = await defaultBranchCommit(ctx, repoPath);
  const read = commit
    ? await readPostDeployCommands(deps.gitRunner ?? execRunner, repoPath, commit)
    : undefined;
  if (!commit || !read || (!read.ok && read.reason === 'commit-unreadable')) {
    // tick마다 되풀이될 수 있어 결과에는 안 싣는다. 배포 때까지 못 읽으면 그때 경고가 나간다
    log(`conductor post-deploy ${label}: 확인 명령을 읽을 커밋을 못 읽어 다음 tick에 다시 해요`);
    return false;
  }
  if (!read.ok) {
    if (read.reason === 'invalid')
      report.warnings.push(
        `${label}: 배포 뒤 확인 명령을 미리 올리지 못했어요 (postDeployChecks 형식이 틀림: ${read.detail})`,
      );
    return true;
  }
  try {
    registerPostDeployCommands(
      ctx,
      { repoPath, commit },
      read.commands.map((c) => ({ ...c, orderIds })),
    );
  } catch (err) {
    report.warnings.push(
      `${label}: 배포 뒤 확인 명령을 미리 올리지 못했어요. 배포한 뒤에 다시 판정해요: ${errorMessage(err)}`,
    );
  }
  return true;
}

function markPrepared({ store, report }: PostDeployContext, orderIds: string[]): void {
  store.reload();
  for (const id of orderIds)
    if (store.order(id)) store.updateOrder(id, { postDeployPreparedAt: report.at });
}

/**
 * 배포를 기다리는 주문의 확인 명령을 환경마다 판정해 승인이 필요한 것을 올린다. 주문마다 한 번만 한다.
 * 머지와 배포 신호가 같은 tick에 와도 아직 배포하지 않은 환경의 명령까지 올리도록 정산보다 먼저 부른다
 */
export async function registerPostDeployApprovals(
  store: ConductorStore,
  deps: EngineDeps,
  report: TickReport,
): Promise<void> {
  if (!deps.deploy) return;
  const ctx = postDeployContext(store, deps, report);
  await Promise.all(
    [...unpreparedOrders(ctx)].map(async ([repoPath, orderIds]) => {
      try {
        if (await registerRepo(ctx, repoPath, orderIds)) markPrepared(ctx, orderIds);
      } catch (err) {
        report.errors.push(
          `${orderIds.join(', ')}: 배포 뒤 확인 명령을 미리 올리지 못했어요: ${errorMessage(err)}`,
        );
      }
    }),
  );
}
