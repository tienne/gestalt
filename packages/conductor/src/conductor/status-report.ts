import { orderActivity } from './activity.js';
import { approverRegistry, type ApproverRegistry } from './bot-approval.js';
import {
  automationCoordinationDir,
  automationCoordinationRoot,
  handoffCancellationPending,
} from './bot-handoff-coordination.js';
import { readEditReceipt } from './bot-handoff-edit.js';
import { readBotOwnership, type BotHandoffRecord } from './bot-owner.js';
import { decisionLines, readOpenDecisions, workerPlaces } from './decisions.js';
import { rateLimitEntries, rateLimitLine, staleTickWarning } from './engine.js';
import { readCompactions } from './handoff.js';
import { oneLine } from './intake.js';
import { modelRequestLine } from './model-request.js';
import { isAwaitingDeploy } from './jira.js';
import { orcaWorktreeName } from './launcher.js';
import { readRecentEvents, type RecentEvent } from './recent-events.js';
import type { Ctx } from './run-context.js';
import { pendingAfter, planChildrenByParent, planSlots } from './scheduler.js';
import { findActiveConductor } from './session-owner.js';
import type { ConductorStore } from './store.js';
import { readLastSuccessfulTick } from './successful-tick.js';
import { activeConductorWindowMs, legacyLimitWarning } from './tick.js';
import { TERMINAL_ORDER_STATUSES, type Order, type PlanSplitUnit } from './types.js';
import {
  mapClasses,
  orderWorkClass,
  WORK_CLASS_LABEL,
  WORK_CLASSES,
  workerWorkClass,
} from './work-class.js';

export interface StatusReportOptions {
  /** 끝난 주문도 싣는다 */
  all?: boolean;
  /** JSON 주문마다 작업 내용을 싣는다. 텍스트 보고서에는 영향이 없다 */
  withActivity?: boolean;
  /** JSON 객체를 만든다. 아니면 사람이 읽는 줄을 만든다 */
  json?: boolean;
}

export interface StatusBypass {
  need: string;
  action: string;
  at: string;
}

/** `status --json`이 내보내는 객체. 키 순서가 곧 출력 순서다 */
export interface StatusJson {
  stateDir: string;
  lastTickAt: string | null;
  lastSuccessfulTickAt: string | null;
  orders: Record<string, unknown>[];
  unassignedBypasses: StatusBypass[];
  gates: Record<string, unknown>[];
  /** 답을 기다리는 게이트 밖의 결정. tick의 decisions와 같은 꼴에 올라온 시각과 주문 제목, 상태를 더 싣는다 */
  decisions: Record<string, unknown>[];
  /** 대기 목록을 못 읽은 이유. 있으면 decisions에 빠진 결정이 있을 수 있다 */
  decisionsError?: string;
  conductor: Record<string, unknown>;
  approvers: ApproverRegistry;
  recentEvents: RecentEvent[];
  recentEventsError?: string;
}

/**
 * JSON 모드면 `json`만, 텍스트 모드면 `lines`만 채운다.
 * 텍스트 모드에서 JSON 전용 칸(봇 운영자, 최근 이벤트, 작업 내용)을 읽지 않아야 그 파일이 깨져도 텍스트 status가 그대로 돈다
 */
export type StatusReport = { json: StatusJson } | { lines: string[] };

/** 환경별 배포 뒤 확인의 진행만 추린다. 커밋이나 설정 값은 order show --json에 있다 */
function postDeployStatus(postDeploy: NonNullable<Order['postDeploy']>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(postDeploy).map(([environment, r]) => [
      environment,
      {
        state: r.state,
        checks: r.checks,
        consecutiveFailures: r.consecutiveFailures,
        ...(r.reason ? { reason: r.reason } : {}),
      },
    ]),
  );
}

