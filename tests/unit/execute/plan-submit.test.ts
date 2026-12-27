import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { validateFinalizedSession } from '#conductor/conductor/prepared-plan.js';
import { BANNED_SURFACE_TERMS } from '#core/gestalt/surface-labels.js';
import { EventType } from '#core/events/types.js';
import type { AtomicTask, ExecutionPlan, Spec } from '#core/core/types.js';
import { executeInputSchema, type ExecuteInput } from '../../../src/mcp/schemas.js';
import {
  createExecuteFixture,
  linearTasks,
  makeSpec,
  makeTask,
  planningSteps,
  type ExecuteFixture,
} from '../../helpers/execute-fixture.js';

type Plan = NonNullable<ExecuteInput['plan']>;

interface Reply {
  error?: string;
  status?: string;
  sessionId?: string;
  planId?: string;
  stepsCompleted?: number;
  problems?: { field: string; message: string }[];
  executeContext?: Record<string, unknown>;
  executionPlan?: ExecutionPlan;
  dependencyWarnings?: { kind: string }[];
  nextAction?: string;
  nextActionParams?: Record<string, unknown>;
}

function planOf(spec: Spec, tasks: AtomicTask[] = linearTasks): Plan {
  const [fg, closure, proximity, continuity] = planningSteps(spec, tasks);
  return {
    classifiedACs: fg.classifiedACs,
    atomicTasks: closure.atomicTasks,
    taskGroups: proximity.taskGroups,
    dagValidation: continuity.dagValidation,
  };
}

/** 서로 쓰는 게 없는 여덟 태스크를 한 줄로 이어 의존 경고가 나는 계획 */
const chain: AtomicTask[] = Array.from({ length: 8 }, (_, i) => ({
  ...makeTask(`task-${i}`, i === 0 ? [] : [`task-${i - 1}`], 0),
  files: [`src/piece-${i}.ts`],
}));
const independent = chain.map((t) => ({ ...t, dependsOn: [] }));

let fx: ExecuteFixture;

beforeEach(() => {
  fx = createExecuteFixture('plan-submit');
});
afterEach(() => fx.close());

const eventsOf = (sessionId: string) => fx.store.getByAggregate('execute', sessionId);
const eventTypes = (sessionId: string) => eventsOf(sessionId).map((e) => e.eventType);

/** MCP 입력 스키마까지 거쳐 부른다 */
const call = (input: Record<string, unknown>) => fx.call<Reply>(executeInputSchema.parse(input));

async function planBySteps(sessionId: string, spec: Spec, tasks?: AtomicTask[], extra = {}) {
  const steps = planningSteps(spec, tasks);
  for (const step of steps) {
    const stepResult = step.principle === 'continuity' ? { ...step, ...extra } : step;
    await call({ action: 'plan_step', sessionId, stepResult });
  }
  return call({ action: 'plan_complete', sessionId });
}

