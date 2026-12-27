import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { isOk, isErr } from '#core/core/result.js';
import { normalizeAcceptanceCriteria } from '#core/core/acceptance-criteria.js';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  EvidenceItemInput,
  Spec,
  FigureGroundResult,
  ClosureResult,
  ProximityResult,
  ContinuityResult,
  TaskExecutionResult,
  EvaluationResult,
  StructuralResult,
} from '#core/core/types.js';
import { asRequested } from '../../helpers/structural.js';
import { handleEvaluate } from '../../../src/mcp/tools/execute/evaluate.js';
import type { IHostAdapter } from '../../../src/mcp/host-adapter.js';
import { executeInputSchema, type ExecuteInput } from '../../../src/mcp/schemas.js';
import {
  createExecuteFixture,
  type ExecuteFixture,
  makeSpec,
  makeTask,
} from '../../helpers/execute-fixture.js';
import { createFakeRepo, cleanupFakeRepos, type FakeRepo } from '../../helpers/fake-repo.js';
import { codeGraphEngine } from '#code-graph/code-graph/index.js';
import type { BlastRadiusResult } from '#code-graph/code-graph/types.js';
import { CODE_EVIDENCE, FIXTURE_EVIDENCE } from '../../helpers/evidence.js';
import { answerBlockedTask, listBlockedTasks } from '#engine/execute/blocked-task-pending.js';
import type { EvaluatorPacket } from '#engine/execute/evaluator-packet.js';
import type { AgentRegistry } from '#engine/agent/registry.js';

function createTestSpec(): Spec {
  return {
    version: '1.0.0',
    goal: 'Build a user authentication system',
    constraints: ['Must use JWT', 'Must support OAuth2'],
    acceptanceCriteria: [
      'Users can register with email/password',
      'Users can login and receive JWT',
      'Users can reset password via email',
      'OAuth2 login with Google supported',
    ],
    ontologySchema: {
      entities: [
        { name: 'User', description: 'System user', attributes: ['email', 'password', 'role'] },
        {
          name: 'Token',
          description: 'JWT token',
          attributes: ['accessToken', 'refreshToken', 'expiresAt'],
        },
      ],
      relations: [{ from: 'User', to: 'Token', type: 'has_many' }],
    },
    gestaltAnalysis: [
      {
        principle: 'closure' as const,
        finding: 'Password reset flow needs email service',
        confidence: 0.9,
      },
    ],
    metadata: {
      specId: randomUUID(),
      interviewSessionId: randomUUID(),
      resolutionScore: 0.85,
      generatedAt: new Date().toISOString(),
    },
  };
}

function createFigureGroundResult(): FigureGroundResult {
  return {
    principle: 'figure_ground',
    classifiedACs: [
      {
        acIndex: 0,
        acText: 'Users can register with email/password',
        classification: 'figure',
        priority: 'critical',
        reasoning: 'Core feature',
      },
      {
        acIndex: 1,
        acText: 'Users can login and receive JWT',
        classification: 'figure',
        priority: 'critical',
        reasoning: 'Core feature',
      },
      {
        acIndex: 2,
        acText: 'Users can reset password via email',
        classification: 'ground',
        priority: 'medium',
        reasoning: 'Supplementary',
      },
      {
        acIndex: 3,
        acText: 'OAuth2 login with Google supported',
        classification: 'ground',
        priority: 'high',
        reasoning: 'Important but not MVP',
      },
    ],
  };
}

function createClosureResult(): ClosureResult {
  return {
    principle: 'closure',
    atomicTasks: [
      {
        taskId: 'task-0',
        title: 'Setup user model',
        description: 'Create User entity',
        sourceAC: [0],
        isImplicit: false,
        estimatedComplexity: 'low',
        dependsOn: [],
      },
      {
        taskId: 'task-1',
        title: 'Register endpoint',
        description: 'POST /register',
        sourceAC: [0],
        isImplicit: false,
        estimatedComplexity: 'medium',
        dependsOn: ['task-0'],
      },
      {
        taskId: 'task-2',
        title: 'Login endpoint',
        description: 'POST /login with JWT',
        sourceAC: [1],
        isImplicit: false,
        estimatedComplexity: 'medium',
        dependsOn: ['task-0'],
      },
      {
        taskId: 'task-3',
        title: 'Password reset',
        description: 'Reset via email',
        sourceAC: [2],
        isImplicit: false,
        estimatedComplexity: 'high',
        dependsOn: ['task-0'],
      },
      {
        taskId: 'task-4',
        title: 'OAuth2 Google',
        description: 'Google OAuth integration',
        sourceAC: [3],
        isImplicit: false,
        estimatedComplexity: 'high',
        dependsOn: ['task-0'],
      },
      {
        taskId: 'task-5',
        title: 'Email service',
        description: 'Setup email sending',
        sourceAC: [2],
        isImplicit: true,
        estimatedComplexity: 'medium',
        dependsOn: [],
      },
    ],
  };
}

function createProximityResult(): ProximityResult {
  return {
    principle: 'proximity',
    taskGroups: [
      {
        groupId: 'group-0',
        name: 'Core Auth',
        domain: 'authentication',
        taskIds: ['task-0', 'task-1', 'task-2'],
        reasoning: 'Core auth tasks',
      },
      {
        groupId: 'group-1',
        name: 'Password Recovery',
        domain: 'recovery',
        taskIds: ['task-3', 'task-5'],
        reasoning: 'Password recovery related',
      },
      {
        groupId: 'group-2',
        name: 'OAuth',
        domain: 'oauth',
        taskIds: ['task-4'],
        reasoning: 'OAuth integration',
      },
    ],
  };
}

function createContinuityResult(): ContinuityResult {
  return {
    principle: 'continuity',
    dagValidation: {
      isValid: true,
      hasCycles: false,
      hasConflicts: false,
      topologicalOrder: ['task-0', 'task-5', 'task-1', 'task-2', 'task-3', 'task-4'],
      criticalPath: ['task-0', 'task-1'],
    },
  };
}

function completePlanningPhase(
  engine: PassthroughExecuteEngine,
  spec: Spec,
  opts: { codeGraphRepoRoot?: string } = {},
): string {
  const startResult = engine.start(spec, opts);
  if (!startResult.ok) throw new Error('start failed');
  const { sessionId } = startResult.value.session;
  engine.planStep(sessionId, createFigureGroundResult());
  engine.planStep(sessionId, createClosureResult());
  engine.planStep(sessionId, createProximityResult());
  engine.planStep(sessionId, createContinuityResult());
  engine.planComplete(sessionId);
  return sessionId;
}

function createTaskResult(
  taskId: string,
  status: 'completed' | 'failed' = 'completed',
): TaskExecutionResult {
  return {
    taskId,
    status,
    output: `Implemented ${taskId} successfully`,
    artifacts: [`src/${taskId}.ts`],
  };
}

describe('Execution Phase', () => {
  let store: EventStore;
  let engine: PassthroughExecuteEngine;
  let dbPath: string;

  beforeEach(() => {
    dbPath = `.gestalt-test/exec-phase-${randomUUID()}.db`;
    store = new EventStore(dbPath);
    engine = new PassthroughExecuteEngine(store, undefined, undefined, undefined, codeGraphEngine);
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

  describe('startExecution', () => {
    it('transitions from plan_complete to executing', () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);

      const result = engine.startExecution(sessionId);
      expect(isOk(result)).toBe(true);

      if (result.ok) {
        expect(result.value.session.status).toBe('executing');
        expect(result.value.allTasksCompleted).toBe(false);
        expect(result.value.taskContext).not.toBeNull();
      }
    });

    it('returns first executable task (root of DAG)', () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);

      const result = engine.startExecution(sessionId);
      if (!result.ok) return;

      const ctx = result.value.taskContext!;
      expect(ctx.phase).toBe('executing');
      expect(ctx.systemPrompt).toContain('task executor');
      // First task should have no dependencies (task-0 or task-5)
      expect(['task-0', 'task-5']).toContain(ctx.currentTask.taskId);
      expect(ctx.taskPrompt).toContain('Task Execution');
    });

    it('rejects startExecution when not in plan_complete state', () => {
      const spec = createTestSpec();
      const startResult = engine.start(spec);
      if (!startResult.ok) return;

      const result = engine.startExecution(startResult.value.session.sessionId);
      expect(isErr(result)).toBe(true);
      if (!result.ok) {
        expect(result.error.message).toContain('plan_complete');
      }
    });
  });

  describe('submitTaskResult', () => {
    it('records task result and returns next task context', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);

      // Get first task from context
      engine.startExecution(sessionId);
      // Session is already executing, so re-get context
      const session = engine.getSession(sessionId);
      const plan = session.executionPlan!;
      const firstTaskId = plan.dagValidation.topologicalOrder[0]!;

      const result = await engine.submitTaskResult(sessionId, createTaskResult(firstTaskId));
      expect(isOk(result)).toBe(true);

      if (result.ok) {
        expect(result.value.session.taskResults).toHaveLength(1);
        expect(result.value.allTasksCompleted).toBe(false);
        expect(result.value.taskContext).not.toBeNull();
      }
    });

    it('rejects invalid taskId', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);

      const result = await engine.submitTaskResult(sessionId, createTaskResult('nonexistent-task'));
      expect(isErr(result)).toBe(true);
      if (!result.ok) {
        expect(result.error.message).toContain('not found in execution plan');
      }
    });

    it('rejects when session not in executing state', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      // Don't call startExecution

      const result = await engine.submitTaskResult(sessionId, createTaskResult('task-0'));
      expect(isErr(result)).toBe(true);
    });

    it('signals allTasksCompleted when all tasks are done', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);

      const session = engine.getSession(sessionId);
      const topoOrder = session.executionPlan!.dagValidation.topologicalOrder;

      let lastResult;
      for (const taskId of topoOrder) {
        lastResult = await engine.submitTaskResult(sessionId, createTaskResult(taskId));
        expect(isOk(lastResult!)).toBe(true);
      }

      if (lastResult && lastResult.ok) {
        expect(lastResult.value.allTasksCompleted).toBe(true);
        expect(lastResult.value.taskContext).toBeNull();
        expect(lastResult.value.session.taskResults).toHaveLength(topoOrder.length);
      }
    });

    it('handles failed tasks and moves to next', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);

      const session = engine.getSession(sessionId);
      const firstTaskId = session.executionPlan!.dagValidation.topologicalOrder[0]!;

      const result = await engine.submitTaskResult(
        sessionId,
        createTaskResult(firstTaskId, 'failed'),
      );
      expect(isOk(result)).toBe(true);
      // Even though task-0 failed, dependent tasks should be unblocked
      if (result.ok) {
        expect(result.value.session.taskResults).toHaveLength(1);
        expect(result.value.session.taskResults[0]!.status).toBe('failed');
      }
    });

    it('provides similar task context via Similarity principle', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);

      // Complete task-0 (low complexity, sourceAC [0])
      await engine.submitTaskResult(sessionId, createTaskResult('task-0'));
      // Complete task-5 (medium complexity, sourceAC [2])
      await engine.submitTaskResult(sessionId, createTaskResult('task-5'));

      // Now task-1 (medium complexity, sourceAC [0]) should have similar context
      const result = await engine.submitTaskResult(sessionId, createTaskResult('task-1'));
      if (result.ok && result.value.taskContext) {
        expect(result.value.taskContext.similarityStrategy).toBeDefined();
        expect(result.value.taskContext.completedTaskIds).toContain('task-0');
      }
    });
  });
});

