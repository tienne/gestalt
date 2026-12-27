import { isPlainObject } from '#core/core/json-file.js';
import { GhAccounts, storeDeploySource } from './adapters.js';
import { loadBotPolicy } from './bot-approval.js';
import { waitForDecisionLock } from './bot-decision.js';
import { assertBotOwner, type BotOwner } from './bot-owner.js';
import { chatOffer } from './chat-approval.js';
import { heldOrderNext } from './deploy-failure.js';
import {
  approvedDeployOrder,
  deployScopeKey,
  deployTargetHold,
  holdRequestGuidance,
  resolveDeployEnvironment,
  type DeployEnvironment,
} from './deploy-request.js';
import { InputError } from './input-error.js';
import { isRefName, REPO_RE } from './intake.js';
import { execRunner, type CommandRunner } from './launcher.js';
import { recordGateDelivery } from './engine.js';
import { supersedeGates } from './order-end-gates.js';
import { normalizePrRef, prUrlOfRef } from './pr-ref.js';
import type { Ctx } from './run-context.js';
import { newId, type ConductorStore } from './store.js';
import { approvalPolicy } from './trusted-chat-approval.js';
import type { Gate, Order, OrderStatus } from './types.js';

/**
 * 운영 채팅이 받은 배포 요청을 배포 범위를 고정한 `deploy-request` 게이트로 연다.
 * 범위 계산과 승인 뒤 배포 주문 만들기는 deploy-request.ts에 있다. 이 파일은 채팅 안내까지 잇는 자리라
 * 채팅 승인 모듈을 가져온다. tick이 쓰는 쪽과 나눠 엔진이 채팅 모듈을 끌어오지 않게 했다
 */

export interface MergedPr {
  state: string;
  commit?: string;
}

export type ReadMergedPr = (ref: string) => Promise<MergedPr>;

/** 머지 커밋은 머지 뒤에 바뀌지 않으니 요청을 받을 때 한 번 읽어 범위에 고정한다 */
export function mergedPrReader(
  accounts: GhAccounts,
  run: CommandRunner = execRunner,
): ReadMergedPr {
  return async (ref) => {
    const [repo, number] = ref.split('#') as [string, string];
    const env = await accounts.envFor(repo);
    const result = await run(
      'gh',
      ['pr', 'view', number, '--repo', repo, '--json', 'state,mergeCommit'],
      { ...(env ? { env } : {}), timeoutMs: 15_000 },
    );
    if (result.code !== 0) {
      console.error(
        `gh pr view ${ref} 실패(code ${result.code}): ${result.stderr.trim().slice(0, 500)}`,
      );
      throw new InputError('GitHub에서 대상 PR의 머지 상태를 읽지 못했어요');
    }
    let value: unknown;
    try {
      value = JSON.parse(result.stdout);
    } catch {
      value = undefined;
    }
    if (!isPlainObject(value) || typeof value['state'] !== 'string')
      throw new InputError('GitHub의 PR 머지 상태를 읽을 수 없어요');
    const mergeCommit = value['mergeCommit'];
    const oid = isPlainObject(mergeCommit) ? mergeCommit['oid'] : undefined;
    return {
      state: value['state'],
      ...(typeof oid === 'string' && /^[a-f0-9]{40}$/.test(oid) ? { commit: oid } : {}),
    };
  };
}

export interface DeployRequestOptions {
  repo: string;
  target: string;
  app: string;
  env?: string;
  issueEnv?: string;
  parentQaStage?: string;
  baseBranch?: string;
}

const APP_RE = /^[A-Za-z0-9][\w.-]{0,39}$/;
/** 배포 주문이 이렇게 끝났으면 같은 범위로 다시 요청할 수 있다 */
const RETRYABLE_DEPLOY_STATUSES: ReadonlySet<OrderStatus> = new Set(['failed', 'cancelled']);

/**
 * 승인한 요청이 아직 그 범위의 배포를 맡고 있는지. 배포 주문이 실패나 취소로 끝났거나
 * 실행 주소 없이 끝나 대상에 성공을 못 남겼으면 같은 범위로 다시 요청받는다
 */
function stillCovers(store: ConductorStore, gate: Gate): boolean {
  if (gate.decision !== 'approved' || gate.deliveryOutcome === 'superseded') return false;
  const order = approvedDeployOrder(store, gate);
  // 전달까지 끝났는데 주문이 없으면 지웠거나 보관한 것이라 tick이 다시 만들지 않는다
  if (!order) return !gate.deliveryOutcome;
  if (RETRYABLE_DEPLOY_STATUSES.has(order.status)) return false;
  return !(order.status === 'done' && !order.deployResult?.ref);
}

type Blocked = { status: 'blocked'; reason: string; guidance: string };

