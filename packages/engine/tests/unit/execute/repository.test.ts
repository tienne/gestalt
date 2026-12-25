import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  ExecuteSessionRepository,
  buildShortCircuitEvaluation,
} from '#engine/execute/repository.js';
import { hasFailedAcCheck } from '#engine/execute/ac-checks.js';
import { EventType } from '#core/events/types.js';
import { ExecuteSessionManager } from '#engine/execute/session.js';
import { EventStore } from '#core/events/store.js';
import type {
  ExecuteSession,
  Spec,
  PlanningStepResult,
  ExecutionPlan,
  TaskExecutionResult,
  EvaluationResult,
  StructuralResult,
  FixTask,
  AtomicTask,
  TaskGroup,
} from '#core/core/types.js';
import { validateDAG } from '#engine/execute/dag-validator.js';
import { existsSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const createTestSpec = (): Spec => ({
  version: '1.0',
  goal: 'Test goal',
  constraints: ['C1', 'C2'],
  acceptanceCriteria: ['AC0', 'AC1', 'AC2'],
  ontologySchema: {
    entities: [{ name: 'User', description: 'A user', attributes: ['id', 'name'] }],
    relations: [{ from: 'User', to: 'User', type: 'follows' }],
  },
  gestaltAnalysis: [{ principle: 'closure' as const, finding: 'Test finding', confidence: 0.9 }],
  metadata: {
    specId: `spec-${randomUUID()}`,
    interviewSessionId: `interview-${randomUUID()}`,
    resolutionScore: 0.85,
    generatedAt: new Date().toISOString(),
  },
});

const figureGroundStep: PlanningStepResult = {
  principle: 'figure_ground',
  classifiedACs: [
    {
      acIndex: 0,
      acText: 'AC0',
      classification: 'figure',
      priority: 'critical',
      reasoning: 'Core',
    },
    {
      acIndex: 1,
      acText: 'AC1',
      classification: 'figure',
      priority: 'high',
      reasoning: 'Important',
    },
    {
      acIndex: 2,
      acText: 'AC2',
      classification: 'ground',
      priority: 'medium',
      reasoning: 'Nice to have',
    },
  ],
};

const closureStep: PlanningStepResult = {
  principle: 'closure',
  atomicTasks: [
    {
      taskId: 'task-0',
      title: 'Setup',
      description: 'Setup project',
      sourceAC: [0],
      isImplicit: false,
      estimatedComplexity: 'low',
      dependsOn: [],
    },
    {
      taskId: 'task-1',
      title: 'Core',
      description: 'Core feature',
      sourceAC: [0, 1],
      isImplicit: false,
      estimatedComplexity: 'high',
      dependsOn: ['task-0'],
    },
    {
      taskId: 'task-2',
      title: 'Polish',
      description: 'Nice to have',
      sourceAC: [2],
      isImplicit: false,
      estimatedComplexity: 'low',
      dependsOn: ['task-1'],
    },
  ],
};

const proximityStep: PlanningStepResult = {
  principle: 'proximity',
  taskGroups: [
    {
      groupId: 'group-0',
      name: 'Infrastructure',
      domain: 'setup',
      taskIds: ['task-0'],
      reasoning: 'Setup tasks',
    },
    {
      groupId: 'group-1',
      name: 'Features',
      domain: 'core',
      taskIds: ['task-1', 'task-2'],
      reasoning: 'Feature tasks',
    },
  ],
};

const continuityStep: PlanningStepResult = {
  principle: 'continuity',
  dagValidation: {
    isValid: true,
    hasCycles: false,
    hasConflicts: false,
    topologicalOrder: ['task-0', 'task-1', 'task-2'],
    criticalPath: ['task-0', 'task-1', 'task-2'],
  },
};

describe('ExecuteSessionRepository', () => {
  let store: EventStore;
  let repo: ExecuteSessionRepository;
  let manager: ExecuteSessionManager;
  let dbPath: string;

  beforeEach(() => {
    dbPath = `.gestalt-test/execute-repo-${randomUUID()}.db`;
    store = new EventStore(dbPath);
    repo = new ExecuteSessionRepository(store);
    manager = new ExecuteSessionManager(store);
  });

  afterEach(() => {
    store.close();
    try {
      if (existsSync(dbPath)) rmSync(dbPath);
      if (existsSync(dbPath + '-wal')) rmSync(dbPath + '-wal');
      if (existsSync(dbPath + '-shm')) rmSync(dbPath + '-shm');
    } catch {
      /* ignore */
    }
  });

  it('returns null for non-existent session', () => {
    expect(repo.reconstruct('non-existent')).toBeNull();
  });

  it('reconstructs a basic planning session', () => {
    const spec = createTestSpec();
    const session = manager.create(spec);

    const reconstructed = repo.reconstruct(session.sessionId);

    expect(reconstructed).not.toBeNull();
    expect(reconstructed!.sessionId).toBe(session.sessionId);
    expect(reconstructed!.specId).toBe(spec.metadata.specId);
    expect(reconstructed!.status).toBe('planning');
    expect(reconstructed!.spec.goal).toBe('Test goal');
    expect(reconstructed!.spec.acceptanceCriteria).toEqual([
      { id: 'AC-1', criterion: 'AC0', verifyBy: 'manual' },
      { id: 'AC-2', criterion: 'AC1', verifyBy: 'manual' },
      { id: 'AC-3', criterion: 'AC2', verifyBy: 'manual' },
    ]);
  });

  it('humanEye가 없던 옛 시작 이벤트를 다시 읽으면 AC에 humanEye 키가 안 생긴다', () => {
    const { sessionId } = manager.create(createTestSpec());
    for (const ac of repo.reconstruct(sessionId)!.spec.acceptanceCriteria) {
      expect(ac).not.toHaveProperty('humanEye');
    }
  });

  it('reconstructs planning steps', () => {
    const spec = createTestSpec();
    const session = manager.create(spec);
    manager.addPlanningStep(session.sessionId, figureGroundStep);
    manager.addPlanningStep(session.sessionId, closureStep);

    const reconstructed = repo.reconstruct(session.sessionId);

    expect(reconstructed!.planningSteps).toHaveLength(2);
    expect(reconstructed!.planningSteps[0]!.principle).toBe('figure_ground');
    expect(reconstructed!.planningSteps[1]!.principle).toBe('closure');
    expect(reconstructed!.currentStep).toBe(3);

    // Verify full data is preserved
    const fg = reconstructed!.planningSteps[0] as typeof figureGroundStep;
    expect(fg.classifiedACs).toHaveLength(3);
    expect(fg.classifiedACs[0]!.acText).toBe('AC0');
  });

  it('reconstructs plan_complete with ExecutionPlan', () => {
    const spec = createTestSpec();
    const session = manager.create(spec);
    manager.addPlanningStep(session.sessionId, figureGroundStep);
    manager.addPlanningStep(session.sessionId, closureStep);
    manager.addPlanningStep(session.sessionId, proximityStep);
    manager.addPlanningStep(session.sessionId, continuityStep);

    const plan: ExecutionPlan = {
      planId: randomUUID(),
      specId: spec.metadata.specId,
      classifiedACs: figureGroundStep.classifiedACs,
      atomicTasks: closureStep.atomicTasks,
      taskGroups: proximityStep.taskGroups,
      dagValidation: continuityStep.dagValidation,
      createdAt: new Date().toISOString(),
    };
    manager.completePlan(session.sessionId, plan);

    const reconstructed = repo.reconstruct(session.sessionId);

    expect(reconstructed!.status).toBe('plan_complete');
    expect(reconstructed!.executionPlan).toBeDefined();
    expect(reconstructed!.executionPlan!.atomicTasks).toHaveLength(3);
    expect(reconstructed!.executionPlan!.taskGroups).toHaveLength(2);
  });

  it('reconstructs executing session with task results', () => {
    const spec = createTestSpec();
    const session = manager.create(spec);
    manager.addPlanningStep(session.sessionId, figureGroundStep);
    manager.addPlanningStep(session.sessionId, closureStep);
    manager.addPlanningStep(session.sessionId, proximityStep);
    manager.addPlanningStep(session.sessionId, continuityStep);

    const plan: ExecutionPlan = {
      planId: randomUUID(),
      specId: spec.metadata.specId,
      classifiedACs: figureGroundStep.classifiedACs,
      atomicTasks: closureStep.atomicTasks,
      taskGroups: proximityStep.taskGroups,
      dagValidation: continuityStep.dagValidation,
      createdAt: new Date().toISOString(),
    };
    manager.completePlan(session.sessionId, plan);
    manager.startExecution(session.sessionId);

    const result: TaskExecutionResult = {
      taskId: 'task-0',
      status: 'completed',
      output: 'Setup done with TypeScript config',
      artifacts: ['tsconfig.json', 'package.json'],
    };
    manager.addTaskResult(session.sessionId, result);

    const reconstructed = repo.reconstruct(session.sessionId);

    expect(reconstructed!.status).toBe('executing');
    expect(reconstructed!.taskResults).toHaveLength(1);
    expect(reconstructed!.taskResults[0]!.taskId).toBe('task-0');
    expect(reconstructed!.taskResults[0]!.output).toBe('Setup done with TypeScript config');
    expect(reconstructed!.taskResults[0]!.artifacts).toEqual(['tsconfig.json', 'package.json']);
  });

  it('reconstructs completed session with evaluation', () => {
    const spec = createTestSpec();
    const session = manager.create(spec);
    manager.addPlanningStep(session.sessionId, figureGroundStep);
    manager.addPlanningStep(session.sessionId, closureStep);
    manager.addPlanningStep(session.sessionId, proximityStep);
    manager.addPlanningStep(session.sessionId, continuityStep);

    const plan: ExecutionPlan = {
      planId: randomUUID(),
      specId: spec.metadata.specId,
      classifiedACs: figureGroundStep.classifiedACs,
      atomicTasks: closureStep.atomicTasks,
      taskGroups: proximityStep.taskGroups,
      dagValidation: continuityStep.dagValidation,
      createdAt: new Date().toISOString(),
    };
    manager.completePlan(session.sessionId, plan);
    manager.startExecution(session.sessionId);
    manager.addTaskResult(session.sessionId, {
      taskId: 'task-0',
      status: 'completed',
      output: 'Done',
      artifacts: [],
    });
    manager.addTaskResult(session.sessionId, {
      taskId: 'task-1',
      status: 'completed',
      output: 'Done',
      artifacts: [],
    });
    manager.addTaskResult(session.sessionId, {
      taskId: 'task-2',
      status: 'completed',
      output: 'Done',
      artifacts: [],
    });

    const evaluation: EvaluationResult = {
      verifications: [
        { acIndex: 0, satisfied: true, evidence: [{ kind: 'note', text: 'All good' }], gaps: [] },
        { acIndex: 1, satisfied: true, evidence: [{ kind: 'note', text: 'All good' }], gaps: [] },
        {
          acIndex: 2,
          satisfied: false,
          evidence: [{ kind: 'note', text: 'Partial' }],
          gaps: ['Missing polish'],
        },
      ],
      overallScore: 0.85,
      goalAlignment: 0.9,
      recommendations: ['Add more polish'],
    };
    manager.completeEvaluation(session.sessionId, evaluation);

    const reconstructed = repo.reconstruct(session.sessionId);

    expect(reconstructed!.status).toBe('completed');
    expect(reconstructed!.evaluationResult).toBeDefined();
    expect(reconstructed!.evaluationResult!.overallScore).toBe(0.85);
    expect(reconstructed!.evaluationResult!.verifications).toHaveLength(3);
    expect(reconstructed!.evaluationResult!.recommendations).toEqual(['Add more polish']);
  });

  it('문자열 근거가 든 옛 평가 이벤트는 note 하나로 읽히고 점수와 satisfied는 그대로다', () => {
    const { sessionId } = manager.create(createTestSpec());
    const legacy = {
      verifications: [
        { acIndex: 0, satisfied: true, evidence: '구현됨', gaps: [] },
        { acIndex: 1, satisfied: false, evidence: '', gaps: ['빠짐'] },
      ],
      overallScore: 0.9,
      goalAlignment: 0.85,
      recommendations: [],
    };
    store.append('execute', sessionId, EventType.EXECUTE_EVALUATION_COMPLETED, {
      evaluationResult: legacy,
    });

    const result = repo.reconstruct(sessionId)!.evaluationResult!;
    expect(result).toMatchObject({ overallScore: 0.9, goalAlignment: 0.85 });
    expect(result.verifications.map((v) => [v.satisfied, v.evidence])).toEqual([
      [true, [{ kind: 'note', text: '구현됨' }]],
      [false, []],
    ]);
  });

  it('채점자 선언과 selfGraded를 되살리고 칸이 없는 옛 이벤트는 비워 둔다', () => {
    const base = { verifications: [], overallScore: 1, goalAlignment: 1, recommendations: [] };
    const restore = (extra: Partial<EvaluationResult>) => {
      const { sessionId } = manager.create(createTestSpec());
      store.append('execute', sessionId, EventType.EXECUTE_EVALUATION_COMPLETED, {
        evaluationResult: { ...base, ...extra },
      });
      return repo.reconstruct(sessionId)!.evaluationResult!;
    };
    const declared: Partial<EvaluationResult> = {
      grader: { mode: 'same_session', reason: '서브에이전트 도구가 없다' },
      selfGraded: true,
    };
    expect(restore(declared)).toMatchObject(declared);
    expect(restore({ grader: { mode: 'subagent' }, selfGraded: false }).selfGraded).toBe(false);
    expect(restore({})).not.toHaveProperty('selfGraded');
    expect(restore({})).not.toHaveProperty('grader');
  });

  it('문자열 근거가 든 옛 사람 확인 거절과 수정 초기화 이벤트도 note로 읽는다', () => {
    const legacy = {
      verifications: [{ acIndex: 0, acId: 'AC-1', satisfied: false, evidence: '봤음', gaps: [] }],
      overallScore: 0.9,
      goalAlignment: 0.85,
      recommendations: [],
    };
    const note = [{ kind: 'note', text: '봤음' }];

    const asked = manager.create(createTestSpec()).sessionId;
    store.append('execute', asked, EventType.EXECUTE_HUMAN_EYE_RESOLVED, {
      acIds: ['AC-1'],
      requestedAt: 't1',
      status: 'rejected',
      failedAcIds: ['AC-1'],
      answeredAt: 't2',
      evaluationResult: legacy,
    });
    const rejected = repo.reconstruct(asked)!;
    expect(rejected.humanEyeCheck).toMatchObject({ status: 'rejected', failedAcIds: ['AC-1'] });
    expect(rejected.evaluationResult!.verifications[0]!.evidence).toEqual(note);

    const reset = manager.create(createTestSpec()).sessionId;
    store.append('execute', reset, EventType.EVOLVE_STRUCTURAL_FIX_COMPLETED, {
      resetState: {
        evaluateStage: null,
        structuralResult: null,
        evaluationResult: legacy,
        status: 'executing',
      },
    });
    const result = repo.reconstruct(reset)!.evaluationResult!;
    expect(result).toMatchObject({ overallScore: 0.9, goalAlignment: 0.85 });
    expect(result.verifications[0]).toMatchObject({ satisfied: false, evidence: note });
  });

  it('사유가 없는 옛 scoreAdjustment는 명령 검사 실패로 읽는다', () => {
    const { sessionId } = manager.create(createTestSpec());
    const scoreAdjustment = { reportedScore: 1, appliedScore: 0.9, overriddenAcIds: ['AC-1'] };
    const complete = (adjustment: EvaluationResult['scoreAdjustment']) => {
      store.append('execute', sessionId, EventType.EXECUTE_EVALUATION_COMPLETED, {
        evaluationResult: {
          verifications: [],
          overallScore: 0.9,
          goalAlignment: 1,
          recommendations: [],
          scoreAdjustment: adjustment,
        },
      });
      return hasFailedAcCheck(repo.reconstruct(sessionId)!);
    };
    expect(complete(scoreAdjustment)).toBe(true);
    expect(complete({ ...scoreAdjustment, reasons: { 'AC-1': ['evidence'] } })).toBe(false);
    expect(complete({ ...scoreAdjustment, reasons: { 'AC-1': ['evidence', 'ac_check'] } })).toBe(
      true,
    );
  });

  it('구조 검사 실패로 끝난 평가도 근거가 note 배열이고 옛 문자열 이벤트와 같게 읽힌다', () => {
    const { sessionId, spec } = manager.create(createTestSpec());
    const built = buildShortCircuitEvaluation(spec, 'lint 실패');
    expect(built.verifications.map((v) => v.evidence)).toEqual(
      spec.acceptanceCriteria.map(() => [
        { kind: 'note', text: 'Short-circuited due to structural failure' },
      ]),
    );
    store.append('execute', sessionId, EventType.EVALUATE_SHORT_CIRCUITED, {
      reason: 'lint 실패',
      evaluationResult: {
        ...built,
        verifications: built.verifications.map((v) => ({
          ...v,
          evidence: 'Short-circuited due to structural failure',
        })),
      },
    });
    expect(repo.reconstruct(sessionId)!.evaluationResult).toEqual(built);
  });

  it('사람 확인 대기와 거절을 이벤트로 되살리고 새 평가를 시작하면 지운다', () => {
    const { sessionId } = manager.create(createTestSpec());
    expect(repo.reconstruct(sessionId)).not.toHaveProperty('humanEyeCheck');

    const request = { acIds: ['AC-1', 'AC-2'], requestedAt: 't1' };
    manager.requestHumanEye(sessionId, request);
    expect(repo.reconstruct(sessionId)!.humanEyeCheck).toEqual({ ...request, status: 'waiting' });

    const evaluationResult: EvaluationResult = {
      verifications: [{ acIndex: 0, acId: 'AC-1', satisfied: false, evidence: [], gaps: ['g'] }],
      overallScore: 1,
      goalAlignment: 1,
      recommendations: [],
    };
    manager.resolveHumanEye(sessionId, {
      ...request,
      status: 'rejected',
      failedAcIds: ['AC-1'],
      answeredAt: 't2',
      evaluationResult,
    });
    const rejected = repo.reconstruct(sessionId)!;
    expect(rejected.humanEyeCheck).toEqual({
      ...request,
      status: 'rejected',
      failedAcIds: ['AC-1'],
      answeredAt: 't2',
    });
    expect(rejected.evaluationResult).toEqual(evaluationResult);
    expect(manager.get(sessionId).humanEyeCheck).toEqual(rejected.humanEyeCheck);

    manager.startStructuralEvaluation(sessionId, []);
    expect(repo.reconstruct(sessionId)!.humanEyeCheck).toBeUndefined();
    expect(manager.get(sessionId).humanEyeCheck).toBeUndefined();
  });

  it('lists all session IDs', () => {
    manager.create(createTestSpec());
    manager.create(createTestSpec());

    const ids = repo.list();
    expect(ids).toHaveLength(2);
  });

  it('reconstructs all sessions', () => {
    manager.create(createTestSpec());
    manager.create(createTestSpec());

    const sessions = repo.reconstructAll();
    expect(sessions).toHaveLength(2);
  });

  it('reconstructs from a fresh EventStore (simulates restart)', () => {
    const spec = createTestSpec();
    const session = manager.create(spec);
    manager.addPlanningStep(session.sessionId, figureGroundStep);
    manager.addPlanningStep(session.sessionId, closureStep);
    manager.addPlanningStep(session.sessionId, proximityStep);
    manager.addPlanningStep(session.sessionId, continuityStep);

    const plan: ExecutionPlan = {
      planId: randomUUID(),
      specId: spec.metadata.specId,
      classifiedACs: figureGroundStep.classifiedACs,
      atomicTasks: closureStep.atomicTasks,
      taskGroups: proximityStep.taskGroups,
      dagValidation: continuityStep.dagValidation,
      createdAt: new Date().toISOString(),
    };
    manager.completePlan(session.sessionId, plan);
    manager.startExecution(session.sessionId);
    manager.addTaskResult(session.sessionId, {
      taskId: 'task-0',
      status: 'completed',
      output: 'Persisted output',
      artifacts: ['file.ts'],
    });

    // Simulate restart
    store.close();
    const newStore = new EventStore(dbPath);
    const newRepo = new ExecuteSessionRepository(newStore);

    const reconstructed = newRepo.reconstruct(session.sessionId);

    expect(reconstructed).not.toBeNull();
    expect(reconstructed!.spec.goal).toBe('Test goal');
    expect(reconstructed!.planningSteps).toHaveLength(4);
    expect(reconstructed!.executionPlan).toBeDefined();
    expect(reconstructed!.status).toBe('executing');
    expect(reconstructed!.taskResults).toHaveLength(1);
    expect(reconstructed!.taskResults[0]!.output).toBe('Persisted output');
    expect(reconstructed!.taskResults[0]!.artifacts).toEqual(['file.ts']);

    newStore.close();
  });

  it('ExecuteSessionManager.loadFromStore() restores sessions into memory', () => {
    const spec = createTestSpec();
    const session = manager.create(spec);
    manager.addPlanningStep(session.sessionId, figureGroundStep);

    // Simulate restart
    store.close();
    const newStore = new EventStore(dbPath);
    const newManager = new ExecuteSessionManager(newStore);
    newManager.loadFromStore();

    const restored = newManager.get(session.sessionId);
    expect(restored.specId).toBe(spec.metadata.specId);
    expect(restored.planningSteps).toHaveLength(1);
    expect(restored.spec.goal).toBe('Test goal');

    newStore.close();
  });

  it('handles failed session reconstruction', () => {
    const spec = createTestSpec();
    const session = manager.create(spec);
    manager.fail(session.sessionId, 'Something went wrong');

    const reconstructed = repo.reconstruct(session.sessionId);

    expect(reconstructed!.status).toBe('failed');
  });

  it('replay 후 completedTaskIds가 completed 상태 태스크만 정확히 복원한다 (재시작 시뮬레이션)', () => {
    const spec = createTestSpec();
    const session = manager.create(spec);
    manager.addPlanningStep(session.sessionId, figureGroundStep);
    manager.addPlanningStep(session.sessionId, closureStep);
    manager.addPlanningStep(session.sessionId, proximityStep);
    manager.addPlanningStep(session.sessionId, continuityStep);

    const plan: ExecutionPlan = {
      planId: randomUUID(),
      specId: spec.metadata.specId,
      classifiedACs: figureGroundStep.classifiedACs,
      atomicTasks: closureStep.atomicTasks,
      taskGroups: proximityStep.taskGroups,
      dagValidation: continuityStep.dagValidation,
      createdAt: new Date().toISOString(),
    };
    manager.completePlan(session.sessionId, plan);
    manager.startExecution(session.sessionId);

    // task-0: completed, task-1: failed(재시도 전), task-2: completed
    manager.addTaskResult(session.sessionId, {
      taskId: 'task-0',
      status: 'completed',
      output: 'Done',
      artifacts: [],
    });
    manager.addTaskResult(session.sessionId, {
      taskId: 'task-1',
      status: 'failed',
      output: 'Error occurred',
      artifacts: [],
    });
    manager.addTaskResult(session.sessionId, {
      taskId: 'task-2',
      status: 'completed',
      output: 'Done',
      artifacts: [],
    });

    const liveSession = manager.get(session.sessionId);
    expect([...liveSession.completedTaskIds].sort()).toEqual(['task-0', 'task-2']);
    expect(liveSession.completedTaskIds).not.toContain('task-1');

    // Simulate restart: 새 EventStore/Repository로 replay
    store.close();
    const newStore = new EventStore(dbPath);
    const newRepo = new ExecuteSessionRepository(newStore);

    const reconstructed = newRepo.reconstruct(session.sessionId);

    expect(reconstructed).not.toBeNull();
    expect([...reconstructed!.completedTaskIds].sort()).toEqual(['task-0', 'task-2']);
    expect(reconstructed!.completedTaskIds).not.toContain('task-1');
    expect(reconstructed!.taskResults).toHaveLength(3);

    newStore.close();
  });

  it('evolve_fix로 리셋된 evaluateStage/structuralResult/evaluationResult/status가 replay 후에도 라이브 세션과 일치한다 (재시작 시뮬레이션)', () => {
    const spec = createTestSpec();
    const session = manager.create(spec);
    manager.addPlanningStep(session.sessionId, figureGroundStep);
    manager.addPlanningStep(session.sessionId, closureStep);
    manager.addPlanningStep(session.sessionId, proximityStep);
    manager.addPlanningStep(session.sessionId, continuityStep);

    const plan: ExecutionPlan = {
      planId: randomUUID(),
      specId: spec.metadata.specId,
      classifiedACs: figureGroundStep.classifiedACs,
      atomicTasks: closureStep.atomicTasks,
      taskGroups: proximityStep.taskGroups,
      dagValidation: continuityStep.dagValidation,
      createdAt: new Date().toISOString(),
    };
    manager.completePlan(session.sessionId, plan);
    manager.startExecution(session.sessionId);
    manager.addTaskResult(session.sessionId, {
      taskId: 'task-0',
      status: 'completed',
      output: 'Done',
      artifacts: [],
    });

    // Structural 평가 실패 상태를 만든다
    manager.startStructuralEvaluation(session.sessionId);
    const structuralResult: StructuralResult = {
      commands: [{ name: 'test', command: 'pnpm test', exitCode: 1, output: 'FAIL' }],
      allPassed: false,
    };
    manager.completeStructuralStage(session.sessionId, structuralResult);

    // evaluationResult도 채워 넣어 리셋 전/후 값이 실제로 달라지는지 검증한다
    const evaluationResult: EvaluationResult = {
      verifications: [
        {
          acIndex: 0,
          satisfied: false,
          evidence: [{ kind: 'note', text: 'n/a' }],
          gaps: ['broken'],
        },
      ],
      overallScore: 0.4,
      goalAlignment: 0.5,
      recommendations: ['Fix structural issues first'],
    };
    manager.completeEvaluation(session.sessionId, evaluationResult);

    // 리셋 전: evaluateStage/structuralResult/evaluationResult가 모두 채워져 있음을 확인
    const beforeFix = manager.get(session.sessionId);
    expect(beforeFix.evaluateStage).toBe('complete');
    expect(beforeFix.structuralResult).toBeDefined();
    expect(beforeFix.evaluationResult).toBeDefined();

    // evolve_fix 흐름: fix 시작 → completeStructuralFix로 상태 리셋 + resetState 이벤트 기록
    manager.startStructuralFix(session.sessionId);
    const fixTasks: FixTask[] = [
      {
        taskId: 'task-0',
        failedCommand: 'pnpm test',
        errorOutput: 'FAIL',
        fixDescription: 'Fixed the failing test',
        artifacts: ['src/foo.ts'],
      },
    ];
    manager.completeStructuralFix(session.sessionId, fixTasks);

    const liveSession = manager.get(session.sessionId);
    expect(liveSession.evaluateStage).toBeUndefined();
    expect(liveSession.structuralResult).toBeUndefined();
    expect(liveSession.evaluationResult).toBeUndefined();
    expect(liveSession.status).toBe('executing');

    // Simulate restart: 새 EventStore/Repository로 replay
    store.close();
    const newStore = new EventStore(dbPath);
    const newRepo = new ExecuteSessionRepository(newStore);

    const reconstructed = newRepo.reconstruct(session.sessionId);

    expect(reconstructed).not.toBeNull();
    expect(reconstructed!.evaluateStage).toBe(liveSession.evaluateStage);
    expect(reconstructed!.structuralResult).toBe(liveSession.structuralResult);
    expect(reconstructed!.evaluationResult).toBe(liveSession.evaluationResult);
    expect(reconstructed!.status).toBe(liveSession.status);

    // 명시적으로도 undefined/'executing' 확인 (undefined가 null 등으로 오염되지 않았는지)
    expect(reconstructed!.evaluateStage).toBeUndefined();
    expect(reconstructed!.structuralResult).toBeUndefined();
    expect(reconstructed!.evaluationResult).toBeUndefined();
    expect(reconstructed!.status).toBe('executing');

    newStore.close();
  });
});

// 다이아몬드 DAG: p-0 → {p-1, p-2} → p-3 (p-0 완료 시 ready가 2개)
const parallelTasks: AtomicTask[] = [
  {
    taskId: 'p-0',
    title: 'Root',
    description: 'Root task',
    sourceAC: [0],
    isImplicit: false,
    estimatedComplexity: 'low',
    dependsOn: [],
  },
  {
    taskId: 'p-1',
    title: 'Branch A',
    description: 'Branch A',
    sourceAC: [1],
    isImplicit: false,
    estimatedComplexity: 'medium',
    dependsOn: ['p-0'],
  },
  {
    taskId: 'p-2',
    title: 'Branch B',
    description: 'Branch B',
    sourceAC: [1],
    isImplicit: false,
    estimatedComplexity: 'medium',
    dependsOn: ['p-0'],
  },
  {
    taskId: 'p-3',
    title: 'Join',
    description: 'Join task',
    sourceAC: [2],
    isImplicit: false,
    estimatedComplexity: 'low',
    dependsOn: ['p-1', 'p-2'],
  },
];

const parallelGroups: TaskGroup[] = [
  {
    groupId: 'pg-0',
    name: 'All',
    domain: 'core',
    taskIds: ['p-0', 'p-1', 'p-2', 'p-3'],
    reasoning: 'single group',
  },
];

describe('ExecuteSessionRepository — ready set(nextTaskIds) replay', () => {
  let store: EventStore;
  let manager: ExecuteSessionManager;
  let dbPath: string;

  beforeEach(() => {
    dbPath = `.gestalt-test/execute-repo-ready-${randomUUID()}.db`;
    store = new EventStore(dbPath);
    manager = new ExecuteSessionManager(store);
  });

  afterEach(() => {
    store.close();
    try {
      if (existsSync(dbPath)) rmSync(dbPath);
      if (existsSync(dbPath + '-wal')) rmSync(dbPath + '-wal');
      if (existsSync(dbPath + '-shm')) rmSync(dbPath + '-shm');
    } catch {
      /* ignore */
    }
  });

  /** 병렬 DAG 플랜으로 executing 상태 세션을 만든다 */
  function startParallelSession(): string {
    const spec = createTestSpec();
    const session = manager.create(spec);
    const dag = validateDAG(parallelTasks, parallelGroups);
    const plan: ExecutionPlan = {
      planId: randomUUID(),
      specId: spec.metadata.specId,
      classifiedACs: figureGroundStep.classifiedACs,
      atomicTasks: parallelTasks,
      taskGroups: parallelGroups,
      dagValidation: dag,
      createdAt: new Date().toISOString(),
    };
    manager.completePlan(session.sessionId, plan);
    manager.startExecution(session.sessionId);
    return session.sessionId;
  }

  const completed = (taskId: string): TaskExecutionResult => ({
    taskId,
    status: 'completed',
    output: `${taskId} done`,
    artifacts: [`src/${taskId}.ts`],
  });

  it('옛 세션과 막힌 세션을 이벤트로 복원한다', () => {
    const failed = (taskId: string): TaskExecutionResult => ({
      taskId,
      status: 'failed',
      output: `${taskId} 실패`,
      artifacts: [],
    });
    // 계획은 복원할 때 id가 채워져 여기서 만든 픽스처와 다르다. 막힘과는 상관없어 뺀다
    const comparable = (session: ExecuteSession) => ({
      ...session,
      updatedAt: '',
      executionPlan: undefined,
    });
    /** 저장된 이벤트만으로 세션을 다시 만든다 */
    const replayed = (sessionId: string) =>
      comparable(new ExecuteSessionRepository(store).reconstruct(sessionId)!);
    const live = (sessionId: string) => comparable(manager.get(sessionId));
    // 세션과 시작 이벤트가 시각을 따로 읽어 createdAt이 1ms 어긋날 수 있다. 만드는 동안만 시계를 멈춘다
    const startWithFrozenClock = () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        return startParallelSession();
      } finally {
        vi.useRealTimers();
      }
    };

    // 막힘 이벤트가 없던 버전이 남긴 세션. 대조 실패 이벤트만 있다
    const old = startWithFrozenClock();
    manager.addTaskResult(old, completed('p-0'));
    store.append('execute', old, EventType.EXECUTE_TASK_VERIFICATION_FAILED, {
      taskId: 'p-1',
      failed: [{ path: 'src/p-1.ts', status: 'unchanged' }],
      failedCount: 1,
    });
    const restoredOld = replayed(old);
    expect(restoredOld.taskBlocks).toBeUndefined();
    expect(restoredOld.nextTaskIds).toEqual(['p-1', 'p-2']);
    expect(restoredOld.taskFailures).toMatchObject({ 'p-1': { count: 1 } });

    const blocked = startWithFrozenClock();
    manager.addTaskResult(blocked, completed('p-0'));
    manager.addTaskResult(blocked, failed('p-1'));
    manager.recordVerificationFailure(blocked, {
      taskId: 'p-1',
      failed: [{ path: 'src/p-1.ts', status: 'unchanged' }],
      failedCount: 1,
    });
    // git 오류는 실패로 안 센다
    manager.recordVerificationFailure(blocked, {
      taskId: 'p-1',
      failed: [],
      failedCount: 0,
      error: 'git 실패',
    });
    expect(manager.get(blocked).taskBlocks).toBeUndefined();
    manager.addTaskResult(blocked, failed('p-1'));
    expect(manager.get(blocked).nextTaskIds).toEqual(['p-2']);
    expect(replayed(blocked)).toEqual(live(blocked));

    for (const choice of ['skip', 'manual', 'retry'] as const) {
      const { blockId } = manager.get(blocked).taskBlocks!.at(-1)!;
      expect(manager.resolveTaskBlock(blocked, blockId, choice)).toBe(true);
      expect(manager.resolveTaskBlock(blocked, blockId, choice)).toBe(false);
      expect(replayed(blocked)).toEqual(live(blocked));
      for (let i = 0; i < 3; i++) manager.addTaskResult(blocked, failed('p-1'));
    }
    const { blockId } = manager.get(blocked).taskBlocks!.at(-1)!;
    manager.resolveTaskBlock(blocked, blockId, 'abort');
    expect(replayed(blocked)).toEqual(live(blocked));
    expect(replayed(blocked)).toMatchObject({
      status: 'failed',
      terminationReason: 'blocked_task_abort',
    });
  });

  it('재실행에서 이어진 실패도 복원하면 같은 막힘이 된다', () => {
    const sessionId = startParallelSession();
    manager.addTaskResult(sessionId, completed('p-0'));
    manager.addTaskResult(sessionId, completed('p-1'));
    manager.startReExecution(sessionId, ['p-1']);
    const failed: TaskExecutionResult = { ...completed('p-1'), status: 'failed', output: '깨졌다' };
    const comparable = ({
      taskBlocks,
      taskFailures,
      taskResults,
      nextTaskIds,
    }: ExecuteSession) => ({
      taskBlocks,
      taskFailures,
      taskResults,
      nextTaskIds,
    });
    const expectReplayed = () =>
      expect(comparable(new ExecuteSessionRepository(store).reconstruct(sessionId)!)).toEqual(
        comparable(manager.get(sessionId)),
      );

    manager.addEvolveTaskResult(sessionId, failed);
    manager.addEvolveTaskResult(sessionId, failed);
    expect(manager.get(sessionId).taskFailures).toMatchObject({ 'p-1': { count: 2 } });
    expect(manager.get(sessionId).taskBlocks).toBeUndefined();
    expectReplayed();

    manager.addEvolveTaskResult(sessionId, failed);
    expect(manager.get(sessionId).taskBlocks).toMatchObject([{ taskId: 'p-1', failures: 3 }]);
    expectReplayed();
  });

  it('replay 후 nextTaskIds/nextTaskId가 라이브 세션과 일치한다 (재시작 시뮬레이션)', () => {
    const sessionId = startParallelSession();
    manager.addTaskResult(sessionId, completed('p-0'));

    const liveSession = manager.get(sessionId);
    // 다이아몬드 루트가 끝났으니 두 브랜치가 동시에 착수 가능
    expect(liveSession.nextTaskIds).toEqual(['p-1', 'p-2']);
    expect(liveSession.nextTaskId).toBe('p-1');

    // Simulate restart: 새 EventStore/Repository로 replay
    store.close();
    const newStore = new EventStore(dbPath);
    const newRepo = new ExecuteSessionRepository(newStore);

    const reconstructed = newRepo.reconstruct(sessionId);

    expect(reconstructed).not.toBeNull();
    expect(reconstructed!.nextTaskIds).toEqual(liveSession.nextTaskIds);
    expect(reconstructed!.nextTaskId).toEqual(liveSession.nextTaskId);

    newStore.close();
  });

  it('replay 세션의 nextTaskId가 null이 아니다 (replay 미갱신 결함 회귀 방지)', () => {
    const sessionId = startParallelSession();
    manager.addTaskResult(sessionId, completed('p-0'));

    store.close();
    const newStore = new EventStore(dbPath);
    const newRepo = new ExecuteSessionRepository(newStore);

    const reconstructed = newRepo.reconstruct(sessionId);

    expect(reconstructed).not.toBeNull();
    expect(reconstructed!.nextTaskId).not.toBeNull();
    expect(reconstructed!.nextTaskId).toBe('p-1');
    expect(reconstructed!.nextTaskIds.length).toBeGreaterThanOrEqual(2);

    newStore.close();
  });

  it('여러 태스크 완료 후에도 replay가 라이브 세션과 일치한다', () => {
    const sessionId = startParallelSession();
    manager.addTaskResult(sessionId, completed('p-0'));
    manager.addTaskResult(sessionId, completed('p-1'));

    const liveSession = manager.get(sessionId);
    // p-2 미완료라 합류 태스크 p-3은 아직 막혀 있다
    expect(liveSession.nextTaskIds).toEqual(['p-2']);
    expect(liveSession.nextTaskId).toBe('p-2');

    store.close();
    const newStore = new EventStore(dbPath);
    const newRepo = new ExecuteSessionRepository(newStore);

    const reconstructed = newRepo.reconstruct(sessionId);

    expect(reconstructed!.nextTaskIds).toEqual(liveSession.nextTaskIds);
    expect(reconstructed!.nextTaskId).toEqual(liveSession.nextTaskId);

    newStore.close();
  });

  it('failed 태스크가 섞여도 replay가 라이브 세션과 일치한다 (completed-only 기준)', () => {
    const sessionId = startParallelSession();
    manager.addTaskResult(sessionId, completed('p-0'));
    manager.addTaskResult(sessionId, {
      taskId: 'p-1',
      status: 'failed',
      output: 'Error occurred',
      artifacts: [],
    });

    const liveSession = manager.get(sessionId);
    // 실패한 p-1은 재시도 대상으로 ready에 남고, 의존하는 p-3은 막혀 있다
    expect(liveSession.nextTaskIds).toEqual(['p-1', 'p-2']);
    expect(liveSession.nextTaskId).toBe('p-1');

    store.close();
    const newStore = new EventStore(dbPath);
    const newRepo = new ExecuteSessionRepository(newStore);

    const reconstructed = newRepo.reconstruct(sessionId);

    expect(reconstructed!.nextTaskIds).toEqual(liveSession.nextTaskIds);
    expect(reconstructed!.nextTaskId).toEqual(liveSession.nextTaskId);

    newStore.close();
  });

  it('모든 태스크 완료 후 replay에서도 ready가 비고 nextTaskId가 null이다', () => {
    const sessionId = startParallelSession();
    for (const taskId of ['p-0', 'p-1', 'p-2', 'p-3']) {
      manager.addTaskResult(sessionId, completed(taskId));
    }

    const liveSession = manager.get(sessionId);
    expect(liveSession.nextTaskIds).toEqual([]);
    expect(liveSession.nextTaskId).toBeNull();

    store.close();
    const newStore = new EventStore(dbPath);
    const newRepo = new ExecuteSessionRepository(newStore);

    const reconstructed = newRepo.reconstruct(sessionId);

    expect(reconstructed!.nextTaskIds).toEqual([]);
    expect(reconstructed!.nextTaskId).toBeNull();

    newStore.close();
  });

  it('loadFromStore()로 복원한 세션도 nextTaskIds를 갖는다', () => {
    const sessionId = startParallelSession();
    manager.addTaskResult(sessionId, completed('p-0'));

    store.close();
    const newStore = new EventStore(dbPath);
    const newManager = new ExecuteSessionManager(newStore);
    newManager.loadFromStore();

    const restored = newManager.get(sessionId);
    expect(restored.nextTaskIds).toEqual(['p-1', 'p-2']);
    expect(restored.nextTaskId).toBe('p-1');

    newStore.close();
  });
});
