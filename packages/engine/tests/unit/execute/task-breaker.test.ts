import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validateDAG } from '#engine/execute/dag-validator.js';
import {
  answerBlockedTask,
  blockedTaskDecision,
  blockedTasksPath,
  listBlockedTasks,
} from '#engine/execute/blocked-task-pending.js';
import { syncBlockedTasks } from '#engine/execute/blocked-task-sync.js';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { ExecuteSessionManager } from '#engine/execute/session.js';
import {
  failureOfResult,
  openTaskBlocks,
  refusedSubmission,
  taskAttempts,
  unfinishedAcs,
} from '#engine/execute/task-breaker.js';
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
import { listChangedFiles, verifyArtifacts } from '#engine/execute/artifact-verifier.js';

vi.mock('#engine/execute/artifact-verifier.js', async (load) => ({
  ...(await load<typeof import('#engine/execute/artifact-verifier.js')>()),
  verifyArtifacts: vi.fn(),
  listChangedFiles: vi.fn(async () => []),
  readChangeCheckIgnore: vi.fn(async () => []),
  captureWorkingTreeBaseline: vi.fn(async (cwd: string) => ({
    repoRoot: cwd,
    cwd,
    head: 'HEAD',
    dirty: {},
    capturedAt: '2026-12-01T00:00:00.000Z',
  })),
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
const changed = vi.mocked(listChangedFiles);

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
    changed.mockReset();
    changed.mockResolvedValue([]);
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

  function start(tasks: AtomicTask[] = TASKS): string {
    const groups = [{ ...GROUPS[0]!, taskIds: tasks.map((t) => t.taskId) }];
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
      { principle: 'closure' as const, atomicTasks: tasks },
      { principle: 'proximity' as const, taskGroups: groups },
      { principle: 'continuity' as const, dagValidation: validateDAG(tasks, groups) },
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
    answerBlockedTask(item!.id, choice, { answeredAt: '2026-12-01T01:00:00.000Z' });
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

  /** AC 문장만 고치는 패치. 고칠 AC의 순번과 새 문장을 받는다 */
  function patchAcs(sessionId: string, edits: Record<number, string>, added: string[] = []) {
    const kept = engine.getSession(sessionId).spec.acceptanceCriteria.map((ac, i) => {
      const { id, criterion } = ac as { id: string; criterion: string };
      return { id, criterion: edits[i] ?? criterion };
    });
    const patched = engine.submitSpecPatch(sessionId, {
      acceptanceCriteria: [...kept, ...added.map((criterion) => ({ criterion }))],
    });
    if (!patched.ok) throw patched.error;
    return patched.value;
  }

  async function reExecute(sessionId: string, taskId: string): Promise<void> {
    const r = await engine.submitReExecuteTaskResult(sessionId, {
      taskId,
      status: 'completed',
      output: '끝',
      artifacts: [`src/${taskId}.ts`],
    });
    if (!r.ok) throw r.error;
  }

  /** 라이브 세션과 이벤트에서 복원한 세션이 막힘 판정에 쓰는 값까지 같은지 본다 */
  function expectSameAfterReplay(sessionId: string): void {
    const pick = (s: ExecuteSession) => ({
      status: s.status,
      evaluateStage: s.evaluateStage,
      evaluationResult: s.evaluationResult,
      taskResults: s.taskResults,
      taskFailures: s.taskFailures,
      taskBlocks: s.taskBlocks,
      nextTaskIds: s.nextTaskIds,
      taskBreakerThreshold: s.taskBreakerThreshold,
      unblockedSinceEvaluation: s.unblockedSinceEvaluation,
    });
    const restored = new PassthroughExecuteEngine(store).getSession(sessionId);
    expect(pick(restored)).toEqual(pick(engine.getSession(sessionId)));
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

  it('이유 누락 반려를 연속 실패로 센다', async () => {
    const token = `ghp_${'a1B2'.repeat(9)}`;
    const sessionId = start(TASKS.map((t) => ({ ...t, files: [`src/${t.taskId}.ts`] })));
    changed.mockResolvedValue(['src/a.ts', `src/"몰래" ${token}.ts`]);
    for (const count of [1, 2]) {
      const refused = await submit(sessionId, 'a', 'completed');
      expect(refused).toMatchObject({ ok: true, value: { verification: { verified: false } } });
      expect(failures(engine.getSession(sessionId), 'a')).toBe(count);
      expect(isBlocked(sessionId, 'a')).toBe(false);
      expectSameAfterReplay(sessionId);
    }
    // 보고한 파일이 안 바뀐 데다 이유까지 빠져도 한 번으로 센다
    verify.mockResolvedValueOnce({
      verified: false,
      files: [{ path: 'src/a.ts', status: 'unchanged' }],
    });
    await submit(sessionId, 'd', 'completed');
    expect(engine.getSession(sessionId).taskFailures!['d']).toMatchObject({
      count: 1,
      lastKind: 'verification_failed',
      lastReason: expect.stringMatching(
        /^바꾼 이유를 안 적은 파일도 1개 있다\. .*src\/a\.ts\(unchanged\)\. 보고에 빠졌던 파일 src\/"몰래"/,
      ),
    });

    await submit(sessionId, 'a', 'completed');
    expect(isBlocked(sessionId, 'a')).toBe(true);
    expect(engine.getSession(sessionId).taskBlocks).toMatchObject([
      { taskId: 'a', failures: 3, lastKind: 'reason_missing' },
    ]);
    expectSameAfterReplay(sessionId);

    syncBlockedTasks(engine.getSessionManager(), sessionId, home);
    const [item] = listBlockedTasks();
    const { question } = blockedTaskDecision(item!);
    expect(question).toContain('이유 누락');
    // 파일 이름은 에이전트가 정한 글이라 비밀 값을 가리고 따옴표 안에 둔다
    expect(question).toContain('src/\\"몰래\\"');
    expect(question).not.toContain(token);
  });

  it('안 바뀐 파일이 많아도 이유가 빠졌다는 사실은 마지막 사유에 남는다', async () => {
    const sessionId = start(TASKS.map((t) => ({ ...t, files: [`src/${t.taskId}.ts`] })));
    changed.mockResolvedValue(['src/stray.ts']);
    verify.mockResolvedValueOnce({
      verified: false,
      files: Array.from({ length: 100 }, (_, i) => ({
        path: `src/unchanged-${i}.ts`,
        status: 'unchanged' as const,
      })),
    });
    await submit(sessionId, 'd', 'completed');
    expect(engine.getSession(sessionId).taskFailures!['d']!.lastReason).toMatch(
      /^바꾼 이유를 안 적은 파일도 1개 있다/,
    );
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

  it('건너뛴 태스크는 재실행 대상에 다시 들지 않는다', async () => {
    const sessionId = start();
    await complete(sessionId, 'a');
    await fail(sessionId, 'b', 3);
    answer(sessionId, 'b', 'skip');
    await complete(sessionId, 'c');
    await complete(sessionId, 'd');
    evaluateAllSatisfied(sessionId);

    const skippedResult = { taskId: 'b', status: 'skipped', personDecision: 'skip' };
    const first = patchAcs(sessionId, { 0: 'AC a를 고쳤다' });
    expect(first.impactedTaskIds).toContain('a');
    expect(first.impactedTaskIds).not.toContain('b');
    expect(engine.getSession(sessionId).taskResults).toContainEqual(
      expect.objectContaining(skippedResult),
    );
    expectSameAfterReplay(sessionId);

    // 건너뛴 태스크의 AC를 직접 고쳐도, AC를 새로 더해도 사람 결정이 남는다
    for (const id of first.impactedTaskIds) await reExecute(sessionId, id);
    evaluateAllSatisfied(sessionId);
    const second = patchAcs(sessionId, { 1: 'AC b를 고쳤다' }, ['AC e']);
    expect(second.impactedTaskIds).not.toContain('b');
    expect(second.waitingAcIds).toContain('AC-2');
    expect(engine.getSession(sessionId).taskResults).toContainEqual(
      expect.objectContaining(skippedResult),
    );
    expectSameAfterReplay(sessionId);
  });

  it('기준 횟수는 세션을 시작할 때의 값으로 남는다', async () => {
    const sessionId = start();
    await fail(sessionId, 'a', 3);
    const started = store.replay('execute', sessionId)[0]!;
    expect(started.payload).toMatchObject({ taskBreakerThreshold: 3 });

    // 도중에 차단을 꺼도 이미 막힌 태스크가 풀리지 않는다
    const off = new ExecuteSessionManager(store, 0);
    expect(off.get(sessionId).taskBreakerThreshold).toBe(3);
    expect(openTaskBlocks(off.get(sessionId))).toHaveLength(1);
    expect(refusedSubmission(off.get(sessionId), 'a')).toContain('is blocked');

    // 기준을 안 적던 옛 세션만 지금 설정을 따른다
    const withoutThreshold = { ...started.payload };
    delete withoutThreshold['taskBreakerThreshold'];
    const oldId = randomUUID();
    store.append('execute', oldId, started.eventType, { ...withoutThreshold, sessionId: oldId });
    expect(new ExecuteSessionManager(store, 7).get(oldId).taskBreakerThreshold).toBe(7);
  });

  it('목록이 깨져도 던지지 않고 막힌 적 있는 세션에만 경고를 준다', async () => {
    const blocked = start();
    await fail(blocked, 'a', 3);
    const clean = start();
    mkdirSync(dirname(blockedTasksPath()), { recursive: true });
    writeFileSync(blockedTasksPath(), '{"version":2,"items":[]}');

    expect(syncBlockedTasks(engine.getSessionManager(), clean, home)).toEqual([]);
    const warnings = syncBlockedTasks(engine.getSessionManager(), blocked, home);
    expect(warnings.join()).toContain('적힌 답을 읽지 못했어요');
    expect(isBlocked(blocked, 'a')).toBe(true);
  });

  it('기준이 0이면 남은 막힘도 없는 것으로 본다', async () => {
    const sessionId = start();
    await fail(sessionId, 'a', 3);
    const session = engine.getSession(sessionId);
    expect(openTaskBlocks({ ...session, taskBreakerThreshold: 3 })).toHaveLength(1);
    expect(openTaskBlocks({ ...session, taskBreakerThreshold: 0 })).toEqual([]);

    vi.stubEnv('GESTALT_TASK_BREAKER_THRESHOLD', '0');
    engine = new PassthroughExecuteEngine(store, undefined, undefined, loadConfig().execute);
    const off = start();
    await fail(off, 'a', 3);
    expect(refusedSubmission(engine.getSession(off), 'a')).toBeNull();
  });

  it('실패 사유에 섞인 비밀 값은 자르기 전에 가린다', () => {
    const token = `ghp_${'a1B2'.repeat(9)}`;
    const failure = failureOfResult({
      taskId: 'a',
      status: 'failed',
      // 300자에서 자르면 토큰이 중간에 끊기는 자리다
      output: `${'가'.repeat(285)} ${token}`,
      artifacts: [],
    });
    expect(failure!.reason).not.toContain('ghp_a1B2');
  });

  it('레포 밖에서 부른 호출이 올린 막힘도 세션이 시작된 작업 폴더로 묻는다', async () => {
    const sessionId = start();
    await fail(sessionId, 'a', 3);
    engine.getSession(sessionId).origin = { repoRoot: '/w/repo', worktreePath: '/w/wt' };
    expect(syncBlockedTasks(engine.getSessionManager(), sessionId, tmpdir())).toEqual([]);
    expect(listBlockedTasks()).toMatchObject([{ repoRoot: '/w/repo', worktreePath: '/w/wt' }]);
  });

  it('실패 사유의 접속 주소는 비밀번호만 가리고 어디에 붙었는지는 남긴다', () => {
    const { reason } = failureOfResult({
      taskId: 'a',
      status: 'failed',
      output:
        'postgres://user:hunter2@db/app redis://:hunter2@cache https://user:hunter2@github.com/a',
      artifacts: [],
    })!;
    expect(reason).not.toContain('hunter2');
    for (const host of ['@db/app', '@cache', '@github.com/a']) expect(reason).toContain(host);
  });

  it.each(['structural', 'contextual'] as const)(
    '%s 평가 중에 막힘이 풀리면 돌던 평가를 버린다',
    async (stage) => {
      const sessionId = start();
      await fail(sessionId, 'a', 3);
      await complete(sessionId, 'd');
      const evaluation = engine.startEvaluation(sessionId);
      if (!evaluation.ok) throw evaluation.error;
      if (stage === 'contextual') {
        const structural = engine.submitStructuralResult(sessionId, {
          commands: evaluation.value.structuralContext!.commands.map((c) => ({
            ...c,
            exitCode: 0,
            output: 'ok',
          })),
          allPassed: true,
        });
        if (!structural.ok) throw structural.error;
      }
      expect(engine.getSession(sessionId).evaluateStage).toBe(stage);

      answer(sessionId, 'a', 'retry');
      const session = engine.getSession(sessionId);
      expect(session.status).toBe('executing');
      expect(session.evaluateStage).toBeUndefined();
      expect(session.structuralResult).toBeUndefined();
      expect(session.nextTaskIds).toEqual(['a']);
      const late = engine.submitEvaluation(sessionId, {
        verifications: [],
        overallScore: 1,
        goalAlignment: 1,
        recommendations: [],
      });
      expect(late.ok).toBe(false);
      expectSameAfterReplay(sessionId);
    },
  );

  it('AC가 없는 태스크가 막혀 있어도, 답만 받고 다시 평가하지 않아도 성공으로 끝내지 않는다', async () => {
    const sessionId = start([...TASKS, { ...task('e', [], 0), sourceAC: [], isImplicit: true }]);
    for (const id of ['a', 'b', 'c', 'd']) await complete(sessionId, id);
    await fail(sessionId, 'e', 3);
    evaluateAllSatisfied(sessionId);
    const blocked = engine.getSession(sessionId);
    expect(blocked.evaluationResult!.overallScore).toBe(1);
    expect(engine.meetsSuccessCondition(blocked)).toBe(false);
    expect(engine.startContextualEvolve(sessionId).ok).toBe(true);
    expect(engine.getSession(sessionId).terminationReason).toBeUndefined();

    // 재실행하는 사이에 답이 오면 앞 평가는 e가 막혀 있을 때의 것이다
    expect(patchAcs(sessionId, { 3: 'AC d를 고쳤다' }).impactedTaskIds).toEqual(['d']);
    answer(sessionId, 'e', 'retry');
    const unblocked = engine.getSession(sessionId);
    expect(openTaskBlocks(unblocked)).toEqual([]);
    expect(unblocked.unblockedSinceEvaluation).toBe(true);
    expect(engine.meetsSuccessCondition(unblocked)).toBe(false);
    expectSameAfterReplay(sessionId);

    await reExecute(sessionId, 'd');
    await reExecute(sessionId, 'e');
    evaluateAllSatisfied(sessionId);
    const again = engine.getSession(sessionId);
    expect(again.unblockedSinceEvaluation).toBeUndefined();
    expect(engine.meetsSuccessCondition(again)).toBe(true);
    expectSameAfterReplay(sessionId);
  });

  it('막힘이 풀린 뒤 재평가 없이 evolve를 불러도 성공으로 끝나지 않는다', async () => {
    const sessionId = start([...TASKS, { ...task('e', [], 0), sourceAC: [], isImplicit: true }]);
    for (const id of ['a', 'b', 'c', 'd']) await complete(sessionId, id);
    await fail(sessionId, 'e', 3);
    evaluateAllSatisfied(sessionId);
    expect(engine.startContextualEvolve(sessionId).ok).toBe(true);
    patchAcs(sessionId, { 3: 'AC d를 고쳤다' });
    answer(sessionId, 'e', 'retry');

    const evolved = engine.startContextualEvolve(sessionId);
    if (!evolved.ok) throw evolved.error;
    expect(evolved.value.terminationReason).not.toBe('success');
    expect(engine.getSession(sessionId).terminationReason).toBeUndefined();
  });

  it('막힌 태스크의 AC를 패치로 고쳐도 막힘이 안 풀리고 사람을 기다리는 AC로 남는다', async () => {
    const sessionId = start();
    await fail(sessionId, 'a', 3);
    await complete(sessionId, 'd');
    evaluateAllSatisfied(sessionId);
    expect(engine.startContextualEvolve(sessionId).ok).toBe(true);

    const patched = patchAcs(sessionId, { 0: 'AC a를 고쳤다' });

    expect(patched.waitingAcIds).toContain('AC-1');
    expect(patched.reExecuteContext).toBeUndefined();
    expect(refusedSubmission(engine.getSession(sessionId), 'a')).toContain('is blocked');
    expectSameAfterReplay(sessionId);
  });
});