describe('plan_submit과 단계별 제출의 결과 비교', () => {
  const structure = { plannedStructure: { publicApi: ['greet'], modules: ['core'] } };
  const withoutIds = ({ planId: _p, createdAt: _c, ...rest }: ExecutionPlan) => rest;

  it('같은 입력이면 같은 계획과 단계, 이벤트가 남는다', async () => {
    const spec = makeSpec();
    const a = fx.startedSession(spec).sessionId;
    const b = fx.startedSession(spec).sessionId;

    const stepped = await planBySteps(a, spec, linearTasks, structure);
    const submitted = await call({
      action: 'plan_submit',
      sessionId: b,
      plan: { ...planOf(spec), ...structure },
    });

    const [sa, sb] = [fx.engine.getSession(a), fx.engine.getSession(b)];
    expect(sb.status).toBe('plan_complete');
    expect(sb.executionPlan?.plannedStructure).toEqual(structure.plannedStructure);
    expect(withoutIds(sb.executionPlan!)).toEqual(withoutIds(sa.executionPlan!));
    expect(sb.planningSteps).toEqual(sa.planningSteps);
    expect(eventTypes(b)).toEqual(eventTypes(a));

    const stepEvents = (id: string) =>
      eventsOf(id)
        .filter((e) => e.eventType === EventType.EXECUTE_PLANNING_STEP_COMPLETED)
        .map((e) => e.payload);
    expect(stepEvents(b)).toEqual(stepEvents(a));
    expect(Object.keys(submitted)).toEqual(Object.keys(stepped));
    expect(submitted.nextAction).toBe('execute_start');
  });

  it('재시작한 엔진이 확정된 계획을 그대로 복원한다', async () => {
    const { sessionId, spec } = fx.startedSession();
    await call({ action: 'plan_submit', sessionId, plan: planOf(spec) });

    const restored = new PassthroughExecuteEngine(fx.store).getSession(sessionId);

    expect(restored.status).toBe('plan_complete');
    expect(restored.executionPlan).toEqual(fx.engine.getSession(sessionId).executionPlan);
  });

  it('순번 없이 id로만 가리킨 AC도 양쪽을 채워 저장한다', async () => {
    const { sessionId, spec } = fx.startedSession();
    const plan = planOf(spec);
    const byId = {
      ...plan,
      classifiedACs: plan.classifiedACs.map(({ acIndex, ...ac }) => ({
        ...ac,
        acId: `AC-${acIndex! + 1}`,
      })),
      atomicTasks: plan.atomicTasks.map(({ sourceAC, ...task }) => ({
        ...task,
        sourceACIds: sourceAC!.map((i) => `AC-${i + 1}`),
      })),
    };

    await call({ action: 'plan_submit', sessionId, plan: byId });

    const saved = fx.engine.getSession(sessionId).executionPlan!;
    expect(saved.classifiedACs.map((ac) => ac.acIndex)).toEqual([0, 1, 2]);
    expect(saved.atomicTasks.map((t) => [t.sourceAC, t.sourceACIds])).toEqual([
      [[0], ['AC-1']],
      [[1], ['AC-2']],
      [[2], ['AC-3']],
    ]);
  });
});

