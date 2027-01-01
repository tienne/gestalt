import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createExecuteFixture,
  figureGround,
  planningSteps,
  linearTasks,
  makeSpec,
  makeTask,
  type ExecuteFixture,
} from '../../helpers/execute-fixture.js';
import { BANNED_SURFACE_TERMS } from '#core/gestalt/surface-labels.js';
import { executeInputSchema } from '../../../src/mcp/schemas.js';
import type { AtomicTask, Spec } from '#core/core/types.js';

/**
 * plan_step, plan_complete를 핸들러 입구(handleExecutePassthrough)에서 부른다.
 * 엔진 테스트가 못 보는 부분, 즉 stepResult 재조립과 응답 모양, nextAction 안내를 본다.
 */

interface PlanStepResponse {
  error?: string;
  status?: string;
  stepsCompleted?: number;
  isLastStep?: boolean;
  executeContext?: Record<string, unknown>;
  nextAction?: string;
  nextActionParams?: { sessionId: string };
  rewoundToStep?: number;
  cycleDetails?: string[];
  conflictDetails?: string[];
  hint?: string;
  dependencyWarnings?: Array<{ kind: string }>;
}

interface PlanCompleteResponse {
  error?: string;
  status?: string;
  planSummary?: {
    totalTasks: number;
    groupCount: number;
    criticalPathLength: number;
    parallelGroupCount: number;
  };
  executionPlan?: {
    totalTasks: number;
    dagValid: boolean;
    atomicTasks: Array<{ taskId: string; model?: string }>;
    dagValidation: { topologicalOrder: string[] };
    parallelGroups?: string[][];
  };
  nextAction?: string;
  hint?: string;
  dependencyWarnings?: Array<{ kind: string }>;
}

describe('ges_execute plan_step 핸들러', () => {
  let fx: ExecuteFixture;

  beforeEach(() => {
    fx = createExecuteFixture('handlers-planning');
  });
  afterEach(() => fx.close());

  it('sessionId가 없으면 에러를 돌려준다', async () => {
    const res = await fx.call<PlanStepResponse>({
      action: 'plan_step',
      stepResult: figureGround(fx.startedSession().spec),
    });
    expect(res.error).toContain('sessionId is required');
  });

  it('stepResult가 없으면 에러를 돌려준다', async () => {
    const { sessionId } = fx.startedSession();
    const res = await fx.call<PlanStepResponse>({ action: 'plan_step', sessionId });
    expect(res.error).toContain('stepResult is required');
  });

  it.each(['figure_ground', 'closure', 'proximity', 'continuity'] as const)(
    '%s 원리의 결과 필드가 빠지면 엔진까지 안 가고 막는다',
    async (principle) => {
      const { sessionId } = fx.startedSession();
      const res = await fx.call<PlanStepResponse>({
        action: 'plan_step',
        sessionId,
        stepResult: { principle },
      });
      expect(res.error).toContain('Invalid stepResult');
      expect(fx.engine.getSession(sessionId).planningSteps).toHaveLength(0);
    },
  );

  it('중간 단계면 planning 상태와 다음 단계 컨텍스트를 돌려준다', async () => {
    const { sessionId, spec } = fx.startedSession();
    const res = await fx.call<PlanStepResponse>({
      action: 'plan_step',
      sessionId,
      stepResult: figureGround(spec),
    });

    expect(res.status).toBe('planning');
    expect(res.stepsCompleted).toBe(1);
    expect(res.isLastStep).toBe(false);
    expect(res.nextAction).toBe('plan_step');
    expect(res.nextActionParams?.sessionId).toBe(sessionId);
    expect(res.executeContext?.planningPrompt).toEqual(expect.any(String));
  });

  it('verbose=false면 프롬프트 필드를 걷어낸다', async () => {
    const { sessionId, spec } = fx.startedSession();
    const res = await fx.call<PlanStepResponse>({
      action: 'plan_step',
      sessionId,
      verbose: false,
      stepResult: figureGround(spec),
    });

    expect(res.executeContext).toBeDefined();
    expect(res.executeContext).not.toHaveProperty('planningPrompt');
    expect(res.executeContext).not.toHaveProperty('systemPrompt');
  });

  it('executeContext의 원리 필드는 단계 라벨로 바뀌어 나간다', async () => {
    const { sessionId, spec } = fx.startedSession();
    const res = await fx.call<PlanStepResponse>({
      action: 'plan_step',
      sessionId,
      stepResult: figureGround(spec),
    });

    expect(res.executeContext).not.toHaveProperty('currentPrinciple');
    expect(res.executeContext).not.toHaveProperty('principleStrategy');
    expect(res.executeContext?.currentStage).toEqual(expect.any(String));
  });

  it('네 번째 단계를 내면 planning_complete와 plan_complete 안내를 돌려준다', async () => {
    const { sessionId, spec } = fx.startedSession();
    const steps = planningSteps(spec);
    let res: PlanStepResponse = {};
    for (const step of steps) {
      res = await fx.call<PlanStepResponse>({ action: 'plan_step', sessionId, stepResult: step });
    }

    expect(res.status).toBe('planning_complete');
    expect(res.isLastStep).toBe(true);
    expect(res.stepsCompleted).toBe(4);
    expect(res.nextAction).toBe('plan_complete');
    expect(res.nextActionParams).toEqual({ sessionId });
    expect(res).not.toHaveProperty('executeContext');
  });

  it('순서가 어긋난 단계는 엔진 에러 메시지를 그대로 돌려준다', async () => {
    const { sessionId, spec } = fx.startedSession();
    const [, closure] = planningSteps(spec);
    const res = await fx.call<PlanStepResponse>({
      action: 'plan_step',
      sessionId,
      stepResult: closure,
    });
    expect(res.error).toContain('Expected principle "figure_ground"');
  });
});

