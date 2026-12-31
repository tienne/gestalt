import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtomicTask } from '#core/core/types.js';
import { validateDAG } from '#engine/execute/dag-validator.js';
import { computeParallelGroups } from '#engine/execute/parallel-groups.js';
import { intakeOrder } from '#conductor/conductor/intake.js';
import { intakePreparedPlan } from '#conductor/conductor/plan-intake.js';
import { sharedBranchName } from '#conductor/conductor/types.js';
import { preparedPlanSourceRef, type PreparedPlan } from '#conductor/conductor/prepared-plan.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { cleanupStateDirs, tempStateDir } from './fixtures.js';

/** 계획 id마다 접수한 저장소를 GESTALT_HOME 아래에 남기므로 저장소를 새로 열 때마다 홈도 바꾼다 */
function freshHome(): void {
  vi.stubEnv('GESTALT_HOME', resolve(tempStateDir()));
}

beforeEach(() => freshHome());
afterEach(() => {
  vi.unstubAllEnvs();
  cleanupStateDirs();
});

const config = { defaultScope: 'merge-through' as const };
const PLAN_ID = '0123abcd-1111-2222-3333-444444444444';

function prepared(deps: Record<string, string[]>, bugfix?: boolean): PreparedPlan {
  const atomicTasks: AtomicTask[] = Object.entries(deps).map(([taskId, dependsOn]) => ({
    taskId,
    title: taskId,
    description: taskId,
    sourceAC: [0],
    isImplicit: false,
    estimatedComplexity: 'low',
    dependsOn,
  }));
  const dag = validateDAG(atomicTasks, [
    {
      groupId: 'g',
      name: 'g',
      domain: 'd',
      taskIds: atomicTasks.map((t) => t.taskId),
      reasoning: '',
    },
  ]);
  // 접수는 레포와 계획 id, 태스크 모양, 버그 수정 표시만 읽는다
  return {
    repo: 'acme/app',
    spec: bugfix === undefined ? {} : { bugfix },
    plan: {
      planId: PLAN_ID,
      atomicTasks,
      parallelGroups: computeParallelGroups(atomicTasks, dag.topologicalOrder),
    },
  } as unknown as PreparedPlan;
}

function input(p: PreparedPlan) {
  return {
    source: 'spoken' as const,
    repo: 'acme/app',
    title: '계획 실행',
    description: '확정된 Spec과 계획으로 구현한다.',
    preparedPlan: p,
  };
}

