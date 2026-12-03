import { afterEach, describe, expect, it } from 'vitest';
import {
  planChildrenByParent,
  planSlots,
  strandedPlanOrders,
  waitsForPlan,
} from '#conductor/conductor/scheduler.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import type { Order } from '#conductor/conductor/types.js';
import {
  classifyWork,
  DEFAULT_WORKER_LIMITS,
  orderWorkClass,
  totalLimit,
  workerWorkClass,
  type WorkClass,
} from '#conductor/conductor/work-class.js';
import { cleanupStateDirs, order, tempStateDir, worker } from './fixtures.js';

afterEach(cleanupStateDirs);

const at = (i: number) => `2026-11-01T00:00:${String(i).padStart(2, '0')}.000Z`;
const limits = (work: number, review = 5, lookup = 5) => ({ lookup, review, work });

function seed(n: number, over: Partial<Order> = {}, prefix = 'ord') {
  const s = ConductorStore.open(tempStateDir());
  add(s, n, over, prefix);
  return s;
}

function add(s: ConductorStore, n: number, over: Partial<Order> = {}, prefix = 'ord', from = 0) {
  for (let i = 0; i < n; i++)
    s.addOrder(order({ id: `${prefix}-${i}`, createdAt: at(from + i), ...over }));
}

describe('planSlots', () => {
  it('상한만큼만 꺼내고 나머지는 들어온 순서대로 큐에 남긴다', () => {
    const s = seed(12);
    const plan = planSlots(s, limits(10));
    expect(plan.toStart.map((o) => o.id)).toEqual(Array.from({ length: 10 }, (_, i) => `ord-${i}`));
    expect(plan.waiting.map((o) => o.id)).toEqual(['ord-10', 'ord-11']);
  });

  it('도는 워커가 슬롯을 차지하고 끝나면 자리가 난다', () => {
    const s = seed(3);
    s.updateOrder('ord-0', { status: 'running', workerId: 'wrk-a' });
    s.startWorker(worker('ord-0', { id: 'wrk-a' }));
    expect(planSlots(s, limits(2)).toStart.map((o) => o.id)).toEqual(['ord-1']);
    s.updateWorker('wrk-a', { status: 'finished' });
    expect(planSlots(s, limits(2)).toStart.map((o) => o.id)).toEqual(['ord-1', 'ord-2']);
  });

  it('상한을 줄이면 새로 띄우지 않고 도는 워커는 그대로 둔다', () => {
    const s = seed(4);
    for (const i of [0, 1, 2]) {
      s.updateOrder(`ord-${i}`, { status: 'running' });
      s.startWorker(worker(`ord-${i}`, { id: `wrk-${i}` }));
    }
    const plan = planSlots(s, limits(2));
    expect(plan.byClass.work.free).toBe(0);
    expect(plan.toStart).toEqual([]);
    expect(s.activeWorkers()).toHaveLength(3);
  });

  it('기본 한도의 합 20이 전체 한도다', () => {
    expect(totalLimit(DEFAULT_WORKER_LIMITS)).toBe(20);
    const s = seed(0);
    const plan = planSlots(s, DEFAULT_WORKER_LIMITS);
    expect(plan.limit).toBe(20);
    expect(plan.free).toBe(20);
  });

  it('사용자가 유형 한도를 바꾸면 전체 한도도 그 합으로 바뀐다', () => {
    const s = seed(0);
    expect(planSlots(s, limits(3, 1, 2)).limit).toBe(6);
  });

  it('작업 슬롯이 꽉 차도 리뷰와 조회 주문은 빈 자리에 뜬다', () => {
    const s = seed(3);
    add(s, 2, { skillChain: ['review-loop'] }, 'rev', 10);
    add(s, 1, { skillChain: ['blast-radius'] }, 'look', 20);
    s.updateOrder('ord-0', { status: 'running' });
    s.startWorker(worker('ord-0', { id: 'wrk-0', workClass: 'work' }));
    const plan = planSlots(s, limits(1, 1, 1));
    expect(plan.toStart.map((o) => o.id)).toEqual(['rev-0', 'look-0']);
    expect(plan.waiting.map((o) => o.id)).toEqual(['ord-1', 'ord-2', 'rev-1']);
    expect(plan.byClass).toEqual({
      lookup: { limit: 1, active: 0, free: 1 },
      review: { limit: 1, active: 0, free: 1 },
      work: { limit: 1, active: 1, free: 0 },
    });
  });

  it('유형 칸이 없는 옛 주문과 워커는 스킬 체인으로 슬롯을 고른다', () => {
    const s = seed(1, { skillChain: ['review'] }, 'old');
    add(s, 1, { skillChain: ['review'] }, 'new', 5);
    s.updateOrder('old-0', { status: 'running' });
    s.startWorker(worker('old-0', { id: 'wrk-old' }));
    const plan = planSlots(s, limits(10, 1));
    expect(plan.byClass.review.active).toBe(1);
    expect(plan.toStart).toEqual([]);
    expect(plan.waiting.map((o) => o.id)).toEqual(['new-0']);
  });

  it('유형 한도가 0이면 그 유형 주문은 띄우지 않고 큐에 남긴다', () => {
    const s = seed(2);
    add(s, 1, { skillChain: ['review-loop'] }, 'rev', 10);
    const plan = planSlots(s, limits(0, 1));
    expect(plan.toStart.map((o) => o.id)).toEqual(['rev-0']);
    expect(plan.waiting.map((o) => o.id)).toEqual(['ord-0', 'ord-1']);
    expect(plan.byClass.work).toEqual({ limit: 0, active: 0, free: 0 });
  });

  it('계획 순서를 기다리는 주문은 띄우지도 대기열에 세우지도 않고 일반 주문 순서는 그대로 둔다', () => {
    const s = ConductorStore.open(tempStateDir());
    const branch = 'feat/plan-x';
    const unit = (index: number, dependsOn: string[]) => ({
      index,
      taskIds: [`t${index}`],
      sharedBranch: branch,
      dependsOn,
      retries: 0,
    });
    s.addOrder(
      order({
        id: 'ord-p',
        createdAt: at(0),
        planSplit: { unit: 'layer-task', sharedBranch: branch, children: 2 },
      }),
    );
    s.addOrder(
      order({ id: 'ord-c0', createdAt: at(1), parentOrderId: 'ord-p', planUnit: unit(0, []) }),
    );
    s.addOrder(
      order({
        id: 'ord-c1',
        createdAt: at(2),
        parentOrderId: 'ord-p',
        planUnit: unit(1, ['ord-c0']),
      }),
    );
    add(s, 2, {}, 'ord-n', 3);
    const plan = planSlots(s, limits(2));
    expect(plan.toStart.map((o) => o.id)).toEqual(['ord-c0', 'ord-n-0']);
    expect(plan.waiting.map((o) => o.id)).toEqual(['ord-n-1']);

    s.updateOrder('ord-c0', { status: 'done' });
    expect(waitsForPlan(s, s.order('ord-c1')!)).toBe(false);
    expect(waitsForPlan(s, s.order('ord-p')!)).toBe(true);
    s.updateOrder('ord-c1', { status: 'done' });
    expect(waitsForPlan(s, s.order('ord-p')!)).toBe(false);
    // 실패하거나 취소된 자식은 done이 아니라 뒤를 풀지 않는다
    s.updateOrder('ord-c0', { status: 'failed' });
    expect(waitsForPlan(s, s.order('ord-c1')!)).toBe(true);
  });

  it('기다리던 자식이나 부모가 done 없이 끝난 queued 계획 주문만 영영 못 뜨는 주문으로 고른다', () => {
    const s = ConductorStore.open(tempStateDir());
    const branch = 'feat/plan-x';
    const unit = (index: number, dependsOn: string[]) => ({
      index,
      taskIds: [`t${index}`],
      sharedBranch: branch,
      dependsOn,
      retries: 0,
    });
    s.addOrder(
      order({ id: 'ord-p', planSplit: { unit: 'layer-task', sharedBranch: branch, children: 2 } }),
    );
    s.addOrder(order({ id: 'ord-c0', parentOrderId: 'ord-p', planUnit: unit(0, []) }));
    s.addOrder(order({ id: 'ord-c1', parentOrderId: 'ord-p', planUnit: unit(1, ['ord-c0']) }));
    const ids = () => strandedPlanOrders(s).map((x) => x.order.id);
    // 앞 자식이 아직 돌거나 기다리면 정상 대기다
    expect(ids()).toEqual([]);
    s.updateOrder('ord-c0', { status: 'running' });
    expect(ids()).toEqual([]);

    s.updateOrder('ord-c0', { status: 'cancelled' });
    const stranded = strandedPlanOrders(s);
    expect(stranded.map((x) => x.order.id)).toEqual(['ord-p', 'ord-c1']);
    expect(stranded[0]!.reason).toContain('ord-c0');

    // 부모가 끝나면 앞 자식과 상관없이 고른다
    s.updateOrder('ord-c0', { status: 'done' });
    s.updateOrder('ord-p', { status: 'cancelled' });
    expect(strandedPlanOrders(s).map((x) => [x.order.id, x.reason])).toEqual([
      ['ord-c1', '계획 부모 주문(ord-p)이 cancelled로 끝나서'],
    ]);
  });

  it('계획 자식은 한 번 훑어 부모별로 묶고 다른 주문은 넣지 않는다', () => {
    const s = ConductorStore.open(tempStateDir());
    const unit = { taskIds: ['t'], sharedBranch: 'feat/plan-x', dependsOn: [], retries: 0 };
    s.addOrder(order({ id: 'ord-a1', parentOrderId: 'ord-a', planUnit: { ...unit, index: 0 } }));
    s.addOrder(order({ id: 'ord-spawn', parentOrderId: 'ord-a' }));
    s.addOrder(order({ id: 'ord-b1', parentOrderId: 'ord-b', planUnit: { ...unit, index: 0 } }));
    s.addOrder(order({ id: 'ord-a2', parentOrderId: 'ord-a', planUnit: { ...unit, index: 1 } }));
    const byParent = planChildrenByParent(s.orders());
    expect([...byParent.keys()].sort()).toEqual(['ord-a', 'ord-b']);
    expect(byParent.get('ord-a')!.map((o) => o.id)).toEqual(['ord-a1', 'ord-a2']);
  });

  it('계획 칸이 없는 주문은 기다리지 않는다', () => {
    const s = seed(1);
    expect(waitsForPlan(s, s.order('ord-0')!)).toBe(false);
    expect(planSlots(s, limits(1)).toStart.map((o) => o.id)).toEqual(['ord-0']);
  });

  it('워커가 띄울 때 남긴 유형이 주문 칸보다 먼저다', () => {
    const s = seed(1, { workClass: 'review' });
    s.updateOrder('ord-0', { status: 'running' });
    s.startWorker(worker('ord-0', { id: 'wrk-0', workClass: 'work' }));
    expect(planSlots(s, limits(10)).byClass.work.active).toBe(1);
  });
});