describe('plan_submit 거절', () => {
  async function reject(change: (plan: Plan) => Partial<Plan>) {
    const { sessionId, spec } = fx.startedSession();
    const before = eventTypes(sessionId);
    const plan = planOf(spec);
    const res = await call({
      action: 'plan_submit',
      sessionId,
      plan: { ...plan, ...change(plan) },
    });
    expect(res.status).toBe('plan_rejected');
    expect(res.error).toContain('Nothing was saved');
    expect(res.nextAction).toBe('plan_submit');
    expect(eventTypes(sessionId)).toEqual(before);
    expect(fx.engine.getSession(sessionId)).toMatchObject({
      status: 'planning',
      planningSteps: [],
    });
    return { sessionId, spec, problems: res.problems!, res };
  }

  it('네 단계의 문제를 한 응답에 모으고 고쳐 내면 확정한다', async () => {
    const { sessionId, spec, problems, res } = await reject((plan) => ({
      classifiedACs: [{ ...plan.classifiedACs[0]!, acId: 'AC-2' }, plan.classifiedACs[1]!],
      atomicTasks: [
        makeTask('task-0', ['task-1'], 0),
        makeTask('task-1', ['task-0'], 9),
        makeTask('task-2', ['ghost'], 2),
      ],
      taskGroups: [{ ...plan.taskGroups[0]!, taskIds: ['task-0', 'nope'] }],
    }));

    const of = (field: string) => problems.filter((p) => p.field === field).map((p) => p.message);
    expect(of('classifiedACs')).toHaveLength(2);
    expect(of('classifiedACs')[1]).toContain('ACs not classified');
    expect(of('atomicTasks')).toEqual([
      expect.stringContaining('"task-1"'),
      expect.stringContaining('non-existent task "ghost"'),
    ]);
    expect(of('taskGroups')).toEqual([
      expect.stringContaining('invalid task "nope"'),
      expect.stringContaining('"task-1" is not assigned'),
      expect.stringContaining('"task-2" is not assigned'),
    ]);
    expect(of('dagValidation')).toHaveLength(1);
    for (const term of BANNED_SURFACE_TERMS) expect(JSON.stringify(res)).not.toContain(term);

    const fixed = await call({ action: 'plan_submit', sessionId, plan: planOf(spec) });
    expect(fixed.status).toBe('plan_complete');
  });

  it.each<[string, (plan: Plan) => Partial<Plan>, string, string]>([
    ['빈 AC 분류', () => ({ classifiedACs: [] }), 'classifiedACs', 'must not be empty'],
    ['빈 태스크', () => ({ atomicTasks: [] }), 'atomicTasks', 'must not be empty'],
    ['빈 그룹', () => ({ taskGroups: [] }), 'taskGroups', 'must not be empty'],
    [
      '두 그룹에 든 태스크',
      (p) => ({
        taskGroups: [...p.taskGroups, { ...p.taskGroups[0]!, groupId: 'g2', taskIds: ['task-0'] }],
      }),
      'taskGroups',
      'multiple groups',
    ],
  ])('%s', async (_name, change, field, message) => {
    const { problems } = await reject(change);
    expect(problems).toContainEqual({ field, message: expect.stringContaining(message) });
  });

  it('taskId가 겹치면 순환이 있다고 덩달아 알리지 않는다', async () => {
    const { problems } = await reject((p) => ({
      atomicTasks: [...p.atomicTasks, p.atomicTasks[0]!],
    }));
    expect(problems).toEqual([{ field: 'atomicTasks', message: 'Duplicate taskId: task-0' }]);
  });

  it('태스크가 비었으면 그룹 문제를 덩달아 알리지 않는다', async () => {
    const { problems } = await reject(() => ({ atomicTasks: [] }));
    expect(problems.map((p) => p.field)).toEqual(['atomicTasks']);
  });

  it('호출자는 유효하다는데 서버가 순환을 찾으면 순환 경로를 알린다', async () => {
    const { problems } = await reject(() => ({
      atomicTasks: [
        makeTask('task-0', ['task-2'], 0),
        makeTask('task-1', ['task-0'], 1),
        makeTask('task-2', ['task-1'], 2),
      ],
    }));
    expect(problems).toEqual([
      {
        field: 'dagValidation',
        message: 'Cycle detected involving tasks: task-0 → task-1 → task-2',
      },
    ]);
  });

  it('서버는 유효하다는데 호출자가 무효라고 하면 호출자의 이유를 돌려준다', async () => {
    const { problems } = await reject((plan) => ({
      dagValidation: {
        ...plan.dagValidation,
        isValid: false,
        hasConflicts: true,
        conflictDetails: ['같은 파일을 고친다'],
      },
    }));
    expect(problems).toEqual([{ field: 'dagValidation', message: '같은 파일을 고친다' }]);
  });

  it('호출자가 이유 없이 무효라고만 해도 거절한다', async () => {
    const { problems } = await reject((plan) => ({
      dagValidation: { ...plan.dagValidation, isValid: false },
    }));
    expect(problems).toEqual([
      { field: 'dagValidation', message: 'isValid is false but no details were given' },
    ]);
  });

  it('중간까지 낸 세션에서 거절돼도 앞서 낸 단계를 잃지 않는다', async () => {
    const { sessionId, spec } = fx.startedSession();
    await call({ action: 'plan_step', sessionId, stepResult: planningSteps(spec)[0] });

    const res = await call({
      action: 'plan_submit',
      sessionId,
      plan: { ...planOf(spec), taskGroups: [] },
    });

    expect(res.status).toBe('plan_rejected');
    expect(fx.engine.getSession(sessionId).planningSteps).toHaveLength(1);
  });
});

describe('plan_submit을 받는 상태', () => {
  it('중간까지 낸 세션도 앞 단계를 되감고 새 계획으로 확정한다', async () => {
    const { sessionId, spec } = fx.startedSession();
    for (const stepResult of planningSteps(spec).slice(0, 2))
      await call({ action: 'plan_step', sessionId, stepResult });

    const res = await call({ action: 'plan_submit', sessionId, plan: planOf(spec) });

    expect(res.status).toBe('plan_complete');
    const restored = new PassthroughExecuteEngine(fx.store).getSession(sessionId);
    expect(restored.planningSteps.map((s) => s.principle)).toEqual([
      'figure_ground',
      'closure',
      'proximity',
      'continuity',
    ]);
  });

  it('확정된 계획은 다시 받지 않고 plan_complete로 읽으라고 알린다', async () => {
    const { sessionId, spec } = fx.plannedSession();
    const before = fx.engine.getSession(sessionId).executionPlan?.planId;

    const res = await call({ action: 'plan_submit', sessionId, plan: planOf(spec) });

    expect(res.error).toContain('plan_complete');
    expect(fx.engine.getSession(sessionId).executionPlan?.planId).toBe(before);
  });

  it('sessionId나 plan이 없으면 거절한다', async () => {
    const { sessionId, spec } = fx.startedSession();
    expect((await call({ action: 'plan_submit', plan: planOf(spec) })).error).toContain(
      'sessionId is required',
    );
    expect((await call({ action: 'plan_submit', sessionId })).error).toContain('plan is required');
  });
});