describe('Evaluate Phase (2-Stage Pipeline)', () => {
  let store: EventStore;
  let engine: PassthroughExecuteEngine;
  let dbPath: string;

  beforeEach(() => {
    dbPath = `.gestalt-test/eval-phase-${randomUUID()}.db`;
    store = new EventStore(dbPath);
    engine = new PassthroughExecuteEngine(store, undefined, undefined, undefined, codeGraphEngine);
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

  async function executeAllTasks(
    engine: PassthroughExecuteEngine,
    sessionId: string,
  ): Promise<void> {
    const session = engine.getSession(sessionId);
    const topoOrder = session.executionPlan!.dagValidation.topologicalOrder;
    for (const taskId of topoOrder) {
      await engine.submitTaskResult(sessionId, createTaskResult(taskId));
    }
  }

  const passingStructuralResult: StructuralResult = {
    commands: [
      { name: 'lint', command: 'npm run lint', exitCode: 0, output: 'No errors' },
      { name: 'build', command: 'npm run build', exitCode: 0, output: 'Build success' },
      { name: 'test', command: 'npm test', exitCode: 0, output: '10 tests passed' },
    ],
    allPassed: true,
  };

  const failingStructuralResult: StructuralResult = {
    commands: [
      { name: 'lint', command: 'npm run lint', exitCode: 1, output: '3 errors found' },
      { name: 'build', command: 'npm run build', exitCode: 0, output: 'Build success' },
      { name: 'test', command: 'npm test', exitCode: 0, output: '10 tests passed' },
    ],
    allPassed: false,
  };

  describe('startEvaluation (Structural Stage)', () => {
    it('returns structural commands to run', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);
      await executeAllTasks(engine, sessionId);

      const result = engine.startEvaluation(sessionId);
      expect(isOk(result)).toBe(true);

      if (result.ok) {
        expect(result.value.stage).toBe('structural');
        expect(result.value.structuralContext).toBeDefined();
        expect(result.value.structuralContext!.phase).toBe('evaluating');
        expect(result.value.structuralContext!.stage).toBe('structural');
        expect(result.value.structuralContext!.commands).toHaveLength(3);
        expect(result.value.structuralContext!.commands.map((c) => c.name)).toEqual([
          'lint',
          'build',
          'test',
        ]);
      }
    });

    it('sets evaluateStage to structural on session', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);
      await executeAllTasks(engine, sessionId);

      engine.startEvaluation(sessionId);
      const session = engine.getSession(sessionId);
      expect(session.evaluateStage).toBe('structural');
    });

    it('rejects when session not in executing state', () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);

      const result = engine.startEvaluation(sessionId);
      expect(isErr(result)).toBe(true);
    });
  });

  describe('submitStructuralResult', () => {
    it('advances to contextual stage when structural passes', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);
      await executeAllTasks(engine, sessionId);
      const result = engine.submitStructuralResult(
        sessionId,
        asRequested(engine.startEvaluation(sessionId), passingStructuralResult),
      );
      expect(isOk(result)).toBe(true);

      if (result.ok) {
        expect(result.value.stage).toBe('contextual');
        expect(result.value.shortCircuited).toBeFalsy();
        expect(result.value.contextualContext).toBeDefined();
        expect(result.value.contextualContext!.phase).toBe('evaluating');
        expect(result.value.contextualContext!.stage).toBe('contextual');
        expect(result.value.contextualContext!.evaluatePrompt).toContain('Contextual Evaluation');
        expect(result.value.contextualContext!.classifiedACs).toHaveLength(4);
        expect(result.value.contextualContext).not.toHaveProperty('taskResults');
        expect(result.value.evaluatorPacket!.acceptanceCriteria).toHaveLength(4);
      }
    });

    it('short-circuits when structural fails', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);
      await executeAllTasks(engine, sessionId);
      const result = engine.submitStructuralResult(
        sessionId,
        asRequested(engine.startEvaluation(sessionId), failingStructuralResult),
      );
      expect(isOk(result)).toBe(true);

      if (result.ok) {
        expect(result.value.stage).toBe('complete');
        expect(result.value.shortCircuited).toBe(true);
        expect(result.value.evaluationResult).toBeDefined();
        expect(result.value.evaluationResult!.overallScore).toBe(0);
        expect(result.value.session.status).toBe('completed');
      }
    });

    it('points a short-circuited response to evolve_fix', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);
      await executeAllTasks(engine, sessionId);
      const structuralResult = asRequested(
        engine.startEvaluation(sessionId),
        failingStructuralResult,
      );

      const response = JSON.parse(
        await handleEvaluate(
          engine,
          { action: 'evaluate', sessionId, structuralResult },
          {} as IHostAdapter,
        ),
      );

      expect(response.shortCircuited).toBe(true);
      expect(response.nextAction).toBe('evolve_fix');
    });

    it('rejects when not in structural stage', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);
      await executeAllTasks(engine, sessionId);
      // Don't call startEvaluation

      const result = engine.submitStructuralResult(sessionId, passingStructuralResult);
      expect(isErr(result)).toBe(true);
    });
  });

  describe('submitEvaluation (Contextual Stage)', () => {
    function advanceToContextual(engine: PassthroughExecuteEngine, sessionId: string): void {
      engine.submitStructuralResult(
        sessionId,
        asRequested(engine.startEvaluation(sessionId), passingStructuralResult),
      );
    }

    it('completes session with contextual evaluation result', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);
      await executeAllTasks(engine, sessionId);
      advanceToContextual(engine, sessionId);

      const evaluationResult: EvaluationResult = {
        verifications: [
          { acIndex: 0, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] },
          {
            acIndex: 1,
            satisfied: true,
            evidence: CODE_EVIDENCE,
            gaps: [],
          },
          {
            acIndex: 2,
            satisfied: true,
            evidence: CODE_EVIDENCE,
            gaps: [],
          },
          { acIndex: 3, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] },
        ],
        overallScore: 1.0,
        goalAlignment: 0.95,
        recommendations: [],
      };

      const result = engine.submitEvaluation(sessionId, evaluationResult);
      expect(isOk(result)).toBe(true);

      if (result.ok) {
        expect(result.value.session.status).toBe('completed');
        expect(result.value.stage).toBe('complete');
        expect(result.value.evaluationResult).toBeDefined();
        expect(result.value.evaluationResult!.overallScore).toBe(1.0);
        expect(result.value.evaluationResult!.goalAlignment).toBe(0.95);
        expect(result.value.session.evaluationResult).toBeDefined();
      }
    });

    it('keeps the classification labels in the prompt when the spec was not patched', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);
      await executeAllTasks(engine, sessionId);
      const result = engine.submitStructuralResult(
        sessionId,
        asRequested(engine.startEvaluation(sessionId), passingStructuralResult),
      );
      expect(isOk(result)).toBe(true);
      if (!result.ok) return;

      const prompt = result.value.contextualContext!.evaluatePrompt;
      const classifiedACs = engine.getSession(sessionId).executionPlan!.classifiedACs;
      expect(classifiedACs).toHaveLength(spec.acceptanceCriteria.length);
      for (const ac of classifiedACs) {
        expect(prompt).toContain(
          `[${ac.acIndex}] AC-${ac.acIndex + 1} (manual) ${ac.acText} — (${ac.classification}/${ac.priority})`,
        );
      }
      expect(prompt).not.toContain('(unclassified)');
      expect(prompt).toContain('indices 0 to 3');
    });

    it('shows an AC added by an evolve patch as unclassified and accepts a submission covering it', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);
      await executeAllTasks(engine, sessionId);

      // 계획 뒤 evolve 패치로 AC를 하나 추가한다. executionPlan.classifiedACs는 그대로 4개다.
      const newAC = 'Users can log out and invalidate the JWT';
      const patchedAcs = normalizeAcceptanceCriteria([...spec.acceptanceCriteria, newAC]);
      engine
        .getSessionManager()
        .patchSpec(
          sessionId,
          { acceptanceCriteria: patchedAcs },
          { ...spec, acceptanceCriteria: patchedAcs },
          { fieldsChanged: ['acceptanceCriteria'], similarity: 0.8, generation: 1 },
        );
      expect(engine.getSession(sessionId).executionPlan!.classifiedACs).toHaveLength(4);

      const result = engine.submitStructuralResult(
        sessionId,
        asRequested(engine.startEvaluation(sessionId), passingStructuralResult),
      );
      expect(isOk(result)).toBe(true);
      if (!result.ok) return;

      const prompt = result.value.contextualContext!.evaluatePrompt;
      expect(prompt).toContain(`[4] AC-5 (manual) ${newAC} — (unclassified)`);
      expect(prompt).toContain(
        '[0] AC-1 (manual) Users can register with email/password — (figure/critical)',
      );
      expect(prompt).toContain('indices 0 to 4');

      const evaluationResult: EvaluationResult = {
        verifications: patchedAcs.map((_, acIndex) => ({
          acIndex,
          satisfied: true,
          evidence: CODE_EVIDENCE,
          gaps: [],
        })),
        overallScore: 1.0,
        goalAlignment: 0.95,
        recommendations: [],
      };
      const submitted = engine.submitEvaluation(sessionId, evaluationResult);
      expect(isOk(submitted)).toBe(true);
      if (submitted.ok) expect(submitted.value.session.status).toBe('completed');
    });

    it('rejects evaluation missing AC verification', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);
      await executeAllTasks(engine, sessionId);
      advanceToContextual(engine, sessionId);

      const evaluationResult: EvaluationResult = {
        verifications: [{ acIndex: 0, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] }],
        overallScore: 0.25,
        goalAlignment: 0.5,
        recommendations: ['Incomplete evaluation'],
      };

      const result = engine.submitEvaluation(sessionId, evaluationResult);
      expect(isErr(result)).toBe(true);
      if (!result.ok) {
        expect(result.error.message).toContain(
          'ACs not verified: AC-2 (index 1), AC-3 (index 2), AC-4 (index 3)',
        );
      }
    });

    it('rejects evaluation with invalid score range', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);
      await executeAllTasks(engine, sessionId);
      advanceToContextual(engine, sessionId);

      const evaluationResult: EvaluationResult = {
        verifications: [
          { acIndex: 0, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] },
          { acIndex: 1, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] },
          { acIndex: 2, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] },
          { acIndex: 3, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] },
        ],
        overallScore: 1.5,
        goalAlignment: 0.8,
        recommendations: [],
      };

      const result = engine.submitEvaluation(sessionId, evaluationResult);
      expect(isErr(result)).toBe(true);
      if (!result.ok) {
        expect(result.error.message).toContain('overallScore');
      }
    });

    it('rejects when not in contextual stage', () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);

      const evaluationResult: EvaluationResult = {
        verifications: [],
        overallScore: 0,
        goalAlignment: 0,
        recommendations: [],
      };

      const result = engine.submitEvaluation(sessionId, evaluationResult);
      expect(isErr(result)).toBe(true);
    });

    it('handles partial success with gaps', async () => {
      const spec = createTestSpec();
      const sessionId = completePlanningPhase(engine, spec);
      engine.startExecution(sessionId);
      await executeAllTasks(engine, sessionId);
      advanceToContextual(engine, sessionId);

      const evaluationResult: EvaluationResult = {
        verifications: [
          { acIndex: 0, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] },
          { acIndex: 1, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] },
          {
            acIndex: 2,
            satisfied: false,
            evidence: 'Email service partially done',
            gaps: ['Email templates missing'],
          },
          {
            acIndex: 3,
            satisfied: false,
            evidence: 'OAuth not fully integrated',
            gaps: ['Token refresh not handled'],
          },
        ],
        overallScore: 0.6,
        goalAlignment: 0.7,
        recommendations: ['Complete email templates', 'Add OAuth token refresh'],
      };

      const result = engine.submitEvaluation(sessionId, evaluationResult);
      expect(isOk(result)).toBe(true);

      if (result.ok) {
        expect(result.value.session.status).toBe('completed');
        expect(result.value.evaluationResult!.overallScore).toBe(0.6);
        expect(result.value.evaluationResult!.goalAlignment).toBe(0.7);
        expect(result.value.evaluationResult!.recommendations).toHaveLength(2);
      }
    });
  });
});

