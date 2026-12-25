import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { EventStore } from '#core/events/store.js';
import { DRIFT_THRESHOLD } from '#core/core/constants.js';
import type { ExecuteConfig } from '#core/core/config.js';
import { measureDrift } from '#engine/execute/drift-detector.js';
import { isOk } from '#core/core/result.js';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventType } from '#core/events/types.js';
import { identifyImpactedTasks } from '#engine/execute/impact-identifier.js';
import {
  createExecuteFixture,
  makeTask,
  type ExecuteFixture,
} from '../../helpers/execute-fixture.js';
import type {
  Spec,
  FigureGroundResult,
  ClosureResult,
  ProximityResult,
  ContinuityResult,
  TaskExecutionResult,
  AtomicTask,
  DriftScore,
} from '#core/core/types.js';
import { EMBEDDING_WARMUP_TIMEOUT, warmDriftEmbedding } from '../../helpers/warm-embedding.js';

beforeAll(warmDriftEmbedding, EMBEDDING_WARMUP_TIMEOUT);

function createTestSpec(): Spec {
  return {
    version: '1.0.0',
    goal: 'Build a user authentication system with JWT tokens',
    constraints: ['Must use JWT', 'Must support OAuth2'],
    acceptanceCriteria: [
      'Users can register with email and password',
      'Users can login and receive JWT token',
    ],
    ontologySchema: {
      entities: [
        { name: 'User', description: 'System user', attributes: ['email', 'password', 'role'] },
        { name: 'Token', description: 'JWT token', attributes: ['accessToken', 'refreshToken'] },
      ],
      relations: [{ from: 'User', to: 'Token', type: 'has_many' }],
    },
    gestaltAnalysis: [
      { principle: 'closure' as const, finding: 'Auth needs token refresh', confidence: 0.9 },
    ],
    metadata: {
      specId: randomUUID(),
      interviewSessionId: randomUUID(),
      resolutionScore: 0.85,
      generatedAt: new Date().toISOString(),
    },
  };
}

function executeConfig(overrides: Partial<ExecuteConfig>): ExecuteConfig {
  return {
    driftThreshold: DRIFT_THRESHOLD,
    successThreshold: 0.85,
    goalAlignmentThreshold: 0.8,
    ...overrides,
  };
}

const dummyTask: AtomicTask = {
  taskId: 'task-0',
  title: 'Setup user model',
  description: 'Create User entity with email and password',
  sourceAC: [0],
  isImplicit: false,
  estimatedComplexity: 'low',
  dependsOn: [],
};