describe('버그 수정 표시와 계획 프롬프트', () => {
  let fx: ExecuteFixture;
  let home: string;

  // 막힌 태스크가 홈에 사용자 결정으로 남는다. 같은 워커의 다른 테스트가 읽지 않게 홈을 따로 쓴다
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'handlers-planning-bugfix-'));
    vi.stubEnv('GESTALT_HOME', home);
    fx = createExecuteFixture('handlers-planning-bugfix');
  });
  afterEach(() => {
    fx.close();
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });

  // 계획을 한 번에 낼 때 쓰는 프롬프트와 closure 단계만 낼 때 쓰는 프롬프트
  async function planningPrompts(spec: Spec): Promise<string[]> {
    const started = await fx.call<PlanStepResponse & { sessionId: string }>({
      action: 'start',
      spec: executeInputSchema.parse({ action: 'start', spec }).spec,
    });
    const closure = await fx.call<PlanStepResponse>({
      action: 'plan_step',
      sessionId: started.sessionId,
      stepResult: figureGround(spec),
    });
    return [
      started.executeContext!['planSubmitPrompt'] as string,
      closure.executeContext!['planningPrompt'] as string,
    ];
  }

  it('버그 수정 스펙이면 재현 태스크를 맨 앞에 두라는 지시가 실리고 아니면 실리지 않는다', async () => {
    const spec = makeSpec();
    const plain = await planningPrompts(spec);
    const unmarked = await planningPrompts({ ...spec, bugfix: false });
    const bugfix = await planningPrompts({ ...spec, bugfix: true });

    expect(unmarked).toEqual(plain);
    for (const [i, prompt] of bugfix.entries()) {
      expect(prompt).toContain('The first item of atomicTasks must be a reproduction task');
      expect(prompt).toContain('미증명');
      expect(prompt).toContain(
        'Every other task that changes code depends on the reproduction task',
      );
      expect(prompt).toContain('submit the task as completed, and let the fix tasks go on');
      expect(prompt).toContain('dependsOn [], sourceAC [], sourceACIds [] and isImplicit false');
      expect(prompt).toMatch(
        /When there are two or more, pick one to run last and make it depend on every other fix task.*decides whether the bug is gone/,
      );
      expect(prompt).toContain(
        'A fix task is any other task that changes product code, not only tests or docs',
      );
      expect(prompt).toContain(
        'In its dependencyEvidence put the files those tasks change in uses',
      );
      expect(prompt).toContain('This adds no dependency between the other fix tasks');
      expect(prompt).toMatch(
        /or the only fix task when there is one, lists the AC of the bug in sourceAC and sourceACIds.*unless the reproduction task recorded 미증명, run the reproduction test after the fix.*if it still fails after further fixing, submit the task as failed instead of completed/,
      );
      expect(prompt).toContain(
        'If the reproduction task recorded 미증명, do not submit failed because of that test',
      );
      expect(prompt).toContain(
        'If the test cannot run or stops before its assertion for a reason unrelated to the code, submit completed, start output with 미증명, and do not say it passed',
      );
      expect(plain[i]).not.toMatch(/reproduc|미증명/i);

      // 표시가 있을 때 더해진 줄만 걷으면 표시가 없을 때와 같다
      const plainLines = new Set(plain[i]!.split('\n'));
      const added = prompt.split('\n').filter((line) => !plainLines.has(line));
      expect(added).toHaveLength(5);
      expect(
        prompt
          .split('\n')
          .filter((line) => !added.includes(line))
          .join('\n'),
      ).toBe(plain[i]);
    }
  });

  it('재현 태스크를 앞에 둔 계획은 의존 경고 없이 확정되고 재현 태스크만 먼저 열린다', async () => {
    const spec: Spec = { ...makeSpec(['버그가 고쳐진다']), bugfix: true };
    const { sessionId } = fx.startedSession(spec);
    const repro: AtomicTask = {
      ...makeTask('task-0', [], 0),
      sourceAC: [],
      isImplicit: false,
      files: ['tests/bug.test.ts'],
    };
    const fix: AtomicTask = {
      ...makeTask('task-1', ['task-0'], 0),
      files: ['src/bug.ts'],
      dependencyEvidence: [
        { taskId: 'task-0', uses: ['tests/bug.test.ts'], reason: '재현 테스트로 수정을 확인한다' },
      ],
    };
    let res: PlanStepResponse = {};
    for (const step of planningSteps(spec, [repro, fix])) {
      res = await fx.call<PlanStepResponse>({ action: 'plan_step', sessionId, stepResult: step });
    }
    expect(res).not.toHaveProperty('dependencyWarnings');

    const done = await fx.call<PlanCompleteResponse>({ action: 'plan_complete', sessionId });
    expect(done.executionPlan!.dagValidation.topologicalOrder).toEqual(['task-0', 'task-1']);
    expect(done.executionPlan!.parallelGroups).toEqual([['task-0'], ['task-1']]);
  });

  it('재현 태스크를 파일 없이 completed로 내도 수정 태스크가 이어진다', async () => {
    const spec: Spec = { ...makeSpec(['버그가 고쳐진다']), bugfix: true };
    const { sessionId } = fx.executingSession(
      [
        { ...makeTask('task-0', [], 0), sourceAC: [], isImplicit: false, files: [] },
        makeTask('task-1', ['task-0'], 0),
      ],
      spec,
    );
    const res = await fx.call<{ nextTaskIds?: string[] }>({
      action: 'execute_task',
      sessionId,
      taskResult: {
        taskId: 'task-0',
        status: 'completed',
        output: '미증명: 배포 환경에서만 나는 문제라 로컬에서 돌리지 못했다',
        artifacts: [],
        noCodeChange: true,
      },
    });
    expect(res).not.toHaveProperty('error');
    expect(res.nextTaskIds).toEqual(['task-1']);
  });

  interface TaskResponse {
    error?: string;
    nextTaskIds?: string[];
    blockedTasks?: Array<{ taskId: string }>;
    taskAttempts?: { remaining: number; blocked: boolean };
  }

  const bugfixSpec = (): Spec => ({ ...makeSpec(['버그가 고쳐진다']), bugfix: true });

  /** 재현(task-0), 나란히 도는 수정 둘(task-1, task-2), 판정하는 수정(task-3), 문서(task-4) */
  function multiFixTasks(): AtomicTask[] {
    const uses = (taskId: string, file: string) => ({
      taskId,
      uses: [file],
      reason: '결과를 쓴다',
    });
    const reproduced = uses('task-0', 'tests/bug.test.ts');
    return [
      {
        ...makeTask('task-0', [], 0),
        sourceAC: [],
        isImplicit: false,
        files: ['tests/bug.test.ts'],
      },
      {
        ...makeTask('task-1', ['task-0'], 0),
        files: ['src/parse.ts'],
        dependencyEvidence: [reproduced],
      },
      {
        ...makeTask('task-2', ['task-0'], 0),
        files: ['src/format.ts'],
        dependencyEvidence: [reproduced],
      },
      {
        ...makeTask('task-3', ['task-1', 'task-2'], 0),
        files: ['src/bug.ts'],
        dependencyEvidence: [uses('task-1', 'src/parse.ts'), uses('task-2', 'src/format.ts')],
      },
      {
        ...makeTask('task-4', ['task-3'], 0),
        files: ['docs/bug.md'],
        dependencyEvidence: [uses('task-3', 'src/bug.ts')],
      },
    ];
  }

  const submit = (sessionId: string, taskId: string, status: 'completed' | 'failed', output = '') =>
    fx.call<TaskResponse>({
      action: 'execute_task',
      sessionId,
      taskResult: {
        taskId,
        status,
        output,
        artifacts: [],
        ...(status === 'completed' ? { noCodeChange: true } : {}),
      },
    });

  it('판정 태스크가 다른 수정 태스크에 의존하는 계획은 의존 경고 없이 확정되고 맨 뒤에 열린다', async () => {
    const spec = bugfixSpec();
    const { sessionId } = fx.startedSession(spec);
    let res: PlanStepResponse = {};
    for (const step of planningSteps(spec, multiFixTasks())) {
      res = await fx.call<PlanStepResponse>({ action: 'plan_step', sessionId, stepResult: step });
    }
    expect(res).not.toHaveProperty('error');
    expect(res).not.toHaveProperty('dependencyWarnings');

    const done = await fx.call<PlanCompleteResponse>({ action: 'plan_complete', sessionId });
    expect(done.executionPlan!.parallelGroups).toEqual([
      ['task-0'],
      ['task-1', 'task-2'],
      ['task-3'],
      ['task-4'],
    ]);
  });

  it('앞의 수정 태스크를 completed로 내야 판정 태스크가 열리고 failed면 안 열린다', async () => {
    const { sessionId } = fx.executingSession(multiFixTasks(), bugfixSpec());
    await submit(sessionId, 'task-0', 'completed', 'reproduced');
    await submit(
      sessionId,
      'task-1',
      'completed',
      '재현 테스트는 아직 실패한다. task-3이 판정한다',
    );

    expect((await submit(sessionId, 'task-2', 'failed')).nextTaskIds).toEqual(['task-2']);
    expect((await submit(sessionId, 'task-2', 'completed')).nextTaskIds).toEqual(['task-3']);
  });

  it('판정 태스크를 failed로 내면 그 태스크만 남고 다시 고쳐 completed로 내면 이어진다', async () => {
    const { sessionId } = fx.executingSession(multiFixTasks(), bugfixSpec());
    for (const id of ['task-0', 'task-1', 'task-2']) await submit(sessionId, id, 'completed');

    const failed = await submit(sessionId, 'task-3', 'failed', '고친 뒤에도 재현됨');
    expect(failed).not.toHaveProperty('error');
    expect(failed.nextTaskIds).toEqual(['task-3']);
    expect(failed.taskAttempts).toMatchObject({ remaining: 2, blocked: false });

    const fixed = await submit(sessionId, 'task-3', 'completed', '고친 뒤 통과');
    expect(fixed.nextTaskIds).toEqual(['task-4']);
  });

  it('판정 태스크를 연속 세 번 failed로 내면 막히고 의존하는 태스크도 안 열린다', async () => {
    const { sessionId } = fx.executingSession(multiFixTasks(), bugfixSpec());
    for (const id of ['task-0', 'task-1', 'task-2']) await submit(sessionId, id, 'completed');

    await submit(sessionId, 'task-3', 'failed');
    await submit(sessionId, 'task-3', 'failed');
    const blocked = await submit(sessionId, 'task-3', 'failed', '고친 뒤에도 재현됨');
    expect(blocked.taskAttempts).toMatchObject({ remaining: 0, blocked: true });
    expect(blocked.blockedTasks).toMatchObject([{ taskId: 'task-3' }]);
    expect(blocked.nextTaskIds ?? []).toEqual([]);
    expect((await submit(sessionId, 'task-3', 'completed')).error).toContain('is blocked after 3');
  });
});