/** `gestalt conductor status`가 내보낼 보고서를 저장소와 설정으로 만든다. 출력은 CLI가 한다 */
export function buildStatusReport(
  ctx: Pick<Ctx, 'store' | 'config'>,
  opts: StatusReportOptions = {},
): StatusReport {
  const { store, config } = ctx;
  const orders = store.orders().filter((o) => opts.all || o.status !== 'done');
  const gates = store.openGates();
  const { decisions, warning: decisionsError } = readOpenDecisions(() =>
    workerPlaces(store, config.repoPaths),
  );
  const limited = new Map(rateLimitEntries(store).map((e) => [e.orderId, e]));
  const bypassesOf = new Map<string, StatusBypass[]>();
  for (const b of store.snapshot.bypasses) {
    const key = b.orderId ?? '';
    const list = bypassesOf.get(key) ?? [];
    list.push({ need: b.need, action: b.action, at: b.at });
    bypassesOf.set(key, list);
  }
  if (opts.json) {
    return {
      json: {
        stateDir: store.dir,
        lastTickAt: store.snapshot.lastTickAt ?? null,
        lastSuccessfulTickAt: readLastSuccessfulTick(store.dir),
        orders: orders.map((o) => {
          const w = o.workerId ? store.worker(o.workerId) : undefined;
          return {
            id: o.id,
            status: o.status,
            scope: o.scope,
            repo: o.repo,
            title: o.title,
            updatedAt: o.updatedAt,
            ...(o.workerId ? { worker: o.workerId } : {}),
            // 오르카 플러그인 같은 바깥 도구가 워커 워크트리를 찾아 열 때 쓴다
            ...(w ? { workerKind: w.kind, workerStatus: w.status } : {}),
            // 동시 실행 슬롯 유형. 워커 종류와는 다른 칸이다
            workClass: w ? workerWorkClass(w, o) : orderWorkClass(o),
            ...(w?.handle ? { workerHandle: w.handle } : {}),
            ...(w?.kind === 'orca-worktree' ? { worktreeName: orcaWorktreeName(w) } : {}),
            // 바깥 도구가 주문 위계를 그릴 때 쓴다. 하위 주문과 부모 워크트리 둘 다 비면 뿌리 주문이다
            ...(o.parentOrderId ? { parentOrderId: o.parentOrderId } : {}),
            ...(o.parentWorktree ? { parentWorktree: o.parentWorktree } : {}),
            // 요청한 값이다. 워커가 실제로 이 모델로 도는지는 확인하지 않는다
            ...(o.modelRequest ? { modelRequest: o.modelRequest } : {}),
            ...(o.planSplit ? { planSplit: o.planSplit } : {}),
            ...(o.planUnit ? { planUnit: o.planUnit } : {}),
            ...(o.baseBranch ? { baseBranch: o.baseBranch } : {}),
            ...(o.prRef ? { pr: o.prRef } : {}),
            ...(o.issueKey ? { issue: o.issueKey } : {}),
            ...(o.deploys?.length ? { deploys: o.deploys } : {}),
            ...(o.deployResult ? { deployResult: o.deployResult } : {}),
            ...(o.deploysRecordedAt ? { deploysRecordedAt: o.deploysRecordedAt } : {}),
            ...(o.after?.length ? { after: o.after } : {}),
            // 아직 안 풀린 앞 주문. queued 주문만 기다리므로 다른 상태에는 싣지 않는다. 재개로 돌아온 주문은 빈 배열이다(awaitsAfter)
            ...(o.status === 'queued' && o.after?.length
              ? { waitingForOrders: pendingAfter(store, o) }
              : {}),
            // 상태는 merged 그대로라 바깥 화면이 끝난 주문과 배포 대기를 이 값으로 가른다
            awaitingDeploy: isAwaitingDeploy(o),
            ...(o.postDeploy ? { postDeploy: postDeployStatus(o.postDeploy) } : {}),
            ...(o.humanOwnedAt ? { humanOwnedAt: o.humanOwnedAt } : {}),
            ...(limited.has(o.id) ? { rateLimit: limited.get(o.id) } : {}),
            // 오르카 터미널 화면이 워커가 어느 스킬의 어느 단계에 있는지 그릴 때 쓴다
            skillChain: o.skillChain,
            ...checkpointOf(store, o.id),
            ...(w?.waiting ? { waiting: w.waiting } : {}),
            ...(w?.account ? { account: w.account } : {}),
            ...(w?.rateLimitedAt ? { rateLimitedAt: w.rateLimitedAt } : {}),
            ...(w?.rateLimitResetsAt ? { rateLimitResetsAt: w.rateLimitResetsAt } : {}),
            ...(opts.all && TERMINAL_ORDER_STATUSES.has(o.status)
              ? { lastSummary: store.snapshot.reports[o.id]?.at(-1)?.summary ?? null }
              : {}),
            bypasses: bypassesOf.get(o.id) ?? [],
            ...(opts.withActivity ? orderActivity(store.dir, o, w, { readOnly: true }) : {}),
          };
        }),
        unassignedBypasses: bypassesOf.get('') ?? [],
        gates: gates.map((g) => {
          // orders에서 빠진 done 주문의 게이트도 바깥 화면이 무슨 일인지 알 수 있게 store에서 찾아 싣는다
          return {
            id: g.id,
            type: g.type,
            orderId: g.orderId ?? null,
            reason: g.reason,
            openedAt: g.openedAt,
            ...orderSummaryOf(store, g.orderId),
          };
        }),
        decisions: decisions.map(({ decision, createdAt }) => ({
          ...decision,
          createdAt,
          ...orderSummaryOf(store, decision.owner),
        })),
        ...(decisionsError ? { decisionsError } : {}),
        conductor: conductorSummary(ctx),
        approvers: statusApprovers(ctx, orders),
        ...recentEventsField(store),
      },
    };
  }
  const lines: string[] = [];
  lines.push(`마지막 tick: ${store.snapshot.lastTickAt ?? '없음'}`);
  lines.push(`슬롯: ${slotLine(ctx)}`);
  const legacy = legacyLimitWarning(config);
  if (legacy) lines.push(`경고: ${legacy}`);
  const staleWarning = staleTickWarning(
    store.snapshot.lastTickAt,
    new Date().toISOString(),
    config.staleAfterSec * 1000,
  );
  if (staleWarning) lines.push(`경고: ${staleWarning}`);
  const allPlanChildren = planChildrenByParent(store.orders());
  const orderLines = (o: Order, child: boolean) => {
    const head = child ? '  └ ' : '';
    const sub = child ? '      ' : '  ';
    const summary =
      opts.all && TERMINAL_ORDER_STATUSES.has(o.status)
        ? store.snapshot.reports[o.id]?.at(-1)?.summary
        : undefined;
    lines.push(
      `${head}${o.id}  ${o.status}  ${o.scope}  ${o.repo}  ${o.title}  [${WORK_CLASS_LABEL[orderWorkClass(o)]}]${planLabel(o, allPlanChildren)}${summary ? `  ${oneLine(summary, 100)}` : ''}`,
    );
    if (o.modelRequest) lines.push(`${sub}${modelRequestLine(o.modelRequest)}`);
    const pending = o.status === 'queued' ? pendingAfter(store, o) : [];
    if (pending.length)
      lines.push(
        `${sub}${pending.map((id) => `${id} 머지 대기(${store.order(id)?.status ?? '저장소에 없음'})`).join(', ')}`,
      );
    const limit = limited.get(o.id);
    if (limit) lines.push(`${sub}${rateLimitLine(limit)}`);
    if (o.status === 'human-owned' || o.status === 'parked')
      lines.push(
        `${sub}사람 담당: ${o.humanOwnedAt ?? '-'}부터, PR ${o.prRef ?? '없음'}${o.status === 'parked' ? ' (tick이 더 안 봐요. 머지했으면 order mark-merged)' : ''}`,
      );
    for (const b of bypassesOf.get(o.id) ?? [])
      lines.push(`${sub}bypass ${b.at}  ${b.need}  ${b.action}`);
  };
  // 부모가 목록에 있을 때만 계획 자식을 그 아래로 모은다. 부모가 빠지면 자식이 사라지지 않게 평평하게 찍는다
  const shown = new Set(orders.map((o) => o.id));
  const planChildrenOf = new Map<string, Order[]>();
  for (const o of orders) {
    if (!o.planUnit || !o.parentOrderId || !shown.has(o.parentOrderId)) continue;
    planChildrenOf.set(o.parentOrderId, [...(planChildrenOf.get(o.parentOrderId) ?? []), o]);
  }
  for (const o of orders) {
    if (o.planUnit && o.parentOrderId && shown.has(o.parentOrderId)) continue;
    orderLines(o, false);
    const children = (planChildrenOf.get(o.id) ?? []).sort(
      (a, b) => a.planUnit!.index - b.planUnit!.index,
    );
    for (const c of children) orderLines(c, true);
  }
  for (const b of bypassesOf.get('') ?? []) lines.push(`bypass ${b.at}  ${b.need}  ${b.action}`);
  const approvers = statusApprovers(ctx, orders);
  if (approvers.policy === 'unreadable')
    lines.push('승인자: 봇 정책 파일이 깨져서 못 읽어요. 봇 채팅에서는 게이트를 못 닫아요');
  else
    for (const a of approvers.repos) {
      const signed = (n: number) => (n ? `서명 ${n}명` : '서명 미등록');
      lines.push(
        a.approvalPolicy === 'trusted-chat'
          ? `승인자 ${a.repo}  채팅 문구 승인${a.merge || a.gate ? `  머지 ${signed(a.merge)}  게이트 ${signed(a.gate)}` : ''}`
          : `승인자 ${a.repo}  서명 승인  머지 ${a.merge ? `${a.merge}명` : '미등록'}  게이트 ${a.gate ? `${a.gate}명` : '미등록'}`,
      );
    }
  for (const g of gates) lines.push(`게이트 ${g.id}  ${g.type}  ${g.reason}`);
  lines.push(...decisionLines(decisions));
  if (decisionsError) lines.push(`경고: ${decisionsError}`);
  return { lines };
}

