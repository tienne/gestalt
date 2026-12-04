import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtomicTask } from '#core/core/types.js';
import { cwdSlug } from '#core/utils/claude-session/locate.js';
import { validateDAG } from '#engine/execute/dag-validator.js';
import { computeParallelGroups } from '#engine/execute/parallel-groups.js';
import { inboxDirOf, tick, writeReport, type EngineDeps } from '#conductor/conductor/engine.js';
import { resolveGate } from '#conductor/conductor/gates.js';
import { cancelOrder } from '#conductor/conductor/ownership.js';
import { intakeOrder } from '#conductor/conductor/intake.js';
import type { Launcher, LaunchSpec } from '#conductor/conductor/launcher.js';
import { intakePreparedPlan } from '#conductor/conductor/plan-intake.js';
import { planMetricsPath } from '#conductor/conductor/plan-metrics.js';
import type { PreparedPlan } from '#conductor/conductor/prepared-plan.js';
import type { ConductorConfig } from '#conductor/conductor/scheduler.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { PLAN_CHILD_FAILED, sharedBranchName, type Worker } from '#conductor/conductor/types.js';
import { cleanupStateDirs, clockedStore, noShip, tempStateDir } from './fixtures.js';

/**
 * 쪼갠 계획을 접수부터 tick으로 돌려 의존 순서대로만 띄우는지 본다.
 * 자식은 앞 단위가 done이어야, 부모는 자식이 다 만들어지고 다 done이어야 자리를 잡는다
 */

beforeEach(() => vi.stubEnv('GESTALT_HOME', resolve(tempStateDir())));
afterEach(() => {
  vi.unstubAllEnvs();
  cleanupStateDirs();
});

const PLAN_ID = 'abcd0123-1111-2222-3333-444444444444';

const config: ConductorConfig = {
  workerLimits: { lookup: 2, review: 2, work: 4 },
  pollIntervalSec: 60,
  maxResumeAttempts: 3,
  staleAfterSec: 900,
  rateLimitEscalateAfterSec: 21600,
  waitingEscalateAfterSec: 21600,
  deployWaitMaxSec: 86400,
  orcaReleaseRetryMaxSec: 7200,
  defaultScope: 'approval',
  resultMaxChars: 2000,
  accounts: {},
  repoPaths: {},
  defaultAgent: 'claude',
  repoAgents: {},
  humanOwnedPollSec: 900,
  humanOwnedParkAfterSec: 86400,
};

function prepared(deps: Record<string, string[]>): PreparedPlan {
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
  // 접수는 계획 모양만, 지시서는 Spec ID와 계획 ID만 읽는다
  return {
    repo: 'acme/app',
    sessionId: 'exec-1',
    spec: { goal: '계획 실행', metadata: { specId: 'spec-1', interviewSessionId: 'int-1' } },
    plan: {
      planId: PLAN_ID,
      atomicTasks,
      parallelGroups: computeParallelGroups(atomicTasks, dag.topologicalOrder),
    },
  } as unknown as PreparedPlan;
}

function planInput(p: PreparedPlan) {
  return {
    source: 'spoken' as const,
    repo: 'acme/app',
    title: '계획 실행',
    description: '확정된 Spec과 계획으로 구현한다.',
    preparedPlan: p,
  };
}

function setupDeps() {
  const started: LaunchSpec[] = [];
  const launcher: Launcher = {
    kind: 'git-worktree',
    start: async (spec) => {
      started.push(spec);
      return { handle: `h-${spec.worker.id}` };
    },
    send: async () => undefined,
    release: async () => undefined,
  };
  const d: EngineDeps = {
    readShip: noShip,
    config,
    launchers: { 'git-worktree': launcher },
    orcaAvailable: false,
    env: {},
    prState: { state: async () => ({ state: 'OPEN' }) },
  };
  return { d, started };
}

