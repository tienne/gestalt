import { join } from 'node:path';
import { errorMessage } from '#core/core/errors.js';
import { writeTextAtomic } from '#core/core/json-file.js';
import { commandRunBlocker, judgeCommands } from '#engine/execute/command-trust/judge.js';
import { syncPendingCommands } from '#engine/execute/command-trust/pending.js';
import { oneLine } from './bot-needs-you.js';
import type { EngineDeps, TickReport } from './engine.js';
import { openOrReuse } from './gates.js';
import {
  waitsForDeploy,
  type DeploySignal,
  type DeploySignalEnvironment,
  type DeploySource,
} from './jira.js';
import { execRunner, type CommandResult } from './launcher.js';
import {
  readPostDeployChecks,
  resolveDefaultBranchCommit,
  type PostDeployCheck,
  type PostDeployConfigFailure,
  type PostDeployConfigProblem,
} from './post-deploy-config.js';
import type { ConductorStore } from './store.js';
import {
  POST_DEPLOY_HEALTH,
  isPostDeployOpen,
  type Order,
  type OrderStatus,
  type PostDeployEnvironment,
  type PostDeployRecord,
  type PostDeployState,
} from './types.js';

/**
 * 배포 뒤 운영 상태 확인.
 *
 * 배포 성공 신호가 오면 레포가 정한 명령을 정한 시간 동안 간격을 두고 돌리고 연달아 실패하면 사람에게 알린다.
 * 진행 값은 전부 주문의 postDeploy에 있어서 세션이 끊겼다 돌아와도 이어진다. 명령 문자열과 출력은 상태에
 * 남기지 않는다. 명령은 돌릴 때마다 고정한 커밋에서 다시 읽고 출력은 실패한 차례의 끝부분만 로그 파일에 둔다.
 */

const LOG_DIR = 'post-deploy';
const LOG_MAX_BYTES = 8 * 1024;
const LOG_MODE = 0o600;
const LOG_DIR_MODE = 0o700;
const REF_MAX = 200;
/** 신호 파일의 배포 주소가 이보다 길면 주소로 보지 않는다. 자르면 다른 배포끼리 한 묶음이 될 수 있다 */
const REF_STORE_MAX = 2 * 1024;
/** 승인 대기 목록에서 평가의 수용 기준 id 자리에 적는 접두어 */
const POST_DEPLOY_PENDING_PREFIX = 'post-deploy:';
const MS_PER_SEC = 1000;
/** 멈추라는 신호를 무시하는 명령을 강제로 끝내기까지 기다리는 시간 */
const KILL_GRACE_SEC = 5;
/** 저장소에서 읽은 값을 파일 이름과 git 인자로 쓰기 전에 본다 */
const ORDER_ID_RE = /^[\w-]+$/;
const COMMIT_RE = /^[0-9a-f]{40,64}$/;

const ACTIVE_STATES: ReadonlySet<PostDeployState> = new Set([
  'watching',
  'alerted',
  'reverting',
  'fixing',
]);
/** 사람이 가져갔거나 머지 뒤 정산으로 돌아오지 않는 주문. 이 주문의 확인은 더 돌리지 않는다 */
const RELEASED_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'human-owned',
  'parked',
  'cancelled',
  'failed',
]);

const REASONS = {
  noEnvironment: '배포 신호에 환경 없음',
  noRepoPath: 'repoPaths에 레포 경로 없음',
  waitingApproval: '명령 승인 대기',
  rejected: '거절한 명령',
  judgeFailed: '명령 판정 실패',
  superseded: '같은 환경에 새 배포가 옴',
  answered: '사람이 알림에 답함',
  released: '주문이 정산에서 빠짐',
} as const;

const CONFIG_REASONS: Record<PostDeployConfigProblem, string> = {
  'commit-unreadable': '커밋을 못 읽음',
  'no-config-file': 'gestalt.json 없음',
  'no-checks': 'postDeployChecks 없음',
  'no-environment': '이 환경의 확인 명령 없음',
  invalid: 'postDeployChecks 형식이 틀림',
};
const WARNED_PROBLEMS: ReadonlySet<PostDeployConfigProblem> = new Set([
  'commit-unreadable',
  'invalid',
]);

export interface PostDeployNotChecked {
  orderId: string;
  environment: PostDeployEnvironment;
  reason: string;
}

export interface PostDeployContext {
  store: ConductorStore;
  deps: EngineDeps;
  report: TickReport;
  /** 레포 경로별 기본 브랜치 커밋. 한 tick에서 주문마다 fetch하지 않게 한 번 구한 값을 같이 쓴다 */
  commits: Map<string, Promise<string | undefined>>;
}

