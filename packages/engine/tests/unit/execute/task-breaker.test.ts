import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validateDAG } from '#engine/execute/dag-validator.js';
import { answerBlockedTask, listBlockedTasks } from '#engine/execute/blocked-task-pending.js';
import { syncBlockedTasks } from '#engine/execute/blocked-task-sync.js';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { taskAttempts, unfinishedAcs } from '#engine/execute/task-breaker.js';
import { normalizeAcceptanceCriteria } from '#core/core/acceptance-criteria.js';
import { loadConfig } from '#core/core/config.js';
import type {
  AtomicTask,
  BlockedTaskChoice,
  ExecuteSession,
  Spec,
  TaskGroup,
} from '#core/core/types.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { verifyArtifacts } from '#engine/execute/artifact-verifier.js';

vi.mock('#engine/execute/artifact-verifier.js', async (load) => ({
  ...(await load<typeof import('#engine/execute/artifact-verifier.js')>()),
  verifyArtifacts: vi.fn(),
}));
// 드리프트 점수는 여기서 안 본다. 진짜 측정은 임베딩 모델을 올려서 느리다
vi.mock('#engine/execute/drift-detector.js', async (load) => ({
  ...(await load<typeof import('#engine/execute/drift-detector.js')>()),
  measureDrift: vi.fn(async (_spec: unknown, _task: unknown, result: { taskId: string }) => ({
    taskId: result.taskId,
    overall: 0,
    dimensions: [],
    thresholdExceeded: false,
    status: 'OK',
    threshold: 1,
    hint: '',
  })),
}));

const verify = vi.mocked(verifyArtifacts);

function task(taskId: string, dependsOn: string[], acIndex: number): AtomicTask {
  return {
    taskId,
    title: `${taskId} 작업`,
    description: `${taskId}를 만든다`,
    sourceAC: [acIndex],
    isImplicit: false,
    estimatedComplexity: 'low',
    dependsOn,
  };
}

/** a → b → c로 이어지고 d는 따로 돈다. AC는 태스크마다 하나다 */
const TASKS = [task('a', [], 0), task('b', ['a'], 1), task('c', ['b'], 2), task('d', [], 3)];
const GROUPS: TaskGroup[] = [
  { groupId: 'g', name: 'g', domain: 'core', taskIds: ['a', 'b', 'c', 'd'], reasoning: 'r' },
];

function spec(): Spec {
  return {
    version: '1.0',
    goal: '목표',
    constraints: [],
    acceptanceCriteria: normalizeAcceptanceCriteria(['AC a', 'AC b', 'AC c', 'AC d']),
    ontologySchema: { entities: [], relations: [] },
    gestaltAnalysis: [],
    metadata: {
      specId: randomUUID(),
      interviewSessionId: randomUUID(),
      resolutionScore: 0.9,
      generatedAt: '2026-12-01T00:00:00.000Z',
    },
  };
}

