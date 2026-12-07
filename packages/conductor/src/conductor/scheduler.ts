import type { GestaltConfig } from '#core/core/config.js';
import { planParentEnded, planParentEndedReason, type ConductorStore } from './store.js';
import {
  afterSatisfied,
  awaitsAfter,
  pendingAfterIds,
  TERMINAL_ORDER_STATUSES,
  type Order,
} from './types.js';
import {
  mapClasses,
  orderWorkClass,
  totalLimit,
  WORK_CLASSES,
  workerWorkClass,
  type WorkClass,
  type WorkerLimits,
} from './work-class.js';

/**
 * 작업 유형별 동시 상한 스케줄러.
 *
 * 슬롯은 starting이나 running인 워커 수로 유형마다 따로 센다. 전체 한도는 유형별 한도를 더한 값이고
 * 따로 두 번째 상한을 두지 않는다. 상한은 tick마다 설정에서 새로 읽으므로 사용자가 값을 줄이면 다음
 * tick부터 그 유형의 새 워커를 덜 띄운다. 이미 도는 워커를 상한 때문에 멈추지는 않는다.
 * 한 유형이 꽉 차도 다른 유형에 자리가 있으면 그 유형의 대기 주문을 먼저 들어온 순서대로 꺼낸다.
 * 계획을 쪼갠 주문은 계획 순서가 올 때까지 자리를 잡지 않고 큐에 남는다(waitsForPlan).
 * 기다리던 주문이 done 없이 끝나 영영 못 뜨는 계획 주문은 strandedPlanOrders로 골라 tick이 취소한다.
 * `--after`로 앞 주문을 건 주문도 앞 주문이 머지되거나 done이 될 때까지 자리를 잡지 않는다(pendingAfter). 워커를 한 번
 * 띄운 주문은 재개로 queued에 돌아와도 다시 기다리지 않는다. 앞 주문이 머지 없이 끝나면 아직 워커를 안 띄운 주문만
 * strandedAfterOrders로 골라 tick이 취소한다.
 */

export type ConductorConfig = GestaltConfig['conductor'];

export interface ClassSlot {
  limit: number;
  active: number;
  free: number;
}

export interface SlotPlan {
  /** 유형별 한도의 합 */
  limit: number;
  active: number;
  free: number;
  byClass: Record<WorkClass, ClassSlot>;
  /** 이번 tick에 띄울 주문. 유형마다 빈 자리만큼, 먼저 들어온 순서다 */
  toStart: Order[];
  /** 자기 유형에 자리가 없어 큐에 남는 주문. 계획 순서나 앞 주문을 기다리는 주문은 여기에도 안 넣는다 */
  waiting: Order[];
}

/**
 * 계획 자식은 의존하는 자식이 다 done이어야 뜬다. 공용 브랜치에 올라간 뒤에야 그 위에서 이어 쓸 수 있어서다.
 * 쪼갠 부모는 계획 자식이 다 만들어지고 다 done이어야 뜬다. 접수가 자식을 다 만들기 전에 끊겼으면
 * 다시 접수할 때까지 기다린다
 */
export function waitsForPlan(
  store: ConductorStore,
  order: Order,
  childrenOf: ReadonlyMap<string, readonly Order[]> = planChildrenByParent(store.orders()),
): boolean {
  if (order.planUnit)
    return order.planUnit.dependsOn.some((id) => store.order(id)?.status !== 'done');
  if (!order.planSplit) return false;
  const children = childrenOf.get(order.id) ?? [];
  return children.length !== order.planSplit.children || children.some((c) => c.status !== 'done');
}

/**
 * `--after` 앞 주문 중 아직 안 풀린 id. 저장소에서 빠진 앞 주문도 넣는다. 다 풀렸으면 빈 배열이다.
 * 워커를 한 번 띄운 주문은 앞 주문 상태와 상관없이 빈 배열이다(이유는 awaitsAfter)
 */
export function pendingAfter(store: ConductorStore, order: Order): string[] {
  return pendingAfterIds(order, (id) => store.order(id));
}

/** 계획 순서나 `--after` 앞 주문 때문에 아직 자리를 잡으면 안 되는 queued 주문인지. 재개로 돌아온 주문은 앞 주문을 다시 기다리지 않는다 */
export function waitsForOrders(
  store: ConductorStore,
  order: Order,
  childrenOf: ReadonlyMap<string, readonly Order[]> = planChildrenByParent(store.orders()),
): boolean {
  return waitsForPlan(store, order, childrenOf) || pendingAfter(store, order).length > 0;
}