export interface PostDeployMember {
  order: Order;
  record: PostDeployRecord;
}

/** 레포와 환경, 배포 ref가 같은 확인. 명령과 알림 게이트를 하나씩만 쓴다 */
export interface PostDeployGroup {
  repo: string;
  environment: PostDeployEnvironment;
  ref?: string;
  /**
   * postDeployGroups가 만든 묶음은 비어 있지 않고 먼저 만든 주문이 앞에 온다.
   * saveGroup이 돌려주는 묶음은 하나도 저장하지 못하면 비어 있다
   */
  members: PostDeployMember[];
}

export function postDeployContext(
  store: ConductorStore,
  deps: EngineDeps,
  report: TickReport,
): PostDeployContext {
  return { store, deps, report, commits: new Map() };
}

function recordEntries(order: Order): [PostDeployEnvironment, PostDeployRecord][] {
  return Object.entries(order.postDeploy ?? {}) as [PostDeployEnvironment, PostDeployRecord][];
}

/** 아직 안 끝난 확인이 이 주문을 merged로 붙잡고 있는지 */
export function isHeldByPostDeploy(order: Order): boolean {
  return recordEntries(order).some(([, r]) => r.holdsOrder && ACTIVE_STATES.has(r.state));
}

/** 주문 id를 파일 이름에 써도 되는지. 환경별 신호 파일을 읽고 지우기 전에도 본다 */
export function isSafeOrderId(orderId: string): boolean {
  return ORDER_ID_RE.test(orderId);
}

/**
 * 확인 중이거나 알린 기록을 묶음으로 모은다. ref가 없으면 같은 배포인지 알 수 없어 주문 하나가 한 묶음이다.
 * 저장하지 않고 부를 때마다 주문 기록에서 다시 계산한다
 */
export function postDeployGroups(orders: readonly Order[]): PostDeployGroup[] {
  const groups = new Map<string, PostDeployGroup>();
  const sorted = [...orders].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const order of sorted) {
    for (const [environment, record] of recordEntries(order)) {
      if (!isPostDeployOpen(record)) continue;
      const { ref } = record;
      const key = JSON.stringify(
        ref === undefined
          ? [order.repo, environment, 'order', order.id]
          : [order.repo, environment, 'ref', ref],
      );
      const group = groups.get(key) ?? {
        repo: order.repo,
        environment,
        ...(ref === undefined ? {} : { ref }),
        members: [],
      };
      group.members.push({ order, record });
      groups.set(key, group);
    }
  }
  return [...groups.values()];
}

function sameTurn(a: PostDeployRecord | undefined, b: PostDeployRecord | undefined): boolean {
  return (
    a?.state === b?.state &&
    a?.signalAt === b?.signalAt &&
    a?.startedAt === b?.startedAt &&
    a?.lastCheckAt === b?.lastCheckAt
  );
}

/**
 * 한 환경의 기록을 바꾼다. 주문을 붙잡던 확인이 이 기록으로 다 끝나면 merged 주문을 done으로 넘긴다.
 * 붙잡힌 적 없는 주문은 두고 간다. 신호가 여럿이면 뒤에 시작할 환경이 붙잡을 수 있어 정산이 마지막에 끝낸다.
 * 첫 배포의 기록은 deployedAt과 함께 저장한다. 기록만 남고 끊기면 확인이 끝난 주문에 deployedAt이 빠진다.
 * 명령을 기다리는 사이 CLI가 주문을 바꿨을 수 있어 최신 상태에 합치고 그새 이 환경의
 * state, signalAt, startedAt, lastCheckAt 중 하나라도 달라졌으면 쓰지 않는다
 */
function saveRecord(
  { store, report }: PostDeployContext,
  orderId: string,
  environment: PostDeployEnvironment,
  base: PostDeployRecord | undefined,
  next: PostDeployRecord,
): boolean {
  store.reload();
  const order = store.order(orderId);
  if (!order || !sameTurn(order.postDeploy?.[environment], base)) return false;
  const postDeploy = { ...order.postDeploy, [environment]: next };
  const finished =
    order.status === 'merged' &&
    isHeldByPostDeploy(order) &&
    !isHeldByPostDeploy({ ...order, postDeploy });
  const isFirstDeploy = next.holdsOrder && order.deployedAt === undefined;
  return store.appendIfCurrent(
    {
      type: 'order-updated',
      at: store.timestamp(),
      orderId,
      patch: {
        postDeploy,
        ...(isFirstDeploy ? { deployedAt: report.at } : {}),
        ...(finished ? { status: 'done' as const } : {}),
      },
    },
    () => {
      const now = store.order(orderId);
      return now?.status === order.status && sameTurn(now.postDeploy?.[environment], base);
    },
  );
}