function orderSummaryOf(
  store: ConductorStore,
  orderId: string | null | undefined,
): { orderTitle?: string; orderStatus?: string } {
  const order = orderId ? store.order(orderId) : undefined;
  return order ? { orderTitle: order.title, orderStatus: order.status } : {};
}

const PLAN_UNIT_LABEL: Record<PlanSplitUnit, string> = {
  stream: '줄기 단위로 쪼갬',
  'layer-task': '층 안 태스크 단위로 쪼갬',
};

/** 쪼갠 부모에는 단위와 끝난 자식 수, 계획 자식에는 단위 번호와 재실행 수를 붙인다 */
function planLabel(o: Order, childrenOf: ReadonlyMap<string, readonly Order[]>): string {
  if (o.planSplit) {
    const done = (childrenOf.get(o.id) ?? []).filter((c) => c.status === 'done').length;
    return `  ${PLAN_UNIT_LABEL[o.planSplit.unit]}, ${done}/${o.planSplit.children} 끝`;
  }
  if (o.planUnit) return `  단위 ${o.planUnit.index + 1}  재실행 ${o.planUnit.retries}`;
  return '';
}

/** 주문의 마지막 체크포인트. 재개에만 쓰는 refs와 shipDir는 싣지 않는다 */
function checkpointOf(store: ConductorStore, orderId: string): { checkpoint?: object } {
  const c = store.snapshot.checkpoints[orderId];
  if (!c) return {};
  return {
    checkpoint: {
      skill: c.skill,
      ...(c.phase ? { phase: c.phase } : {}),
      ...(c.round !== undefined && c.round !== null ? { round: c.round } : {}),
      next: c.next,
      completedSkills: c.completedSkills,
      savedAt: c.savedAt,
    },
  };
}

