import type { GestaltConfig } from '#core/core/config.js';
import type { ConductorStore } from './store.js';
import type { Order } from './types.js';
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
  /** 자기 유형에 자리가 없어 큐에 남는 주문 */
  waiting: Order[];
  /** 계획 순서를 기다리느라 큐에 남는 주문. 자리를 차지하지 않는다 */
  blocked: Order[];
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
  const blocked: Order[] = [];
  const childrenOf = planChildrenByParent(store.orders());
  for (const order of store.queuedOrders()) {
    if (waitsForPlan(store, order, childrenOf)) {
      blocked.push(order);
      continue;
    }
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
    blocked,
  };
}
