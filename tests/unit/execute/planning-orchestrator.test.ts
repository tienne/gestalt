import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { ExecuteSessionManager } from '#engine/execute/session.js';
import {
  PlanningOrchestrator,
  PlanningRewoundError,
} from '#engine/execute/orchestrators/planning.js';
import { ExecuteSessionNotFoundError, InvalidPlanningStepError } from '#core/core/errors.js';
import { MAX_ATOMIC_TASKS, MAX_TASK_GROUPS } from '#core/core/constants.js';
import type { AtomicTask, PlanningStepResult, Spec, TaskGroup } from '#core/core/types.js';
import {
  figureGround,
  linearTasks,
  makeSpec,
  makeTask,
  planningSteps,
  singleGroup,
} from '../../helpers/execute-fixture.js';

/**
 * PlanningOrchestrator를 엔진 파사드 없이 직접 부른다.
 * 단계별 검증 분기와 plan 조립 규칙(서버 DAG 우선, model 힌트, 이벤트 기록)을 본다.
 */
describe('PlanningOrchestrator', () => {
  let dbPath: string;
  let store: EventStore;
  let sessions: ExecuteSessionManager;
  let orch: PlanningOrchestrator;

  beforeEach(() => {
    dbPath = `.gestalt-test/planning-orch-${randomUUID()}.db`;
    store = new EventStore(dbPath);
    sessions = new ExecuteSessionManager(store);
    orch = new PlanningOrchestrator(sessions, store);
  });

  afterEach(() => {
    store.close();
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix);
    }
  });

  function start(spec: Spec = makeSpec()): string {
    const r = orch.start(spec);
    if (!r.ok) throw r.error;
    return r.value.session.sessionId;
  }

  function submit(sessionId: string, steps: readonly PlanningStepResult[]): void {
    for (const step of steps) {
      const r = orch.planStep(sessionId, step);
      if (!r.ok) throw r.error;
    }
  }

  /** figure_ground까지 마친 세션에 closure를 낸다 */
  function closureError(tasks: AtomicTask[], spec = makeSpec()): string | undefined {
    const id = start(spec);
    submit(id, [figureGround(spec)]);
    const r = orch.planStep(id, { principle: 'closure', atomicTasks: tasks });
    return r.ok ? undefined : r.error.message;
  }

  /** closure까지 마친 세션에 proximity를 낸다 */
  function proximityError(groups: TaskGroup[], tasks = linearTasks): string | undefined {
    const spec = makeSpec();
    const id = start(spec);
    submit(id, [figureGround(spec), { principle: 'closure', atomicTasks: tasks }]);
    const r = orch.planStep(id, { principle: 'proximity', taskGroups: groups });
    return r.ok ? undefined : r.error.message;
  }

  describe('start', () => {
    it('planning 상태 세션과 1단계 컨텍스트를 만든다', () => {
      const spec = makeSpec();
      const r = orch.start(spec, { codeGraphRepoRoot: '/repo' });
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      expect(r.value.session.status).toBe('planning');
      expect(r.value.session.codeGraphRepoRoot).toBe('/repo');
      expect(r.value.executeContext).toMatchObject({
        currentPrinciple: 'figure_ground',
        stepNumber: 1,
        totalSteps: 4,
        phase: 'planning',
        previousSteps: [],
      });
      expect(r.value.executeContext.planningPrompt).toContain(spec.goal);
    });
  });

  describe('planStep — 공통', () => {
    it('없는 세션이면 ExecuteSessionNotFoundError를 그대로 돌려준다', () => {
      const r = orch.planStep('missing', figureGround(makeSpec()));
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error).toBeInstanceOf(ExecuteSessionNotFoundError);
    });

    it('순서를 건너뛴 원리는 InvalidPlanningStepError로 막는다', () => {
      const spec = makeSpec();
      const id = start(spec);
      const r = orch.planStep(id, { principle: 'proximity', taskGroups: singleGroup(linearTasks) });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error).toBeInstanceOf(InvalidPlanningStepError);
      expect(r.error.message).toContain('step 1');
    });

    it('planning이 아닌 세션은 단계를 받지 않는다', () => {
      const spec = makeSpec();
      const id = start(spec);
      submit(id, planningSteps(spec));
      orch.planComplete(id);

      const r = orch.planStep(id, figureGround(spec));
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.message).toContain('not in planning state');
    });

    it('중간 단계는 다음 원리 컨텍스트에 앞 단계 결과를 실어 돌려준다', () => {
      const spec = makeSpec();
      const id = start(spec);
      const r = orch.planStep(id, figureGround(spec));
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      expect(r.value.isLastStep).toBe(false);
      expect(r.value.executeContext?.currentPrinciple).toBe('closure');
      expect(r.value.executeContext?.stepNumber).toBe(2);
      expect(r.value.executeContext?.previousSteps).toHaveLength(1);
    });

    it('네 번째 단계는 isLastStep만 돌려주고 컨텍스트는 없다', () => {
      const spec = makeSpec();
      const id = start(spec);
      const [fg, closure, proximity, continuity] = planningSteps(spec);
      submit(id, [fg, closure, proximity]);

      const r = orch.planStep(id, continuity);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.isLastStep).toBe(true);
      expect(r.value.executeContext).toBeUndefined();
    });

    it('검증에 걸린 단계는 세션에 쌓이지 않는다', () => {
      const spec = makeSpec();
      const id = start(spec);
      orch.planStep(id, { principle: 'figure_ground', classifiedACs: [] });
      expect(sessions.get(id).planningSteps).toHaveLength(0);
    });
  });

  describe('planStep — figure_ground 검증', () => {
    it.each([
      ['비어 있음', [], 'must not be empty'],
      ['AC 하나 누락', [0, 1], 'ACs not classified: AC-3 (index 2)'],
      ['범위 밖 index', [0, 1, 2, 3], 'AC index 3 is out of range (0-2)'],
    ])('%s', (_label, indices, message) => {
      const spec = makeSpec();
      const id = start(spec);
      const classifiedACs = indices.map((acIndex) => ({
        acIndex,
        acText: `AC${acIndex}`,
        classification: 'figure' as const,
        priority: 'high' as const,
        reasoning: 'r',
      }));
      const r = orch.planStep(id, { principle: 'figure_ground', classifiedACs });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.message).toContain(message);
    });
  });

  describe('planStep — closure 검증', () => {
    it('비어 있으면 막는다', () => {
      expect(closureError([])).toContain('must not be empty');
    });

    it('상한을 넘으면 막는다', () => {
      const many = Array.from({ length: MAX_ATOMIC_TASKS + 1 }, (_, i) =>
        makeTask(`task-${i}`, [], 0),
      );
      expect(closureError(many)).toContain(`max ${MAX_ATOMIC_TASKS}`);
    });

    it('taskId가 겹치면 막는다', () => {
      expect(closureError([makeTask('task-0', [], 0), makeTask('task-0', [], 1)])).toContain(
        'Duplicate taskId: task-0',
      );
    });

    it('분류되지 않은 AC를 가리키면 막는다', () => {
      expect(closureError([makeTask('task-0', [], 9)])).toContain('invalid AC index 9');
    });

    it('implicit 태스크는 AC 참조를 따지지 않는다', () => {
      const implicit = { ...makeTask('task-0', [], 9), isImplicit: true };
      expect(closureError([implicit])).toBeUndefined();
    });

    it('없는 태스크에 의존하면 막는다', () => {
      expect(closureError([makeTask('task-0', ['task-9'], 0)])).toContain(
        'depends on non-existent task "task-9"',
      );
    });
  });

  describe('planStep — proximity 검증', () => {
    const group = (groupId: string, taskIds: string[]): TaskGroup => ({
      groupId,
      name: groupId,
      domain: 'core',
      taskIds,
      reasoning: 'r',
    });

    it('비어 있으면 막는다', () => {
      expect(proximityError([])).toContain('must not be empty');
    });

    it('상한을 넘으면 막는다', () => {
      const groups = Array.from({ length: MAX_TASK_GROUPS + 1 }, (_, i) => group(`g-${i}`, []));
      expect(proximityError(groups)).toContain(`max ${MAX_TASK_GROUPS}`);
    });

    it('groupId가 겹치면 막는다', () => {
      expect(proximityError([group('g', ['task-0']), group('g', ['task-1', 'task-2'])])).toContain(
        'Duplicate groupId: g',
      );
    });

    it('closure에 없는 태스크를 넣으면 막는다', () => {
      expect(proximityError([group('g', ['task-0', 'task-1', 'task-2', 'task-x'])])).toContain(
        'invalid task "task-x"',
      );
    });

    it('한 태스크를 두 그룹에 넣으면 막는다', () => {
      expect(
        proximityError([group('a', ['task-0', 'task-1']), group('b', ['task-1', 'task-2'])]),
      ).toContain('"task-1" is assigned to multiple groups');
    });

    it('어느 그룹에도 없는 태스크가 있으면 막는다', () => {
      expect(proximityError([group('a', ['task-0', 'task-1'])])).toContain(
        '"task-2" is not assigned to any group',
      );
    });
  });

  describe('planStep — continuity 교차 검증', () => {
    const cyclic = [makeTask('task-0', ['task-1'], 0), makeTask('task-1', ['task-0'], 1)];

    function submitUpToContinuity(tasks: AtomicTask[]): { id: string; spec: Spec } {
      const spec = makeSpec(['AC0', 'AC1']);
      const id = start(spec);
      submit(id, [
        figureGround(spec),
        { principle: 'closure', atomicTasks: tasks },
        { principle: 'proximity', taskGroups: singleGroup(tasks) },
      ]);
      return { id, spec };
    }

    const claimsValid = {
      isValid: true,
      hasCycles: false,
      hasConflicts: false,
      topologicalOrder: ['task-0', 'task-1'],
      criticalPath: ['task-0', 'task-1'],
    };

    function expectRewound(id: string, r: ReturnType<typeof orch.planStep>): PlanningRewoundError {
      expect(r.ok).toBe(false);
      if (r.ok) throw new Error('expected rewind');
      expect(r.error).toBeInstanceOf(PlanningRewoundError);
      const session = sessions.get(id);
      expect(session.status).toBe('planning');
      expect(session.planningSteps.map((s) => s.principle)).toEqual(['figure_ground']);
      expect(session.currentStep).toBe(2);
      return r.error as PlanningRewoundError;
    }

    it('호출자는 유효하다는데 서버가 순환을 찾으면 closure 이전으로 되감는다', () => {
      const { id } = submitUpToContinuity(cyclic);
      const error = expectRewound(
        id,
        orch.planStep(id, { principle: 'continuity', dagValidation: claimsValid }),
      );

      expect(error.dagValidation.isValid).toBe(false);
      expect(error.dagValidation.cycleDetails?.join(' ')).toContain('task-0');
      expect(error.executeContext.currentPrinciple).toBe('closure');
      expect(error.executeContext.stepNumber).toBe(2);
    });

    it('호출자가 순환을 정직하게 보고해도 통과시키지 않고 되감는다', () => {
      const { id } = submitUpToContinuity(cyclic);
      const error = expectRewound(
        id,
        orch.planStep(id, {
          principle: 'continuity',
          dagValidation: {
            isValid: false,
            hasCycles: true,
            cycleDetails: ['task-0 → task-1 → task-0'],
            hasConflicts: false,
            topologicalOrder: [],
            criticalPath: [],
          },
        }),
      );
      expect(error.message).toContain('rewound to step 2');
    });

    it('서버는 유효하다는데 호출자가 무효라고 하면 호출자 보고를 담아 되감는다', () => {
      const { id } = submitUpToContinuity([makeTask('task-0', [], 0), makeTask('task-1', [], 1)]);
      const error = expectRewound(
        id,
        orch.planStep(id, {
          principle: 'continuity',
          dagValidation: {
            ...claimsValid,
            isValid: false,
            hasConflicts: true,
            conflictDetails: ['caller-side conflict'],
          },
        }),
      );
      expect(error.dagValidation.conflictDetails).toEqual(['caller-side conflict']);
    });

    it('되감은 뒤 dependsOn을 고쳐 closure부터 다시 내면 계획이 확정된다', () => {
      const { id, spec } = submitUpToContinuity(cyclic);
      orch.planStep(id, { principle: 'continuity', dagValidation: claimsValid });

      const fixed = [makeTask('task-0', [], 0), makeTask('task-1', ['task-0'], 1)];
      const [, closure, proximity, continuity] = planningSteps(spec, fixed);
      submit(id, [closure, proximity, continuity]);

      const r = orch.planComplete(id);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.executionPlan.dagValidation.isValid).toBe(true);
    });

    it('되감기를 이벤트로 남겨 재시작 후에도 figure_ground만 복원된다', () => {
      const { id } = submitUpToContinuity(cyclic);
      orch.planStep(id, { principle: 'continuity', dagValidation: claimsValid });

      const rewound = store
        .replay('execute', id)
        .filter((e) => e.eventType === EventType.EXECUTE_PLANNING_REWOUND);
      expect(rewound).toHaveLength(1);
      expect(rewound[0]!.payload).toMatchObject({
        keepSteps: 1,
        toPrinciple: 'closure',
        reason: 'server_detected_invalid',
      });

      const reloaded = new ExecuteSessionManager(store);
      reloaded.loadFromStore();
      const session = reloaded.get(id);
      expect(session.planningSteps.map((s) => s.principle)).toEqual(['figure_ground']);
      expect(session.currentStep).toBe(2);
    });

    it('되감은 뒤 다시 내서 확정한 세션도 재시작 후 같은 상태로 복원된다', () => {
      const { id, spec } = submitUpToContinuity(cyclic);
      orch.planStep(id, { principle: 'continuity', dagValidation: claimsValid });
      const fixed = [makeTask('task-0', [], 0), makeTask('task-1', ['task-0'], 1)];
      const [, closure, proximity, continuity] = planningSteps(spec, fixed);
      submit(id, [closure, proximity, continuity]);
      expect(orch.planComplete(id).ok).toBe(true);

      const live = sessions.get(id);
      const reloaded = new ExecuteSessionManager(store);
      reloaded.loadFromStore();
      const session = reloaded.get(id);
      expect(session.status).toBe(live.status);
      expect(session.planningSteps).toEqual(live.planningSteps);
      expect(session.currentStep).toBe(live.currentStep);
      expect(session.executionPlan?.dagValidation.isValid).toBe(true);
    });

    it('호출자가 틀린 위상 순서를 내도 서버 판정이 유효하면 받는다', () => {
      const { id } = submitUpToContinuity([makeTask('task-0', [], 0), makeTask('task-1', [], 1)]);
      const r = orch.planStep(id, {
        principle: 'continuity',
        dagValidation: {
          isValid: true,
          hasCycles: false,
          hasConflicts: false,
          topologicalOrder: ['task-1'],
          criticalPath: [],
        },
      });
      expect(r.ok).toBe(true);
    });
  });

  describe('planStep — 의존 경고와 closure 다시 내기', () => {
    /** 파일은 밝혔지만 앞 태스크 파일을 쓴다는 근거가 없는 여덟 태스크 일렬 계획 */
    const unsupportedChain: AtomicTask[] = Array.from({ length: 8 }, (_, i) => ({
      ...makeTask(`task-${i}`, i === 0 ? [] : [`task-${i - 1}`], 0),
      files: [`src/piece-${i}.ts`],
    }));
    const parallelTasks: AtomicTask[] = unsupportedChain.map((t) => ({ ...t, dependsOn: [] }));

    function submitClosure(tasks: AtomicTask[]) {
      const spec = makeSpec();
      const id = start(spec);
      submit(id, [figureGround(spec)]);
      return { id, spec, r: orch.planStep(id, { principle: 'closure', atomicTasks: tasks }) };
    }

    it('closure 응답에 일렬 계획과 근거 없는 의존 경고를 싣는다', () => {
      const { r } = submitClosure(unsupportedChain);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const kinds = r.value.dependencyWarnings?.map((w) => w.kind);
      expect(kinds?.filter((k) => k === 'linear_plan')).toHaveLength(1);
      expect(kinds?.filter((k) => k === 'unsupported_dependency')).toHaveLength(7);
    });

    it('근거 필드가 없는 옛 closure도 받고 의존 경고는 비어 있다', () => {
      const { r } = submitClosure(linearTasks);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.dependencyWarnings).toEqual([]);
    });

    it('closure가 아닌 중간 단계 응답에는 의존 경고를 싣지 않는다', () => {
      const { id } = submitClosure(unsupportedChain);
      const r = orch.planStep(id, {
        principle: 'proximity',
        taskGroups: singleGroup(unsupportedChain),
      });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.dependencyWarnings).toBeUndefined();
    });

    it('마지막 단계 응답에 경고를 다시 실어 plan_complete 전에 closure를 고칠 수 있게 한다', () => {
      const spec = makeSpec();
      const id = start(spec);
      const [fg, closure, proximity, continuity] = planningSteps(spec, unsupportedChain);
      submit(id, [fg, closure, proximity]);
      const r = orch.planStep(id, continuity);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.isLastStep).toBe(true);
      expect(r.value.dependencyWarnings?.length).toBeGreaterThan(0);
    });

    it('뒤 단계까지 낸 뒤 closure를 다시 내면 figure_ground까지 되감고 새 closure를 받는다', () => {
      const spec = makeSpec();
      const id = start(spec);
      const [fg, closure, proximity, continuity] = planningSteps(spec, unsupportedChain);
      submit(id, [fg, closure, proximity, continuity]);

      const r = orch.planStep(id, { principle: 'closure', atomicTasks: parallelTasks });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.dependencyWarnings).toEqual([]);
      expect(r.value.executeContext?.currentPrinciple).toBe('proximity');
      expect(sessions.get(id).planningSteps.map((step) => step.principle)).toEqual([
        'figure_ground',
        'closure',
      ]);

      const rewound = store
        .replay('execute', id)
        .filter((e) => e.eventType === EventType.EXECUTE_PLANNING_REWOUND);
      expect(rewound.at(-1)?.payload).toMatchObject({
        keepSteps: 1,
        toPrinciple: 'closure',
        reason: 'caller_resubmitted_closure',
      });

      const [, , newProximity, newContinuity] = planningSteps(spec, parallelTasks);
      submit(id, [newProximity, newContinuity]);
      const complete = orch.planComplete(id);
      expect(complete.ok).toBe(true);
      if (!complete.ok) return;
      expect(complete.value.dependencyWarnings).toEqual([]);
      expect(complete.value.executionPlan.parallelGroups).toHaveLength(1);
    });

    it('다시 낸 closure가 검증에 걸리면 앞서 낸 단계를 잃지 않는다', () => {
      const spec = makeSpec();
      const id = start(spec);
      const [fg, closure, proximity] = planningSteps(spec, unsupportedChain);
      submit(id, [fg, closure, proximity]);

      const r = orch.planStep(id, { principle: 'closure', atomicTasks: [] });
      expect(r.ok).toBe(false);
      expect(sessions.get(id).planningSteps.map((step) => step.principle)).toEqual([
        'figure_ground',
        'closure',
        'proximity',
      ]);
    });

    it('closure 앞 단계는 여전히 다시 낼 수 없다', () => {
      const { id, spec } = submitClosure(linearTasks);
      const r = orch.planStep(id, figureGround(spec));
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error).toBeInstanceOf(InvalidPlanningStepError);
    });
  });

  describe('planComplete', () => {
    it('단계가 모자라면 진행 수를 담아 막는다', () => {
      const spec = makeSpec();
      const id = start(spec);
      submit(id, [figureGround(spec)]);

      const r = orch.planComplete(id);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.message).toContain('1/4');
    });

    it('없는 세션이면 ExecuteSessionNotFoundError를 그대로 돌려준다', () => {
      const r = orch.planComplete('missing');
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error).toBeInstanceOf(ExecuteSessionNotFoundError);
    });

    it('저장된 continuity가 무효면 계획을 확정하지 않고 closure 이전으로 되감는다', () => {
      const spec = makeSpec(['AC0', 'AC1']);
      const cyclic = [makeTask('task-0', ['task-1'], 0), makeTask('task-1', ['task-0'], 1)];
      const id = start(spec);
      submit(id, [
        figureGround(spec),
        { principle: 'closure', atomicTasks: cyclic },
        { principle: 'proximity', taskGroups: singleGroup(cyclic) },
      ]);
      // 게이트가 생기기 전에 저장된 continuity를 흉내 낸다 — 오케스트레이터 검증을 건너뛴다
      sessions.addPlanningStep(id, {
        principle: 'continuity',
        dagValidation: {
          isValid: false,
          hasCycles: true,
          hasConflicts: false,
          topologicalOrder: [],
          criticalPath: [],
        },
      });

      const r = orch.planComplete(id);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error).toBeInstanceOf(PlanningRewoundError);
      const session = sessions.get(id);
      expect(session.status).toBe('planning');
      expect(session.executionPlan).toBeUndefined();
      expect(session.planningSteps.map((s) => s.principle)).toEqual(['figure_ground']);
    });

    it('호출자의 위상 순서 대신 서버가 다시 계산한 DAG로 계획을 짠다', () => {
      const spec = makeSpec();
      const id = start(spec);
      const [fg, closure, proximity] = planningSteps(spec);
      submit(id, [
        fg,
        closure,
        proximity,
        {
          principle: 'continuity',
          dagValidation: {
            isValid: true,
            hasCycles: false,
            hasConflicts: false,
            topologicalOrder: ['task-2', 'task-1', 'task-0'],
            criticalPath: [],
          },
        },
      ]);

      const r = orch.planComplete(id);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.executionPlan.dagValidation.topologicalOrder).toEqual([
        'task-0',
        'task-1',
        'task-2',
      ]);
      expect(r.value.executionPlan.parallelGroups).toEqual([['task-0'], ['task-1'], ['task-2']]);
    });

    it('model이 비어 있는 태스크만 힌트를 채우고 호출자가 준 값은 둔다', () => {
      const spec = makeSpec();
      const tasks = [
        { ...makeTask('task-0', [], 0), model: 'opus' as const },
        makeTask('task-1', ['task-0'], 1),
        makeTask('task-2', ['task-1'], 2),
      ];
      const id = start(spec);
      submit(id, planningSteps(spec, tasks));

      const r = orch.planComplete(id);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const [first, second] = r.value.executionPlan.atomicTasks;
      expect(first!.model).toBe('opus');
      expect(second!.model).toEqual(expect.any(String));
    });

    it('계획을 세션에 넣고 plan_complete로 넘기며 검증 이벤트를 남긴다', () => {
      const spec = makeSpec();
      const id = start(spec);
      submit(id, planningSteps(spec));

      const r = orch.planComplete(id);
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const session = sessions.get(id);
      expect(session.status).toBe('plan_complete');
      expect(session.executionPlan?.planId).toBe(r.value.executionPlan.planId);
      expect(r.value.executionPlan.specId).toBe(spec.metadata.specId);
      expect(r.value.executionPlan.classifiedACs).toHaveLength(3);

      const validated = store
        .replay('execute', id)
        .filter((e) => e.eventType === EventType.EXECUTE_PLAN_VALIDATED);
      expect(validated).toHaveLength(1);
      expect(validated[0]!.payload).toEqual({
        callerValid: true,
        serverValid: true,
        dependencyWarnings: [],
      });
    });

    it('의존 경고가 있어도 계획을 확정하고 경고를 함께 돌려준다', () => {
      const spec = makeSpec();
      const id = start(spec);
      const chain: AtomicTask[] = Array.from({ length: 8 }, (_, i) =>
        makeTask(`task-${i}`, i === 0 ? [] : [`task-${i - 1}`], 0),
      );
      submit(id, planningSteps(spec, chain));

      const r = orch.planComplete(id);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(sessions.get(id).status).toBe('plan_complete');
      expect(r.value.dependencyWarnings.map((w) => w.kind)).toEqual(['linear_plan']);

      const validated = store
        .replay('execute', id)
        .filter((e) => e.eventType === EventType.EXECUTE_PLAN_VALIDATED);
      expect(validated[0]!.payload).toMatchObject({ dependencyWarnings: ['linear_plan'] });

      const again = orch.planComplete(id);
      expect(again.ok && again.value.dependencyWarnings.map((w) => w.kind)).toEqual([
        'linear_plan',
      ]);
    });
  });
});
