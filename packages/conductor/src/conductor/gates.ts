import { decisionOrderEffects, newId, type ConductorStore } from './store.js';
import {
  BOT_GATE_TYPES,
  DEPLOY_APPROVED_STEP,
  TERMINAL_ORDER_STATUSES,
  type ApprovedDeployment,
  type BypassRecord,
  type DecisionReceipt,
  type Gate,
  type GateType,
  type NeedKind,
  type Order,
  type OrcaItemSource,
  type DecisionVia,
  type ApprovalStep,
} from './types.js';

/**
 * 사람 확인 게이트 정책.
 *
 * 사람에게 올리는 자리는 넷뿐이다. merge-through가 아닌 주문의 머지 승인, 슬랙 게시 승인,
 * interview-first 주문의 인터뷰 답변, 리뷰 스킬의 수동 전환 지침이 사람에게 넘기라고 한 자리다.
 * 나머지(단순 승인, 수동 검증, 정리, 인증, 계정 전환)는 컨덕터가 bypass로 처리하고 기록을 남겨
 * 사후 보고한다. 처리할 절차가 없거나 절차가 실패하면 그때만 no-procedure 게이트로 올린다.
 * 단순 승인은 체인에 ship이 있는 주문이 ship ⓐⓑⓒ 단계 값(step)을 실어 올린 요청만 넘긴다.
 * 단계 값이 없으면 워커가 다른 자리에 쓴 것이라 무엇을 승인하는지 컨덕터가 알 수 없어 사람에게 올린다.
 */

/**
 * 승인한 `review-manual-switch` 게이트로 만드는 재리뷰 주문의 출처. tick은 이 출처로 주문이 없으면 만들고
 * 보관은 이 출처로 주문이 생긴 뒤에만 게이트를 색인으로 옮긴다
 */
export function approvedFollowUpRef(g: Gate): string {
  return `${g.payload?.sourceRef ?? g.id}:approved`;
}

export interface HumanEyeHold {
  /** 머지 승인을 올린 워커에 돌려보낼 말 */
  worker: string;
  /** merge 게이트를 승인하려는 사람에게 보일 이유 */
  gate: string;
}

/** 주문을 막는 사람 확인으로 머지를 못 넘기는 이유를 만든다. 막는 확인이 없으면 undefined다 */
export function humanEyeHold(
  checks: readonly {
    id: string;
    answer?: string;
    expired?: true;
    rejectedAcIds?: readonly string[];
  }[],
): HumanEyeHold | undefined {
  if (checks.length === 0) return undefined;
  // 거절한 뒤 다시 평가하는 중이면 답은 비었어도 새로 승인받기 전까지 거절로 본다
  const rejected = checks.filter(
    (c) => c.answer === 'rejected' || (c.expired && Boolean(c.rejectedAcIds?.length)),
  );
  const discard =
    '그 평가 세션을 버렸으면 gestalt conductor decision resolve <id> --discard로 확인을 지울 수 있어요';
  const ids = (rejected.length > 0 ? rejected : checks).map((c) => c.id).join(', ');
  if (rejected.length > 0)
    return {
      worker: `사람이 거절한 사람 확인 ${ids}가 있어 머지 승인을 접수하지 않았어요. 고치고 다시 평가해서 승인을 받은 뒤 다시 올리세요`,
      gate: `이 주문의 사람 확인 ${ids}는 사람이 거절했어요. 워커가 고치고 다시 평가해서 승인받아야 머지를 승인할 수 있어요. ${discard}`,
    };
  if (checks.every((c) => c.expired))
    return {
      worker: `사람 확인 ${ids}는 워커가 다시 평가를 시작해 앞 질문이 무효가 됐어요. 평가를 끝내고 새 질문에 답을 받은 뒤 머지 승인을 다시 올리세요`,
      gate: `이 주문의 사람 확인 ${ids}는 다시 평가하는 중이라 아직 답할 수 없어요. 워커가 평가를 끝내면 새로 물을 거예요. ${discard}`,
    };
  return {
    worker: `사람 확인 ${ids}가 답을 기다려 머지 승인을 접수하지 않았어요. 답이 나면 evaluate로 답을 반영한 뒤 다시 올리세요`,
    gate: `이 주문의 사람 확인 ${ids}가 아직 열려 있어 머지를 승인할 수 없어요. gestalt conductor decision resolve로 먼저 답해 주세요`,
  };
}