describe('plan_submit의 의존 경고', () => {
  async function submitChain() {
    const { sessionId, spec } = fx.startedSession();
    const res = await call({ action: 'plan_submit', sessionId, plan: planOf(spec, chain) });
    return { sessionId, spec, res };
  }

  it('경고가 있으면 네 단계만 저장하고 확정은 미룬다', async () => {
    const { sessionId, res } = await submitChain();

    expect(res).toMatchObject({
      status: 'planning_complete',
      stepsCompleted: 4,
      nextAction: 'plan_complete',
    });
    expect(res.dependencyWarnings?.map((w) => w.kind)).toContain('linear_plan');
    expect(fx.engine.getSession(sessionId)).toMatchObject({ status: 'planning' });
    expect(eventTypes(sessionId)).not.toContain(EventType.EXECUTE_PLAN_COMPLETED);
  });

  it('고친 계획을 다시 내면 새 계획으로 확정한다', async () => {
    const { sessionId, spec } = await submitChain();

    const res = await call({ action: 'plan_submit', sessionId, plan: planOf(spec, independent) });

    expect(res.status).toBe('plan_complete');
    expect(res).not.toHaveProperty('dependencyWarnings');
    expect(res.executionPlan?.parallelGroups).toHaveLength(1);
  });

  it('경고를 받아들이면 plan_complete만 불러 확정한다', async () => {
    const { sessionId } = await submitChain();

    const res = await call({ action: 'plan_complete', sessionId });

    expect(res.status).toBe('plan_complete');
    expect(res.dependencyWarnings?.map((w) => w.kind)).toContain('linear_plan');
  });
});

describe('이벤트 저장이 실패했을 때', () => {
  /** 다음에 쓰는 eventType 이벤트 하나만 실패시킨다 */
  function failOnce(eventType: EventType) {
    const append = fx.store.append.bind(fx.store);
    const spy = vi.spyOn(fx.store, 'append').mockImplementation((...args) => {
      if (args[2] !== eventType) return append(...args);
      spy.mockRestore();
      throw new Error('database is locked');
    });
  }
  const restore = (sessionId: string) =>
    new PassthroughExecuteEngine(fx.store).getSession(sessionId);

  it('확정을 못 남겼으면 계획 중으로 남고 다시 내면 확정한다', async () => {
    const { sessionId, spec } = fx.startedSession();
    failOnce(EventType.EXECUTE_PLAN_COMPLETED);

    const failed = await call({ action: 'plan_submit', sessionId, plan: planOf(spec) });
    expect(failed.error).toBeTruthy();
    expect(fx.engine.getSession(sessionId).status).toBe('planning');

    const retried = await call({ action: 'plan_submit', sessionId, plan: planOf(spec) });
    expect(retried.status).toBe('plan_complete');
    expect(restore(sessionId).executionPlan?.planId).toBe(retried.executionPlan?.planId);
  });

  it.each([EventType.EXECUTE_PLANNING_REWOUND, EventType.EXECUTE_PLANNING_STEP_COMPLETED])(
    '고친 계획을 내다 %s를 못 남겨도 다시 내면 고친 계획만 남는다',
    async (eventType) => {
      const { sessionId, spec } = fx.startedSession();
      await call({ action: 'plan_submit', sessionId, plan: planOf(spec, chain) });
      const renamed = planOf(
        spec,
        chain.map((t) => ({ ...t, title: `고친 ${t.taskId}` })),
      );
      failOnce(eventType);

      expect((await call({ action: 'plan_submit', sessionId, plan: renamed })).error).toBeTruthy();
      expect(restore(sessionId).planningSteps).toEqual(
        fx.engine.getSession(sessionId).planningSteps,
      );

      const retried = await call({ action: 'plan_submit', sessionId, plan: renamed });
      expect(retried.status).toBe('planning_complete');
      const restored = new PassthroughExecuteEngine(fx.store);
      expect(restored.getSession(sessionId).planningSteps).toHaveLength(4);
      const done = restored.planComplete(sessionId);
      expect(done.ok && done.value.executionPlan.atomicTasks[0]?.title).toBe('고친 task-0');
    },
  );
});