export interface StrandedOrder {
  order: Order;
  /** 경고 문장 앞부분. 무엇이 어떤 상태로 끝나서 못 뜨는지 */
  reason: string;
  /** 경고 끝에 붙이는 안내. 사람이 손써서 다시 넣을 수 있을 때만 있다 */
  hint?: string;
  /**
   * `--after` 주문에서 취소를 부른 앞 주문 id. 연쇄 취소된 주문의 안내에 parked 주문 id를 넣으려고 앞 주문을 따라갈 때 쓴다.
   * 그 안내에서 먼저 다시 넣을 앞 주문으로도 찍힌다. 줄줄이 취소된 주문이 이 앞 주문 말고도 안 풀린 앞 주문을 걸었으면
   * 연쇄 안내를 안 붙인다
   */
  prevId?: string;
}

/**
 * parked 앞 주문 때문에 취소한 주문을 다시 넣는 안내. 바로 뒤 주문은 mark-merged 뒤 parked 주문을 뺀 나머지
 * 앞 주문만 --after에 걸어 다시 넣는다. 나머지가 없으면 --after 없이 넣는다. 그 뒤로 줄줄이 취소된 주문은
 * 바로 앞 주문을 먼저 다시 넣고 받은 새 id에 --after를 걸어야 순서가 안 깨진다
 */
export function parkedRequeueHint(
  parkedId: string,
  next: { cancelledPrevId: string } | { remaining: readonly string[] } = { remaining: [] },
): string {
  if ('cancelledPrevId' in next) {
    return `사람이 ${parkedId}를 머지했으면 먼저 ${next.cancelledPrevId}를 다시 넣어 주세요. 그때 받은 새 id를 --after에 걸어 이 주문을 넣으면 됩니다`;
  }
  const rest = next.remaining.length
    ? `남은 앞 주문 ${next.remaining.join(', ')}만 --after에 걸어`
    : '--after 없이';
  return `사람이 ${parkedId}를 머지했으면 order mark-merged ${parkedId} 뒤 ${rest} 다시 넣어 주세요`;
}

/**
 * 다시는 풀릴 수 없는 queued 계획 주문. 기다리던 자식이 done이 아닌 채로 끝났거나 부모가 끝났으면
 * waitsForPlan이 영영 참이라 tick이 취소로 정리한다. 앞 자식이 아직 queued나 running이면 정상 대기라 넣지 않는다.
 * 워커가 살아 있는 주문도 넣지 않는다. 취소로 바꾸면 그 워커의 끝남 보고가 버려져 정리가 안 돈다
 */
export function strandedPlanOrders(store: ConductorStore): StrandedOrder[] {
  const childrenOf = planChildrenByParent(store.orders());
  const out: StrandedOrder[] = [];
  for (const order of store.queuedOrders()) {
    if (!order.planUnit && !order.planSplit) continue;
    const worker = order.workerId ? store.worker(order.workerId) : undefined;
    if (worker && (worker.status === 'running' || worker.status === 'starting')) continue;
    const reason = strandedReason(store, order, childrenOf);
    if (reason) out.push({ order, reason });
  }
  return out;
}

function strandedReason(
  store: ConductorStore,
  order: Order,
  childrenOf: ReadonlyMap<string, readonly Order[]>,
): string | undefined {
  const endedWithoutDone = (o: Order | undefined): o is Order =>
    o !== undefined && o.status !== 'done' && TERMINAL_ORDER_STATUSES.has(o.status);
  if (order.planUnit) {
    const find = (id: string) => store.order(id);
    if (planParentEnded(order, find)) return planParentEndedReason(order, find);
    const dep = order.planUnit.dependsOn.map((id) => store.order(id)).find(endedWithoutDone);
    return dep ? `기다리던 자식 주문(${dep.id})이 ${dep.status}로 끝나서` : undefined;
  }
  const child = (childrenOf.get(order.id) ?? []).find(endedWithoutDone);
  return child ? `계획 자식 주문(${child.id})이 ${child.status}로 끝나서` : undefined;
}