describe('intakePreparedPlan', () => {
  it('쪼갤 이득이 없으면 지금 단일 주문 접수와 같은 주문 하나만 만든다', () => {
    const store = ConductorStore.open(tempStateDir());
    const p = prepared({ a: [], b: ['a'] });
    const out = intakePreparedPlan(store, input(p), config, { trusted: true });
    expect(out.decision.unit).toBe('single');
    expect(out.children).toEqual([]);
    expect(store.orders()).toHaveLength(1);

    freshHome();
    const plain = ConductorStore.open(tempStateDir());
    const before = intakeOrder(plain, input(p), config, { trusted: true });
    const strip = (o: object) => {
      const {
        id: _id,
        createdAt: _createdAt,
        updatedAt: _updatedAt,
        ...rest
      } = o as Record<string, unknown>;
      return rest;
    };
    expect('order' in out.parent && strip(out.parent.order)).toEqual(
      'order' in before && strip(before.order),
    );
  });

  it.each([
    ['층', { repro: [], fixA: ['repro'], fixB: ['repro'] }, 'layer-task'],
    ['줄기', { repro: [], fix: ['repro'], docs: [] }, 'stream'],
  ])('%s로 쪼개질 계획도 버그 수정 스펙이면 주문 하나로 받는다', (_shape, deps, unit) => {
    for (const unmarked of [undefined, false]) {
      freshHome();
      const store = ConductorStore.open(tempStateDir());
      const out = intakePreparedPlan(store, input(prepared(deps, unmarked)), config, {
        trusted: true,
      });
      expect(out.decision.unit).toBe(unit);
      expect(out.children.length).toBeGreaterThan(1);
    }

    freshHome();
    const store = ConductorStore.open(tempStateDir());
    const out = intakePreparedPlan(store, input(prepared(deps, true)), config, { trusted: true });
    expect(out).toMatchObject({ decision: { unit: 'single' }, children: [], missing: [] });
    if (!('order' in out.parent)) throw new Error('주문이 없어요');
    expect(store.orders()).toEqual([out.parent.order]);
    expect(out.parent.order).not.toHaveProperty('planSplit');
    expect(out.parent.order.preparedPlan?.spec.bugfix).toBe(true);
  });

  it('줄기 단위로 쪼개면 부모 하나와 단위마다 자식 하나를 만들고 게이트는 안 연다', () => {
    const store = ConductorStore.open(tempStateDir());
    const out = intakePreparedPlan(store, input(prepared({ a: [], b: ['a'], c: [] })), config, {
      trusted: true,
    });
    expect(out.decision.unit).toBe('stream');
    if (!('order' in out.parent)) throw new Error('부모가 없어요');
    const parent = out.parent.order;
    const branch = sharedBranchName(PLAN_ID);
    expect(branch).toBe('feat/plan-0123abcd');
    expect(parent).toMatchObject({
      sourceRef: preparedPlanSourceRef(PLAN_ID),
      scope: 'approval',
      skillChain: ['ship'],
      planSplit: { unit: 'stream', sharedBranch: branch, children: 2 },
    });
    expect(parent.preparedPlan?.plan.planId).toBe(PLAN_ID);
    expect(out.children.map((c) => c.planUnit)).toEqual([
      { index: 0, taskIds: ['a', 'b'], sharedBranch: branch, dependsOn: [], retries: 0 },
      { index: 1, taskIds: ['c'], sharedBranch: branch, dependsOn: [], retries: 0 },
    ]);
    for (const [i, c] of out.children.entries()) {
      expect(c).toMatchObject({
        parentOrderId: parent.id,
        sourceRef: `plan-unit:${PLAN_ID}:${i}`,
        skillChain: ['execute'],
        scope: 'approval',
        workClass: 'work',
        workerKind: 'orca-worktree',
        status: 'queued',
      });
      expect(c.preparedPlan).toBeUndefined();
      expect(c.title).toBe(`계획 실행 (단위 ${i + 1}/2)`);
    }
    expect(store.openGates()).toEqual([]);
  });

  it('층 안 태스크 단위의 의존을 자식 주문 id로 바꿔 싣는다', () => {
    const store = ConductorStore.open(tempStateDir());
    const out = intakePreparedPlan(
      store,
      input(prepared({ a: [], b: ['a'], c: ['a'], d: ['b', 'c'] })),
      config,
      { trusted: true },
    );
    expect(out.decision.unit).toBe('layer-task');
    const [a, b, c, d] = out.children;
    expect(b!.planUnit!.dependsOn).toEqual([a!.id]);
    expect(c!.planUnit!.dependsOn).toEqual([a!.id]);
    expect(d!.planUnit!.dependsOn).toEqual([b!.id, c!.id]);
  });

  it('같은 계획을 다시 넣으면 주문을 더 만들지 않고 끊겨 빠진 자식만 채운다', () => {
    const store = ConductorStore.open(tempStateDir());
    const p = prepared({ a: [], b: [], c: [] });
    const first = intakePreparedPlan(store, input(p), config, { trusted: true });
    expect(store.orders()).toHaveLength(4);
    const again = intakePreparedPlan(store, input(p), config, { trusted: true });
    expect(store.orders()).toHaveLength(4);
    expect(again.children.map((c) => c.id)).toEqual(first.children.map((c) => c.id));

    // 부모만 만들고 끊긴 저장소
    freshHome();
    const cut = ConductorStore.open(tempStateDir());
    intakeOrder(
      cut,
      {
        ...input(p),
        planSplit: { unit: 'stream', sharedBranch: sharedBranchName(PLAN_ID), children: 3 },
      },
      config,
      { trusted: true },
    );
    const filled = intakePreparedPlan(cut, input(p), config, { trusted: true });
    expect(filled.children).toHaveLength(3);
    expect(cut.orders()).toHaveLength(4);
  });

  it('사람이 지운 자식은 다시 넣어도 채우지 않고 빠진 단위 번호를 missing에 싣는다', () => {
    const store = ConductorStore.open(tempStateDir());
    const first = intakePreparedPlan(store, input(prepared({ a: [], b: [], c: [] })), config, {
      trusted: true,
    });
    expect(first.missing).toEqual([]);
    // 계획 자식은 부모가 끝나야 지울 수 있다
    const removed = first.children[1]!.id;
    store.updateOrder(removed, { status: 'cancelled' });
    if ('order' in first.parent) store.updateOrder(first.parent.order.id, { status: 'cancelled' });
    store.removeOrder(removed);

    const again = intakePreparedPlan(store, input(prepared({ a: [], b: [], c: [] })), config, {
      trusted: true,
    });
    expect(again.missing).toEqual([1]);
    expect(store.orders()).toHaveLength(3);
  });

  it('이미 단일 주문으로 받은 계획은 도중에 쪼개지 않는다', () => {
    const store = ConductorStore.open(tempStateDir());
    const p = prepared({ a: [], b: [] });
    intakeOrder(store, input(p), config, { trusted: true });
    const out = intakePreparedPlan(store, input(p), config, { trusted: true });
    expect(out.children).toEqual([]);
    expect(store.orders()).toHaveLength(1);
  });
});

describe('intakeOrder의 계획 칸 검사', () => {
  it('계획 단위 칸과 plan-unit 출처는 컨덕터 세션이 부모와 함께 넣을 때만 받는다', () => {
    const store = ConductorStore.open(tempStateDir());
    const unit = {
      index: 0,
      taskIds: ['a'],
      sharedBranch: 'feat/plan-x',
      dependsOn: [],
      retries: 0,
    };
    const base = { source: 'spoken' as const, repo: 'acme/app', title: '단위' };
    expect(() =>
      intakeOrder(store, { ...base, sourceRef: 'plan-unit:x:0', planUnit: unit }, config, {
        trusted: true,
      }),
    ).toThrow('계획 단위 주문');
    expect(() =>
      intakeOrder(store, { ...base, sourceRef: 'plan-unit:x:0', parentOrderId: 'ord-p' }, config, {
        trusted: true,
      }),
    ).toThrow('`plan-unit:` 출처는');
    expect(() =>
      intakeOrder(
        store,
        {
          ...base,
          source: 'external-queue',
          sourceRef: 'plan-unit:x:0',
          parentOrderId: 'ord-p',
          planUnit: unit,
        },
        config,
      ),
    ).toThrow('계획 단위 주문');
    expect(() =>
      intakeOrder(
        store,
        { ...base, planSplit: { unit: 'stream', sharedBranch: 'feat/plan-x', children: 2 } },
        config,
        { trusted: true },
      ),
    ).toThrow('준비된 계획');
  });
});