function noteNotChecked(
  { report }: PostDeployContext,
  orderId: string,
  environment: PostDeployEnvironment,
  reason: string,
): void {
  report.postDeployNotChecked.push({ orderId, environment, reason });
}

function warnConfigProblem(
  { report }: PostDeployContext,
  orderId: string,
  environment: PostDeployEnvironment,
  failure: PostDeployConfigFailure,
): void {
  if (!WARNED_PROBLEMS.has(failure.reason)) return;
  const detail = failure.detail ? `: ${failure.detail}` : '';
  report.warnings.push(
    `${orderId}: ${environment} 운영 상태를 확인하지 못했어요 (${CONFIG_REASONS[failure.reason]}${detail})`,
  );
}

/**
 * 신호 파일에서 읽은 배포 주소. 파일은 누구나 쓸 수 있고 이 값은 상태 조회와 알림에 그대로 나가므로
 * 문자열인지 보고 제어 문자를 뺀다. 쓸 수 없는 값이면 주소 없는 신호로 다룬다
 */
function readRef({ ref }: Pick<DeploySignal, 'ref'>): string | undefined {
  if (typeof ref !== 'string' || ref.length > REF_STORE_MAX) return undefined;
  return oneLine(ref, REF_STORE_MAX) || undefined;
}

type StartPlan =
  | { check: PostDeployCheck; commit: string }
  | { reason: string; failure?: PostDeployConfigFailure };

async function planCheck(
  ctx: PostDeployContext,
  repo: string,
  environment: DeploySignalEnvironment,
): Promise<StartPlan> {
  const { deps, commits } = ctx;
  const repoPath = deps.config.repoPaths[repo];
  if (!repoPath) return { reason: REASONS.noRepoPath };
  const runner = deps.gitRunner ?? execRunner;
  const pending = commits.get(repoPath) ?? resolveDefaultBranchCommit(runner, repoPath);
  commits.set(repoPath, pending);
  const commit = await pending;
  const read: { ok: true; check: PostDeployCheck } | PostDeployConfigFailure =
    commit && COMMIT_RE.test(commit)
      ? await readPostDeployChecks(runner, repoPath, commit, environment)
      : { ok: false, reason: 'commit-unreadable' };
  if (!read.ok) return { reason: CONFIG_REASONS[read.reason], failure: read };
  return { check: read.check, commit: commit! };
}

/** 같은 묶음이 이미 확인 중이면 그 진행 값을 이어받을 기록 */
function groupLead(group: PostDeployGroup): PostDeployMember {
  return group.members.reduce((lead, m) => {
    if (m.record.state !== lead.record.state) return m.record.state === 'alerted' ? m : lead;
    return m.record.checks > lead.record.checks ? m : lead;
  });
}

function findGroup(
  store: ConductorStore,
  orderId: string,
  environment: PostDeployEnvironment,
  ref: string | undefined,
): PostDeployGroup | undefined {
  const { repo } = store.order(orderId)!;
  if (ref === undefined) return undefined;
  const others = store.orders().filter((o) => o.id !== orderId);
  return postDeployGroups(others).find(
    (g) => g.repo === repo && g.environment === environment && g.ref === ref,
  );
}

function finishRecord(
  record: PostDeployRecord,
  state: PostDeployState,
  reason: string,
): PostDeployRecord {
  return { ...record, state, reason };
}

interface DeployTarget {
  repo: string;
  environment: PostDeployEnvironment;
}

/** 같은 레포, 같은 환경에서 확인 중인 다른 배포의 묶음. ref가 없으면 다른 배포인지 알 수 없어 뺀다 */
function otherWatching(
  { store }: PostDeployContext,
  { repo, environment }: DeployTarget,
  ref: string,
): PostDeployGroup[] {
  return postDeployGroups(store.orders()).filter(
    (g) =>
      g.repo === repo &&
      g.environment === environment &&
      g.ref !== undefined &&
      g.ref !== ref &&
      g.members.some((m) => m.record.state === 'watching'),
  );
}

/**
 * 이미 새 배포에 밀린 배포의 신호인지. 같은 배포를 늦게 보고한 주문도 있어 배포마다 처음 온 신호끼리 비교한다.
 * 처음 온 시각은 남아 있는 기록에서만 찾는다. 주문 하나에만 온 배포는 기록이 바뀌면 그 시각도 없어진다.
 * 끝난 기록도 훑는 것은 이 배포가 전에 밀렸는지와 처음 온 신호의 시각을 알기 위해서다.
 * 비교 상대는 확인 중인 배포뿐이라 더 새 배포의 확인이 모두 끝났고 이 배포의 superseded 기록도 없으면
 * 밀린 것으로 보지 않는다
 */