describe('plan_submit을 안내하는 응답', () => {
  it('start는 네 단계를 모두 담은 프롬프트를 싣고 스펙 본문은 되풀이하지 않는다', async () => {
    const spec = makeSpec(['첫째 조건 문장', '둘째 조건 문장']);
    const res = await call({ action: 'start', spec });

    expect(res.nextAction).toBe('plan_submit');
    const prompt = res.executeContext?.['planSubmitPrompt'] as string;
    for (const field of [
      'classifiedACs',
      'atomicTasks',
      'taskGroups',
      'dagValidation',
      'plannedStructure',
    ])
      expect(prompt).toContain(`"${field}"`);
    expect(prompt).toContain('AC-2');
    expect(prompt).not.toContain('둘째 조건 문장');
    expect(res.executeContext?.['planningPrompt']).toBeTruthy();
  });

  it('verbose=false면 프롬프트를 걷어낸다', async () => {
    const res = await call({ action: 'start', spec: makeSpec(), verbose: false });
    expect(res.executeContext).not.toHaveProperty('planSubmitPrompt');
  });

  it('한 단계라도 낸 세션의 응답에는 프롬프트를 싣지 않는다', async () => {
    const { sessionId, spec } = fx.startedSession();
    const res = await call({
      action: 'plan_step',
      sessionId,
      stepResult: planningSteps(spec)[0],
    });
    expect(res.nextAction).toBe('plan_step');
    expect(res.executeContext).not.toHaveProperty('planSubmitPrompt');
  });
});