describe('ges_execute plan_complete 핸들러', () => {
  let fx: ExecuteFixture;

  beforeEach(() => {
    fx = createExecuteFixture('handlers-plan-complete');
  });
  afterEach(() => fx.close());

  async function runAllSteps(tasks = linearTasks): Promise<string> {
    const { sessionId, spec } = fx.startedSession();
    for (const step of planningSteps(spec, tasks)) {
      await fx.call({ action: 'plan_step', sessionId, stepResult: step });
    }
    return sessionId;
  }

  it('sessionId가 없으면 에러를 돌려준다', async () => {
    const res = await fx.call<PlanCompleteResponse>({ action: 'plan_complete' });
    expect(res.error).toContain('sessionId is required');
  });

  it('플래닝이 덜 끝났으면 에러를 돌려준다', async () => {
    const { sessionId, spec } = fx.startedSession();
    await fx.call({ action: 'plan_step', sessionId, stepResult: figureGround(spec) });

    const res = await fx.call<PlanCompleteResponse>({ action: 'plan_complete', sessionId });
    expect(res.error).toContain('1/4');
  });

  it('planSummary와 executionPlan 숫자가 서로 맞고 execute_start를 안내한다', async () => {
    const sessionId = await runAllSteps();
    const res = await fx.call<PlanCompleteResponse>({ action: 'plan_complete', sessionId });

    expect(res.status).toBe('plan_complete');
    expect(res.planSummary).toEqual({
      totalTasks: 3,
      groupCount: 1,
      criticalPathLength: res.executionPlan!.dagValidation.topologicalOrder.length,
      parallelGroupCount: expect.any(Number),
    });
    expect(res.executionPlan?.totalTasks).toBe(3);
    expect(res.executionPlan?.dagValid).toBe(true);
    expect(res.nextAction).toBe('execute_start');
  });

  it('응답의 atomicTasks에는 서버가 붙인 model 힌트가 들어 있다', async () => {
    const sessionId = await runAllSteps();
    const res = await fx.call<PlanCompleteResponse>({ action: 'plan_complete', sessionId });

    expect(res.executionPlan!.atomicTasks).toHaveLength(3);
    for (const task of res.executionPlan!.atomicTasks) {
      expect(task.model).toEqual(expect.any(String));
    }
  });

  it('완료 후 세션이 plan_complete로 넘어가 plan_step을 더 받지 않는다', async () => {
    const sessionId = await runAllSteps();
    await fx.call({ action: 'plan_complete', sessionId });
    expect(fx.engine.getSession(sessionId).status).toBe('plan_complete');

    const res = await fx.call<PlanStepResponse>({
      action: 'plan_step',
      sessionId,
      stepResult: figureGround(fx.engine.getSession(sessionId).spec),
    });
    expect(res.error).toContain('not in planning state');
  });

  it('같은 선행 태스크를 기다리는 태스크끼리 한 병렬 그룹으로 묶인다', async () => {
    const diamond = [
      makeTask('task-0', [], 0),
      makeTask('task-1', ['task-0'], 1),
      makeTask('task-2', ['task-0'], 2),
    ];
    const { sessionId, spec } = fx.startedSession();
    for (const step of planningSteps(spec, diamond)) {
      await fx.call({ action: 'plan_step', sessionId, stepResult: step });
    }
    const res = await fx.call<PlanCompleteResponse>({ action: 'plan_complete', sessionId });

    expect(res.executionPlan?.parallelGroups).toEqual([['task-0'], ['task-1', 'task-2']]);
    expect(res.planSummary?.parallelGroupCount).toBe(2);
  });
});