function setup(deps: Record<string, string[]>, extra: { issueKey?: string } = {}) {
  const { store, advance } = clockedStore();
  const { d, started } = setupDeps();
  const out = intakePreparedPlan(store, { ...planInput(prepared(deps)), ...extra }, config, {
    trusted: true,
  });
  if (!('order' in out.parent)) throw new Error('부모가 없어요');
  return { store, d, started, advance, parent: out.parent.order, children: out.children };
}

async function launchedBy(store: ConductorStore, d: EngineDeps): Promise<string[]> {
  return (await tick(store, d, { force: true })).launched.map((l) => l.orderId);
}

function finish(store: ConductorStore, d: EngineDeps, orderId: string): void {
  writeReport(
    inboxDirOf(store, d),
    {
      workerId: store.order(orderId)!.workerId!,
      status: 'done',
      summary: '공용 브랜치에 올렸어요',
      refs: [`${sharedBranchName(PLAN_ID)}@${'a'.repeat(40)}`],
    },
    config.resultMaxChars,
  );
}

function fail(store: ConductorStore, d: EngineDeps, orderId: string): void {
  writeReport(
    inboxDirOf(store, d),
    {
      workerId: store.order(orderId)!.workerId!,
      status: 'failed',
      summary: '테스트가 깨졌어요',
      refs: [],
    },
    config.resultMaxChars,
  );
}

describe('쪼갠 계획의 착수 순서', () => {
  it('층 안 태스크 단위는 앞 층 자식이 done이 된 뒤에만 다음 자식을 띄우고 부모는 마지막에 띄운다', async () => {
    const { store, d, parent, children } = setup({ a: [], b: ['a'], c: ['a'], e: ['b', 'c'] });
    const [a, b, c, e] = children.map((o) => o.id) as [string, string, string, string];

    expect(await launchedBy(store, d)).toEqual([a]);
    expect(store.order(b)!.status).toBe('queued');
    expect(store.order(parent.id)!.status).toBe('queued');

    finish(store, d, a);
    expect(await launchedBy(store, d)).toEqual([b, c]);

    // c가 아직 안 끝났으니 e는 자리가 있어도 기다린다
    finish(store, d, b);
    expect(await launchedBy(store, d)).toEqual([]);
    expect(store.order(e)!.status).toBe('queued');

    finish(store, d, c);
    expect(await launchedBy(store, d)).toEqual([e]);

    finish(store, d, e);
    expect(await launchedBy(store, d)).toEqual([parent.id]);
    expect(children.every((o) => store.order(o.id)!.status === 'done')).toBe(true);
  });

  it('줄기 단위는 자식을 함께 띄우고 부모는 자식이 다 끝날 때까지 자리를 잡지 않는다', async () => {
    const { store, d, started, parent, children } = setup({ a: [], b: ['a'], c: [] });
    const [first, second] = children.map((o) => o.id) as [string, string];

    expect(await launchedBy(store, d)).toEqual([first, second]);
    expect(started.map((s) => s.order.id)).toEqual([first, second]);

    finish(store, d, first);
    expect(await launchedBy(store, d)).toEqual([]);

    finish(store, d, second);
    expect(await launchedBy(store, d)).toEqual([parent.id]);
    expect(store.openGates()).toEqual([]);
  });

  it('막힌 계획 주문은 자리를 차지하지 않아 뒤에 들어온 일반 주문이 먼저 뜬다', async () => {
    const { store, d, children } = setup({ a: [], b: ['a'], c: ['a'] });
    const plain = intakeOrder(
      store,
      { source: 'spoken', repo: 'acme/app', title: '다른 일', skillChain: ['solve', 'ship'] },
      config,
      { trusted: true },
    );
    if (!('order' in plain)) throw new Error('주문이 없어요');
    expect(await launchedBy(store, d)).toEqual([children[0]!.id, plain.order.id]);
  });

  it('접수가 자식을 다 만들기 전에 끊겼으면 있는 자식이 다 끝나도 부모를 띄우지 않는다', async () => {
    const { store } = clockedStore();
    const { d } = setupDeps();
    const p = prepared({ a: [], b: [] });
    const sharedBranch = sharedBranchName(PLAN_ID);
    // 부모와 첫 자식만 만들고 끊긴 저장소
    const parent = intakeOrder(
      store,
      { ...planInput(p), planSplit: { unit: 'stream', sharedBranch, children: 2 } },
      config,
      { trusted: true },
    );
    if (!('order' in parent)) throw new Error('부모가 없어요');
    const child = intakeOrder(
      store,
      {
        source: 'spoken',
        sourceRef: `plan-unit:${PLAN_ID}:0`,
        repo: 'acme/app',
        title: '계획 실행 (단위 1/2)',
        skillChain: ['execute'],
        workClass: 'work',
        parentOrderId: parent.order.id,
        planUnit: { index: 0, taskIds: ['a'], sharedBranch, dependsOn: [], retries: 0 },
      },
      config,
      { trusted: true },
    );
    if (!('order' in child)) throw new Error('자식이 없어요');
    expect(await launchedBy(store, d)).toEqual([child.order.id]);
    finish(store, d, child.order.id);
    expect(await launchedBy(store, d)).toEqual([]);
    expect(store.order(parent.order.id)!.status).toBe('queued');

    // 다시 접수하면 빠진 자식을 채우고 그 자식이 끝나야 부모가 뜬다
    const filled = intakePreparedPlan(store, planInput(p), config, { trusted: true });
    const missing = filled.children.find((c) => c.planUnit!.index === 1)!;
    expect(await launchedBy(store, d)).toEqual([missing.id]);
    finish(store, d, missing.id);
    expect(await launchedBy(store, d)).toEqual([parent.order.id]);
  });
});

