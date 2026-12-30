import { commandRunBlocker, judgeCommands } from '#engine/execute/command-trust/judge.js';
import { syncPendingCommands } from '#engine/execute/command-trust/pending.js';
import { execRunner } from './launcher.js';
import { resolveDefaultBranchCommit } from './post-deploy-config.js';
import type { PostDeployContext } from './post-deploy-record.js';
import type { PostDeployEnvironment } from './types.js';

/** 확인 명령을 읽을 커밋을 정하고 명령을 판정하는 자리. 배포 전에 미리 올릴 때도 확인을 돌릴 때도 이 함수들을 쓴다 */

/** 승인 대기 목록에서 평가의 수용 기준 id 자리에 적는 접두어 */
const POST_DEPLOY_PENDING_PREFIX = 'post-deploy:';
const COMMIT_RE = /^[0-9a-f]{40,64}$/;

/** 저장소에서 읽은 값을 git 인자로 쓰기 전에 본다 */
export function isCommitSha(commit: string | undefined): commit is string {
  return commit !== undefined && COMMIT_RE.test(commit);
}

/** origin 기본 브랜치의 커밋. 같은 ctx에서는 레포마다 한 번만 fetch한다 */
export async function defaultBranchCommit(
  { deps, commits }: Pick<PostDeployContext, 'deps' | 'commits'>,
  repoPath: string,
): Promise<string | undefined> {
  const pending =
    commits.get(repoPath) ?? resolveDefaultBranchCommit(deps.gitRunner ?? execRunner, repoPath);
  commits.set(repoPath, pending);
  const commit = await pending;
  return isCommitSha(commit) ? commit : undefined;
}

export interface PostDeployCommandUse {
  command: string;
  environment: PostDeployEnvironment;
  orderIds: string[];
}

/** ready는 지금 돌려도 되고 waiting은 사람 승인을 기다리며 rejected는 사람이 거절했다 */
export type PostDeployCommandState = 'ready' | 'waiting' | 'rejected';

/**
 * 명령을 판정하고 사람이 답한 적 없는 명령을 승인 대기 목록에 올린다. 명령은 돌리지 않는다.
 * 판정은 uses와 같은 순서로 준다. 승인 기록이나 대기 목록을 못 읽으면 던진다
 */
export function registerPostDeployCommands(
  { deps }: Pick<PostDeployContext, 'deps'>,
  { repoPath, commit }: { repoPath: string; commit: string },
  uses: readonly PostDeployCommandUse[],
): PostDeployCommandState[] {
  const commandStore = deps.commandStore ?? {};
  const judged = judgeCommands(
    uses.map((u) => u.command),
    { ...commandStore, repoRoot: repoPath, baseCommit: commit },
  ).map((judgement, i) => {
    const use = uses[i]!;
    return { use, judgement, blocker: commandRunBlocker(use.command, judgement) };
  });
  const pending = syncPendingCommands(
    repoPath,
    {
      add: judged
        .filter((j) => j.blocker !== undefined)
        .flatMap(({ use, judgement }) =>
          use.orderIds.map((sessionId) => ({
            command: use.command,
            acId: `${POST_DEPLOY_PENDING_PREFIX}${use.environment}`,
            sessionId,
            segments: judgement.unknownFragments,
            riskPatterns: [...new Set(judgement.dangers.map((d) => d.pattern))],
          })),
        ),
      settled: judged.filter((j) => j.blocker === undefined).map((j) => j.use.command),
    },
    commandStore,
  );
  const listed = new Set(pending.map((p) => p.command));
  return judged.map(({ judgement, blocker }) => {
    if (blocker === undefined) return 'ready';
    // 거절한 명령과 이름만 겹쳐 막힌 명령은 대기 목록에 올라가므로 거절로 보지 않는다
    return blocker === 'rejected-command' && !listed.has(judgement.command)
      ? 'rejected'
      : 'waiting';
  });
}