describe('ges_execute 무효 DAG 되감기', () => {
  let fx: ExecuteFixture;
  const cyclic = [
    makeTask('task-0', ['task-1'], 0),
    makeTask('task-1', ['task-0'], 1),
    makeTask('task-2', [], 2),
  ];

  beforeEach(() => {
    fx = createExecuteFixture('handlers-dag-rewind');
  });
  afterEach(() => fx.close());

  async function upToProximity(): Promise<string> {
    const { sessionId, spec } = fx.startedSession();
    const [fg, , proximity] = planningSteps(spec, cyclic);
    await fx.call({ action: 'plan_step', sessionId, stepResult: fg });
    await fx.call({
      action: 'plan_step',
      sessionId,
      stepResult: { principle: 'closure', atomicTasks: cyclic },
    });
    await fx.call({ action: 'plan_step', sessionId, stepResult: proximity });
    return sessionId;
  }

  function expectRewoundResponse(res: PlanStepResponse & { status?: string }, sessionId: string) {
    expect(res.error).toContain('Dependency DAG is invalid');
    expect(res.status).toBe('plan_rewound');
    expect(res.rewoundToStep).toBe(2);
    expect(res.nextAction).toBe('plan_step');
    expect(res.nextActionParams).toEqual({ sessionId });
    expect(res.executeContext).toBeDefined();
    for (const term of BANNED_SURFACE_TERMS) {
      expect(`${res.error} ${res.hint}`.toLowerCase()).not.toContain(term);
    }
    expect(fx.engine.getSession(sessionId).planningSteps).toHaveLength(1);
  }

  it('호출자가 isValid:false를 정직하게 보고하면 순환 경로를 담아 closure로 돌려보낸다', async () => {
    const sessionId = await upToProximity();
    const res = await fx.call<PlanStepResponse>({
      action: 'plan_step',
      sessionId,
      stepResult: {
        principle: 'continuity',
        dagValidation: {
          isValid: false,
          hasCycles: true,
          cycleDetails: ['task-0 → task-1 → task-0'],
          hasConflicts: false,
          topologicalOrder: [],
          criticalPath: [],
        },
      },
    });

    expectRewoundResponse(res, sessionId);
    expect(res.cycleDetails?.join(' ')).toContain('task-0');
  });

  it('서버만 순환을 찾아도 같은 응답으로 돌려보낸다', async () => {
    const sessionId = await upToProximity();
    const res = await fx.call<PlanStepResponse>({
      action: 'plan_step',
      sessionId,
      stepResult: {
        principle: 'continuity',
        dagValidation: {
          isValid: true,
          hasCycles: false,
          hasConflicts: false,
          topologicalOrder: ['task-0', 'task-1', 'task-2'],
          criticalPath: [],
        },
      },
    });

    expectRewoundResponse(res, sessionId);
    expect(res.cycleDetails?.join(' ')).toContain('task-0');
  });

  it('plan_complete도 저장된 무효 계획을 확정하지 않고 되감는다', async () => {
    const sessionId = await upToProximity();
    fx.engine.getSessionManager().addPlanningStep(sessionId, {
      principle: 'continuity',
      dagValidation: {
        isValid: false,
        hasCycles: true,
        hasConflicts: false,
        topologicalOrder: [],
        criticalPath: [],
      },
    });

    const res = await fx.call<PlanStepResponse>({ action: 'plan_complete', sessionId });

    expectRewoundResponse(res, sessionId);
    expect(fx.engine.getSession(sessionId).status).toBe('planning');
  });

  it('verbose=false면 되감기 응답의 executeContext에서도 프롬프트를 걷어낸다', async () => {
    const sessionId = await upToProximity();
    const res = await fx.call<PlanStepResponse>({
      action: 'plan_step',
      sessionId,
      verbose: false,
      stepResult: {
        principle: 'continuity',
        dagValidation: {
          isValid: false,
          hasCycles: true,
          hasConflicts: false,
          topologicalOrder: [],
          criticalPath: [],
        },
      },
    });

    expect(res.executeContext).not.toHaveProperty('planningPrompt');
  });
});