function isOutdated(ctx: PostDeployContext, target: DeployTarget, record: PostDeployRecord) {
  const { ref } = record;
  if (ref === undefined) return false;
  const firstAt = new Map([[ref, Date.parse(record.signalAt)]]);
  for (const order of ctx.store.orders()) {
    const known = order.repo === target.repo ? order.postDeploy?.[target.environment] : undefined;
    if (known?.ref === undefined) continue;
    if (known.ref === ref && known.state === 'superseded') return true;
    const at = Date.parse(known.signalAt);
    firstAt.set(known.ref, Math.min(at, firstAt.get(known.ref) ?? at));
  }
  return otherWatching(ctx, target, ref).some((g) => firstAt.get(g.ref!)! > firstAt.get(ref)!);
}

/** 새 배포가 왔으므로 확인 중인 다른 배포를 끝낸다. 이미 알린 묶음은 사람 답을 기다리므로 그대로 둔다 */
function supersedeOthers(ctx: PostDeployContext, target: DeployTarget, ref: string): void {
  for (const group of otherWatching(ctx, target, ref)) {
    for (const { order, record } of group.members) {
      if (record.state !== 'watching') continue;
      const next = finishRecord(record, 'superseded', REASONS.superseded);
      saveRecord(ctx, order.id, target.environment, record, next);
    }
  }
}

/** 확인할 값을 채운 기록. 확인할 수 없으면 이유를 알리고 not-checked로 끝낸 기록을 준다 */
async function plannedRecord(
  ctx: PostDeployContext,
  orderId: string,
  { repo, environment }: DeployTarget,
  fresh: PostDeployRecord,
): Promise<PostDeployRecord> {
  const plan: StartPlan =
    environment === 'unknown'
      ? { reason: REASONS.noEnvironment }
      : await planCheck(ctx, repo, environment);
  if ('reason' in plan) {
    if (plan.failure) warnConfigProblem(ctx, orderId, environment, plan.failure);
    noteNotChecked(ctx, orderId, environment, plan.reason);
    return finishRecord(fresh, 'not-checked', plan.reason);
  }
  const { durationSec, intervalSec, failureThreshold, timeoutSec } = plan.check;
  return { ...fresh, commit: plan.commit, durationSec, intervalSec, failureThreshold, timeoutSec };
}

/** 이미 확인하고 있거나 사람이 답한 배포를 다시 보고한 신호인지. 답한 뒤에 보고한 신호는 새로 확인한다 */
function isRepeatReport(
  store: ConductorStore,
  existing: PostDeployRecord | undefined,
  ref: string | undefined,
  signalAt: string,
): boolean {
  if (!existing || ref === undefined || existing.ref !== ref) return false;
  if (isPostDeployOpen(existing)) return true;
  if (existing.state !== 'skipped' || existing.gateId === undefined) return false;
  const resolvedAt = store.snapshot.gates[existing.gateId]?.resolvedAt;
  return resolvedAt !== undefined && Date.parse(signalAt) <= Date.parse(resolvedAt);
}

/**
 * 배포 성공 신호 하나로 그 환경의 확인을 시작한다. 확인할 수 없으면 이유만 남기고 끝낸다.
 * 명령은 여기서 안 돌린다. 같은 tick의 runPostDeployChecks가 첫 차례를 돌린다.
 * 이미 끝났거나 첫 배포를 정산한 적이 있는 주문이면 holdsOrder를 거짓으로 준다.
 *
 * 신호를 다 처리해 지워도 되면 참이다. 이 환경의 알림이 아직 답을 기다리면 기록을 덮지 않고 거짓을 준다.
 * 덮으면 열린 게이트의 답이 갈 기록이 없어진다. 알린 배포를 다시 보고한 신호는 남겨 둘 이유가 없어 참이다.
 * 그새 다른 쪽이 기록을 바꿔서 저장에 실패했을 때도 거짓이다
 */