describe('계획 자식이 실패했을 때', () => {
  it('처음 실패하면 재실행 횟수를 올려 새 워커로 다시 띄우고 게이트는 안 연다', async () => {
    const { store, d, started, children } = setup({ a: [], b: [] });
    const [first] = children.map((o) => o.id) as [string, string];
    await launchedBy(store, d);
    const firstWorker = store.order(first)!.workerId!;

    fail(store, d, first);
    const report = await tick(store, d, { force: true });
    expect(report.escalated).toEqual([]);
    expect(report.launched.map((l) => l.orderId)).toEqual([first]);
    expect(store.order(first)!.planUnit!.retries).toBe(1);
    expect(store.order(first)!.workerId).not.toBe(firstWorker);
    expect(store.workersOf(first).map((w) => w.attempt)).toEqual([1, 2]);
    expect(started.filter((s) => s.order.id === first)).toHaveLength(2);
    expect(store.openGates()).toEqual([]);
  });

  it('다시 돌려도 실패하면 그 자식에만 게이트를 열고 승인하면 한 번 더 띄운다', async () => {
    const { store, d, parent, children } = setup({ a: [], b: [] });
    const [first, second] = children.map((o) => o.id) as [string, string];
    await launchedBy(store, d);
    fail(store, d, first);
    await launchedBy(store, d);
    fail(store, d, first);

    const report = await tick(store, d, { force: true });
    expect(report.launched).toEqual([]);
    const [gate] = store.openGates();
    expect(report.escalated).toEqual([gate!.id]);
    expect(gate).toMatchObject({
      orderId: first,
      type: 'no-procedure',
      payload: { kind: PLAN_CHILD_FAILED },
    });
    expect(store.order(first)!.status).toBe('waiting-gate');
    // 다른 자식과 부모는 그대로다
    expect(store.order(second)!.status).toBe('running');
    expect(store.order(parent.id)!.status).toBe('queued');

    resolveGate(store, gate!.id, 'approved');
    expect(store.order(first)!.status).toBe('queued');
    expect(await launchedBy(store, d)).toEqual([first]);
    expect(store.workersOf(first)).toHaveLength(3);
  });

  it('게이트를 거절하면 그 자식과 부모, 아직 안 뜬 형제를 취소하고 도는 형제는 그대로 둔다', async () => {
    const { store, d, parent, children } = setup({ a: [], b: [], c: ['a'] });
    const ids = children.map((o) => o.id);
    // 줄기 단위: [a, c]와 [b]
    const [first, second] = ids as [string, string];
    await launchedBy(store, d);
    fail(store, d, first);
    await launchedBy(store, d);
    fail(store, d, first);
    await tick(store, d, { force: true });
    const [gate] = store.openGates();

    resolveGate(store, gate!.id, 'rejected');
    expect(store.order(first)!.status).toBe('cancelled');
    expect(store.order(parent.id)!.status).toBe('cancelled');
    expect(store.order(parent.id)!.cancelReason).toBe(
      `계획 자식 주문(${first})의 실패 게이트를 거절해서 같이 취소`,
    );
    expect(store.order(second)!.status).toBe('running');
    expect(await launchedBy(store, d)).toEqual([]);
  });

  it.each([0, 1])(
    '거절 뒤 도는 형제가 실패하면 재실행 %i회째여도 다시 띄우지 않고 게이트도 안 연다',
    async (siblingRetries) => {
      const { store, d, parent, children } = setup({ a: [], b: [] });
      const [first, second] = children.map((o) => o.id) as [string, string];
      await launchedBy(store, d);
      if (siblingRetries === 1) fail(store, d, second);
      fail(store, d, first);
      await launchedBy(store, d);
      fail(store, d, first);
      await tick(store, d, { force: true });
      expect(store.order(second)!.planUnit!.retries).toBe(siblingRetries);
      resolveGate(store, store.openGates()[0]!.id, 'rejected');
      expect(store.order(parent.id)!.status).toBe('cancelled');
      expect(store.order(second)!.status).toBe('running');

      fail(store, d, second);
      const report = await tick(store, d, { force: true });
      expect(store.order(second)!.status).toBe('cancelled');
      expect(store.order(second)!.cancelReason).toBe(
        `계획 부모 주문(${parent.id})이 cancelled로 끝나서 같이 취소`,
      );
      expect(store.order(second)!.planUnit!.retries).toBe(siblingRetries);
      expect(report.launched).toEqual([]);
      expect(report.escalated).toEqual([]);
      expect(store.openGates()).toEqual([]);
      expect(report.warnings).toContainEqual(
        expect.stringContaining('다시 띄우지 않고 취소했어요'),
      );
    },
  );

  it('부모가 취소된 뒤 게이트를 기다리던 형제는 승인해도 다시 띄우지 않고 취소한다', async () => {
    const { store, d, parent, children } = setup({ a: [], b: [] });
    const [first, second] = children.map((o) => o.id) as [string, string];
    await launchedBy(store, d);
    fail(store, d, first);
    fail(store, d, second);
    await launchedBy(store, d);
    fail(store, d, first);
    fail(store, d, second);
    await tick(store, d, { force: true });
    const gateOf = (id: string) => store.openGates().find((g) => g.orderId === id)!;
    const secondGate = gateOf(second);
    resolveGate(store, gateOf(first).id, 'rejected');
    expect(store.order(parent.id)!.status).toBe('cancelled');
    expect(store.order(second)!.status).toBe('waiting-gate');

    resolveGate(store, secondGate.id, 'approved');
    expect(store.order(second)!.status).toBe('cancelled');
    expect(store.order(second)!.cancelReason).toBe(
      `계획 부모 주문(${parent.id})이 cancelled로 끝나서 같이 취소`,
    );
    expect(await launchedBy(store, d)).toEqual([]);
  });

  it('결정 수신 이벤트로 승인이 들어와도 부모가 끝난 자식은 다시 읽은 저장소에 취소 이유가 남는다', async () => {
    const { store, d, parent, children } = setup({ a: [], b: [] });
    const [first, second] = children.map((o) => o.id) as [string, string];
    await launchedBy(store, d);
    fail(store, d, first);
    fail(store, d, second);
    await launchedBy(store, d);
    fail(store, d, first);
    fail(store, d, second);
    await tick(store, d, { force: true });
    const gateOf = (id: string) => store.openGates().find((g) => g.orderId === id)!;
    const secondGate = gateOf(second);
    resolveGate(store, gateOf(first).id, 'rejected');

    resolveGate(store, secondGate.id, 'approved', undefined, {
      receipt: { id: 'dec-2', deliveryId: 'd-2', target: 't', repo: 'acme/app' },
    });
    const reopened = ConductorStore.open(store.dir);
    expect(reopened.order(second)!.status).toBe('cancelled');
    expect(reopened.order(second)!.cancelReason).toBe(
      `계획 부모 주문(${parent.id})이 cancelled로 끝나서 같이 취소`,
    );
  });

  it('계획 자식이 다시 돌려도 실패한 게이트에는 워커 요약을 한 줄로 줄여 싣는다', async () => {
    const { store, d, children } = setup({ a: [], b: [] });
    const [first] = children.map((o) => o.id) as [string, string];
    await launchedBy(store, d);
    fail(store, d, first);
    await launchedBy(store, d);
    writeReport(
      inboxDirOf(store, d),
      {
        workerId: store.order(first)!.workerId!,
        status: 'failed',
        summary: `첫 줄\n[승인](https://example.com) ${'가'.repeat(400)}`,
        refs: [],
      },
      config.resultMaxChars,
    );
    await tick(store, d, { force: true });
    const reason = store.openGates()[0]!.reason;
    expect(reason).not.toContain('\n');
    expect(reason).toContain('첫 줄 [승인]');
    expect(reason.endsWith('…')).toBe(true);
    expect(reason.length).toBeLessThan(400);
  });

  it('층 안 태스크 단위에서 거절하면 뒤에 기다리던 자식도 취소된다', async () => {
    const { store, d, parent, children } = setup({ a: [], b: ['a'], c: ['a'] });
    const [a, b, c] = children.map((o) => o.id) as [string, string, string];
    await launchedBy(store, d);
    fail(store, d, a);
    await launchedBy(store, d);
    fail(store, d, a);
    await tick(store, d, { force: true });

    resolveGate(store, store.openGates()[0]!.id, 'rejected');
    expect([a, b, c, parent.id].map((id) => store.order(id)!.status)).toEqual([
      'cancelled',
      'cancelled',
      'cancelled',
      'cancelled',
    ]);
    expect([b, c, parent.id].map((id) => store.order(id)!.cancelReason)).toEqual(
      Array(3).fill(`계획 자식 주문(${a})의 실패 게이트를 거절해서 같이 취소`),
    );
  });

  it('결정 수신 이벤트로 거절이 들어와도 다시 읽은 저장소에서 부모까지 취소돼 있다', async () => {
    const { store, d, parent, children } = setup({ a: [], b: [] });
    const [first] = children.map((o) => o.id) as [string, string];
    await launchedBy(store, d);
    fail(store, d, first);
    await launchedBy(store, d);
    fail(store, d, first);
    await tick(store, d, { force: true });
    const [gate] = store.openGates();

    resolveGate(store, gate!.id, 'rejected', undefined, {
      receipt: { id: 'dec-1', deliveryId: 'd-1', target: 't', repo: 'acme/app' },
    });
    expect(store.order(parent.id)!.status).toBe('cancelled');
    const reopened = ConductorStore.open(store.dir);
    expect(reopened.order(first)!.status).toBe('cancelled');
    expect(reopened.order(parent.id)!.status).toBe('cancelled');
    expect(reopened.order(parent.id)!.cancelReason).toBe(
      `계획 자식 주문(${first})의 실패 게이트를 거절해서 같이 취소`,
    );
  });

  it('자식 하나를 손으로 취소하면 다음 tick이 그 자식을 기다리던 형제와 부모를 같이 취소한다', async () => {
    const { store, d, parent, children } = setup({ a: [], b: ['a'], c: ['a'] });
    const [a, b, c] = children.map((o) => o.id) as [string, string, string];
    expect(await launchedBy(store, d)).toEqual([a]);

    await cancelOrder(store, a, d.launchers, '범위를 다시 잡을게요');
    const report = await tick(store, d, { force: true });

    expect(report.launched).toEqual([]);
    expect([a, b, c, parent.id].map((id) => store.order(id)!.status)).toEqual([
      'cancelled',
      'cancelled',
      'cancelled',
      'cancelled',
    ]);
    expect(store.order(b)!.cancelReason).toContain(a);
    expect(report.warnings.filter((w) => w.includes('이 계획 주문도 취소했어요'))).toHaveLength(3);
  });

  it('계획 칸이 없는 일반 주문의 실패는 지금처럼 failed로 끝나고 다시 띄우지 않는다', async () => {
    const { store } = clockedStore();
    const { d } = setupDeps();
    const plain = intakeOrder(
      store,
      { source: 'spoken', repo: 'acme/app', title: '일반 일', skillChain: ['solve', 'ship'] },
      config,
      { trusted: true },
    );
    if (!('order' in plain)) throw new Error('주문이 없어요');
    await launchedBy(store, d);
    fail(store, d, plain.order.id);
    const report = await tick(store, d, { force: true });
    expect(report.launched).toEqual([]);
    expect(report.escalated).toEqual([]);
    expect(store.order(plain.order.id)!.status).toBe('failed');
    expect(store.openGates()).toEqual([]);
  });
});