/**
 * 다시는 풀릴 수 없는 `--after` 주문. 앞 주문이 머지 없이 끝났거나(failed, cancelled, parked) 저장소에서
 * 빠졌으면 tick이 취소로 정리한다. failed와 cancelled는 다시 사는 경로가 없다(재개는 running만 queued로
 * 되돌린다). parked는 사람이 머지한 뒤 order mark-merged로 풀릴 수 있지만 tick이 그 PR을 더 지켜보지 않는다.
 * 기다리게 두면 mark-merged를 잊는 순간 뒤 주문이 queued로 남는다. 그래서 취소하고 경고와 취소 이유에 다시 넣는 길을 남긴다.
 * 그 안내는 앞 주문 가운데 parked 하나만 걸렸을 때 붙인다. failed나 cancelled로 끝났거나 저장소에 없는 앞 주문이 같이
 * 있으면 mark-merged로도 안 풀려서 그 주문을 이유로 적고 안내를 뺀다. parked가 둘 이상이어도 mark-merged를 한 번씩
 * 해야 해서 안내를 뺀다.
 * 앞 주문이 실패로 escalated가 되면 사람에게 묻는 중이라 끝난 게 아니어서 기다린다. 워커를 한 번 띄운 주문은
 * 앞 주문을 더 기다리지 않으므로(awaitsAfter) 취소할 주문에 넣지 않는다. 재개로 queued에 돌아와도 그사이 지우거나
 * 보관한 앞 주문 때문에 진행하던 작업을 취소하지 않는다
 */
export function strandedAfterOrders(store: ConductorStore): StrandedOrder[] {
  const out: StrandedOrder[] = [];
  for (const order of store.queuedOrders()) {
    if (!awaitsAfter(order)) continue;
    const stranded = strandedAfterReason(store, order.after);
    if (stranded) out.push({ order, ...stranded });
  }
  return out;
}

/** 앞 주문 목록으로 본 취소 이유와 안내. 아직 기다릴 수 있으면 undefined다. tick은 취소를 다 마친 뒤 이걸 다시 불러 안내를 정한다 */
export function strandedAfterReason(
  store: ConductorStore,
  after: readonly string[],
): Omit<StrandedOrder, 'order'> | undefined {
  const parked: string[] = [];
  const pending: string[] = [];
  for (const id of after) {
    const prev = store.order(id);
    if (!prev) return { reason: `앞 주문(${id})이 저장소에 없어서`, prevId: id };
    if (afterSatisfied(prev)) continue;
    if (!TERMINAL_ORDER_STATUSES.has(prev.status)) pending.push(id);
    else if (prev.status === 'parked') parked.push(id);
    else return { reason: `앞 주문(${id})이 머지 없이 ${prev.status}로 끝나서`, prevId: id };
  }
  const first = parked[0];
  if (first === undefined) return undefined;
  const reason = `앞 주문(${first})이 머지 없이 parked로 끝나서`;
  return parked.length === 1
    ? { reason, prevId: first, hint: parkedRequeueHint(first, { remaining: pending }) }
    : { reason, prevId: first };
}

/** 쪼갠 부모 id별 계획 자식. 부모를 만날 때마다 주문 전체를 다시 훑지 않게 한 번에 묶는다 */
export function planChildrenByParent(orders: readonly Order[]): Map<string, Order[]> {
  const out = new Map<string, Order[]>();
  for (const o of orders) {
    if (!o.planUnit || !o.parentOrderId) continue;
    const list = out.get(o.parentOrderId);
    if (list) list.push(o);
    else out.set(o.parentOrderId, [o]);
  }
  return out;
}

/** 유형별로 도는 워커 수. 옛 워커는 주문의 스킬 체인으로 유형을 고른다 */
export function activeByClass(store: ConductorStore): Record<WorkClass, number> {
  const counts = mapClasses(() => 0);
  for (const w of store.activeWorkers()) counts[workerWorkClass(w, store.order(w.orderId))]++;
  return counts;
}

export function planSlots(store: ConductorStore, limits: Readonly<WorkerLimits>): SlotPlan {
  const counts = activeByClass(store);
  const byClass = mapClasses<ClassSlot>((c) => ({
    limit: limits[c],
    active: counts[c],
    free: Math.max(0, limits[c] - counts[c]),
  }));
  const left = mapClasses((c) => byClass[c].free);
  const toStart: Order[] = [];
  const waiting: Order[] = [];
  const childrenOf = planChildrenByParent(store.orders());
  for (const order of store.queuedOrders()) {
    if (waitsForOrders(store, order, childrenOf)) continue;
    const c = orderWorkClass(order);
    if (left[c] > 0) {
      left[c]--;
      toStart.push(order);
    } else waiting.push(order);
  }
  const active = WORK_CLASSES.reduce((sum, c) => sum + counts[c], 0);
  return {
    limit: totalLimit(limits),
    active,
    free: WORK_CLASSES.reduce((sum, c) => sum + byClass[c].free, 0),
    byClass,
    toStart,
    waiting,
  };
}