/** 지금 보이는 주문과 경로를 등록한 레포, 정책에 적힌 레포의 승인자 등록 상태 */
function statusApprovers(
  { store, config }: Pick<Ctx, 'store' | 'config'>,
  orders: readonly { repo: string }[],
): ApproverRegistry {
  return approverRegistry(store.dir, [
    ...orders.map((o) => o.repo),
    ...Object.keys(config.repoPaths ?? {}),
  ]);
}

/** `조회 2/5 · 리뷰 3/5 · 작업 4/10` */
function slotLine({ store, config }: Pick<Ctx, 'store' | 'config'>): string {
  const plan = planSlots(store, config.workerLimits);
  return WORK_CLASSES.map(
    (c) => `${WORK_CLASS_LABEL[c]} ${plan.byClass[c].active}/${plan.byClass[c].limit}`,
  ).join(' · ');
}

/**
 * 컨덕터 자체의 값. 저장소와 설정에서 이미 아는 것만 싣는다.
 * 컴팩트 횟수와 세션 id, 작업 디렉토리는 살아 있는 컨덕터 세션을 찾았을 때만 싣는다.
 * 오르카 플러그인이 세션 id와 디렉토리로 컨덕터 탭을 찾아간다
 */
function conductorSummary({
  store,
  config,
}: Pick<Ctx, 'store' | 'config'>): Record<string, unknown> {
  const disconnected = store
    .workers()
    .filter(
      (w) =>
        w.status === 'stopped' &&
        w.stopReason === 'disconnected' &&
        store.order(w.orderId)?.workerId === w.id &&
        !TERMINAL_ORDER_STATUSES.has(store.order(w.orderId)!.status),
    ).length;
  const { active: botOwner, revision: botOwnerRevision, handoffs } = readBotOwnership(store.dir);
  const latestHandoff = handoffs.at(-1);
  const cancelCleanupPending =
    latestHandoff &&
    handoffCancellationPending(store.dir, latestHandoff, automationCoordinationRoot());
  const session = botOwner
    ? undefined
    : findActiveConductor(store.dir, '', Date.now(), activeConductorWindowMs(config));
  const slots = planSlots(store, config.workerLimits);
  const legacy = legacyLimitWarning(config);
  return {
    pollIntervalSec: config.pollIntervalSec,
    // 이전 CLI를 읽는 화면을 위해 이름은 그대로 두고 값은 유형별 한도의 합을 싣는다
    maxWorkers: slots.limit,
    workerSlots: mapClasses((c) => ({
      active: slots.byClass[c].active,
      limit: slots.byClass[c].limit,
    })),
    ...(legacy ? { warnings: [legacy] } : {}),
    activeWorkers: store.activeWorkers().length,
    queuedOrders: store.queuedOrders().length,
    prWatchRepos: config.prWatchRepos,
    disconnectedWorkers: disconnected,
    ...(botOwner ? { botOwner, botOwnerRevision } : {}),
    ...(latestHandoff
      ? {
          botHandoff: {
            requestId: latestHandoff.id,
            automationId: latestHandoff.automationId,
            fromChatId: latestHandoff.from,
            toChatId: latestHandoff.to,
            status: cancelCleanupPending ? 'partial' : (latestHandoff.outcome ?? 'partial'),
            ...(!cancelCleanupPending && latestHandoff.outcome === 'cancelled'
              ? { cancelScope: 'gestalt' }
              : {}),
            ...botHandoffEditStatus(latestHandoff),
            ...(cancelCleanupPending ? { retryStage: 'reconcile-edit' } : {}),
            responsibleChatId: botOwner?.chatId,
            verifiedNextRunAt: latestHandoff.nextRunAt,
          },
        }
      : {}),
    ...(session
      ? {
          compactions: readCompactions(store.dir, session.sessionId).count,
          session: { id: session.sessionId, ...(session.cwd ? { cwd: session.cwd } : {}) },
        }
      : {}),
  };
}