export type NeedDecision = { kind: 'gate'; type: GateType } | { kind: 'bypass' };

export function classifyNeed(
  order: Order | undefined,
  need: NeedKind,
  step?: ApprovalStep,
): NeedDecision {
  switch (need) {
    case 'merge-approval':
      return order?.scope === 'merge-through'
        ? { kind: 'bypass' }
        : { kind: 'gate', type: 'merge' };
    case 'slack-post':
      return { kind: 'gate', type: 'slack-post' };
    case 'interview-answer':
      // interview-first가 아니면 solve의 자율 루프대로 워커가 맥락에서 답한다
      return order?.scope === 'interview-first'
        ? { kind: 'gate', type: 'interview' }
        : { kind: 'bypass' };
    case 'review-manual-switch':
      return { kind: 'gate', type: 'review-manual-switch' };
    case 'other':
      return { kind: 'gate', type: 'no-procedure' };
    case 'simple-approval':
      // 운영 채팅에서 승인한 배포 범위로 만든 배포 주문만 그 배포를 다시 묻지 않는다
      if (step === DEPLOY_APPROVED_STEP)
        return order?.deployApproval ? { kind: 'bypass' } : { kind: 'gate', type: 'no-procedure' };
      // ship이 없는 체인의 워커가 단계 값만 붙여 오면 ship 승인이 아니다
      return step && order?.skillChain.includes('ship')
        ? { kind: 'bypass' }
        : { kind: 'gate', type: 'no-procedure' };
    case 'manual-verification':
    case 'cleanup':
    case 'auth':
    case 'account-switch':
      return { kind: 'bypass' };
  }
}

export interface BypassInput {
  order?: Order;
  need: NeedKind;
  detail: string;
  step?: ApprovalStep;
}

/** bypass 절차 하나. 한 일을 한 줄로 돌려준다. 못 하면 던진다 */
export type BypassHandler = (input: BypassInput) => Promise<string>;
export type BypassHandlers = Partial<Record<NeedKind, BypassHandler>>;

export interface NeedRequest {
  orderId?: string;
  need: NeedKind;
  detail: string;
  step?: ApprovalStep;
  refs?: string[];
  payload?: Record<string, string>;
}

export type NeedOutcome =
  | { kind: 'gate'; gate: Gate; reused: boolean }
  | { kind: 'bypass'; record: BypassRecord };

/** 정책대로 게이트를 열거나 bypass 절차를 돌린다 */
export async function handleNeed(
  store: ConductorStore,
  req: NeedRequest,
  handlers: BypassHandlers,
): Promise<NeedOutcome> {
  const order = req.orderId ? store.order(req.orderId) : undefined;
  const decision = classifyNeed(order, req.need, req.step);
  const { step, ...gateReq } = req;
  if (decision.kind === 'gate') {
    return openOrReuse(store, {
      ...gateReq,
      type: decision.type,
      reason:
        req.need === 'simple-approval'
          ? `ship ⓐⓑⓒ 단계로 확인되지 않은 단순 승인이라 사람에게 올려요: ${req.detail}`
          : req.detail,
    });
  }

  const handler = handlers[req.need];
  if (!handler) {
    return openOrReuse(store, {
      ...gateReq,
      type: 'no-procedure',
      reason: `${req.need} 처리 절차가 없어요: ${req.detail}`,
    });
  }
  let action: string;
  try {
    action = await handler({
      ...(order ? { order } : {}),
      need: req.need,
      detail: req.detail,
      ...(step ? { step } : {}),
    });
  } catch (err) {
    return openOrReuse(store, {
      ...gateReq,
      type: 'no-procedure',
      reason: `${req.need} 처리에 실패했어요: ${(err as Error).message}`,
    });
  }
  const record: BypassRecord = {
    ...(req.orderId ? { orderId: req.orderId } : {}),
    need: req.need,
    ...(step ? { step } : {}),
    action,
    at: store.timestamp(),
  };
  store.append({ type: 'bypass', at: record.at, record });
  return { kind: 'bypass', record };
}