describe('Full Pipeline: Planning → Execution → Evaluate', () => {
  let store: EventStore;
  let engine: PassthroughExecuteEngine;
  let dbPath: string;

  beforeEach(() => {
    dbPath = `.gestalt-test/full-pipeline-${randomUUID()}.db`;
    store = new EventStore(dbPath);
    engine = new PassthroughExecuteEngine(store, undefined, undefined, undefined, codeGraphEngine);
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

  it('completes the entire pipeline from planning to evaluation', async () => {
    const spec = createTestSpec();

    // Phase 1: Planning
    const startResult = engine.start(spec);
    expect(isOk(startResult)).toBe(true);
    if (!startResult.ok) return;
    const { sessionId } = startResult.value.session;

    engine.planStep(sessionId, createFigureGroundResult());
    engine.planStep(sessionId, createClosureResult());
    engine.planStep(sessionId, createProximityResult());
    engine.planStep(sessionId, createContinuityResult());
    const planResult = engine.planComplete(sessionId);
    expect(isOk(planResult)).toBe(true);

    // Phase 2: Execution
    const execStart = engine.startExecution(sessionId);
    expect(isOk(execStart)).toBe(true);
    expect(engine.getSession(sessionId).status).toBe('executing');

    const session = engine.getSession(sessionId);
    const topoOrder = session.executionPlan!.dagValidation.topologicalOrder;

    for (const taskId of topoOrder) {
      const submitResult = await engine.submitTaskResult(sessionId, createTaskResult(taskId));
      expect(isOk(submitResult)).toBe(true);
    }

    // Verify all tasks completed
    const afterExec = engine.getSession(sessionId);
    expect(afterExec.taskResults).toHaveLength(topoOrder.length);

    // Phase 3: Evaluate — Stage 1: Structural
    const evalStart = engine.startEvaluation(sessionId);
    expect(isOk(evalStart)).toBe(true);
    if (evalStart.ok) {
      expect(evalStart.value.structuralContext).toBeDefined();
      expect(evalStart.value.stage).toBe('structural');
    }

    // Stage 2: Submit structural results
    const structuralResult: StructuralResult = {
      commands: [
        { name: 'lint', command: 'npm run lint', exitCode: 0, output: 'OK' },
        { name: 'build', command: 'npm run build', exitCode: 0, output: 'OK' },
        { name: 'test', command: 'npm test', exitCode: 0, output: 'OK' },
      ],
      allPassed: true,
    };

    const structResult = engine.submitStructuralResult(
      sessionId,
      asRequested(evalStart, structuralResult),
    );
    expect(isOk(structResult)).toBe(true);
    if (structResult.ok) {
      expect(structResult.value.stage).toBe('contextual');
      expect(structResult.value.contextualContext).toBeDefined();
    }

    // Stage 3: Submit contextual evaluation
    const evaluationResult: EvaluationResult = {
      verifications: spec.acceptanceCriteria.map((_, i) => ({
        acIndex: i,
        satisfied: true,
        evidence: CODE_EVIDENCE,
        gaps: [],
      })),
      overallScore: 1.0,
      goalAlignment: 0.95,
      recommendations: [],
    };

    const evalResult = engine.submitEvaluation(sessionId, evaluationResult);
    expect(isOk(evalResult)).toBe(true);

    if (evalResult.ok) {
      expect(evalResult.value.session.status).toBe('completed');
      expect(evalResult.value.evaluationResult!.overallScore).toBe(1.0);
      expect(evalResult.value.evaluationResult!.goalAlignment).toBe(0.95);
    }

    // Final session state check
    const finalSession = engine.getSession(sessionId);
    expect(finalSession.status).toBe('completed');
    expect(finalSession.evaluateStage).toBe('complete');
    expect(finalSession.planningSteps).toHaveLength(4);
    expect(finalSession.taskResults).toHaveLength(6);
    expect(finalSession.evaluationResult).toBeDefined();
    expect(finalSession.evaluationResult!.overallScore).toBe(1.0);
    expect(finalSession.evaluationResult!.goalAlignment).toBe(0.95);
  });
});

describe('Evaluate Phase — structural command integrity', () => {
  let store: EventStore;
  let engine: PassthroughExecuteEngine;
  let dbPath: string;

  const PKG = JSON.stringify({ scripts: { lint: 'x', build: 'x', test: 'x' } });

  beforeEach(() => {
    dbPath = `.gestalt-test/eval-integrity-${randomUUID()}.db`;
    store = new EventStore(dbPath);
    engine = new PassthroughExecuteEngine(store, undefined, undefined, undefined, codeGraphEngine);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanupFakeRepos();
    store.close();
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix);
    }
  });

  async function readyForEvaluation(codeGraphRepoRoot?: string): Promise<string> {
    const sessionId = completePlanningPhase(engine, createTestSpec(), { codeGraphRepoRoot });
    engine.startExecution(sessionId);
    const order = engine.getSession(sessionId).executionPlan!.dagValidation.topologicalOrder;
    for (const taskId of order) {
      await engine.submitTaskResult(sessionId, createTaskResult(taskId));
    }
    return sessionId;
  }

  function requestedCommands(sessionId: string, cwd?: string) {
    const start = engine.startEvaluation(sessionId, cwd);
    if (!start.ok) throw start.error;
    return start.value.structuralContext!.commands;
  }

  function passing(commands: Array<{ name: string; command: string }>): StructuralResult {
    return {
      commands: commands.map((c) => ({ ...c, exitCode: 0, output: 'ok' })),
      allPassed: true,
    };
  }

  function fakeBlast(impactedFiles: string[], rankedFiles: string[] = []): BlastRadiusResult {
    return { impactedFiles, rankedFiles } as unknown as BlastRadiusResult;
  }

  it('detects the package manager from the project lockfile', async () => {
    const repo = createFakeRepo({ files: { 'package.json': PKG, 'pnpm-lock.yaml': '' } });
    const sessionId = await readyForEvaluation();

    const commands = requestedCommands(sessionId, repo.root);
    expect(commands.map((c) => c.command)).toEqual([
      'pnpm run lint',
      'pnpm run build',
      'pnpm run test',
    ]);
  });

  it('rejects a submission whose commands differ from the requested ones', async () => {
    const repo = createFakeRepo({ files: { 'package.json': PKG, 'pnpm-lock.yaml': '' } });
    const sessionId = await readyForEvaluation();
    const commands = requestedCommands(sessionId, repo.root);

    const swapped = passing(
      commands.map((c) => (c.name === 'test' ? { ...c, command: 'echo "No affected tests"' } : c)),
    );
    const result = engine.submitStructuralResult(sessionId, swapped);
    expect(isErr(result)).toBe(true);
    if (!result.ok) expect(result.error.message).toContain('echo "No affected tests"');
    expect(engine.getSession(sessionId).evaluateStage).toBe('structural');

    expect(isOk(engine.submitStructuralResult(sessionId, passing(commands)))).toBe(true);
  });

  it('rejects a submission that leaves out a requested command', async () => {
    const repo = createFakeRepo({ files: { 'package.json': PKG, 'pnpm-lock.yaml': '' } });
    const sessionId = await readyForEvaluation();
    const commands = requestedCommands(sessionId, repo.root);

    const result = engine.submitStructuralResult(
      sessionId,
      passing(commands.filter((c) => c.name !== 'test')),
    );
    expect(isErr(result)).toBe(true);
  });

  it('short-circuits on a non-zero exit code even when allPassed is reported true', async () => {
    const repo = createFakeRepo({ files: { 'package.json': PKG, 'pnpm-lock.yaml': '' } });
    const sessionId = await readyForEvaluation();
    const commands = requestedCommands(sessionId, repo.root);

    const lying = passing(commands);
    lying.commands[2]!.exitCode = 1;
    const result = engine.submitStructuralResult(sessionId, lying);
    expect(isOk(result)).toBe(true);
    if (result.ok) {
      expect(result.value.shortCircuited).toBe(true);
      expect(engine.getSession(sessionId).structuralResult!.allPassed).toBe(false);
    }
  });

  it('still checks commands after the session is restored from events', async () => {
    const repo = createFakeRepo({ files: { 'package.json': PKG, 'pnpm-lock.yaml': '' } });
    const sessionId = await readyForEvaluation();
    const commands = requestedCommands(sessionId, repo.root);

    const restored = new PassthroughExecuteEngine(
      store,
      undefined,
      undefined,
      undefined,
      codeGraphEngine,
    );
    expect(restored.getSession(sessionId).structuralCommands).toEqual(commands);
    const result = restored.submitStructuralResult(
      sessionId,
      passing(commands.map((c) => ({ ...c, command: 'true' }))),
    );
    expect(isErr(result)).toBe(true);
  });

  it('sees commands requested by another process on a session it already cached', async () => {
    const repo = createFakeRepo({ files: { 'package.json': PKG, 'pnpm-lock.yaml': '' } });
    const sessionId = await readyForEvaluation();
    const other = new PassthroughExecuteEngine(
      store,
      undefined,
      undefined,
      undefined,
      codeGraphEngine,
    );
    expect(other.getSession(sessionId).structuralCommands).toBeUndefined();

    const commands = requestedCommands(sessionId, repo.root);

    expect(other.getSession(sessionId).structuralCommands).toEqual(commands);
    const result = other.submitStructuralResult(sessionId, passing(commands));
    expect(isOk(result)).toBe(true);
  });

  it('rejects an empty submission', async () => {
    const repo = createFakeRepo({ files: { 'package.json': PKG, 'pnpm-lock.yaml': '' } });
    const sessionId = await readyForEvaluation();
    requestedCommands(sessionId, repo.root);

    const result = engine.submitStructuralResult(sessionId, { commands: [], allPassed: true });
    expect(isErr(result)).toBe(true);
  });

  it('rejects a submission when the session has no requested commands', async () => {
    const repo = createFakeRepo({ files: { 'package.json': PKG, 'pnpm-lock.yaml': '' } });
    const sessionId = await readyForEvaluation();
    const commands = requestedCommands(sessionId, repo.root);
    // 요청 명령을 이벤트에 싣기 전에 시작된 세션을 흉내 낸다
    engine.getSession(sessionId).structuralCommands = undefined;

    const result = engine.submitStructuralResult(sessionId, passing(commands));
    expect(isErr(result)).toBe(true);
    if (!result.ok) expect(result.error.message).toContain('call evaluate (Call 1) again');
  });

  describe('blast-radius test selection', () => {
    function graphRepo() {
      const repo = createFakeRepo({ files: { 'package.json': PKG, 'pnpm-lock.yaml': '' } });
      vi.spyOn(codeGraphEngine, 'dbExists').mockReturnValue(true);
      return repo;
    }

    it('runs the full suite instead of skipping when no tests are affected', async () => {
      const repo = graphRepo();
      repo.write('src/a.ts', 'changed');
      vi.spyOn(codeGraphEngine, 'blastRadius').mockReturnValue(fakeBlast(['/x/src/a.ts']));
      const sessionId = await readyForEvaluation(repo.root);

      const test = requestedCommands(sessionId).find((c) => c.name === 'test')!;
      expect(test.command).toBe('pnpm run test');
    });

    it('feeds uncommitted changes to blast-radius and passes only impactedFiles tests', async () => {
      const repo = graphRepo();
      repo.write('src/a.ts', 'uncommitted');
      repo.write('tests/a.test.ts', 'x');
      repo.write('tests/b.test.ts', 'x');
      const at = (f: string) => resolve(repo.root, f);
      const blast = vi
        .spyOn(codeGraphEngine, 'blastRadius')
        .mockReturnValue(
          fakeBlast(
            [at('tests/a.test.ts'), at('src/a.ts')],
            [at('README.md'), at('tests/b.test.ts')],
          ),
        );
      const sessionId = await readyForEvaluation(repo.root);

      const test = requestedCommands(sessionId).find((c) => c.name === 'test')!;
      expect(test.command).toBe('pnpm run test tests/a.test.ts');
      expect(blast.mock.calls[0]![1]!.changedFiles).toContain(at('src/a.ts'));
    });

    it('drops deleted test files and falls back to the full suite when none remain', async () => {
      const repo = graphRepo();
      repo.commit('add test', { 'tests/gone.test.ts': 'x' });
      repo.remove('tests/gone.test.ts');
      const blast = vi
        .spyOn(codeGraphEngine, 'blastRadius')
        .mockReturnValue(fakeBlast([resolve(repo.root, 'tests/gone.test.ts')]));
      const sessionId = await readyForEvaluation(repo.root);

      const test = requestedCommands(sessionId).find((c) => c.name === 'test')!;
      expect(test.command).toBe('pnpm run test');
      expect(blast.mock.calls[0]![1]!.changedFiles).toContain(
        resolve(repo.root, 'tests/gone.test.ts'),
      );
    });

    it('still selects tests of a deleted source file through blast-radius', async () => {
      const repo = graphRepo();
      repo.commit('add source', { 'src/old.ts': 'x', 'tests/old.test.ts': 'x' });
      repo.remove('src/old.ts');
      const blast = vi
        .spyOn(codeGraphEngine, 'blastRadius')
        .mockReturnValue(fakeBlast([resolve(repo.root, 'tests/old.test.ts')]));
      const sessionId = await readyForEvaluation(repo.root);

      const test = requestedCommands(sessionId).find((c) => c.name === 'test')!;
      expect(test.command).toBe('pnpm run test tests/old.test.ts');
      expect(blast.mock.calls[0]![1]!.changedFiles).toContain(resolve(repo.root, 'src/old.ts'));
    });

    it('runs the full suite when blast-radius throws', async () => {
      const repo = graphRepo();
      repo.write('src/a.ts', 'changed');
      vi.spyOn(codeGraphEngine, 'blastRadius').mockImplementation(() => {
        throw new Error('graph corrupted');
      });
      const sessionId = await readyForEvaluation(repo.root);

      const test = requestedCommands(sessionId).find((c) => c.name === 'test')!;
      expect(test.command).toBe('pnpm run test');
    });
  });
});