export async function startPostDeployCheck(
  ctx: PostDeployContext,
  orderId: string,
  signal: Pick<DeploySignal, 'environment' | 'ref' | 'at'>,
  opts: { holdsOrder: boolean },
): Promise<boolean> {
  const { store, report } = ctx;
  const environment = signal.environment ?? 'unknown';
  const before = store.order(orderId);
  if (!before) return true;
  const existing = before.postDeploy?.[environment];
  if (existing && signal.at !== undefined && existing.signalAt === signal.at) return true;
  const ref = readRef(signal);
  const signalAt = signal.at ?? report.at;
  if (isRepeatReport(store, existing, ref, signalAt)) return true;
  if (existing?.state === 'alerted') return false;

  const fresh: PostDeployRecord = {
    state: 'watching',
    holdsOrder: opts.holdsOrder,
    ...(ref ? { ref } : {}),
    signalAt,
    startedAt: report.at,
    checks: 0,
    consecutiveFailures: 0,
  };
  const target: DeployTarget = { repo: before.repo, environment };
  const outdated = isOutdated(ctx, target, fresh);
  const isOlder =
    existing !== undefined && Date.parse(existing.signalAt) > Date.parse(fresh.signalAt);
  // 이 주문이 더 새 배포를 확인하고 있으면 먼저 끝난 배포의 늦은 보고로 그 확인을 끊지 않는다
  if (existing?.state === 'watching' && (isOlder || outdated)) return true;
  const joined = findGroup(store, orderId, environment, fresh.ref);
  let next: PostDeployRecord;
  if (joined) {
    next = {
      ...groupLead(joined).record,
      holdsOrder: opts.holdsOrder,
      signalAt: fresh.signalAt,
    };
  } else if (outdated) {
    if (isOlder) return true;
    next = finishRecord(fresh, 'superseded', REASONS.superseded);
  } else {
    next = await plannedRecord(ctx, orderId, target, fresh);
  }
  if (!saveRecord(ctx, orderId, environment, existing, next)) return false;
  if (next.state === 'watching' && next.ref !== undefined) supersedeOthers(ctx, target, next.ref);
  return true;
}

/** 뒤늦은 신호를 읽을 주문인지. 정산 전인 merged 주문의 신호는 정산이 읽어야 해서 뺀다 */
function takesLateSignals({ id, status, deployedAt }: Order): boolean {
  if (!isSafeOrderId(id)) return false;
  return status === 'done' || (status === 'merged' && deployedAt !== undefined);
}

/** 성공인지 실패인지 읽을 수 없는 신호는 파일을 지우면 흔적이 없어져서 결과에 남긴다 */
export function warnUnreadableSignal(
  report: TickReport,
  orderId: string,
  { status, environment }: DeploySignal,
): void {
  if (status !== 'unknown') return;
  report.warnings.push(
    `${orderId}: ${environment} 배포 신호가 깨졌거나 상태를 알 수 없어 운영 상태를 확인하지 않았어요`,
  );
}

/** 뒤늦은 신호 하나로 확인을 시작한다. 신호를 지워도 되면 참이다 */
async function startLateCheck(
  ctx: PostDeployContext,
  order: Order,
  signal: DeploySignal,
): Promise<boolean> {
  if (!waitsForDeploy(order) || !order.mergedAt) return true;
  warnUnreadableSignal(ctx.report, order.id, signal);
  if (signal.status !== 'success') return true;
  if (signal.at === undefined || Number.isNaN(Date.parse(signal.at))) {
    ctx.report.warnings.push(
      `${order.id}: ${signal.environment} 배포 신호에 시각이 없어 운영 상태를 확인하지 않았어요`,
    );
    return true;
  }
  return startPostDeployCheck(ctx, order.id, signal, { holdsOrder: false });
}

async function startLateChecksOf(
  ctx: PostDeployContext,
  source: DeploySource,
  order: Order,
): Promise<void> {
  const { errors } = ctx.report;
  let signals: DeploySignal[];
  try {
    signals = (await source.envSignals?.(order.id)) ?? [];
  } catch (err) {
    errors.push(`${order.id}: 뒤늦은 배포 신호를 못 읽었어요: ${errorMessage(err)}`);
    return;
  }
  for (const signal of signals) {
    try {
      if (await startLateCheck(ctx, order, signal)) await source.clearEnvSignal?.(order.id, signal);
    } catch (err) {
      errors.push(
        `${order.id}: ${signal.environment} 뒤늦은 배포 신호를 처리하지 못했어요: ${errorMessage(err)}`,
      );
    }
  }
}

/**
 * 첫 배포 정산이 끝난 주문에 온 환경별 신호로 확인을 시작하고 처리한 신호를 지운다.
 * 지라와 deployedAt은 안 바꾼다. 주문을 붙잡던 확인이 새 기록으로 바뀌어 하나도 안 남으면 merged 주문은
 * done이 된다. 배포를 기다리지 않는 주문의 신호는 지우기만 한다
 */