interface GateRequest {
  orderId?: string;
  type: GateType;
  reason: string;
  refs?: string[];
  payload?: Record<string, string>;
  /** 승인 대상이 바뀌어 이 게이트의 결정을 대신할 새 게이트를 연다. 그 결정은 재사용하지 않는다 */
  replaces?: string;
}

/**
 * 같은 주문에 같은 종류의 게이트가 열려 있으면 새로 열지 않는다.
 * 워커가 같은 요청을 여러 번 올려도 사람이 받는 질문은 하나다. 다시 쓸 때는 사유와 참조를
 * 최신 값으로 바꾼다. 같은 게이트에 다른 원인이 겹치면 사람이 보는 사유가 첫 원인에 묶이기 때문이다.
 */
export function openOrReuse(
  store: ConductorStore,
  req: GateRequest,
): { kind: 'gate'; gate: Gate; reused: boolean } {
  const existing = store
    .openGates(req.orderId)
    .find(
      (g) =>
        g.type === req.type &&
        (req.orderId !== undefined || g.reason === req.reason) &&
        (req.type !== 'file-overlap' || g.payload?.overlapWith === req.payload?.overlapWith),
    );
  if (existing) {
    const refs = req.refs ?? existing.refs;
    const overlapPayload = req.type === 'file-overlap' ? req.payload : undefined;
    const changed =
      existing.reason !== req.reason ||
      (overlapPayload !== undefined &&
        existing.payload?.overlapDigest !== overlapPayload.overlapDigest) ||
      refs.length !== existing.refs.length ||
      refs.some((r, i) => r !== existing.refs[i]);
    if (!changed) return { kind: 'gate', gate: existing, reused: true };
    store.append({
      type: 'gate-updated',
      at: store.timestamp(),
      gateId: existing.id,
      reason: req.reason,
      refs,
      ...(overlapPayload ? { payload: overlapPayload } : {}),
    });
    return { kind: 'gate', gate: store.snapshot.gates[existing.id]!, reused: true };
  }

  // 워커는 결정이 도착하기 전에 같은 요청을 다시 올릴 수 있다.
  // 봇이 닫는 게이트는 사유와 refs가 워커 보고 문구라서 그것만 바뀐 재보고도 같은 결정을 기다린다.
  // HEAD나 base, 워커가 바뀌었으면 전달 직전 changedApprovalTarget이 막고 새 게이트를 연다
  const reportOnlyText = BOT_GATE_TYPES.includes(req.type) && req.orderId !== undefined;
  const sameText = (g: Gate) =>
    g.reason === req.reason &&
    (req.refs === undefined ||
      (req.refs.length === g.refs.length && req.refs.every((ref, i) => ref === g.refs[i])));
  // 조건에 맞는 대기 게이트가 둘 이상이면 가장 최근에 결정한 게이트에 붙인다. 옛 게이트에 붙으면 최신 결정이 재보고를 못 본다
  const pending = Object.values(store.snapshot.gates)
    .filter(
      (g) =>
        g.receipt &&
        g.deliveryPending &&
        g.id !== req.replaces &&
        g.orderId === req.orderId &&
        g.type === req.type &&
        (reportOnlyText || sameText(g)) &&
        Object.keys(req.payload ?? {}).length === Object.keys(g.payload ?? {}).length &&
        Object.entries(req.payload ?? {}).every(([key, value]) => g.payload?.[key] === value),
    )
    .sort(
      (a, b) => decidedAt(b).localeCompare(decidedAt(a)) || b.openedAt.localeCompare(a.openedAt),
    )[0];
  if (pending) {
    const latest = reportOf(pending);
    const refs = req.refs ?? latest.refs;
    // 대신할 게이트를 열 때 최신 보고를 보이려고 남긴다. 승인 대상은 그대로라 사유와 refs는 안 바꾼다
    if (
      latest.reason !== req.reason ||
      refs.length !== latest.refs.length ||
      refs.some((r, i) => r !== latest.refs[i])
    ) {
      store.append({
        type: 'gate-reported',
        at: store.timestamp(),
        gateId: pending.id,
        reason: req.reason,
        refs,
      });
    }
    return { kind: 'gate', gate: store.snapshot.gates[pending.id]!, reused: true };
  }

  const gate: Gate = {
    id: newId('gate'),
    ...(req.orderId ? { orderId: req.orderId } : {}),
    type: req.type,
    status: 'open',
    reason: req.reason,
    refs: req.refs ?? [],
    ...(req.payload ? { payload: req.payload } : {}),
    openedAt: store.timestamp(),
  };
  store.openGate(gate);
  const order = req.orderId ? store.order(req.orderId) : undefined;
  if (
    order &&
    !TERMINAL_ORDER_STATUSES.has(order.status) &&
    order.status !== 'waiting-gate' &&
    order.status !== 'escalated' &&
    order.status !== 'human-owned'
  ) {
    store.updateOrder(order.id, { status: 'waiting-gate' });
  }
  return { kind: 'gate', gate, reused: false };
}