describe('classifyWork', () => {
  it('조회 스킬만 있으면 조회다', () => {
    expect(classifyWork(['blast-radius'])).toBe('lookup');
    expect(classifyWork(['diff-radius', 'explain'])).toBe('lookup');
  });

  it('리뷰와 재리뷰는 리뷰다. 조회가 섞여도 리뷰다', () => {
    expect(classifyWork(['review'])).toBe('review');
    expect(classifyWork(['review-loop'])).toBe('review');
    expect(classifyWork(['blast-radius', 'review'])).toBe('review');
  });

  it('구현 체인은 안에 리뷰 단계가 있어도 작업이다', () => {
    expect(classifyWork(['solve', 'ship'])).toBe('work');
    expect(classifyWork(['execute', 'review'])).toBe('work');
    expect(classifyWork(['review-reply'])).toBe('work');
  });

  it('모르는 스킬과 레포 스킬, 빈 체인은 작업이다', () => {
    expect(classifyWork([])).toBe('work');
    expect(classifyWork(['repo:deploy'])).toBe('work');
    expect(classifyWork(['something-new'])).toBe('work');
  });

  it('주문에 남긴 유형이 스킬 체인보다 먼저다', () => {
    expect(orderWorkClass({ workClass: 'lookup', skillChain: ['solve'] })).toBe('lookup');
    expect(orderWorkClass({ skillChain: ['review'] })).toBe('review');
  });

  it('저장소에 남은 유형이 목록 밖이면 스킬 체인으로 다시 고른다', () => {
    const odd = 'huge' as unknown as WorkClass;
    expect(orderWorkClass({ workClass: odd, skillChain: ['review'] })).toBe('review');
    expect(workerWorkClass({ workClass: odd }, { skillChain: ['solve'] })).toBe('work');
    const s = seed(1, { workClass: odd, skillChain: ['review'] });
    add(s, 1, { skillChain: ['review'] }, 'next', 5);
    s.updateOrder('ord-0', { status: 'running' });
    s.startWorker(worker('ord-0', { id: 'wrk-0', workClass: odd }));
    const plan = planSlots(s, limits(10, 1));
    expect(plan.byClass.review.active).toBe(1);
    expect(plan.toStart).toEqual([]);
  });
});