describe('ges_execute 의존 경고', () => {
  let fx: ExecuteFixture;

  beforeEach(() => {
    fx = createExecuteFixture('handlers-dependency-warnings');
  });
  afterEach(() => fx.close());

  /** 파일을 밝혔지만 서로 쓰는 게 없는 여덟 태스크를 한 줄로 이은 계획 */
  const unsupportedChain: AtomicTask[] = Array.from({ length: 8 }, (_, i) => ({
    ...makeTask(`task-${i}`, i === 0 ? [] : [`task-${i - 1}`], 0),
    files: [`src/piece-${i}.ts`],
  }));

  async function submitClosure(tasks: AtomicTask[]) {
    const { sessionId, spec } = fx.startedSession();
    await fx.call({ action: 'plan_step', sessionId, stepResult: figureGround(spec) });
    const res = await fx.call<PlanStepResponse>({
      action: 'plan_step',
      sessionId,
      stepResult: { principle: 'closure', atomicTasks: tasks },
    });
    return { sessionId, spec, res };
  }

  it('closure 응답에 의존 경고와 closure를 다시 내는 안내를 싣는다', async () => {
    const { res } = await submitClosure(unsupportedChain);

    expect(res.status).toBe('planning');
    expect(res.dependencyWarnings?.map((w) => w.kind)).toContain('linear_plan');
    expect(res.hint).toContain('closure');
  });

  it('경고가 없으면 dependencyWarnings 필드를 싣지 않는다', async () => {
    const { res } = await submitClosure(linearTasks);

    expect(res.status).toBe('planning');
    expect(res).not.toHaveProperty('dependencyWarnings');
  });

  it('closure에 담은 files와 dependencyEvidence가 세션 계획까지 남는다', async () => {
    const tasks: AtomicTask[] = [
      { ...makeTask('task-0', [], 0), files: ['src/types.ts'] },
      {
        ...makeTask('task-1', ['task-0'], 1),
        files: ['src/service.ts'],
        dependencyEvidence: [{ taskId: 'task-0', uses: ['src/types.ts#Config'], reason: 'import' }],
      },
    ];
    const { sessionId } = await submitClosure(tasks);

    const closure = fx.engine
      .getSession(sessionId)
      .planningSteps.find((s) => s.principle === 'closure');
    expect(closure && 'atomicTasks' in closure && closure.atomicTasks[1]).toMatchObject({
      files: ['src/service.ts'],
      dependencyEvidence: [{ taskId: 'task-0', uses: ['src/types.ts#Config'] }],
    });
  });

  it('MCP 입력 스키마가 files와 dependencyEvidence를 걷어내지 않는다', () => {
    const task = {
      ...makeTask('task-1', ['task-0'], 0),
      files: ['src/service.ts'],
      dependencyEvidence: [{ taskId: 'task-0', uses: ['src/types.ts'], reason: 'import' }],
    };
    const parsed = executeInputSchema.parse({
      action: 'plan_step',
      sessionId: 's',
      stepResult: { principle: 'closure', atomicTasks: [task] },
    });

    expect(parsed.stepResult?.atomicTasks?.[0]).toMatchObject({
      files: task.files,
      dependencyEvidence: task.dependencyEvidence,
    });
  });

  it('plan_complete는 경고가 남아도 계획을 확정하고 경고를 함께 돌려준다', async () => {
    const { sessionId, spec } = fx.startedSession();
    for (const step of planningSteps(spec, unsupportedChain)) {
      await fx.call({ action: 'plan_step', sessionId, stepResult: step });
    }
    const res = await fx.call<PlanCompleteResponse>({ action: 'plan_complete', sessionId });

    expect(res.status).toBe('plan_complete');
    expect(res.nextAction).toBe('execute_start');
    expect(res.dependencyWarnings?.map((w) => w.kind)).toContain('unsupported_dependency');
    expect(res.hint).toContain('dependencyWarnings');
  });

  it('경고가 없는 plan_complete 응답에는 필드를 싣지 않는다', async () => {
    const { sessionId, spec } = fx.startedSession();
    for (const step of planningSteps(spec, linearTasks)) {
      await fx.call({ action: 'plan_step', sessionId, stepResult: step });
    }
    const res = await fx.call<PlanCompleteResponse>({ action: 'plan_complete', sessionId });

    expect(res.status).toBe('plan_complete');
    expect(res).not.toHaveProperty('dependencyWarnings');
  });
});