describe('Drift Detector (measureDrift)', () => {
  it('returns lower drift for output aligned with spec than for unrelated output', async () => {
    const spec = createTestSpec();
    const alignedResult: TaskExecutionResult = {
      taskId: 'task-0',
      status: 'completed',
      output: 'Created User authentication system with JWT tokens, email and password registration',
      artifacts: ['src/user.ts'],
    };
    const unrelatedResult: TaskExecutionResult = {
      taskId: 'task-0',
      status: 'completed',
      output:
        'Implemented weather forecast dashboard with chart visualizations and map integration',
      artifacts: ['src/weather.ts'],
    };

    const alignedDrift = await measureDrift(spec, dummyTask, alignedResult, 0.6);
    const unrelatedDrift = await measureDrift(spec, dummyTask, unrelatedResult, 0.6);

    expect(alignedDrift.taskId).toBe('task-0');
    expect(alignedDrift.overall).toBeLessThan(unrelatedDrift.overall);
    expect(alignedDrift.dimensions).toHaveLength(3);
    expect(alignedDrift.dimensions.map((d) => d.name)).toEqual(['goal', 'constraint', 'ontology']);
  });

  it('returns high drift for output unrelated to spec', async () => {
    const spec = createTestSpec();
    const result: TaskExecutionResult = {
      taskId: 'task-0',
      status: 'completed',
      output:
        'Implemented weather forecast dashboard with chart visualizations and map integration',
      artifacts: ['src/weather.ts'],
    };

    const drift = await measureDrift(spec, dummyTask, result, 0.6);
    expect(drift.overall).toBeGreaterThan(0.6);
    expect(drift.thresholdExceeded).toBe(true);
  });

  it('handles empty constraints gracefully', async () => {
    const spec = { ...createTestSpec(), constraints: [] };
    const result: TaskExecutionResult = {
      taskId: 'task-0',
      status: 'completed',
      output: 'Some output',
      artifacts: [],
    };

    const drift = await measureDrift(spec, dummyTask, result, 0.6);
    const constraintDim = drift.dimensions.find((d) => d.name === 'constraint')!;
    expect(constraintDim.score).toBe(0);
    expect(constraintDim.detail).toContain('No constraints');
  });

  it('handles empty ontology gracefully', async () => {
    const spec = {
      ...createTestSpec(),
      ontologySchema: { entities: [], relations: [] },
    };
    const result: TaskExecutionResult = {
      taskId: 'task-0',
      status: 'completed',
      output: 'Some output',
      artifacts: [],
    };

    const drift = await measureDrift(spec, dummyTask, result, 0.6);
    const ontologyDim = drift.dimensions.find((d) => d.name === 'ontology')!;
    expect(ontologyDim.score).toBe(0);
    expect(ontologyDim.detail).toContain('No ontology');
  });

  it('respects configurable threshold', async () => {
    const spec = createTestSpec();
    const result: TaskExecutionResult = {
      taskId: 'task-0',
      status: 'completed',
      output: 'Implemented user login with authentication',
      artifacts: [],
    };

    const driftLow = await measureDrift(spec, dummyTask, result, 0.1);
    const driftHigh = await measureDrift(spec, dummyTask, result, 0.9);

    // Same score, different threshold crossing
    expect(driftLow.overall).toBe(driftHigh.overall);
    // With low threshold, more likely to exceed
    expect(driftLow.thresholdExceeded).not.toBe(false); // may or may not exceed based on content
    expect(driftHigh.thresholdExceeded).toBe(false); // very high threshold, unlikely to exceed
  });
});

