import { requestedDeployment } from './deployment-evidence.js';
import type { ConductorStore } from './store.js';
import type { Gate, OrderStatus } from './types.js';

/**
 * 주문이 끝날 때 열린 게이트를 나눈다.
 *
 * 머지 게이트는 PR이 이미 머지됐으면 물을 거리가 없어 닫는다. 파일 중첩 게이트는 두 주문을 같이 돌릴지 묻는
 * 자리라 한쪽이 끝나면 닫는다. 둘 다 사람이 답한 게 아니라서 결정은 superseded로 남긴다.
 * 슬랙 게시 게이트는 주문 상태와 무관하게 컨덕터가 승인 뒤 게시하므로 건드리지 않는다. 태그 배포 요청 게이트도
 * 끝난 승인 주문에 남아 `--completed-deploy` 승인과 배포 증빙 대조를 기다리는 자리라 건드리지 않는다.
 * 나머지(no-procedure, interview, review-manual-switch, 머지 전의 머지 게이트)는 사람 답이 있어야 하는
 * 일이라 닫지 않고 blocking으로 돌려준다. 부른 쪽이 주문을 escalated로 올린다.
 */
export function splitOrderEndGates(
  store: ConductorStore,
  orderId: string,
  merged: boolean,
): { moot: Gate[]; blocking: Gate[] } {
  const moot: Gate[] = [];
  const blocking: Gate[] = [];
  for (const g of store.openGates(orderId)) {
    if (g.type === 'slack-post' || requestedDeployment(g)) continue;
    if (g.type === 'file-overlap' || (g.type === 'merge' && merged)) moot.push(g);
    else blocking.push(g);
  }
  return { moot, blocking };
}

/** 사람 답 없이 게이트를 닫는다. answer에 왜 닫았는지 적어 사람이 승인하지 않았다는 걸 남긴다 */
export function supersedeGates(store: ConductorStore, gates: Gate[], answer: string): void {
  for (const g of gates) {
    store.append({
      type: 'gate-resolved',
      at: store.timestamp(),
      gateId: g.id,
      decision: 'superseded',
      answer,
    });
  }
}

/** 열린 게이트를 두면 안 되는 끝 상태. escalated와 human-owned는 사람이 쥐고 있어 뺀다 */
const DEAD_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set(['failed', 'cancelled', 'parked']);

export interface OrderEndGateSweep {
  superseded: string[];
  /** 사람 답이 남아 escalated로 올린 주문의 게이트 */
  escalated: string[];
  warnings: string[];
}

/**
 * 끝난 주문에 남은 열린 게이트를 정리한다. tick이 결과 반영 뒤 정산 앞에 부른다.
 *
 * 끝남 보고와 PR 감시는 이제 주문을 끝내며 게이트를 같이 정리한다. 다만 고치기 전에 쌓인 게이트와 다른 경로로
 * 끝난 주문이 남을 수 있어 매 tick 한 번 훑는다. failed, cancelled, parked 주문의 게이트는 물을 거리가
 * 없어 다 닫는다. merged, done 주문은 splitOrderEndGates대로 나눠 사람 답이 필요한 게이트가 남으면
 * 주문을 escalated로 올린다. 승인 없이 끝난 주문이 끝난 것처럼 보이면 안 되기 때문이다.
 */
export function sweepOrderEndGates(store: ConductorStore): OrderEndGateSweep {
  const out: OrderEndGateSweep = { superseded: [], escalated: [], warnings: [] };
  const orderIds = new Set(
    store
      .openGates()
      .map((g) => g.orderId)
      .filter((id): id is string => id !== undefined),
  );
  for (const orderId of orderIds) {
    const order = store.order(orderId);
    if (!order) continue;
    if (DEAD_ORDER_STATUSES.has(order.status)) {
      const gates = store.openGates(orderId).filter((g) => g.type !== 'slack-post');
      supersedeGates(store, gates, `주문이 ${order.status}로 끝나 사람 답 없이 닫았어요`);
      out.superseded.push(...gates.map((g) => g.id));
      continue;
    }
    if (order.status !== 'merged' && order.status !== 'done') continue;
    const merged = order.mergedAt !== undefined;
    const { moot, blocking } = splitOrderEndGates(store, orderId, merged);
    supersedeGates(
      store,
      moot,
      merged
        ? '주문의 PR이 이미 머지돼 사람 승인 없이 닫았어요'
        : '주문이 끝나 사람 답 없이 닫았어요',
    );
    out.superseded.push(...moot.map((g) => g.id));
    if (blocking.length === 0) continue;
    store.updateOrder(orderId, { status: 'escalated' });
    out.escalated.push(...blocking.map((g) => g.id));
    out.warnings.push(
      `${orderId}: ${order.status} 주문에 열린 게이트(${blocking.map((g) => g.id).join(', ')})가 있어 escalated로 올렸어요`,
    );
  }
  return out;
}