async function startLatePostDeployChecks(ctx: PostDeployContext): Promise<void> {
  const { store, deps, report } = ctx;
  const source = deps.deploy;
  if (!source?.envSignals) return;
  try {
    const listed = await source.envSignalOrders?.();
    const withSignals = listed && new Set(listed);
    const targets = store
      .orders()
      .filter((o) => takesLateSignals(o) && (withSignals?.has(o.id) ?? true));
    for (const order of targets) await startLateChecksOf(ctx, source, order);
  } catch (err) {
    report.errors.push(`뒤늦은 배포 신호 목록을 못 읽었어요: ${errorMessage(err)}`);
  }
}

/**
 * 닫힌 알림 게이트를 읽어 확인을 끝낸다. 지금은 어떤 답이든 skipped로 끝낸다.
 * 게이트가 저장소에 없으면 보관된 것이라 답한 것으로 본다
 */
function settleAnsweredAlerts(ctx: PostDeployContext): void {
  const { store } = ctx;
  for (const group of postDeployGroups(store.orders())) {
    for (const { order, record } of group.members) {
      if (record.state !== 'alerted') continue;
      const gate = record.gateId ? store.snapshot.gates[record.gateId] : undefined;
      if (gate?.status === 'open') continue;
      saveRecord(
        ctx,
        order.id,
        group.environment,
        record,
        finishRecord(record, 'skipped', REASONS.answered),
      );
    }
  }
}

/** 사람이 넘겨받거나 취소한 주문의 확인을 끝낸다. 주문 상태는 안 바꾼다 */
function endReleasedChecks(ctx: PostDeployContext): void {
  for (const group of postDeployGroups(ctx.store.orders())) {
    for (const { order, record } of group.members) {
      if (record.state !== 'watching' || !RELEASED_STATUSES.has(order.status)) continue;
      saveRecord(
        ctx,
        order.id,
        group.environment,
        record,
        finishRecord(record, 'skipped', REASONS.released),
      );
    }
  }
}

/**
 * 확인 차례를 한 번 돈다. 답한 알림을 먼저 끝내야 그동안 남겨 둔 새 배포의 신호로 확인을 시작할 수 있다.
 * 간격이 찬 묶음마다 명령을 한 번 돌리고 묶음끼리는 동시에 돌린다
 */
export async function runPostDeployChecks(
  store: ConductorStore,
  deps: EngineDeps,
  report: TickReport,
): Promise<void> {
  const ctx = postDeployContext(store, deps, report);
  settleAnsweredAlerts(ctx);
  endReleasedChecks(ctx);
  await startLatePostDeployChecks(ctx);
  await Promise.all(
    postDeployGroups(store.orders()).map(async (group) => {
      try {
        await runGroup(ctx, group);
      } catch (err) {
        report.errors.push(`${groupLabel(group)} 운영 상태 확인 실패: ${errorMessage(err)}`);
      }
    }),
  );
}

function groupLabel(group: PostDeployGroup): string {
  return `${group.members.map((m) => m.order.id).join(', ')} ${group.environment}`;
}

/** 묶음의 모든 주문에 같은 진행 값을 적는다. 주문을 붙잡는지와 어느 신호에서 왔는지는 주문마다 다르다 */
function saveGroup(
  ctx: PostDeployContext,
  group: PostDeployGroup,
  shared: PostDeployRecord,
): PostDeployGroup {
  const members: PostDeployMember[] = [];
  for (const { order, record } of group.members) {
    const { holdsOrder, signalAt } = record;
    const next: PostDeployRecord = { ...shared, holdsOrder, signalAt };
    if (saveRecord(ctx, order.id, group.environment, record, next))
      members.push({ order, record: next });
  }
  return { ...group, members };
}

function isDue(record: PostDeployRecord, now: string): boolean {
  if (record.lastCheckAt === undefined || record.intervalSec === undefined) return true;
  return Date.parse(now) - Date.parse(record.lastCheckAt) >= record.intervalSec * MS_PER_SEC;
}

function isDurationOver(record: PostDeployRecord, now: string): boolean {
  const durationMs = (record.durationSec ?? 0) * MS_PER_SEC;
  return Date.parse(now) - Date.parse(record.startedAt) >= durationMs;
}

function reachedThreshold(record: PostDeployRecord): boolean {
  return (
    record.failureThreshold !== undefined && record.consecutiveFailures >= record.failureThreshold
  );
}