describe('컨덕터에 넘기는 계획', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'gestalt-plan-submit-'));
    execFileSync('git', ['init', '-q', root]);
    setOrigin('add', 'first');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function setOrigin(verb: 'add' | 'set-url', name: string, cwd = root) {
    execFileSync('git', ['remote', verb, 'origin', `https://github.com/acme/${name}.git`], { cwd });
  }

  async function prepare(spec = makeSpec()) {
    const res = await call({ action: 'prepare_conductor', spec, codeGraphRepoRoot: root });
    return { spec, sessionId: res.sessionId!, res };
  }

  it('안내대로 한 번에 내면 주문에 쓸 계획이 나온다', async () => {
    const { spec, res } = await prepare();
    expect(res).toMatchObject({ nextAction: 'plan_submit', nextActionParams: { conductor: true } });

    const ready = await call({
      action: 'plan_submit',
      ...res.nextActionParams,
      plan: planOf(spec),
      codeGraphRepoRoot: root,
    });

    expect(ready).toMatchObject({ status: 'ready_for_conductor', sessionId: res.sessionId });
    expect(ready.nextAction).toBeUndefined();
    const session = fx.engine.getSession(res.sessionId!);
    expect(validateFinalizedSession(session).planId).toBe(ready.planId);
    expect(await call({ action: 'prepare_conductor', spec, codeGraphRepoRoot: root })).toEqual(
      ready,
    );
  });

  it('아직 낸 단계가 없는 세션을 다시 찾으면 plan_submit을 안내한다', async () => {
    const { spec, sessionId } = await prepare();
    const again = await call({ action: 'prepare_conductor', spec, codeGraphRepoRoot: root });
    expect(again).toMatchObject({ status: 'planning', sessionId, nextAction: 'plan_submit' });
    expect(again.executeContext?.['planSubmitPrompt']).toBeTruthy();
  });

  it('경고로 멈춘 계획은 plan_complete로 넘길 때까지 conductor 표시를 이어 준다', async () => {
    const { spec, sessionId } = await prepare();
    const held = await call({
      action: 'plan_submit',
      sessionId,
      conductor: true,
      plan: planOf(spec, chain),
      codeGraphRepoRoot: root,
    });
    expect(held).toMatchObject({
      status: 'planning_complete',
      nextAction: 'plan_complete',
      nextActionParams: { sessionId, conductor: true },
    });

    const ready = await call({
      action: 'plan_complete',
      ...held.nextActionParams,
      codeGraphRepoRoot: root,
    });
    expect(ready.status).toBe('ready_for_conductor');
    expect(ready.dependencyWarnings?.length).toBeGreaterThan(0);
  });

  it('경고로 멈춘 계획을 다시 찾아 안내대로 부르면 주문에 쓸 계획이 나온다', async () => {
    const { spec, sessionId } = await prepare();
    await call({
      action: 'plan_submit',
      sessionId,
      conductor: true,
      plan: planOf(spec, chain),
      codeGraphRepoRoot: root,
    });

    const again = await call({ action: 'prepare_conductor', spec, codeGraphRepoRoot: root });
    const ready = await call({
      action: again.nextAction,
      ...again.nextActionParams,
      codeGraphRepoRoot: root,
    });

    expect(again.nextAction).toBe('plan_complete');
    expect(ready).toMatchObject({ status: 'ready_for_conductor', sessionId });
  });

  it('plan_step으로 낸 마지막 단계도 plan_complete에 conductor 표시를 이어 준다', async () => {
    const { spec, sessionId } = await prepare();
    let last: Reply = {};
    for (const stepResult of planningSteps(spec))
      last = await call({ action: 'plan_step', sessionId, stepResult });

    expect(last).toMatchObject({
      nextAction: 'plan_complete',
      nextActionParams: { sessionId, conductor: true },
    });
  });

  it('거절된 계획도 다시 낼 때 쓸 conductor 표시를 이어 준다', async () => {
    const { spec, sessionId } = await prepare();
    const res = await call({
      action: 'plan_submit',
      sessionId,
      conductor: true,
      plan: { ...planOf(spec), taskGroups: [] },
      codeGraphRepoRoot: root,
    });
    expect(res).toMatchObject({
      status: 'plan_rejected',
      nextActionParams: { sessionId, conductor: true },
    });
  });

  it('start로 만든 세션도 conductor로 내면 주문에 쓸 계획이 나온다', async () => {
    const { sessionId, spec } = fx.startedSession(makeSpec(), root);
    const res = await call({
      action: 'plan_submit',
      sessionId,
      conductor: true,
      plan: planOf(spec),
      codeGraphRepoRoot: root,
    });
    expect(res).toMatchObject({ status: 'ready_for_conductor', sessionId });
  });

  it('start로 만든 세션도 conductor로 낼 때 대상 레포가 달라졌으면 계획을 저장하지 않는다', async () => {
    const { sessionId, spec } = fx.startedSession(makeSpec(), root);
    const before = eventTypes(sessionId);
    setOrigin('set-url', 'second');

    const res = await call({
      action: 'plan_submit',
      sessionId,
      conductor: true,
      plan: planOf(spec),
      codeGraphRepoRoot: root,
    });

    expect(res.error).toContain('origin');
    // 레포가 어긋났다는 기록만 남고 계획 이벤트는 없다
    expect(eventTypes(sessionId)).toEqual([...before, 'execute.repository.checked']);
    expect(fx.engine.getSession(sessionId)).toMatchObject({
      status: 'planning',
      planningSteps: [],
    });
  });

  it('다른 레포에서 conductor로 내면 아무 단계도 저장하지 않는다', async () => {
    const { sessionId, spec } = fx.startedSession(makeSpec(), root);
    const other = join(root, 'other');
    execFileSync('git', ['init', '-q', other]);
    setOrigin('add', 'second', other);

    const res = await call({
      action: 'plan_submit',
      sessionId,
      conductor: true,
      plan: planOf(spec),
      codeGraphRepoRoot: other,
    });

    expect(res.error).toContain('acme/second');
    expect(fx.engine.getSession(sessionId)).toMatchObject({
      status: 'planning',
      planningSteps: [],
    });
  });

  it('대상 레포가 달라졌으면 아무 단계도 저장하지 않는다', async () => {
    const { spec, sessionId } = await prepare();
    setOrigin('set-url', 'second');

    const res = await call({
      action: 'plan_submit',
      sessionId,
      conductor: true,
      plan: planOf(spec),
      codeGraphRepoRoot: root,
    });

    expect(res.error).toContain('origin');
    expect(res.status).not.toBe('ready_for_conductor');
    expect(fx.engine.getSession(sessionId).planningSteps).toHaveLength(0);
  });
});