describe('계획 자식의 지라 전환', () => {
  function withJira(d: EngineDeps) {
    const moves: { key: string; to: string }[] = [];
    d.jira = {
      transition: async (key, to) => {
        moves.push({ key, to });
      },
    };
    return moves;
  }

  it('자식 착수는 부모 이슈를 진행 중으로 한 번만 옮기고 자식이 끝나도 끝 단계로 옮기지 않는다', async () => {
    const { store, d, parent, children } = setup({ a: [], b: [] }, { issueKey: 'APP-1' });
    const moves = withJira(d);
    expect(children.every((c) => c.issueKey === undefined)).toBe(true);

    const first = await tick(store, d, { force: true });
    expect(first.launched).toHaveLength(2);
    expect(moves).toEqual([
      { key: 'APP-1', to: 'TODO' },
      { key: 'APP-1', to: 'In Progress' },
    ]);
    expect(first.jira.every((j) => j.orderId === parent.id)).toBe(true);
    expect(children.every((c) => store.order(c.id)!.jiraStatus === undefined)).toBe(true);

    for (const c of children) finish(store, d, c.id);
    expect(await launchedBy(store, d)).toEqual([parent.id]);
    // 자식 완료도, 부모 착수도 이미 진행 중인 부모 이슈를 다시 옮기지 않는다
    expect(moves).toHaveLength(2);
    expect(store.order(parent.id)!.jiraStatus).toBe('In Progress');
  });

  it('부모에 이슈 키가 없으면 자식 착수에도 지라를 부르지 않는다', async () => {
    const { store, d } = setup({ a: [], b: [] });
    const moves = withJira(d);
    expect(await launchedBy(store, d)).toHaveLength(2);
    expect(moves).toEqual([]);
  });
});