/**
 * 사람이 게이트에 답한 걸 기록한다.
 *
 * 주문의 다른 게이트가 다 종료되면 주문을 다시 움직인다. 워커가 살아 있으면 running으로,
 * 워커 없이 멈춘 주문이면 승인은 queued(다시 띄움), 거절은 cancelled로 둔다.
 * 이미 머지된 주문(배포 실패로 올라온 주문)은 체인을 다시 돌릴 일이 없다. 승인하면 merged로
 * 돌려 다음 tick이 정산을 다시 시도한다. 거절하면 escalated로 남겨 사람이 마무리한다.
 */
export function resolveGate(
  store: ConductorStore,
  gateId: string,
  decision: 'approved' | 'rejected',
  answer?: string,
  options: {
    deliveryPending?: boolean;
    decisionBy?: string;
    decisionSource?: OrcaItemSource;
    decisionVia?: DecisionVia;
    approvedDeployment?: ApprovedDeployment;
    receipt?: DecisionReceipt;
  } = {},
): Gate {
  store.append({
    type: 'gate-resolved',
    at: store.timestamp(),
    gateId,
    decision,
    ...(answer !== undefined ? { answer } : {}),
    ...options,
  });
  const gate = store.snapshot.gates[gateId]!;
  if (gate.receipt) return gate;
  const effects = decisionOrderEffects(store.snapshot, gate, decision);
  if (!effects) return gate;
  if (effects.workerId) {
    // 게이트를 기다린 시간은 워커가 끊긴 시간이 아니다. 게이트를 종료한 시점부터 다시 센다.
    // 게이트 답을 기다린다고 알린 대기도 여기서 끝난다. 남겨 두면 다음 tick이 그 대기를 상한 초과로 다시 올린다
    store.updateWorker(effects.workerId, { lastSeenAt: store.timestamp(), waiting: undefined });
  }
  store.updateOrder(effects.orderId, {
    status: effects.status,
    ...(effects.cancelReason ? { cancelReason: effects.cancelReason } : {}),
  });
  if (effects.alsoCancel) {
    const { orderIds, cancelReason } = effects.alsoCancel;
    for (const id of orderIds) store.updateOrder(id, { status: 'cancelled', cancelReason });
  }
  return gate;
}

/** 전달을 기다리는 동안 워커가 다시 올린 보고가 있으면 그것을, 없으면 게이트의 처음 문구를 돌려준다 */
export function reportOf(gate: Gate): { reason: string; refs: string[] } {
  return gate.latestReport ?? gate;
}

function decidedAt(gate: Gate): string {
  return gate.resolvedAt ?? gate.openedAt;
}