describe('틀린 근거를 낸 맥락 평가', { timeout: 30_000 }, () => {
  const APP = [
    'export function openDoor(key: string): boolean {',
    "  return key === 'fixture-only-text';",
    '}',
    '',
  ].join('\n');
  const GOOD: EvidenceItemInput = {
    kind: 'code',
    file: 'src/app.ts',
    line: 1,
    excerpt: 'export function openDoor(key: string)',
  };
  const WRONG: EvidenceItemInput = { ...GOOD, excerpt: 'export function closeWindow()' };
  const NOTE: EvidenceItemInput = { kind: 'note', text: '눌러 봤더니 열렸다' };

  interface Reply {
    status?: string;
    error?: string;
    stage?: string;
    attempt?: number;
    maxAttempts?: number;
    message?: string;
    nextAction?: string;
    nextActionParams?: Record<string, unknown>;
    evidenceRoot?: string;
    rejected?: { acId: string; itemIndex?: number; reason: string; message: string }[];
    structuralContext?: { commands: { name: string; command: string }[] };
    contextualContext?: { evidenceRoot?: string; evaluatePrompt: string; systemPrompt: string };
    evaluatorPacket?: EvaluatorPacket;
    hint?: string;
    selfGraded?: boolean;
    evaluationResult?: EvaluationResult;
  }

  let fx: ExecuteFixture;
  let repo: FakeRepo;
  let root: string;

  beforeEach(() => {
    fx = createExecuteFixture('evidence-reject');
    const manifest = JSON.stringify({ scripts: { test: 'x' } });
    repo = createFakeRepo({
      files: { 'package.json': manifest, 'pnpm-lock.yaml': '', 'src/app.ts': APP },
    });
    root = repo.root;
  });

  afterEach(() => {
    fx.close();
    cleanupFakeRepos();
  });

  function call(input: Record<string, unknown>, engine = fx.engine): Promise<Reply> {
    const parsed = executeInputSchema.parse({ action: 'evaluate', cwd: root, ...input });
    return handleEvaluate(engine, parsed as ExecuteInput, {} as IHostAdapter).then(
      (raw) => JSON.parse(raw) as Reply,
    );
  }

  async function toContextual(sessionId: string): Promise<void> {
    const first = await call({ sessionId });
    const commands = first.structuralContext!.commands.map((c) => ({
      ...c,
      exitCode: 0,
      output: 'ok',
    }));
    const second = await call({ sessionId, structuralResult: { commands, allPassed: true } });
    expect(second.stage).toBe('contextual');
  }

  /** 맥락 평가를 낼 차례까지 온 세션 */
  async function contextual(acCount = 2): Promise<string> {
    const acs = Array.from({ length: acCount }, (_, i) => `기준 ${i}`);
    const tasks = acs.map((_, i) => makeTask(`task-${i}`, [], i));
    const { sessionId } = fx.plannedSession(tasks, makeSpec(acs), root);
    const started = fx.engine.startExecution(sessionId);
    if (!started.ok) throw started.error;
    await toContextual(sessionId);
    return sessionId;
  }

  type Submitted = EvidenceItemInput[] | string | { unmet: EvidenceItemInput[] };

  /** AC마다 낼 근거를 순서대로 받는다. unmet으로 감싸면 미충족으로 낸다 */
  function submit(
    sessionId: string,
    evidence: Submitted[],
    over: Record<string, unknown> = {},
    from: { cwd?: string } = {},
  ) {
    const verifications = evidence.map((e, acIndex) => {
      const unmet = typeof e === 'object' && !Array.isArray(e);
      return {
        acIndex,
        satisfied: !unmet,
        evidence: unmet ? e.unmet : e,
        gaps: unmet ? ['덜 됐다'] : [],
      };
    });
    const evaluationResult = {
      verifications,
      overallScore: 1,
      goalAlignment: 1,
      recommendations: [],
      ...over,
    };
    return call({ sessionId, evaluationResult, ...from });
  }

  /** 완료 이벤트에 남은 근거 폴더 */
  function recordedRoot(sessionId: string): string {
    const [completed] = events(sessionId, EventType.EXECUTE_EVALUATION_COMPLETED);
    return realpathSync((completed!.payload as { evidenceRoot: string }).evidenceRoot);
  }

  const events = (sessionId: string, type: EventType) =>
    fx.store.replay('execute', sessionId).filter((e) => e.eventType === type);

  it('첫 제출은 저장하지 않고 고칠 근거의 AC와 순번, 사유를 돌려준다', async () => {
    const sessionId = await contextual();
    const res = await submit(sessionId, [[GOOD], [NOTE, WRONG]]);

    expect(res).toMatchObject({
      status: 'evidence_rejected',
      sessionId,
      stage: 'contextual',
      attempt: 1,
      maxAttempts: 2,
      nextAction: 'evaluate',
    });
    expect(res.nextActionParams).toEqual({ sessionId, cwd: root });
    expect(realpathSync(res.evidenceRoot!)).toBe(realpathSync(root));
    expect(res.rejected).toEqual([
      { acId: 'AC-2', itemIndex: 1, reason: 'excerpt_mismatch', message: expect.any(String) },
    ]);
    expect(res).not.toHaveProperty('evaluationResult');

    const session = fx.engine.getSession(sessionId);
    expect(session).toMatchObject({ status: 'executing', evaluateStage: 'contextual' });
    expect(session.evaluationResult).toBeUndefined();
    expect(events(sessionId, EventType.EXECUTE_EVALUATION_COMPLETED)).toEqual([]);
    expect(events(sessionId, EventType.EXECUTE_EVIDENCE_REJECTED)).toHaveLength(1);
  });

  it('고쳐서 다시 내면 깎지 않고 끝난다', async () => {
    const sessionId = await contextual();
    await submit(sessionId, [[GOOD], [WRONG]]);
    const res = await submit(sessionId, [[GOOD], [GOOD]]);

    expect(res.status).toBe('completed');
    expect(res.evaluationResult!.overallScore).toBe(1);
    expect(res.evaluationResult).not.toHaveProperty('scoreAdjustment');
  });

  it('맞는 근거는 한 번에 끝나고 밀린 줄은 찾은 줄로 바꿔 기록한다', async () => {
    const sessionId = await contextual();
    const res = await submit(sessionId, [[GOOD], [{ ...GOOD, line: 3 }]]);

    expect(res.status).toBe('completed');
    const [exact, moved] = res.evaluationResult!.verifications;
    expect(exact!.evidence[0]).toMatchObject({ line: 1, check: { status: 'verified' } });
    expect(moved!.evidence[0]).toMatchObject({
      line: 1,
      check: { status: 'relocated', originalLine: 3, candidates: [1] },
    });
    expect(events(sessionId, EventType.EXECUTE_EVIDENCE_REJECTED)).toEqual([]);
  });

  it('두 번째 제출에서는 새로 틀린 AC까지 미충족으로 내리고 끝낸다', async () => {
    const sessionId = await contextual(3);
    await submit(sessionId, [[GOOD], [WRONG], [GOOD]]);
    const res = await submit(sessionId, [[WRONG], [WRONG], [GOOD]]);

    expect(res.status).toBe('completed');
    const { verifications, scoreAdjustment, overallScore } = res.evaluationResult!;
    expect(verifications.map((v) => v.satisfied)).toEqual([false, false, true]);
    expect(verifications[1]!.gaps.join('\n')).toContain('src/app.ts:1');
    expect(scoreAdjustment).toMatchObject({
      overriddenAcIds: ['AC-1', 'AC-2'],
      reasons: { 'AC-1': ['evidence'], 'AC-2': ['evidence'] },
    });
    expect(overallScore).toBeCloseTo(1 / 3);
    expect(events(sessionId, EventType.EXECUTE_EVALUATION_COMPLETED)).toHaveLength(1);
  });

  it('AC 열 개 중 둘의 근거가 틀리면 1점으로 내도 0.8점이다', async () => {
    const sessionId = await contextual(10);
    const evidence = Array.from({ length: 10 }, (_, i) => [i < 2 ? WRONG : GOOD]);
    await submit(sessionId, evidence);
    const res = await submit(sessionId, evidence);
    expect(res.evaluationResult!.overallScore).toBe(0.8);
  });

  it('맥락 평가를 새로 시작하면 처음처럼 다시 돌려보낸다', async () => {
    const sessionId = await contextual();
    await submit(sessionId, [[WRONG], [GOOD]]);
    await toContextual(sessionId);

    expect(fx.engine.getSession(sessionId).evidenceRejections).toBeUndefined();
    const res = await submit(sessionId, [[WRONG], [GOOD]]);
    expect(res).toMatchObject({ status: 'evidence_rejected', attempt: 1 });
  });

  it('다른 프로세스에서 이어도 돌려보낸 횟수를 기억해 끝낸다', async () => {
    const sessionId = await contextual();
    await submit(sessionId, [[WRONG], [GOOD]]);

    const other = new PassthroughExecuteEngine(fx.store);
    const res = await call(
      {
        sessionId,
        evaluationResult: {
          verifications: [
            { acIndex: 0, satisfied: true, evidence: [WRONG], gaps: [] },
            { acIndex: 1, satisfied: true, evidence: [GOOD], gaps: [] },
          ],
          overallScore: 1,
          goalAlignment: 1,
          recommendations: [],
        },
      },
      other,
    );
    expect(res.status).toBe('completed');
    expect(res.evaluationResult!.overallScore).toBe(0.5);
  });

  it.each<[string, Submitted]>([
    ['문자열', '눌러 봤더니 열렸다'],
    ['note', [NOTE]],
    ['빈 배열', []],
  ])('manual AC를 %s 근거만으로 충족이라 하면 돌려보낸 뒤 내린다', async (_, evidence) => {
    const sessionId = await contextual();
    const first = await submit(sessionId, [[GOOD], evidence]);
    expect(first.rejected).toEqual([
      { acId: 'AC-2', reason: 'no_location', message: expect.any(String) },
    ]);

    const second = await submit(sessionId, [[GOOD], evidence]);
    expect(second.evaluationResult!.verifications[1]).toMatchObject({ satisfied: false });
  });

  it('미충족으로 낸 AC의 근거는 확인하지 않는다', async () => {
    const sessionId = await contextual();
    const res = await submit(sessionId, [[GOOD], { unmet: [WRONG] }]);
    expect(res.status).toBe('completed');
    expect(res.evaluationResult!.verifications[1]!.evidence[0]!.check).toEqual({
      status: 'unchecked',
    });
  });

  it('호스트가 적어 낸 확인 결과와 점수 조정은 버린다', async () => {
    const sessionId = await contextual();
    const forged = { ...NOTE, check: { status: 'verified' } } as EvidenceItemInput;
    const res = await submit(sessionId, [[GOOD, forged], [GOOD]], {
      scoreAdjustment: { submittedScore: 1, appliedScore: 0.1, overriddenAcIds: ['AC-1'] },
    });
    expect(res.status).toBe('completed');
    const stored = fx.engine.getSession(sessionId).evaluationResult!;
    expect(stored.verifications[0]!.evidence[1]!.check).toEqual({ status: 'unchecked' });
    expect(stored).not.toHaveProperty('scoreAdjustment');
  });

  it('구조 평가에서 돌린 명령을 근거로 내면 다른 프로세스에서도 맞다고 본다', async () => {
    for (const later of [false, true]) {
      const sessionId = await contextual(1);
      const command = fx.engine.getSession(sessionId).structuralResult!.commands[0]!.command;
      const ran: EvidenceItemInput = { kind: 'command', command, exitCode: 0 };
      const res = await call(
        {
          sessionId,
          evaluationResult: {
            verifications: [{ acIndex: 0, satisfied: true, evidence: [GOOD, ran], gaps: [] }],
            overallScore: 1,
            goalAlignment: 1,
            recommendations: [],
          },
        },
        later ? new PassthroughExecuteEngine(fx.store) : fx.engine,
      );
      expect(res.status).toBe('completed');
      const [, item] = res.evaluationResult!.verifications[0]!.evidence;
      expect(item).toMatchObject({ kind: 'command', check: { status: 'supported' } });
    }
  });

  it('근거 확인으로 내린 AC가 있으면 완료 안내가 그 AC를 알린다', async () => {
    const sessionId = await contextual();
    await submit(sessionId, [[GOOD], [WRONG]]);
    const res = await submit(sessionId, [[GOOD], [WRONG]]);

    expect(res.hint).toContain('미충족으로 내린 AC가 있어요(AC-2)');
    expect(res.hint).toContain('evolve');
  });

  describe('채점자 선언', () => {
    const SUBAGENT = { mode: 'subagent' };
    const SAME_SESSION = { mode: 'same_session', reason: '서브에이전트 도구가 없다' };
    const DECLARATIONS = [
      ['서브에이전트', { grader: SUBAGENT }, false],
      ['직접 채점', { grader: SAME_SESSION }, true],
      ['선언 없음', {}, true],
    ] as const;

    it.each(DECLARATIONS)(
      '%s이면 selfGraded를 응답에 싣고 다른 프로세스에서도 되살린다',
      async (_name, over, selfGraded) => {
        const sessionId = await contextual();
        const res = await submit(sessionId, [[GOOD], [GOOD]], over);

        expect(res).toMatchObject({ status: 'completed', selfGraded });
        expect(res.hint!.includes('구현한 세션이 직접')).toBe(selfGraded);
        expect(res.hint!.includes('grader 선언이 없어')).toBe(!('grader' in over));
        const restored = new PassthroughExecuteEngine(fx.store).getSession(sessionId);
        for (const result of [res.evaluationResult!, restored.evaluationResult!]) {
          expect(result.selfGraded).toBe(selfGraded);
          expect(result.grader).toEqual('grader' in over ? over.grader : undefined);
        }
      },
    );

    it('선언만 바꿔 내면 점수와 AC별 판정, 성공 여부가 같다', async () => {
      const outcomes = [];
      for (const [, over] of DECLARATIONS) {
        const sessionId = await contextual();
        const evidence: Submitted[] = [[GOOD], { unmet: [NOTE] }];
        const res = await submit(sessionId, evidence, { ...over, overallScore: 0.9 });
        outcomes.push({
          status: res.status,
          nextAction: res.nextAction,
          score: res.evaluationResult!.overallScore,
          verifications: res.evaluationResult!.verifications,
          success: fx.engine.meetsSuccessCondition(fx.engine.getSession(sessionId)),
        });
      }
      expect(outcomes[0]).toMatchObject({ score: 0.9, success: true });
      expect(outcomes[1]).toEqual(outcomes[0]);
      expect(outcomes[2]).toEqual(outcomes[0]);
    });

    it.each(DECLARATIONS)(
      '%s이어도 틀린 근거는 똑같이 돌려보내고 grader를 다시 실으라고 알린다',
      async (_name, over) => {
        const sessionId = await contextual();
        const res = await submit(sessionId, [[GOOD], [WRONG]], over);

        expect(res).toMatchObject({ status: 'evidence_rejected', attempt: 1 });
        expect(res.rejected).toMatchObject([{ acId: 'AC-2', reason: 'excerpt_mismatch' }]);
        expect(res.hint).toContain('grader');
        expect(res.message).toContain('grader');
        expect(res).not.toHaveProperty('selfGraded');
      },
    );

    it('돌려보낸 뒤에는 마지막 제출의 선언만 남는다', async () => {
      const sessionId = await contextual();
      await submit(sessionId, [[GOOD], [WRONG]], { grader: SUBAGENT });
      const res = await submit(sessionId, [[GOOD], [GOOD]]);
      expect(res.selfGraded).toBe(true);
      expect(res.evaluationResult).not.toHaveProperty('grader');
    });

    it('미달로 끝나도 직접 채점했다는 안내가 evolve 안내와 함께 나온다', async () => {
      const sessionId = await contextual();
      const over = { grader: SAME_SESSION, overallScore: 0.5 };
      const res = await submit(sessionId, [[GOOD], [GOOD]], over);
      expect(res).toMatchObject({ nextAction: 'evolve', selfGraded: true });
      expect(res.hint).toContain('구현한 세션이 직접');
      expect(res.hint).toContain('evolve');
    });

    it('엔진에 바로 넘긴 selfGraded는 버리고 선언으로 다시 정한다', async () => {
      const sessionId = await contextual(1);
      const forged = {
        verifications: [{ acIndex: 0, satisfied: true, evidence: [GOOD], gaps: [] }],
        overallScore: 1,
        goalAlignment: 1,
        recommendations: [],
        selfGraded: false,
      };
      const res = fx.engine.submitEvaluation(sessionId, forged, [], root);
      if (!res.ok) throw res.error;
      expect(res.value.evaluationResult!.selfGraded).toBe(true);
    });
  });

  describe('근거를 대조할 폴더', () => {
    const SIBLING: EvidenceItemInput = {
      kind: 'code',
      file: 'packages/a/x.ts',
      line: 1,
      excerpt: 'export const sibling',
    };
    const NEW: EvidenceItemInput = { ...SIBLING, file: 'src/new.ts' };

    const baselineAt = (repoRoot: string) => ({
      repoRoot,
      cwd: repoRoot,
      head: null,
      dirty: {},
      capturedAt: '',
    });

    function subfolder(): string {
      repo.write(SIBLING.file, 'export const sibling = 1;\n');
      return join(root, 'packages/a');
    }

    /** 계획한 체크아웃에는 없는 파일이 든 워크트리 */
    function linkedWorktree(): string {
      const dir = join(root, 'wt');
      repo.git('worktree', 'add', '-q', '-b', 'side', dir);
      writeFileSync(join(dir, NEW.file), 'export const sibling = 1;\n');
      return dir;
    }

    it.each(['호출한 cwd', '계획한 폴더'])(
      '%s가 하위 폴더여도 레포 루트에서 근거를 찾고 그 폴더를 기록한다',
      async (which) => {
        const sessionId = await contextual();
        const dir = subfolder();
        const session = fx.engine.getSession(sessionId);
        session.codeGraphRepoRoot = which === '계획한 폴더' ? dir : undefined;
        session.workingTreeBaseline = undefined;
        const cwd = which === '계획한 폴더' ? undefined : dir;
        const res = await submit(sessionId, [[GOOD], [SIBLING]], {}, { cwd });

        expect(res.status).toBe('completed');
        expect(recordedRoot(sessionId)).toBe(realpathSync(root));
      },
    );

    it.each([
      ['메인에서 계획하고 워크트리에서 구현했으면', undefined],
      ['배정받은 워크트리가 지워졌으면', 'gone'],
    ])('%s cwd로 준 워크트리에서 찾는다', async (_, assigned) => {
      const sessionId = await contextual(1);
      const cwd = linkedWorktree();
      if (assigned) fx.engine.getSession(sessionId).assignedWorktree = join(root, assigned);
      const res = await submit(sessionId, [[NEW]], {}, { cwd });

      expect(res.status).toBe('completed');
      expect(res.evaluationResult!.verifications[0]!.evidence[0]!.check!.status).toBe('verified');
      expect(recordedRoot(sessionId)).toBe(realpathSync(cwd));
    });

    it('cwd를 빼면 실행을 시작한 워크트리에서 찾는다', async () => {
      const sessionId = await contextual(1);
      const started = linkedWorktree();
      const session = fx.engine.getSession(sessionId);
      session.workingTreeBaseline = baselineAt(started);
      const res = await submit(sessionId, [[NEW]], {}, { cwd: undefined });

      expect(res.status).toBe('completed');
      expect(recordedRoot(sessionId)).toBe(realpathSync(started));
    });

    it.each(['계획한 체크아웃', '실행을 시작한 체크아웃'])(
      '다른 레포의 cwd를 주면 %s에서 찾는다',
      async (which) => {
        const sessionId = await contextual(1);
        const session = fx.engine.getSession(sessionId);
        const planned = which === '계획한 체크아웃';
        session.workingTreeBaseline = planned ? undefined : baselineAt(root);
        if (!planned) session.codeGraphRepoRoot = undefined;
        const other = createFakeRepo({
          name: 'other',
          files: { 'src/app.ts': 'export const other = 1;\n' },
        });
        const res = await submit(sessionId, [[GOOD]], {}, { cwd: other.root });

        expect(res.status).toBe('completed');
        expect(recordedRoot(sessionId)).toBe(realpathSync(root));
      },
    );

    it('cwd로 준 워크트리가 실행을 시작한 체크아웃보다 앞선다', async () => {
      const sessionId = await contextual(1);
      fx.engine.getSession(sessionId).workingTreeBaseline = baselineAt(root);
      const cwd = linkedWorktree();
      const res = await submit(sessionId, [[NEW]], {}, { cwd });

      expect(res.status).toBe('completed');
      expect(recordedRoot(sessionId)).toBe(realpathSync(cwd));
    });

    it('배정받은 워크트리가 cwd보다 앞선다', async () => {
      const sessionId = await contextual(1);
      const assigned = linkedWorktree();
      fx.engine.getSession(sessionId).assignedWorktree = assigned;
      const res = await submit(sessionId, [[NEW]], {}, { cwd: root });

      expect(res.status).toBe('completed');
      expect(recordedRoot(sessionId)).toBe(realpathSync(assigned));
    });

    describe('레포 밖 임시 폴더', () => {
      let outside: string;

      beforeEach(() => {
        outside = mkdtempSync(join(tmpdir(), 'gestalt-root-'));
      });

      afterEach(() => {
        rmSync(outside, { recursive: true, force: true });
      });

      it('계획한 폴더가 git 레포가 아니면 cwd보다 그 폴더를 쓴다', async () => {
        const sessionId = await contextual(1);
        mkdirSync(join(outside, 'src'));
        writeFileSync(join(outside, GOOD.file), APP);
        fx.engine.getSession(sessionId).codeGraphRepoRoot = outside;
        const res = await submit(sessionId, [[GOOD]]);

        expect(res.status).toBe('completed');
        expect(recordedRoot(sessionId)).toBe(realpathSync(outside));
      });

      it('.git을 밖에 둔 체크아웃도 다른 레포의 cwd와 구별한다', async () => {
        const sessionId = await contextual(1);
        repo.git('init', '-q', `--separate-git-dir=${join(outside, 'git')}`);
        const session = fx.engine.getSession(sessionId);
        session.codeGraphRepoRoot = undefined;
        session.workingTreeBaseline = baselineAt(root);
        const other = createFakeRepo({ name: 'other', files: { 'src/app.ts': 'const x = 1;\n' } });
        const res = await submit(sessionId, [[GOOD]], {}, { cwd: other.root });

        expect(res.status).toBe('completed');
        expect(recordedRoot(sessionId)).toBe(realpathSync(root));
      });
    });

    describe.each([
      ['GitHub', 'https://github.com/acme'],
      ['GitLab', 'https://gitlab.example.com/acme'],
    ])('기록된 체크아웃이 지워진 %s 레포', (_, owner) => {
      let gone: string;
      let session: ExecuteSession;
      let sessionId: string;
      const otherRepo = () =>
        createFakeRepo({
          remote: `${owner}/other.git`,
          files: { 'src/app.ts': 'export const other = 1;\n' },
        }).root;

      beforeEach(async () => {
        repo.git('remote', 'set-url', 'origin', `${owner}/widget-kit.git`);
        sessionId = await contextual(1);
        session = fx.engine.getSession(sessionId);
        gone = join(root, 'gone');
        session.codeGraphRepoRoot = undefined;
        session.workingTreeBaseline = undefined;
        session.targetRepository = undefined;
        session.origin = undefined;
      });

      async function expectRoot(cwd: string, expected: string): Promise<void> {
        const res = await submit(sessionId, [[GOOD]], {}, { cwd });
        expect(res.status).toBe('completed');
        expect(recordedRoot(sessionId)).toBe(realpathSync(expected));
      }

      it('세션을 연 체크아웃만 남았으면 다른 레포의 cwd 대신 그 체크아웃에서 찾는다', async () => {
        session.workingTreeBaseline = baselineAt(gone);
        session.origin = { worktreePath: root, repoRoot: root } as ExecuteSession['origin'];
        await expectRoot(otherRepo(), root);
      });

      it('세션을 연 워크트리도 지워졌으면 다른 레포의 cwd를 오류로 알리고 횟수를 안 쓴다', async () => {
        session.workingTreeBaseline = baselineAt(gone);
        session.origin = { worktreePath: gone, repoRoot: root } as ExecuteSession['origin'];
        const res = await submit(sessionId, [[GOOD]], {}, { cwd: otherRepo() });
        expect(res.error).toContain('같은지 확인하지 못했어요');
        expect(session.evidenceRejections).toBeUndefined();

        const worktree = linkedWorktree();
        await expectRoot(worktree, worktree);
      });

      it('계획한 체크아웃만 지워졌으면 다른 레포의 cwd 대신 실행을 시작한 체크아웃에서 찾는다', async () => {
        session.codeGraphRepoRoot = gone;
        session.workingTreeBaseline = baselineAt(root);
        await expectRoot(otherRepo(), root);
      });

      it('따로 클론한 같은 레포의 cwd는 그대로 쓴다', async () => {
        session.codeGraphRepoRoot = gone;
        session.workingTreeBaseline = baselineAt(root);
        const clone = createFakeRepo({
          remote: `${owner}/widget-kit.git`,
          files: { 'src/app.ts': APP },
        }).root;
        await expectRoot(clone, clone);
      });
    });

    it('세션을 연 레포와 계획한 레포가 달라도 대상 레포를 알면 맞는 cwd에서 찾는다', async () => {
      const sessionId = await contextual(1);
      const session = fx.engine.getSession(sessionId);
      const opened = createFakeRepo({ name: 'other', files: { 'src/app.ts': 'const x = 1;\n' } });
      session.codeGraphRepoRoot = join(root, 'gone');
      session.workingTreeBaseline = undefined;
      session.origin = {
        worktreePath: opened.root,
        repoRoot: opened.root,
      } as ExecuteSession['origin'];
      session.targetRepository = { name: 'acme/widget-kit', root: join(root, 'gone') };
      const res = await submit(sessionId, [[GOOD]]);

      expect(res.status).toBe('completed');
      expect(recordedRoot(sessionId)).toBe(realpathSync(root));
    });

    it.each([
      ['계획한 체크아웃이 지워지고 cwd도 없는 폴더면', 'planned'],
      ['배정받은 워크트리가 지워지고 아는 폴더가 하나도 없으면', 'assigned'],
    ])('%s 돌려보낸 횟수를 안 쓰고 오류로 알린다', async (_, which) => {
      const sessionId = await contextual(1);
      const gone = join(root, 'gone');
      const session = fx.engine.getSession(sessionId);
      session.workingTreeBaseline = undefined;
      session.origin = undefined;
      session.targetRepository = undefined;
      session.codeGraphRepoRoot = which === 'planned' ? gone : undefined;
      session.assignedWorktree = which === 'assigned' ? gone : undefined;
      const res = await submit(sessionId, [[WRONG]], {}, { cwd: join(root, 'nowhere') });

      expect(res.error).toContain('근거를 대조할 폴더');
      expect(session.evidenceRejections).toBeUndefined();
      expect(events(sessionId, EventType.EXECUTE_EVIDENCE_REJECTED)).toEqual([]);
    });
  });

  it('cwd를 빼도 실행을 시작한 체크아웃에서 근거를 찾고 프롬프트에 그 폴더를 알린다', async () => {
    const { sessionId } = fx.plannedSession([makeTask('task-0', [], 0)], makeSpec(['기준']));
    await fx.call({ action: 'execute_start', sessionId, cwd: root });
    const first = await call({ sessionId });
    const commands = first.structuralContext!.commands.map((c) => ({
      ...c,
      exitCode: 0,
      output: 'ok',
    }));
    const second = await call({
      sessionId,
      cwd: undefined,
      structuralResult: { commands, allPassed: true },
    });
    expect(second.nextActionParams).toEqual({ sessionId });
    const prompted = second.contextualContext!;
    expect(realpathSync(prompted.evidenceRoot!)).toBe(realpathSync(root));
    expect(prompted.evaluatePrompt).toContain(prompted.evidenceRoot);

    const res = await call({
      sessionId,
      cwd: undefined,
      evaluationResult: {
        verifications: [{ acIndex: 0, satisfied: true, evidence: [GOOD], gaps: [] }],
        overallScore: 1,
        goalAlignment: 1,
        recommendations: [],
      },
    });
    expect(res.status).toBe('completed');
    expect(res.evaluationResult!.verifications[0]!.evidence[0]!.check!.status).toBe('verified');
  });

  it('Call 2에 준 cwd가 다음 호출 인자와 프롬프트의 근거 폴더로 이어진다', async () => {
    const { sessionId } = fx.plannedSession([makeTask('task-0', [], 0)], makeSpec(['기준']), root);
    fx.engine.startExecution(sessionId);
    const cwd = join(root, 'wt');
    repo.git('worktree', 'add', '-q', '-b', 'side', cwd);
    const first = await call({ sessionId, cwd });
    expect(first.nextActionParams).toEqual({ sessionId, cwd });
    const commands = first.structuralContext!.commands.map((c) => ({
      ...c,
      exitCode: 0,
      output: 'ok',
    }));
    const second = await call({
      sessionId,
      cwd,
      structuralResult: { commands, allPassed: true },
    });

    expect(second.nextActionParams).toEqual({ sessionId, cwd });
    expect(realpathSync(second.contextualContext!.evidenceRoot!)).toBe(realpathSync(cwd));
  });

  it.each([undefined, false])(
    'Call 2 응답에 채점자 패킷이 있고 구현한 쪽의 보고는 어디에도 없다 (verbose: %s)',
    async (verbose) => {
      const report = 'only-the-implementer-says-this';
      const { sessionId } = fx.plannedSession([makeTask('task-0', [], 0)], makeSpec(['기준']));
      await fx.call({ action: 'execute_start', sessionId, cwd: root });
      repo.write('src/new.ts', 'export {};\n');
      const taskResult = {
        taskId: 'task-0',
        status: 'completed' as const,
        output: report,
        artifacts: ['src/new.ts'],
      };
      const done = await fx.call({ action: 'execute_task', sessionId, cwd: root, taskResult });
      expect(done.error).toBeUndefined();
      expect(fx.engine.getSession(sessionId).taskResults[0]!.output).toBe(report);

      const first = await call({ sessionId });
      const commands = first.structuralContext!.commands.map((c) => ({
        ...c,
        exitCode: 0,
        output: 'ok',
      }));
      const second = await call({
        sessionId,
        structuralResult: { commands, allPassed: true },
        ...(verbose === undefined ? {} : { verbose }),
      });

      expect(JSON.stringify(second)).not.toContain(report);
      const packet = second.evaluatorPacket!;
      expect(packet).toMatchObject({
        goal: 'Handler test goal',
        repoRoot: second.contextualContext!.evidenceRoot,
        structuralChecks: [{ name: 'test', exitCode: 0, passed: true }],
      });
      expect(packet.changedFiles).toContain('src/new.ts');
    },
  );

  it('평가 에이전트가 있으면 합친 시스템 프롬프트를 채점자도 받는다', async () => {
    const grader = {
      frontmatter: { name: 'strict-grader', tier: 'frugal', pipeline: 'evaluate', description: '' },
      systemPrompt: '빠진 기준부터 찾는다',
      filePath: 'AGENT.md',
    };
    const registry = {
      getByPipeline: (pipeline: string) => (pipeline === 'evaluate' ? [grader] : []),
    } as unknown as AgentRegistry;
    const { sessionId } = fx.plannedSession([makeTask('task-0', [], 0)], makeSpec(['기준']), root);
    fx.engine.startExecution(sessionId);
    const engine = new PassthroughExecuteEngine(fx.store, registry);

    const first = await call({ sessionId }, engine);
    const commands = first.structuralContext!.commands.map((c) => ({
      ...c,
      exitCode: 0,
      output: 'ok',
    }));
    const second = await call(
      { sessionId, structuralResult: { commands, allPassed: true } },
      engine,
    );

    const { systemPrompt } = second.contextualContext!;
    expect(systemPrompt).toContain('빠진 기준부터 찾는다');
    expect(second.evaluatorPacket!.instructions).toContain(systemPrompt);
  });

  it('git을 쓸 수 없는 폴더에서도 Call 2가 성공하고 사유를 알린다', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'gestalt-plain-'));
    try {
      writeFileSync(join(plain, 'package.json'), JSON.stringify({ scripts: { test: 'x' } }));
      const { sessionId } = fx.plannedSession(
        [makeTask('task-0', [], 0)],
        makeSpec(['기준']),
        plain,
      );
      fx.engine.startExecution(sessionId);
      const first = await call({ sessionId, cwd: plain });
      const commands = first.structuralContext!.commands.map((c) => ({
        ...c,
        exitCode: 0,
        output: 'ok',
      }));
      const second = await call({
        sessionId,
        cwd: plain,
        structuralResult: { commands, allPassed: true },
      });

      expect(second.stage).toBe('contextual');
      expect(second.evaluatorPacket!.changedFiles).toEqual([]);
      expect(second.evaluatorPacket!.changedFilesError).toBeTruthy();
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it('응답과 이벤트에 파일 내용을 싣지 않는다', async () => {
    const sessionId = await contextual();
    const nearby = { ...GOOD, line: 2, excerpt: 'return key === somethingElse' };
    const res = await submit(sessionId, [[nearby], [GOOD]]);
    await submit(sessionId, [[nearby], [GOOD]]);

    expect(JSON.stringify(res)).not.toContain('fixture-only-text');
    const stored = JSON.stringify(fx.store.replay('execute', sessionId));
    expect(stored).not.toContain('fixture-only-text');
  });
});