describe('Drift Detection in Engine', () => {
  let store: EventStore;
  let engine: PassthroughExecuteEngine;
  let dbPath: string;

  beforeEach(() => {
    dbPath = `.gestalt-test/drift-engine-${randomUUID()}.db`;
    store = new EventStore(dbPath);
    engine = new PassthroughExecuteEngine(store);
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

  function setupExecutingSession(target: PassthroughExecuteEngine = engine): string {
    const spec = createTestSpec();
    const startResult = target.start(spec);
    if (!startResult.ok) throw new Error('start failed');
    const sessionId = startResult.value.session.sessionId;

    const fg: FigureGroundResult = {
      principle: 'figure_ground',
      classifiedACs: [
        {
          acIndex: 0,
          acText: spec.acceptanceCriteria[0]!,
          classification: 'figure',
          priority: 'critical',
          reasoning: 'Core',
        },
        {
          acIndex: 1,
          acText: spec.acceptanceCriteria[1]!,
          classification: 'figure',
          priority: 'high',
          reasoning: 'Core',
        },
      ],
    };
    const closure: ClosureResult = {
      principle: 'closure',
      atomicTasks: [
        {
          taskId: 'task-0',
          title: 'User model',
          description: 'Create User entity',
          sourceAC: [0],
          isImplicit: false,
          estimatedComplexity: 'low',
          dependsOn: [],
        },
        {
          taskId: 'task-1',
          title: 'Login endpoint',
          description: 'POST /login JWT',
          sourceAC: [1],
          isImplicit: false,
          estimatedComplexity: 'medium',
          dependsOn: ['task-0'],
        },
      ],
    };
    const proximity: ProximityResult = {
      principle: 'proximity',
      taskGroups: [
        {
          groupId: 'group-0',
          name: 'Auth',
          domain: 'auth',
          taskIds: ['task-0', 'task-1'],
          reasoning: 'Auth tasks',
        },
      ],
    };
    const continuity: ContinuityResult = {
      principle: 'continuity',
      dagValidation: {
        isValid: true,
        hasCycles: false,
        hasConflicts: false,
        topologicalOrder: ['task-0', 'task-1'],
        criticalPath: ['task-0', 'task-1'],
      },
    };

    target.planStep(sessionId, fg);
    target.planStep(sessionId, closure);
    target.planStep(sessionId, proximity);
    target.planStep(sessionId, continuity);
    target.planComplete(sessionId);
    target.startExecution(sessionId);

    return sessionId;
  }

  it('includes driftScore in submitTaskResult response', async () => {
    const sessionId = setupExecutingSession();

    const result = await engine.submitTaskResult(sessionId, {
      taskId: 'task-0',
      status: 'completed',
      output: 'Created User authentication model with email password JWT tokens',
      artifacts: ['src/user.ts'],
    });

    expect(isOk(result)).toBe(true);
    if (result.ok) {
      expect(result.value.driftScore).toBeDefined();
      expect(result.value.driftScore!.taskId).toBe('task-0');
      expect(result.value.driftScore!.dimensions).toHaveLength(3);
    }
  });

  it('records drift history on session', async () => {
    const sessionId = setupExecutingSession();

    await engine.submitTaskResult(sessionId, {
      taskId: 'task-0',
      status: 'completed',
      output: 'Created user authentication with JWT',
      artifacts: [],
    });

    const session = engine.getSession(sessionId);
    expect(session.driftHistory).toHaveLength(1);
    expect(session.driftHistory[0]!.taskId).toBe('task-0');
  });

  it('does not measure drift for failed tasks', async () => {
    const sessionId = setupExecutingSession();

    const result = await engine.submitTaskResult(sessionId, {
      taskId: 'task-0',
      status: 'failed',
      output: 'Build error',
      artifacts: [],
    });

    expect(isOk(result)).toBe(true);
    if (result.ok) {
      expect(result.value.driftScore).toBeUndefined();
    }

    const session = engine.getSession(sessionId);
    expect(session.driftHistory).toHaveLength(0);
  });

  it('returns retrospectiveContext when drift exceeds threshold', async () => {
    const sessionId = setupExecutingSession();

    // Submit a task with highly drifted output (unrelated to spec)
    const result = await engine.submitTaskResult(
      sessionId,
      {
        taskId: 'task-0',
        status: 'completed',
        output:
          'Implemented weather forecast dashboard with chart visualizations and map integration using React and D3',
        artifacts: ['src/weather.ts'],
      },
      0.05, // Very low threshold to force drift detection
    );

    expect(isOk(result)).toBe(true);
    if (result.ok) {
      expect(result.value.driftScore).toBeDefined();
      expect(result.value.driftScore!.thresholdExceeded).toBe(true);
      expect(result.value.retrospectiveContext).toBeDefined();
      expect(result.value.retrospectiveContext!.retrospectivePrompt).toContain(
        'Drift Retrospective',
      );
      expect(result.value.retrospectiveContext!.driftScore).toBeDefined();
    }
  });

  it('does not return retrospectiveContext when drift is within threshold', async () => {
    const sessionId = setupExecutingSession();

    const result = await engine.submitTaskResult(
      sessionId,
      {
        taskId: 'task-0',
        status: 'completed',
        output: 'Created User authentication system with JWT tokens email password role',
        artifacts: ['src/user.ts'],
      },
      0.99, // Very high threshold — no drift alert
    );

    expect(isOk(result)).toBe(true);
    if (result.ok) {
      expect(result.value.driftScore).toBeDefined();
      expect(result.value.driftScore!.thresholdExceeded).toBe(false);
      expect(result.value.retrospectiveContext).toBeUndefined();
    }
  });

  describe('설정의 임계값 전달', () => {
    const alignedOutput = 'Created User authentication model with email password JWT tokens';

    async function submitAligned(target: PassthroughExecuteEngine) {
      const sessionId = setupExecutingSession(target);
      const result = await target.submitTaskResult(sessionId, {
        taskId: 'task-0',
        status: 'completed',
        output: alignedOutput,
        artifacts: ['src/user.ts'],
      });
      if (!result.ok) throw new Error('submit failed');
      return result.value;
    }

    it('설정이 없으면 상수 DRIFT_THRESHOLD 기준으로 판정한다', async () => {
      const { driftScore } = await submitAligned(engine);

      expect(driftScore!.threshold).toBe(DRIFT_THRESHOLD);
      expect(driftScore!.thresholdExceeded).toBe(driftScore!.overall > DRIFT_THRESHOLD);
    });

    it('config.execute.driftThreshold를 0.2로 주면 0.2 기준으로 판정한다', async () => {
      const configured = new PassthroughExecuteEngine(
        store,
        undefined,
        undefined,
        executeConfig({ driftThreshold: 0.2 }),
      );
      const { driftScore, retrospectiveContext } = await submitAligned(configured);

      // 정렬된 산출물이라 기본 임계값(0.6) 아래에 있지만 0.2는 넘는다
      expect(driftScore!.overall).toBeGreaterThan(0.2);
      expect(driftScore!.overall).toBeLessThan(DRIFT_THRESHOLD);
      expect(driftScore!.threshold).toBe(0.2);
      expect(driftScore!.thresholdExceeded).toBe(true);
      expect(retrospectiveContext).toBeDefined();
    });

    it('submitTaskResult에 직접 넘긴 임계값이 설정보다 우선한다', async () => {
      const configured = new PassthroughExecuteEngine(
        store,
        undefined,
        undefined,
        executeConfig({ driftThreshold: 0.2 }),
      );
      const sessionId = setupExecutingSession(configured);
      const result = await configured.submitTaskResult(
        sessionId,
        { taskId: 'task-0', status: 'completed', output: alignedOutput, artifacts: [] },
        0.9,
      );

      expect(result.ok && result.value.driftScore!.threshold).toBe(0.9);
    });
  });
});

// git을 여러 번 띄우므로 부하가 걸린 머신에서는 기본 5초를 넘긴다
describe('바뀐 파일로 내는 이탈 점수', { timeout: 30_000 }, () => {
  interface Reply {
    status: string;
    recorded?: boolean;
    artifactCheck?: string;
    driftScore?: DriftScore;
    retrospectiveContext?: { driftScore: DriftScore; retrospectivePrompt: string };
  }

  const fixtures: ExecuteFixture[] = [];
  let repo: string;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'gestalt-code-drift-'));
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    git('config', 'commit.gpgsign', 'false');
    writeFileSync(join(repo, 'README.md'), '# repo\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
  });

  afterEach(() => {
    for (const fixture of fixtures.splice(0)) fixture.close();
    rmSync(repo, { recursive: true, force: true });
  });

  async function startIn(
    cwd: string,
    config: Partial<ExecuteConfig>,
    planned: AtomicTask[],
  ): Promise<{ fixture: ExecuteFixture; sessionId: string }> {
    const fixture = createExecuteFixture('code-drift', undefined, executeConfig(config));
    fixtures.push(fixture);
    const { sessionId } = fixture.plannedSession(planned);
    await fixture.call({ action: 'execute_start', sessionId, cwd });
    return { fixture, sessionId };
  }

  function submit(
    { fixture, sessionId }: { fixture: ExecuteFixture; sessionId: string },
    taskResult: Partial<TaskExecutionResult>,
  ): Promise<Reply> {
    return fixture.call<Reply>({
      action: 'execute_task',
      sessionId,
      taskResult: {
        taskId: 'task-0',
        status: 'completed',
        output: 'Handler test goal in TypeScript',
        artifacts: [],
        ...taskResult,
      },
    });
  }

  const measuredEvents = ({ fixture, sessionId }: { fixture: ExecuteFixture; sessionId: string }) =>
    fixture.store
      .replay('execute', sessionId)
      .filter((e) => e.eventType === EventType.EXECUTE_DRIFT_MEASURED)
      .map((e) => (e.payload as { driftScore: DriftScore }).driftScore);

  // 0.99면 임계값 아래, 0.05면 넘는다
  it.each([0.99, 0.05])(
    '이탈 점수는 기록만 하고 기존 판정을 바꾸지 않는다',
    async (driftThreshold) => {
      const tasks = [
        { ...makeTask('task-0', [], 0), files: [] },
        { ...makeTask('task-1', [], 1), files: ['other.ts'] },
        { ...makeTask('task-2', ['task-1'], 2), files: [] },
      ];
      const scored = await startIn(repo, { driftThreshold }, tasks);
      // 태스크 기준점을 끄면 같은 입력에서 점수만 빠진다
      const plain = await startIn(repo, { driftThreshold, taskBaseline: 'session' }, tasks);
      for (const name of ['a.ts', 'b.ts']) writeFileSync(join(repo, name), 'export {};\n');

      const refused = await submit(scored, { artifacts: ['a.ts'] });
      expect(refused).toMatchObject({ status: 'verification_failed', recorded: false });
      expect(refused.driftScore).toBeUndefined();
      expect(measuredEvents(scored)).toEqual([]);

      const artifacts = ['a.ts', 'b.ts'];
      const fileReasons = artifacts.map((path) => ({ path, reason: '필요해서' }));
      const withScore = await submit(scored, { artifacts, fileReasons });
      const without = await submit(plain, { artifacts, fileReasons });

      const { code, ...judged } = withScore.driftScore!;
      expect(code).toEqual({
        status: 'measured',
        score: 1,
        baselineScope: 'task',
        attribution: 'exclusive',
        counts: { changed: 2, unreported: 1, unplanned: 2, shared: 0, drifted: 2 },
        unreportedFiles: ['b.ts'],
        unplannedFiles: ['a.ts', 'b.ts'],
      });
      const { code: skipped, ...judgedWithout } = without.driftScore!;
      expect(skipped).toEqual({ status: 'skipped', skipped: 'task_baseline_off' });

      expect(judged).toEqual(judgedWithout);
      expect(judged.thresholdExceeded).toBe(driftThreshold === 0.05);
      expect(judged.dimensions.map((d) => d.name)).toEqual(['goal', 'constraint', 'ontology']);
      expect(withScore.artifactCheck).toBe(without.artifactCheck);
      expect(withScore.retrospectiveContext).toEqual(without.retrospectiveContext);

      const impacted = ({ fixture, sessionId }: typeof scored) =>
        identifyImpactedTasks(
          tasks,
          fixture.engine.getSession(sessionId).driftHistory,
          { fieldsChanged: [] } as unknown as Parameters<typeof identifyImpactedTasks>[2],
          driftThreshold,
        );
      expect(impacted(scored)).toEqual(impacted(plain));
      expect(impacted(scored)).toEqual(driftThreshold === 0.05 ? ['task-0'] : []);

      const retrospectives = scored.fixture.store
        .replay('execute', scored.sessionId)
        .filter((e) => e.eventType === EventType.EXECUTE_DRIFT_RETROSPECTIVE)
        .map((e) => (e.payload as { driftScore: DriftScore }).driftScore);
      expect(retrospectives).toEqual(driftThreshold === 0.05 ? [judged] : []);

      expect(measuredEvents(scored)).toEqual([withScore.driftScore]);
      const replayed = new PassthroughExecuteEngine(scored.fixture.store);
      expect(replayed.getSession(scored.sessionId).driftHistory).toEqual([withScore.driftScore]);
    },
  );

  it('계획에 files가 없는 병렬 태스크가 보고를 빠뜨리면 0점이 아니라 사유를 남긴다', async () => {
    const started = await startIn(repo, {}, [makeTask('task-0', [], 0), makeTask('task-1', [], 1)]);
    for (const name of ['a.ts', 'b.ts']) writeFileSync(join(repo, name), 'export {};\n');
    const reply = await submit(started, { artifacts: ['a.ts'] });
    expect(reply.driftScore!.code).toEqual({ status: 'skipped', skipped: 'unattributable' });
    expect(measuredEvents(started)[0]!.code).toEqual(reply.driftScore!.code);
  });

  it('계획에 files가 있으면 옆 태스크 몫이 섞여도 점수를 낸다', async () => {
    const started = await startIn(repo, {}, [
      { ...makeTask('task-0', [], 0), files: ['a.ts'] },
      makeTask('task-1', [], 1),
    ]);
    for (const name of ['a.ts', 'b.ts']) writeFileSync(join(repo, name), 'export {};\n');
    const reply = await submit(started, { artifacts: ['a.ts'] });
    expect(reply.driftScore!.code).toMatchObject({
      status: 'measured',
      score: 0,
      counts: { changed: 2, shared: 1, drifted: 0 },
    });
  });

  it('git 레포가 아니면 0점이 아니라 건너뛴 사유를 남기고 태스크는 기록한다', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'gestalt-code-drift-nogit-'));
    try {
      const started = await startIn(outside, {}, [makeTask('task-0', [], 0)]);
      const reply = await submit(started, { artifacts: ['a.ts'] });
      expect(reply.driftScore!.code).toEqual({ status: 'skipped', skipped: 'no_baseline' });
      expect(measuredEvents(started)[0]!.code).toEqual(reply.driftScore!.code);
      expect(started.fixture.engine.getSession(started.sessionId).completedTaskIds).toEqual([
        'task-0',
      ]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