async function runGroup(ctx: PostDeployContext, group: PostDeployGroup): Promise<void> {
  const { report } = ctx;
  const lead = groupLead(group).record;
  if (lead.state === 'alerted') {
    // 알린 뒤 일부 주문에만 적고 끊겼으면 나머지에도 같은 게이트를 적는다
    const rest = group.members.filter((m) => m.record.state === 'watching');
    saveGroup(ctx, { ...group, members: rest }, lead);
    return;
  }
  // 실패를 적고 게이트를 열기 전에 끊겼으면 명령을 다시 안 돌리고 알리기만 한다
  if (reachedThreshold(lead)) {
    openAlert(ctx, group, lead);
    return;
  }
  if (!isDue(lead, report.at)) return;

  const turn = await prepareTurn(ctx, group, lead);
  if ('reason' in turn) {
    // 막힌 동안 tick마다 같은 경고를 되풀이하지 않게 이유가 바뀐 차례에만 알린다
    if (turn.failure && turn.reason !== lead.reason)
      warnConfigProblem(ctx, group.members[0]!.order.id, group.environment, turn.failure);
    endBlockedTurn(ctx, group, lead, turn.reason);
    return;
  }
  const outcome = await runCommand(ctx.deps, turn);
  if (outcome.failed) writeFailureLogs(ctx, group, outcome.output);
  const next = afterRun(lead, outcome, report.at);
  const saved = saveGroup(ctx, group, next);
  if (saved.members.length > 0 && reachedThreshold(next)) openAlert(ctx, saved, next);
}

interface Turn {
  command: string;
  repoPath: string;
  timeoutSec: number;
}

interface BlockedTurn {
  reason: string;
  failure?: PostDeployConfigFailure;
}

/** 고정한 커밋에서 명령을 다시 읽고 지금 돌려도 되는지 판정한다. 못 돌리면 이유를 돌려준다 */
async function prepareTurn(
  ctx: PostDeployContext,
  group: PostDeployGroup,
  lead: PostDeployRecord,
): Promise<Turn | BlockedTurn> {
  const { deps } = ctx;
  const { environment } = group;
  const repoPath = deps.config.repoPaths[group.repo];
  if (!repoPath) return { reason: REASONS.noRepoPath };
  const { commit } = lead;
  if (environment === 'unknown') return { reason: REASONS.noEnvironment };
  if (!commit || !COMMIT_RE.test(commit)) return { reason: CONFIG_REASONS['commit-unreadable'] };
  const read = await readPostDeployChecks(
    deps.gitRunner ?? execRunner,
    repoPath,
    commit,
    environment,
  );
  if (!read.ok) return { reason: CONFIG_REASONS[read.reason], failure: read };
  const { command } = read.check;
  const blocked = judgeTurn(ctx, group, { command, repoPath, commit });
  if (blocked) return { reason: blocked };
  return { command, repoPath, timeoutSec: lead.timeoutSec ?? read.check.timeoutSec };
}

/** 명령을 돌리면 안 되는 이유. 사람이 답한 적 없는 명령은 승인 대기 목록에 올린다 */
function judgeTurn(
  ctx: PostDeployContext,
  group: PostDeployGroup,
  target: { command: string; repoPath: string; commit: string },
): string | undefined {
  const { deps, report } = ctx;
  const { command, repoPath, commit } = target;
  try {
    const commandStore = deps.commandStore ?? {};
    const judgement = judgeCommands([command], {
      ...commandStore,
      repoRoot: repoPath,
      baseCommit: commit,
    })[0]!;
    const blocker = commandRunBlocker(command, judgement);
    if (!blocker) {
      syncPendingCommands(repoPath, { add: [], settled: [command] }, commandStore);
      return undefined;
    }
    const pending = syncPendingCommands(
      repoPath,
      {
        add: group.members.map(({ order }) => ({
          command,
          acId: `${POST_DEPLOY_PENDING_PREFIX}${group.environment}`,
          sessionId: order.id,
          segments: judgement.unknownFragments,
          riskPatterns: [...new Set(judgement.dangers.map((d) => d.pattern))],
        })),
        settled: [],
      },
      commandStore,
    );
    // 거절한 명령과 이름만 겹쳐 막힌 명령은 대기 목록에 올라가므로 거절로 보지 않는다
    return pending.length === 0 && blocker === 'rejected-command'
      ? REASONS.rejected
      : REASONS.waitingApproval;
  } catch (err) {
    report.warnings.push(
      `${groupLabel(group)} 확인 명령을 판정하거나 승인 대기 목록에 올리지 못했어요: ${errorMessage(err)}`,
    );
    return REASONS.judgeFailed;
  }
}

/** 못 돌린 차례는 실패로 세지 않는다. 확인 시간이 끝날 때까지 못 돌리면 확인하지 않은 것으로 끝낸다 */
function endBlockedTurn(
  ctx: PostDeployContext,
  group: PostDeployGroup,
  lead: PostDeployRecord,
  reason: string,
): void {
  const { report } = ctx;
  const over = isDurationOver(lead, report.at);
  const saved = saveGroup(ctx, group, {
    ...finishRecord(lead, over ? 'not-checked' : 'watching', reason),
    lastCheckAt: report.at,
  });
  if (!over) return;
  for (const { order } of saved.members) noteNotChecked(ctx, order.id, group.environment, reason);
}