describe('막힌 태스크가 있는 세션의 평가', { timeout: 30_000 }, () => {
  interface Reply {
    status: string;
    error?: string;
    stage?: string;
    nextAction?: string;
    hint?: string;
    structuralContext?: { commands: { name: string; command: string }[] };
    blockedTasks?: { taskId: string; decisionId: string }[];
    waitingOnBlockedTaskIds?: string[];
    decisions?: { id: string; kind: string }[];
    evaluationResult?: EvaluationResult;
  }

  let fx: ExecuteFixture;
  let repo: FakeRepo;
  let home: string;
  let previousHome: string | undefined;

  beforeEach(() => {
    previousHome = process.env['GESTALT_HOME'];
    home = mkdtempSync(join(tmpdir(), 'gestalt-blocked-'));
    process.env['GESTALT_HOME'] = home;
    fx = createExecuteFixture('blocked-evaluate');
    repo = createFakeRepo({
      files: {
        'package.json': JSON.stringify({ name: 'fixture', scripts: { test: 'x' } }),
        'pnpm-lock.yaml': '',
      },
    });
  });

  afterEach(() => {
    fx.close();
    cleanupFakeRepos();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env['GESTALT_HOME'];
    else process.env['GESTALT_HOME'] = previousHome;
  });

  const call = (input: Record<string, unknown>) =>
    fx.call<Reply>(executeInputSchema.parse({ cwd: repo.root, ...input }) as ExecuteInput);

  const report = (sessionId: string, taskId: string, status: 'completed' | 'failed') =>
    call({
      action: 'execute_task',
      sessionId,
      taskResult: {
        taskId,
        status,
        output: `${taskId} ${status}`,
        artifacts: [],
        noCodeChange: true,
      },
    });

  /** 채점자는 늘 전부 충족이라고 낸다. 막힌 태스크의 AC는 서버가 내려야 한다 */
  async function evaluateAll(
    sessionId: string,
    verdicts: readonly boolean[] = [true, true, true],
  ): Promise<Reply> {
    const first = await call({ action: 'evaluate', sessionId });
    const commands = first.structuralContext!.commands.map((c) => ({
      ...c,
      exitCode: 0,
      output: 'ok',
    }));
    const second = await call({
      action: 'evaluate',
      sessionId,
      structuralResult: { commands, allPassed: true },
    });
    expect(second.stage).toBe('contextual');
    return call({
      action: 'evaluate',
      sessionId,
      evaluationResult: {
        verifications: verdicts.map((satisfied, acIndex) => ({
          acIndex,
          satisfied,
          evidence: FIXTURE_EVIDENCE,
          gaps: satisfied ? [] : ['덜 됐다'],
        })),
        overallScore: 1,
        goalAlignment: 1,
        recommendations: [],
      },
    });
  }

  /** task-0이 막히고 task-1은 그걸 기다린다. 상관없는 task-2만 끝난다 */
  async function blockedSession(
    spec: Spec = makeSpec(),
  ): Promise<{ sessionId: string; last: Reply }> {
    const tasks = [
      makeTask('task-0', [], 0),
      makeTask('task-1', ['task-0'], 1),
      makeTask('task-2', [], 2),
    ];
    const { sessionId } = fx.plannedSession(tasks, spec, repo.root);
    const started = fx.engine.startExecution(sessionId);
    if (!started.ok) throw started.error;
    for (let i = 0; i < 3; i += 1) await report(sessionId, 'task-0', 'failed');
    return { sessionId, last: await report(sessionId, 'task-2', 'completed') };
  }

  const satisfied = (sessionId: string) =>
    fx.engine.getSession(sessionId).evaluationResult!.verifications.map((v) => v.satisfied);

  it('막힌 태스크가 남아도 평가하고 그 AC는 미충족이다', async () => {
    const { sessionId, last } = await blockedSession();
    expect(last.nextAction).toBe('evaluate');

    const done = await evaluateAll(sessionId);

    expect(done.error).toBeUndefined();
    expect(satisfied(sessionId)).toEqual([false, false, true]);
    expect(done.blockedTasks!.map((b) => b.taskId)).toEqual(['task-0']);
    expect(done.waitingOnBlockedTaskIds).toEqual(['task-1']);
    expect(done.decisions!.map((d) => d.kind)).toEqual(['blocked-task']);
    // 고칠 수 있는 AC가 없어서 evolve를 돌려도 결과가 안 바뀐다
    expect(done.nextAction).toBe('resume');
    expect(fx.engine.getSession(sessionId).terminationReason).toBeUndefined();
  });

  it('막힌 태스크 말고도 고칠 AC가 있으면 evolve로 보낸다', async () => {
    const { sessionId } = await blockedSession();
    const done = await evaluateAll(sessionId, [true, true, false]);
    expect(satisfied(sessionId)).toEqual([false, false, false]);
    expect(done.nextAction).toBe('evolve');
    expect(done.nextActionParams).not.toHaveProperty('terminateReason');
  });

  /** task-0은 사람이 건너뛰고 나머지는 다 끝난 세션 */
  async function skippedSession(): Promise<string> {
    const { sessionId } = await blockedSession();
    const [item] = listBlockedTasks();
    answerBlockedTask(item!.id, 'skip', {
      answeredAt: new Date().toISOString(),
      answeredFrom: '/repo/wt',
    });
    const last = await report(sessionId, 'task-1', 'completed');
    expect(last.nextAction).toBe('evaluate');
    return sessionId;
  }

  it('건너뛴 태스크의 AC를 고치며 제약도 바꾸면 대상이 비어도 제약 안내를 안 붙인다', async () => {
    const spec = makeSpec(['AC0', 'AC1']);
    const tasks = [makeTask('task-0', [], 0), makeTask('task-1', [], 1)];
    const { sessionId } = fx.plannedSession(tasks, spec, repo.root);
    const started = fx.engine.startExecution(sessionId);
    if (!started.ok) throw started.error;
    for (let i = 0; i < 3; i += 1) await report(sessionId, 'task-0', 'failed');
    answerBlockedTask(listBlockedTasks()[0]!.id, 'skip', { answeredAt: new Date().toISOString() });
    await report(sessionId, 'task-1', 'completed');
    await evaluateAll(sessionId, [true, true]);
    await call({ action: 'evolve', sessionId });

    const [first, second] = spec.acceptanceCriteria;
    const patched = await call({
      action: 'evolve_patch',
      sessionId,
      specPatch: {
        acceptanceCriteria: [{ ...first!, criterion: '고친 AC0' }, second!],
        constraints: ['새 제약'],
      },
    });
    expect(patched).toMatchObject({ status: 'patch_applied', impactedTaskIds: [] });
    expect(JSON.stringify(patched)).not.toContain('제약 변경만으로는');
  });

  it('건너뛴 태스크의 AC만 미충족이면 evolve를 돌리지 않고 끝내게 안내한다', async () => {
    const sessionId = await skippedSession();
    // 끝난 태스크 수가 전체보다 적어도 이어 돌릴 태스크는 없다
    const status = await call({ action: 'status', sessionId });
    expect(status.session).toMatchObject({ resumeContext: { nextTaskIds: [] } });

    const done = await evaluateAll(sessionId);
    expect(satisfied(sessionId)).toEqual([false, true, true]);
    expect(done).toMatchObject({
      nextAction: 'evolve',
      nextActionParams: { terminateReason: 'caller' },
      personDecidedTasks: [{ taskId: 'task-0', choice: 'skip', answeredFrom: '/repo/wt' }],
    });
    expect(done.hint).toContain('직접 답한 것이 맞는지');

    await call({ action: 'evolve', sessionId, terminateReason: 'caller' });
    expect(fx.engine.getSession(sessionId).terminationReason).toBe('caller');
  });

  it('다시 시도하라는 답도 평가 응답에 실어 사람에게 확인받게 한다', async () => {
    const { sessionId } = await blockedSession();
    answerBlockedTask(listBlockedTasks()[0]!.id, 'retry', { answeredAt: new Date().toISOString() });
    await report(sessionId, 'task-0', 'completed');
    await report(sessionId, 'task-1', 'completed');
    const done = await evaluateAll(sessionId);
    expect(done).toMatchObject({
      status: 'completed',
      personDecidedTasks: [{ taskId: 'task-0', choice: 'retry', answeredFrom: null }],
    });
    expect(done.hint).toContain('직접 답한 것이 맞는지');
  });

  it('사람이 눈으로 볼 AC를 기다리는 응답도 받은 답을 확인받게 한다', async () => {
    const base = makeSpec();
    const [first, ...rest] = base.acceptanceCriteria;
    const { sessionId } = await blockedSession({
      ...base,
      acceptanceCriteria: [{ ...first!, verifyBy: 'manual', humanEye: true }, ...rest],
    });
    answerBlockedTask(listBlockedTasks()[0]!.id, 'retry', { answeredAt: new Date().toISOString() });
    await report(sessionId, 'task-0', 'completed');
    await report(sessionId, 'task-1', 'completed');

    const waiting = await evaluateAll(sessionId);

    expect(waiting).toMatchObject({
      status: 'awaiting_human_check',
      personDecidedTasks: [{ taskId: 'task-0', choice: 'retry', answeredFrom: null }],
    });
    expect(waiting.hint).toContain('직접 답한 것이 맞는지');
  });

  it('구조 검사가 실패한 응답과 끝낸 응답에도 받은 답을 싣는다', async () => {
    const { sessionId } = await blockedSession();
    answerBlockedTask(listBlockedTasks()[0]!.id, 'manual', {
      answeredAt: new Date().toISOString(),
      answeredFrom: '/repo/wt',
    });
    await report(sessionId, 'task-1', 'completed');
    const started = await call({ action: 'evaluate', sessionId });
    const failed = await call({
      action: 'evaluate',
      sessionId,
      structuralResult: {
        commands: started.structuralContext!.commands.map((c) => ({
          ...c,
          exitCode: 1,
          output: 'boom',
        })),
        allPassed: false,
      },
    });
    const ended = await call({ action: 'evolve', sessionId, terminateReason: 'caller' });

    expect(failed).toMatchObject({ status: 'completed', nextAction: 'evolve_fix' });
    expect(ended).toMatchObject({ status: 'terminated' });
    for (const reply of [failed, ended]) {
      expect(reply).toMatchObject({
        personDecidedTasks: [{ taskId: 'task-0', choice: 'manual', answeredFrom: '/repo/wt' }],
      });
      expect(reply.hint!.match(/직접 답한 것이 맞는지/g)).toHaveLength(1);
    }
  });

  it('건너뛴 태스크 말고도 고칠 AC가 있으면 평소처럼 evolve로 보낸다', async () => {
    const sessionId = await skippedSession();
    const done = await evaluateAll(sessionId, [true, true, false]);
    expect(done.nextAction).toBe('evolve');
    expect(done.nextActionParams).not.toHaveProperty('terminateReason');
  });

  it('막힌 태스크의 AC는 재실행에서 빼고 명령 승인이 아니라 막힘 때문이라고 알린다', async () => {
    const { sessionId } = await blockedSession();
    await evaluateAll(sessionId);

    await call({ action: 'evolve', sessionId });
    const patched = await call({ action: 'evolve_patch', sessionId, specPatch: {} });

    expect(patched.error).toBeUndefined();
    expect(patched.waitingAcIds).toEqual(['AC-1', 'AC-2']);
    const text = JSON.stringify(patched);
    expect(text).toContain('막혔거나 사람이 건너뛴 태스크');
    expect(text).not.toContain('명령 승인');
  });

  it('막힘이 풀려 끝난 태스크는 다시 평가된다', async () => {
    const { sessionId } = await blockedSession();
    const first = await evaluateAll(sessionId);

    answerBlockedTask(first.blockedTasks![0]!.decisionId, 'retry', {
      answeredAt: new Date().toISOString(),
    });
    await call({ action: 'resume', sessionId });
    expect(fx.engine.getSession(sessionId)).toMatchObject({
      status: 'executing',
      nextTaskIds: ['task-0'],
    });

    await report(sessionId, 'task-0', 'completed');
    const last = await report(sessionId, 'task-1', 'completed');
    expect(last.nextAction).toBe('evaluate');

    const second = await evaluateAll(sessionId);
    expect(satisfied(sessionId)).toEqual([true, true, true]);
    expect(second).not.toHaveProperty('blockedTasks');
    expect(second.nextAction).not.toBe('evolve');
    expect(fx.engine.meetsSuccessCondition(fx.engine.getSession(sessionId))).toBe(true);
  });
});