function botHandoffEditStatus(handoff: BotHandoffRecord): Record<string, unknown> {
  const editAttemptId = handoff.editAttempt;
  if (!editAttemptId)
    return !handoff.outcome && handoff.editUncertain !== undefined
      ? { retryStage: 'reconcile-edit' }
      : {};
  let receipt: ReturnType<typeof readEditReceipt>;
  let editReceipt: 'prepared' | 'dispatched' | 'applied' | 'rejected' | 'unreadable';
  try {
    const dir = automationCoordinationDir(automationCoordinationRoot(), handoff.automationId);
    receipt = readEditReceipt(dir, handoff.approval, editAttemptId);
    editReceipt = receipt?.outcome ?? 'prepared';
  } catch {
    editReceipt = 'unreadable';
  }
  return {
    editAttemptId,
    editReceipt,
    ...(receipt?.dispatchedAt ? { editDispatchedAt: receipt.dispatchedAt } : {}),
    ...(!handoff.outcome && (editReceipt === 'dispatched' || editReceipt === 'unreadable')
      ? { retryStage: 'reconcile-edit' }
      : {}),
  };
}

/** 최근 이벤트는 보조 칸이라 읽다 실패해도 status 전체를 실패로 만들지 않는다 */
function recentEventsField(store: ConductorStore): {
  recentEvents: RecentEvent[];
  recentEventsError?: string;
} {
  try {
    return { recentEvents: readRecentEvents(store.dir, store.snapshot) };
  } catch (e) {
    return { recentEvents: [], recentEventsError: (e as Error).message };
  }
}