async function checkTarget(
  store: ConductorStore,
  opts: DeployRequestOptions,
  environment: DeployEnvironment | undefined,
  readPr: ReadMergedPr,
): Promise<Blocked | { status: 'ok'; target: Order; prRef: string; commit: string }> {
  if (!REPO_RE.test(opts.repo)) throw new InputError('--repo는 owner/name 꼴로 적어 주세요');
  if (!APP_RE.test(opts.app))
    throw new InputError('--app은 영문자나 숫자로 시작하는 40자 이하 이름으로 적어 주세요');
  if (opts.baseBranch !== undefined && !isRefName(opts.baseBranch))
    throw new InputError('--base-branch가 브랜치 이름 꼴이 아니에요');
  const target = store.order(opts.target);
  if (!target) throw new InputError(`배포 대상 주문이 없어요: ${opts.target.slice(0, 40)}`);
  if (target.repo.toLowerCase() !== opts.repo.toLowerCase())
    throw new InputError(
      `배포 대상 ${target.id}는 ${target.repo} 주문이라 ${opts.repo} 배포에 못 넣어요`,
    );
  if (target.deploys?.length) throw new InputError('배포 주문은 배포 대상으로 넣을 수 없어요');
  const prRef = target.prRef ? normalizePrRef(target.prRef) : null;
  if (!prRef)
    return {
      status: 'blocked',
      reason: 'no-pr',
      guidance: `${target.id}에 연결된 PR이 없어 배포 범위를 정할 수 없어요`,
    };
  // 컨덕터가 머지를 확인하기 전에는 머지 승인 절차를 아직 못 거친 주문이라 배포를 받지 않는다
  if (!target.mergedAt)
    return {
      status: 'blocked',
      reason: 'not-merged',
      guidance: `${target.id}가 아직 머지되지 않았어요(${target.status}). 머지 승인과 머지가 끝난 뒤 다시 요청해 주세요`,
    };
  // 환경을 못 정했으면 앞 환경인지 가릴 수 없어 환경을 먼저 묻는다
  const hold =
    target.status === 'escalated' && !environment
      ? undefined
      : await deployTargetHold(store, storeDeploySource(store.dir), target, environment);
  if (hold) return { status: 'blocked', reason: hold.code, guidance: holdRequestGuidance(hold) };
  const pr = await readPr(prRef);
  if (pr.state !== 'MERGED' || !pr.commit)
    return {
      status: 'blocked',
      reason: 'not-merged',
      guidance: `GitHub에서 ${prUrlOfRef(prRef)}가 머지된 PR로 확인되지 않았어요. 머지 커밋을 확인한 뒤 다시 요청해 주세요`,
    };
  return { status: 'ok', target, prRef, commit: pr.commit };
}

/** 앞 환경의 배포 실패 말고 다른 이유로도 열린 게이트가 있을 수 있어 승인하는 사람에게 보인다 */
function heldTargetNote(store: ConductorStore, targetId: string): string {
  if (store.order(targetId)?.status !== 'escalated') return '';
  const gates = store.openGates(targetId).map((g) => `${g.id} ${g.type}`);
  return `. 대상 주문이 escalated라 사람 확인이 안 끝났어요. 열린 게이트: ${gates.join(', ') || '없음'}`;
}

/**
 * escalated인 대상은 배포가 성공해도 사람이 정산을 이어 줘야 한다. 요청을 받을 때 그 자리를 미리 알린다.
 * 배포 전에 처리하면 남은 실패로 다시 escalated가 되거나(승인) 배포가 막혀서(take-over) 때를 같이 적는다
 */
function afterDeployOf(store: ConductorStore, targetId: string, deployOrder?: Order) {
  if (store.order(targetId)?.status !== 'escalated') return {};
  const guide = deployOrder?.deploysRecordedTargets?.includes(targetId)
    ? `${targetId}의 배포가 성공했지만 escalated라 지라 이동과 배포 뒤 확인을 아직 안 했어요. 이제 아래 작업을 해 주세요`
    : `${targetId}가 escalated라 배포가 성공해도 지라 이동과 배포 뒤 확인은 바로 안 해요. 아래 작업은 지금 말고 배포가 성공한 뒤에 해 주세요`;
  return {
    afterDeploy: {
      gateIds: store.openGates(targetId).map((g) => g.id),
      guidance: `${guide}. ${heldOrderNext(store, targetId)}`,
    },
  };
}

/**
 * `bot deploy-request`: 등록된 운영 채팅이 받은 배포 요청을 범위를 고정한 게이트로 열고 채팅 승인 안내까지 낸다.
 * 같은 범위의 요청이 이미 있으면 새로 열지 않고 그 게이트나 배포 주문을 돌려준다.
 * 같은 대상과 앱의 요청이 다른 범위면 그 요청을 superseded로 대신하고 새 범위로 다시 묻는다
 */