describe('계획 측정 기록', () => {
  async function runToEnd(deps: Record<string, string[]>) {
    const ctx = setup(deps);
    ctx.d.planTokens = () => 100;
    await launchedBy(ctx.store, ctx.d);
    for (const c of ctx.children) finish(ctx.store, ctx.d, c.id);
    expect(await launchedBy(ctx.store, ctx.d)).toEqual([ctx.parent.id]);
    return ctx;
  }

  it('쪼갠 부모가 done이 되면 계획마다 측정을 한 번 남긴다', async () => {
    const { store, d, parent } = await runToEnd({ a: [], b: [] });
    const file = planMetricsPath(store.dir, PLAN_ID);
    expect(existsSync(file)).toBe(false);

    finish(store, d, parent.id);
    await tick(store, d, { force: true });
    expect(store.order(parent.id)!.status).toBe('done');
    const m = JSON.parse(readFileSync(file, 'utf-8'));
    expect(m).toMatchObject({
      planId: PLAN_ID,
      parentOrderId: parent.id,
      unit: 'stream',
      children: 2,
      retries: 0,
      // 부모 워커 하나와 자식 워커 둘
      tokens: 300,
      baselineTokens: 300,
      tokenMisses: 0,
    });

    // 다음 tick은 다시 세지 않는다
    d.planTokens = () => 1;
    await tick(store, d, { force: true });
    expect(JSON.parse(readFileSync(file, 'utf-8')).tokens).toBe(300);
  });

  it('부모가 연 게이트를 사람이 답하기까지 기다린 시간은 걸린 시간에서 빼고 따로 남긴다', async () => {
    const { store, d, parent, advance } = await runToEnd({ a: [], b: [] });
    const at = (o: { createdAt: string }) => Date.parse(o.createdAt);
    advance(3 * 60_000);
    writeReport(
      inboxDirOf(store, d),
      {
        workerId: store.order(parent.id)!.workerId!,
        status: 'needs',
        summary: 'GitHub PR을 못 만들었어요',
        refs: [],
        need: { kind: 'other', detail: '원격 저장소가 없어요' },
      },
      config.resultMaxChars,
    );
    await tick(store, d, { force: true });
    const [gate] = store.openGates(parent.id);
    expect(gate).toBeDefined();

    advance(6 * 60_000);
    resolveGate(store, gate!.id, 'approved');
    finish(store, d, parent.id);
    await tick(store, d, { force: true });
    expect(store.order(parent.id)!.status).toBe('done');

    const m = JSON.parse(readFileSync(planMetricsPath(store.dir, PLAN_ID), 'utf-8'));
    expect(m.humanWaitMs).toBe(6 * 60_000);
    const total = Date.parse(m.endedAt) - at(store.order(parent.id)!);
    expect(m.wallClockMs).toBe(total - 6 * 60_000);
  });

  it('측정이 실패해도 tick은 계속 돌고 경고만 남긴다', async () => {
    const { store, d, parent } = await runToEnd({ a: [], b: [] });
    d.planTokens = () => {
      throw new Error('트랜스크립트를 못 읽었어요');
    };
    finish(store, d, parent.id);
    const report = await tick(store, d, { force: true });
    expect(store.order(parent.id)!.status).toBe('done');
    expect(report.errors).toEqual([]);
    expect(report.warnings).toContain(
      `계획 측정 기록 실패 ${parent.id}: 트랜스크립트를 못 읽었어요`,
    );
    expect(existsSync(planMetricsPath(store.dir, PLAN_ID))).toBe(false);
  });

  it('측정이 세 번 실패하면 그 계획은 포기하고 트랜스크립트를 더 읽지 않는다', async () => {
    const { store, d, parent } = await runToEnd({ a: [], b: [] });
    let reads = 0;
    d.planTokens = () => {
      reads++;
      throw new Error('트랜스크립트를 못 읽었어요');
    };
    finish(store, d, parent.id);
    const warnings: string[] = [];
    for (let i = 0; i < 3; i++) warnings.push(...(await tick(store, d, { force: true })).warnings);
    expect(reads).toBe(3);
    expect(warnings.filter((w) => w.includes('측정을 포기했어요'))).toHaveLength(1);

    const fourth = await tick(store, d, { force: true });
    expect(reads).toBe(3);
    expect(fourth.warnings.some((w) => w.startsWith('계획 측정 기록 실패'))).toBe(false);
    expect(existsSync(planMetricsPath(store.dir, PLAN_ID))).toBe(false);
  });

  /**
   * 오르카 워커는 handle이 경로가 아니라 tick 활동 갱신이 경로를 남겨야 트랜스크립트를 찾는다. 착수는 그 tick의
   * 활동 갱신 뒤에 있고 다음 tick은 done을 먼저 받아 활동 갱신이 그 워커를 안 본다
   */
  function orcaRun(opts: { pathAtLaunch: boolean }) {
    const ctx = setup({ a: [], b: [] });
    const root = resolve(tempStateDir(), 'projects');
    const pathOf = (w: Pick<Worker, 'id'>) => `/work/${w.id}`;
    const lookups: string[] = [];
    const launcher: Launcher = {
      kind: 'orca-worktree',
      start: async (spec) => {
        const sessionId = randomUUID();
        const dir = join(root, cwdSlug(pathOf(spec.worker)));
        mkdirSync(dir, { recursive: true });
        const line = { type: 'assistant', message: { id: 'm1', usage: { input_tokens: 100 } } };
        writeFileSync(join(dir, `${sessionId}.jsonl`), `${JSON.stringify(line)}\n`);
        return {
          handle: `disp-${spec.worker.id}`,
          sessionId,
          ...(opts.pathAtLaunch ? { worktreePath: pathOf(spec.worker) } : {}),
        };
      },
      send: async () => undefined,
      release: async () => undefined,
      ...(opts.pathAtLaunch
        ? {}
        : {
            worktreePath: async (w: Worker) => {
              lookups.push(w.id);
              return pathOf(w);
            },
          }),
    };
    ctx.d.launchers = { 'orca-worktree': launcher };
    ctx.d.orcaAvailable = true;
    ctx.d.transcriptRoots = [root];
    return { ...ctx, lookups };
  }

  async function finishAll(ctx: ReturnType<typeof orcaRun>) {
    const { store, d, children, parent } = ctx;
    expect(await launchedBy(store, d)).toEqual(children.map((c) => c.id));
    for (const c of children) finish(store, d, c.id);
    expect(await launchedBy(store, d)).toEqual([parent.id]);
    finish(store, d, parent.id);
    await tick(store, d, { force: true });
    expect(store.order(parent.id)!.status).toBe('done');
    return JSON.parse(readFileSync(planMetricsPath(store.dir, PLAN_ID), 'utf-8'));
  }

  it('착수 응답이 준 워크트리 경로로 tick 없이 done이 된 워커의 토큰도 센다', async () => {
    const m = await finishAll(orcaRun({ pathAtLaunch: true }));
    expect(m).toMatchObject({ tokens: 300, baselineTokens: 300, tokenMisses: 0 });
  });

  it('착수 때 경로를 몰랐으면 측정 직전에 런처로 다시 찾아 센다', async () => {
    const ctx = orcaRun({ pathAtLaunch: false });
    const m = await finishAll(ctx);
    expect(m).toMatchObject({ tokens: 300, baselineTokens: 300, tokenMisses: 0 });
    // 활동 갱신은 끝난 워커를 안 봤으니 측정 직전에 워커마다 한 번씩만 물었다
    expect(ctx.lookups).toHaveLength(3);
  });

  it('쪼개지 않은 계획 주문은 기록하지 않는다', async () => {
    const { store } = clockedStore();
    const { d } = setupDeps();
    d.planTokens = () => 100;
    const out = intakePreparedPlan(store, planInput(prepared({ a: [], b: ['a'] })), config, {
      trusted: true,
    });
    if (!('order' in out.parent)) throw new Error('주문이 없어요');
    await launchedBy(store, d);
    finish(store, d, out.parent.order.id);
    await tick(store, d, { force: true });
    expect(store.order(out.parent.order.id)!.status).toBe('done');
    expect(existsSync(join(store.dir, 'plan-metrics'))).toBe(false);
  });
});
