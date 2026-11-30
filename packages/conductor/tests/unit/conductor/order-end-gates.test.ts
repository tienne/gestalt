import { afterEach, describe, expect, it } from 'vitest';
import { openOrReuse } from '#conductor/conductor/gates.js';
import { sweepOrderEndGates } from '#conductor/conductor/order-end-gates.js';
import type { ConductorStore } from '#conductor/conductor/store.js';
import type { GateType, Order } from '#conductor/conductor/types.js';
import { cleanupStateDirs, clockedStore, order } from './fixtures.js';

afterEach(cleanupStateDirs);

const TAG_REASON =
  'ship ⓐⓑⓒ 단계로 확인되지 않은 단순 승인이라 사람에게 올려요: acme/app의 커밋 ' +
  'a'.repeat(40) +
  '에 app-stage-v1 태그를 붙여 origin에 push하면 app-stage 배포가 시작됩니다.';

/** 게이트를 먼저 열고 주문을 끝 상태로 옮긴다. 고치기 전 저장소에 남은 모양 그대로다 */
function endedWithGate(
  store: ConductorStore,
  over: Partial<Order>,
  type: GateType,
  reason = '사람 확인이 필요해요',
) {
  store.addOrder(order({ status: 'running', ...over }));
  const { gate } = openOrReuse(store, { orderId: over.id!, type, reason });
  store.updateOrder(over.id!, {
    status: over.status!,
    ...(over.mergedAt ? { mergedAt: over.mergedAt } : {}),
  });
  return gate;
}

describe('끝난 주문의 열린 게이트 정리', () => {
  it('머지된 주문의 머지 게이트는 사람 승인 없이 닫았다고 남기고 주문은 그대로 둔다', () => {
    const { store } = clockedStore();
    const gate = endedWithGate(
      store,
      { id: 'ord-1', status: 'done', mergedAt: '2026-11-01T00:05:00Z' },
      'merge',
    );

    const r = sweepOrderEndGates(store);

    expect(r).toEqual({ superseded: [gate.id], escalated: [], warnings: [] });
    expect(store.snapshot.gates[gate.id]).toMatchObject({
      status: 'resolved',
      decision: 'superseded',
      answer: expect.stringContaining('사람 승인 없이'),
    });
    expect(store.order('ord-1')!.status).toBe('done');
  });

  it('머지 없이 done이 된 주문에 사람 답이 남으면 게이트는 두고 주문을 escalated로 올린다', () => {
    const { store } = clockedStore();
    const merge = endedWithGate(store, { id: 'ord-1', status: 'done' }, 'merge');
    const ask = endedWithGate(store, { id: 'ord-2', status: 'done' }, 'no-procedure');

    const r = sweepOrderEndGates(store);

    expect(r.superseded).toEqual([]);
    expect(r.escalated).toEqual([merge.id, ask.id]);
    expect(r.warnings).toEqual([
      expect.stringContaining('ord-1'),
      expect.stringContaining('ord-2'),
    ]);
    expect(store.openGates().map((g) => g.id)).toEqual([merge.id, ask.id]);
    expect(store.order('ord-1')!.status).toBe('escalated');
    expect(store.order('ord-2')!.status).toBe('escalated');
  });

  it('merged 주문에 사람 답이 남으면 정산 전에 escalated로 올린다', () => {
    const { store } = clockedStore();
    const ask = endedWithGate(
      store,
      { id: 'ord-1', status: 'merged', mergedAt: '2026-11-01T00:05:00Z' },
      'interview',
    );

    expect(sweepOrderEndGates(store).escalated).toEqual([ask.id]);
    expect(store.order('ord-1')).toMatchObject({
      status: 'escalated',
      mergedAt: '2026-11-01T00:05:00Z',
    });
  });

  it.each<Order['status']>(['failed', 'cancelled', 'parked'])(
    '%s 주문의 게이트는 물을 거리가 없어 다 닫는다',
    (status) => {
      const { store } = clockedStore();
      const gate = endedWithGate(store, { id: 'ord-1', status }, 'no-procedure');

      expect(sweepOrderEndGates(store).superseded).toEqual([gate.id]);
      expect(store.snapshot.gates[gate.id]).toMatchObject({
        decision: 'superseded',
        answer: expect.stringContaining(status),
      });
      expect(store.order('ord-1')!.status).toBe(status);
    },
  );

  it('슬랙 게시 게이트와 끝난 승인 주문의 태그 배포 게이트는 건드리지 않는다', () => {
    const { store } = clockedStore();
    const slack = endedWithGate(store, { id: 'ord-1', status: 'done' }, 'slack-post');
    const deploy = endedWithGate(
      store,
      { id: 'ord-2', status: 'done', scope: 'approval' },
      'no-procedure',
      TAG_REASON,
    );

    expect(sweepOrderEndGates(store)).toEqual({ superseded: [], escalated: [], warnings: [] });
    expect(store.openGates().map((g) => g.id)).toEqual([slack.id, deploy.id]);
    expect(store.order('ord-1')!.status).toBe('done');
    expect(store.order('ord-2')!.status).toBe('done');
  });

  it('진행 중이거나 사람이 쥔 주문의 게이트는 그대로 둔다', () => {
    const { store } = clockedStore();
    store.addOrder(order({ id: 'ord-1', status: 'running' }));
    openOrReuse(store, { orderId: 'ord-1', type: 'merge', reason: '머지 승인' });
    endedWithGate(store, { id: 'ord-2', status: 'escalated' }, 'no-procedure');

    expect(sweepOrderEndGates(store)).toEqual({ superseded: [], escalated: [], warnings: [] });
    expect(store.openGates()).toHaveLength(2);
    expect(store.order('ord-1')!.status).toBe('waiting-gate');
  });
});