interface CommandOutcome {
  failed: boolean;
  timedOut: boolean;
  exitCode?: number;
  durationMs: number;
  output: string;
}

async function runCommand(deps: EngineDeps, turn: Turn): Promise<CommandOutcome> {
  const started = Date.now();
  let result: CommandResult | undefined;
  try {
    result = await (deps.shellRunner ?? execRunner)('sh', ['-c', turn.command], {
      cwd: turn.repoPath,
      timeoutMs: turn.timeoutSec * MS_PER_SEC,
      killGraceMs: KILL_GRACE_SEC * MS_PER_SEC,
    });
  } catch {
    // 오류 문구에 명령 문자열이 섞일 수 있어 옮겨 적지 않고 실패 한 번으로만 센다
    result = undefined;
  }
  const timedOut = result?.timedOut === true;
  return {
    failed: timedOut || result?.code !== 0,
    timedOut,
    ...(result && !timedOut ? { exitCode: result.code } : {}),
    durationMs: Date.now() - started,
    output: result ? `${result.stdout}${result.stderr}` : '명령을 실행하지 못했어요\n',
  };
}

function afterRun(lead: PostDeployRecord, outcome: CommandOutcome, now: string): PostDeployRecord {
  const next: PostDeployRecord = {
    ...lead,
    state: !outcome.failed && isDurationOver(lead, now) ? 'passed' : 'watching',
    lastCheckAt: now,
    checks: lead.checks + 1,
    consecutiveFailures: outcome.failed ? lead.consecutiveFailures + 1 : 0,
    lastTimedOut: outcome.timedOut,
    lastDurationMs: outcome.durationMs,
  };
  delete next.reason;
  delete next.lastExitCode;
  if (outcome.exitCode !== undefined) next.lastExitCode = outcome.exitCode;
  return next;
}

function logPath(store: ConductorStore, orderId: string, environment: PostDeployEnvironment) {
  return join(store.dir, LOG_DIR, `${orderId}.${environment}.log`);
}

/** 끝에서 LOG_MAX_BYTES만 남긴다. 한글 한 글자가 중간에 잘리면 그 글자는 버린다 */
function outputTail(output: string): Buffer {
  const bytes = Buffer.from(output, 'utf-8');
  let start = Math.max(0, bytes.length - LOG_MAX_BYTES);
  while (start > 0 && start < bytes.length && (bytes[start]! & 0xc0) === 0x80) start += 1;
  return bytes.subarray(start);
}

function writeFailureLogs(ctx: PostDeployContext, group: PostDeployGroup, output: string): void {
  const tail = outputTail(output);
  for (const { order } of group.members) {
    if (!isSafeOrderId(order.id)) continue;
    try {
      writeTextAtomic(logPath(ctx.store, order.id, group.environment), tail, {
        mode: LOG_MODE,
        dirMode: LOG_DIR_MODE,
      });
    } catch (err) {
      ctx.report.warnings.push(
        `${order.id}: ${group.environment} 확인 명령의 출력을 파일로 못 남겼어요: ${errorMessage(err)}`,
      );
    }
  }
}

/** 묶음에 게이트 하나를 연다. 주문에 매달면 정산이 주문을 escalated로 올리므로 주문 없이 연다 */
function openAlert(ctx: PostDeployContext, group: PostDeployGroup, lead: PostDeployRecord): void {
  const { store, report } = ctx;
  const { repo, environment, ref } = group;
  const ids = group.members.map((m) => m.order.id).join(', ');
  const target = ref === undefined ? '배포 주소 없음' : oneLine(ref, REF_MAX);
  const { gate } = openOrReuse(store, {
    type: 'no-procedure',
    reason: [
      `${repo} 배포 뒤 ${environment} 확인 명령이 ${lead.consecutiveFailures}번 연달아 실패했어요.`,
      `배포: ${target}. 주문: ${ids}.`,
      `마지막 출력: ${logPath(store, group.members[0]!.order.id, environment)}`,
    ].join(' '),
    refs: ref === undefined ? [] : [ref],
    payload: {
      kind: POST_DEPLOY_HEALTH,
      repo,
      environment,
      ...(ref === undefined ? {} : { ref }),
      orders: group.members.map((m) => m.order.id).join(','),
    },
  });
  report.escalated.push(gate.id);
  saveGroup(ctx, group, { ...lead, state: 'alerted', gateId: gate.id });
}