describe('같은 태스크의 연속 실패 차단', () => {
  let home: string;
  let previousHome: string | undefined;
  let store: EventStore;
  let engine: PassthroughExecuteEngine;

  beforeEach(() => {
    previousHome = process.env['GESTALT_HOME'];
    home = resolve('.gestalt-test', `task-breaker-${randomUUID()}`);
    process.env['GESTALT_HOME'] = home;
    store = new EventStore(`${home}/events.db`);
    engine = new PassthroughExecuteEngine(store);
    verify.mockReset();
    verify.mockImplementation(async (_baseline, paths) => ({
      verified: true,
      files: paths.map((path) => ({ path, status: 'changed' as const })),
    }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    store.close();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env['GESTALT_HOME'];
    else process.env['GESTALT_HOME'] = previousHome;
  });

  function start(): string {
    const s = spec();
    const started = engine.start(s);
    if (!started.ok) throw started.error;
    const { sessionId } = started.value.session;
    for (const step of [
      {
        principle: 'figure_ground' as const,
        classifiedACs: s.acceptanceCriteria.map((ac, acIndex) => ({
          acIndex,
          acText: typeof ac === 'string' ? ac : ac.criterion,
          classification: 'figure' as const,
          priority: 'high' as const,
          reasoning: 'r',
        })),
      },
      { principle: 'closure' as const, atomicTasks: TASKS },
      { principle: 'proximity' as const, taskGroups: GROUPS },
      { principle: 'continuity' as const, dagValidation: validateDAG(TASKS, GROUPS) },
    ]) {
      const planned = engine.planStep(sessionId, step);
      if (!planned.ok) throw planned.error;
    }
    const complete = engine.planComplete(sessionId);
    if (!complete.ok) throw complete.error;
    const executing = engine.startExecution(sessionId, {
      repoRoot: home,
      baseline: {
        repoRoot: home,
        cwd: home,
        head: 'HEAD',
        dirty: {},
        capturedAt: '2026-12-01T00:00:00.000Z',
      },
    });
    if (!executing.ok) throw executing.error;
    return sessionId;
  }

  const submit = (sessionId: string, taskId: string, status: 'completed' | 'failed') =>
    engine.submitTaskResult(sessionId, {
      taskId,
      status,
      output: status === 'failed' ? `${taskId} 빌드가 깨졌다` : '끝',
      artifacts: [`src/${taskId}.ts`],
    });

  async function fail(sessionId: string, taskId: string, times: number): Promise<void> {
    for (let i = 0; i < times; i++) {
      const r = await submit(sessionId, taskId, 'failed');
      if (!r.ok) throw r.error;
    }
  }

  async function complete(sessionId: string, taskId: string): Promise<void> {
    const r = await submit(sessionId, taskId, 'completed');
    if (!r.ok) throw r.error;
  }

  const failures = (session: ExecuteSession, taskId: string) =>
    taskAttempts(session, taskId)?.consecutiveFailures;
  const isBlocked = (sessionId: string, taskId: string) =>
    taskAttempts(engine.getSession(sessionId), taskId)?.blocked;

  /** 사람이 CLI로 답하고 세션이 다음 호출에서 읽는 길을 그대로 밟는다 */
  function answer(sessionId: string, taskId: string, choice: BlockedTaskChoice): void {
    syncBlockedTasks(engine.getSessionManager(), sessionId, home);
    const item = listBlockedTasks({ unansweredOnly: true }).find((i) => i.taskId === taskId);
    answerBlockedTask(item!.id, choice, '2026-12-01T01:00:00.000Z');
    expect(syncBlockedTasks(engine.getSessionManager(), sessionId, home)).toEqual([]);
  }

  /** 채점자가 모든 AC를 충족으로 본 평가 */
  function evaluateAllSatisfied(sessionId: string): void {
    const started = engine.startEvaluation(sessionId);
    if (!started.ok) throw started.error;
    const structural = engine.submitStructuralResult(sessionId, {
      commands: started.value.structuralContext!.commands.map((c) => ({
        ...c,
        exitCode: 0,
        output: 'ok',
      })),
      allPassed: true,
    });
    if (!structural.ok) throw structural.error;
    const evaluated = engine.submitEvaluation(sessionId, {
      verifications: [0, 1, 2, 3].map((acIndex) => ({
        acIndex,
        satisfied: true,
        evidence: [{ kind: 'code' as const, file: 'package.json', line: 2, excerpt: '"name": "' }],
        gaps: [],
      })),
      overallScore: 1,
      goalAlignment: 1,
      recommendations: [],
    });
    if (!evaluated.ok) throw evaluated.error;
  }

  const waitingTasks = () => listBlockedTasks({ unansweredOnly: true }).map((i) => i.taskId);
  const eventTypes = (sessionId: string) =>
    store.replay('execute', sessionId).map((e) => e.eventType);

  it('연속 3번 실패하면 태스크가 막히고 이후 제출을 받지 않는다', async () => {
    const sessionId = start();
    await fail(sessionId, 'a', 1);
    // 보고한 파일이 실제로 안 바뀐 완료 보고도 한 번으로 센다
    verify.mockResolvedValueOnce({
      verified: false,
      files: [{ path: 'src/a.ts', status: 'unchanged' }],
    });
    expect((await submit(sessionId, 'a', 'completed')).ok).toBe(true);
    expect(taskAttempts(engine.getSession(sessionId), 'a')).toEqual({
      taskId: 'a',
      consecutiveFailures: 2,
      threshold: 3,
      remaining: 1,
      blocked: false,
    });

    const third = await submit(sessionId, 'a', 'failed');
    expect(third).toMatchObject({
      ok: true,
      value: { allTasksCompleted: false, taskContext: { currentTask: { taskId: 'd' } } },
    });
    const session = engine.getSession(sessionId);
    expect(session.status).toBe('executing');
    expect(session.taskBlocks).toMatchObject([
      { taskId: 'a', failures: 3, lastKind: 'reported_failed', lastReason: 'a 빌드가 깨졌다' },
    ]);

    const recorded = eventTypes(sessionId).length;
    for (const status of ['completed', 'failed'] as const) {
      const refused = await submit(sessionId, 'a', status);
      expect(refused.ok).toBe(false);
      if (!refused.ok) expect(refused.error.message).toContain('blocked after 3 consecutive');
    }
    expect(eventTypes(sessionId)).toHaveLength(recorded);
  });

  it('대조 실패로 막히면 그 응답에서 바로 다음 태스크를 준다', async () => {
    const sessionId = start();
    await fail(sessionId, 'a', 2);
    verify.mockResolvedValueOnce({
      verified: false,
      files: [{ path: 'src/a.ts', status: 'unchanged' }],
    });
    expect(await submit(sessionId, 'a', 'completed')).toMatchObject({
      ok: true,
      value: { allTasksCompleted: false, taskContext: { currentTask: { taskId: 'd' } } },
    });
    expect(engine.getSession(sessionId).taskBlocks).toMatchObject([
      { taskId: 'a', lastKind: 'verification_failed' },
    ]);
    expect(engine.getSession(sessionId).taskBlocks![0]!.lastReason).toContain('src/a.ts');
  });

  it('같은 태스크가 성공하면 연속 실패 수가 0으로 돌아간다', async () => {
    const sessionId = start();
    await fail(sessionId, 'a', 2);
    await fail(sessionId, 'd', 1);
    expect(failures(engine.getSession(sessionId), 'a')).toBe(2);
    await complete(sessionId, 'a');
    expect(failures(engine.getSession(sessionId), 'a')).toBe(0);
    // 다른 태스크의 실패 수는 그대로다
    expect(failures(engine.getSession(sessionId), 'd')).toBe(1);

    await fail(sessionId, 'a', 2);
    expect(isBlocked(sessionId, 'a')).toBe(false);
  });

  it('git 오류는 연속 실패로 세지 않는다', async () => {
    const sessionId = start();
    await fail(sessionId, 'a', 2);
    verify.mockRejectedValue(new Error('git 실행 실패'));
    for (let i = 0; i < 3; i++) {
      expect(await submit(sessionId, 'a', 'completed')).toMatchObject({
        ok: true,
        value: { verification: { verified: false, error: 'git 실행 실패' } },
      });
    }
    expect(failures(engine.getSession(sessionId), 'a')).toBe(2);
    expect(isBlocked(sessionId, 'a')).toBe(false);
  });

  it('설정한 기준 횟수에 막히고 0이면 막히지 않는다', async () => {
    vi.stubEnv('GESTALT_TASK_BREAKER_THRESHOLD', '5');
    engine = new PassthroughExecuteEngine(store, undefined, undefined, loadConfig().execute);
    const five = start();
    await fail(five, 'a', 4);
    expect(isBlocked(five, 'a')).toBe(false);
    await fail(five, 'a', 1);
    expect(isBlocked(five, 'a')).toBe(true);

    vi.stubEnv('GESTALT_TASK_BREAKER_THRESHOLD', '0');
    engine = new PassthroughExecuteEngine(store, undefined, undefined, loadConfig().execute);
    const off = start();
    await fail(off, 'a', 6);
    const session = engine.getSession(off);
    expect(session.taskBlocks).toBeUndefined();
    expect(taskAttempts(session, 'a')).toBeUndefined();
    // 실패한 태스크를 끝난 것으로 치고 그 뒤 태스크로 넘어가던 동작 그대로다
    const next = await submit(off, 'd', 'completed');
    expect(next).toMatchObject({ value: { taskContext: { currentTask: { taskId: 'b' } } } });
  });

  it('다시 시도를 고르면 막힘이 풀린다', async () => {
    const sessionId = start();
    await fail(sessionId, 'a', 3);
    syncBlockedTasks(engine.getSessionManager(), sessionId, home);
    const [first] = listBlockedTasks();
    expect(waitingTasks()).toEqual(['a']);

    answer(sessionId, 'a', 'retry');
    expect(listBlockedTasks()).toEqual([]);
    expect(engine.getSession(sessionId).nextTaskIds).toEqual(['a', 'd']);
    expect(failures(engine.getSession(sessionId), 'a')).toBe(0);

    // 다시 막히면 새 결정이라 앞 답이 먹히지 않는다
    await fail(sessionId, 'a', 3);
    syncBlockedTasks(engine.getSessionManager(), sessionId, home);
    const [second] = listBlockedTasks();
    expect(second).toMatchObject({ taskId: 'a' });
    expect(second!.id).not.toBe(first!.id);
    expect(second!.answer).toBeUndefined();
    expect(isBlocked(sessionId, 'a')).toBe(true);
  });

  it('건너뛰기와 직접 고침은 의존 태스크를 이어서 진행한다', async () => {
    const skipped = start();
    await fail(skipped, 'a', 3);
    expect(engine.getSession(skipped).nextTaskIds).toEqual(['d']);
    answer(skipped, 'a', 'skip');
    const afterSkip = engine.getSession(skipped);
    expect(afterSkip.nextTaskIds).toEqual(['d', 'b']);
    expect(afterSkip.taskResults).toMatchObject([
      { taskId: 'a', status: 'skipped', personDecision: 'skip' },
    ]);
    expect(unfinishedAcs(afterSkip).map((u) => [u.acId, u.state])).toEqual([['AC-1', 'skipped']]);
    for (const id of ['d', 'b', 'c']) await complete(skipped, id);
    evaluateAllSatisfied(skipped);
    expect(
      engine.getSession(skipped).evaluationResult!.verifications.map((v) => v.satisfied),
    ).toEqual([false, true, true, true]);

    const fixed = start();
    await fail(fixed, 'a', 3);
    answer(fixed, 'a', 'manual');
    const afterFix = engine.getSession(fixed);
    expect(afterFix.nextTaskIds).toEqual(['d', 'b']);
    expect(afterFix.completedTaskIds).toEqual(['a']);
    expect(afterFix.taskResults).toMatchObject([
      { taskId: 'a', status: 'completed', personDecision: 'manual' },
    ]);
    expect(unfinishedAcs(afterFix)).toEqual([]);

    // 답하기 전에 떠난 워커가 늦게 내도 사람 결정을 덮지 않는다
    const late = await submit(fixed, 'a', 'failed');
    expect(late.ok).toBe(false);
    if (!late.ok) expect(late.error.message).toContain('already settled');
  });

  it('실행 종료를 고르면 평가 없이 세션을 끝낸다', async () => {
    const sessionId = start();
    const other = start();
    await fail(other, 'd', 3);
    syncBlockedTasks(engine.getSessionManager(), other, home);
    await fail(sessionId, 'a', 3);
    await fail(sessionId, 'd', 3);
    syncBlockedTasks(engine.getSessionManager(), sessionId, home);
    expect(waitingTasks()).toEqual(['d', 'a', 'd']);

    answer(sessionId, 'a', 'abort');
    // 다른 세션의 막힘은 남는다
    expect(listBlockedTasks().map((i) => i.sessionId)).toEqual([other]);
    const session = engine.getSession(sessionId);
    expect(session).toMatchObject({ status: 'failed', terminationReason: 'blocked_task_abort' });
    expect(session.taskBlocks!.map((b) => b.resolution?.choice)).toEqual(['abort', 'abort']);
    expect(eventTypes(sessionId)).not.toContain(EventType.EVALUATE_STRUCTURAL_STARTED);

    const late = await submit(sessionId, 'd', 'completed');
    expect(late.ok).toBe(false);
    expect(engine.startEvaluation(sessionId).ok).toBe(false);
  });
});