export async function requestDeploy(
  ctx: Ctx,
  caller: BotOwner,
  opts: DeployRequestOptions,
  readPr: ReadMergedPr = mergedPrReader(new GhAccounts(ctx.config.accounts)),
) {
  assertBotOwner(ctx.store.dir, caller);
  const env = resolveDeployEnvironment(opts);
  const checked = await checkTarget(
    ctx.store,
    opts,
    env.kind === 'resolved' ? env.environment : undefined,
    readPr,
  );
  if (checked.status === 'blocked') return checked;
  if (env.kind === 'question')
    return { status: 'needs-environment' as const, question: env.question };
  const { target, prRef, commit } = checked;
  const scope = {
    repo: target.repo,
    target: target.id,
    app: opts.app,
    environment: env.environment,
    prRef,
    commit,
    ...(opts.baseBranch ? { baseBranch: opts.baseBranch } : {}),
  };
  const scopeKey = deployScopeKey(scope);

  const reasonOf = (held: string) =>
    `${target.repo} ${target.id}(${prUrlOfRef(prRef)})를 ${opts.app} ${env.environment}에 배포할지 정해 주세요. 머지 커밋 ${commit.slice(0, 12)}${held}`;

  let gate: Gate;
  let reused = false;
  const superseded: string[] = [];
  const lock = await waitForDecisionLock(ctx);
  try {
    assertBotOwner(ctx.store.dir, caller);
    ctx.store.reload();
    const store = ctx.store;
    const requests = Object.values(store.snapshot.gates).filter(
      (g) => g.type === 'deploy-request' && g.payload?.['target'] === target.id,
    );
    const same = requests
      .filter((g) => g.payload?.['scopeKey'] === scopeKey)
      .sort((a, b) => b.openedAt.localeCompare(a.openedAt));
    const open = same.find((g) => g.status === 'open');
    const approved = same.find((g) => stillCovers(store, g));
    if (!open && approved) {
      const order = approvedDeployOrder(store, approved);
      return {
        status: 'duplicate' as const,
        gateId: approved.id,
        ...(order ? { deployOrderId: order.id, deployOrderStatus: order.status } : {}),
        guidance: order
          ? `같은 범위의 배포를 이미 승인해 ${order.id}로 접수했어요. 다시 묻지 않아요`
          : '같은 범위의 배포를 이미 승인했어요. 다음 tick이 배포 주문을 만들어요',
        ...afterDeployOf(store, target.id, order),
      };
    }
    const held = heldTargetNote(store, target.id);
    if (open) {
      // 요청을 연 뒤 대상이 escalated가 되거나 게이트가 더 열릴 수 있어 승인하는 사람이 볼 사유를 맞춘다
      if (held && !open.reason.endsWith(held))
        store.append({
          type: 'gate-updated',
          at: store.timestamp(),
          gateId: open.id,
          reason: reasonOf(held),
          refs: open.refs,
        });
      gate = open;
      reused = true;
    } else {
      gate = {
        id: newId('gate'),
        type: 'deploy-request',
        status: 'open',
        reason: reasonOf(held),
        refs: [prUrlOfRef(prRef)],
        payload: {
          scopeKey,
          repo: target.repo,
          target: target.id,
          app: opts.app,
          environment: env.environment,
          environmentSource: env.source,
          prRef,
          commit,
          ...(opts.baseBranch ? { baseBranch: opts.baseBranch } : {}),
          ...(target.issueKey ? { issueKey: target.issueKey } : {}),
        },
        openedAt: store.timestamp(),
      };
      store.openGate(gate);
    }
    // 범위가 바뀐 요청은 앞 안내로 승인하지 못하게 닫는다. 같은 대상이라도 앱이 다르면 별개 배포다
    const sameApp = requests.filter(
      (g) => g.id !== gate.id && g.payload?.['app']?.toLowerCase() === opts.app.toLowerCase(),
    );
    const note = `배포 범위가 바뀐 새 요청 ${gate.id}로 대신했어요`;
    const changed = sameApp.filter((g) => g.status === 'open');
    supersedeGates(store, changed, note);
    // 승인은 났지만 배포 주문이 아직 없는 옛 범위도 tick이 주문을 만들지 않게 전달을 대신한 것으로 남긴다
    const pending = sameApp.filter(
      (g) =>
        g.decision === 'approved' &&
        g.payload?.['scopeKey'] !== scopeKey &&
        !g.deliveryOutcome &&
        !approvedDeployOrder(store, g),
    );
    for (const g of pending) recordGateDelivery(store, g.id, 'superseded', note);
    superseded.push(...changed.map((g) => g.id), ...pending.map((g) => g.id));
  } finally {
    lock.release();
  }

  const summary = {
    gateId: gate.id,
    reused,
    scope: { ...scope, environmentSource: env.source },
    ...(superseded.length ? { superseded } : {}),
    ...afterDeployOf(ctx.store, target.id),
  };
  if (approvalPolicy(loadBotPolicy(ctx.store.dir), target.repo) !== 'trusted-chat')
    return {
      status: 'opened' as const,
      ...summary,
      guidance: `bot gate ${gate.id}를 읽어 응답의 channel 하나로 안내해 주세요`,
    };
  const offer = await chatOffer(ctx, caller, gate.id, {});
  return { status: 'opened' as const, ...summary, offer };
}
