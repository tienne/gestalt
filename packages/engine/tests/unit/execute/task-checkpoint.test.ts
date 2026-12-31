import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeAcceptanceCriteria } from '#core/core/acceptance-criteria.js';
import { loadConfig, type ExecuteConfig } from '#core/core/config.js';
import { BASELINE_EVENT_DIRTY_LIMIT, CHANGED_FILE_LIST_LIMIT } from '#core/core/constants.js';
import type {
  AtomicTask,
  ExecuteSession,
  Spec,
  TaskExecutionResult,
  WorkingTreeBaseline,
} from '#core/core/types.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { captureWorkingTreeBaseline } from '#engine/execute/artifact-verifier.js';
import { answerBlockedTask, listBlockedTasks } from '#engine/execute/blocked-task-pending.js';
import { syncBlockedTasks } from '#engine/execute/blocked-task-sync.js';
import { validateDAG } from '#engine/execute/dag-validator.js';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { checkpointUnblockedTasks, taskBaselineOf } from '#engine/execute/task-checkpoint.js';

vi.mock('#engine/execute/artifact-verifier.js', async (load) => {
  const real = await load<typeof import('#engine/execute/artifact-verifier.js')>();
  return {
    ...real,
    captureWorkingTreeBaseline: vi.fn(real.captureWorkingTreeBaseline),
  };
});

const capture = vi.mocked(captureWorkingTreeBaseline);

function task(taskId: string, dependsOn: string[], files?: string[]): AtomicTask {
  return {
    taskId,
    title: `${taskId} 작업`,
    description: `${taskId}를 만든다`,
    sourceAC: [0],
    isImplicit: false,
    estimatedComplexity: 'low',
    dependsOn,
    ...(files ? { files } : {}),
  };
}

/** a → b로 이어지고 d와 e는 따로 돈다 */
const CHAIN = [task('a', [], ['a.ts']), task('b', ['a'], ['b.ts'])];
const SIBLINGS = [task('a', [], ['a.ts']), task('d', [], ['d.ts']), task('e', [], ['e.ts'])];

function spec(): Spec {
  return {
    version: '1.0',
    goal: '목표',
    constraints: [],
    acceptanceCriteria: normalizeAcceptanceCriteria(['AC']),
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

// git을 여러 번 띄우므로 부하가 걸린 머신에서는 기본 5초를 넘긴다
describe('태스크별 기준점', { timeout: 30_000 }, () => {
  let home: string;
  let previousHome: string | undefined;
  let repo: string;
  let store: EventStore;
  let engine: PassthroughExecuteEngine;

  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  const write = (name: string, text: string) => writeFileSync(join(repo, name), text);

  beforeEach(() => {
    previousHome = process.env['GESTALT_HOME'];
    home = resolve('.gestalt-test', `task-checkpoint-${randomUUID()}`);
    process.env['GESTALT_HOME'] = home;
    store = new EventStore(join(home, 'events.db'));
    engine = new PassthroughExecuteEngine(store);
    capture.mockClear();

    repo = mkdtempSync(join(tmpdir(), 'gestalt-checkpoint-'));
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    git('config', 'commit.gpgsign', 'false');
    for (const name of ['a.ts', 'b.ts', 'd.ts', 'e.ts']) write(name, 'export const v = 1;\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
  });

  afterEach(() => {
    store.close();
    rmSync(home, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env['GESTALT_HOME'];
    else process.env['GESTALT_HOME'] = previousHome;
  });

  function withConfig(overrides: Partial<ExecuteConfig>): PassthroughExecuteEngine {
    return new PassthroughExecuteEngine(store, undefined, undefined, {
      ...loadConfig().execute,
      ...overrides,
    });
  }

  async function start(
    tasks: AtomicTask[],
    via = engine,
    dirty?: WorkingTreeBaseline['dirty'],
  ): Promise<string> {
    const groups = [
      {
        groupId: 'g',
        name: 'g',
        domain: 'core' as const,
        taskIds: tasks.map((t) => t.taskId),
        reasoning: 'r',
      },
    ];
    const s = spec();
    const started = via.start(s);
    if (!started.ok) throw started.error;
    const { sessionId } = started.value.session;
    for (const step of [
      {
        principle: 'figure_ground' as const,
        classifiedACs: [
          {
            acIndex: 0,
            acText: 'AC',
            classification: 'figure' as const,
            priority: 'high' as const,
            reasoning: 'r',
          },
        ],
      },
      { principle: 'closure' as const, atomicTasks: tasks },
      { principle: 'proximity' as const, taskGroups: groups },
      { principle: 'continuity' as const, dagValidation: validateDAG(tasks, groups) },
    ]) {
      const planned = via.planStep(sessionId, step);
      if (!planned.ok) throw planned.error;
    }
    const complete = via.planComplete(sessionId);
    if (!complete.ok) throw complete.error;
    const captured = (await captureWorkingTreeBaseline(repo))!;
    const baseline = dirty ? { ...captured, dirty } : captured;
    const executing = via.startExecution(sessionId, { repoRoot: repo, baseline });
    if (!executing.ok) throw executing.error;
    return sessionId;
  }

  async function submit(
    sessionId: string,
    result: Partial<TaskExecutionResult> & { taskId: string },
    via = engine,
  ) {
    const r = await via.submitTaskResult(sessionId, {
      status: 'completed',
      output: '끝',
      artifacts: [],
      ...result,
    });
    if (!r.ok) throw r.error;
    return r.value;
  }

  const recorded = (sessionId: string, taskId: string, via = engine) =>
    via.getSession(sessionId).taskResults.find((r) => r.taskId === taskId);
  const payloads = (sessionId: string, type: string) =>
    store
      .replay('execute', sessionId)
      .filter((e) => e.eventType === type)
      .map((e) => e.payload as Record<string, unknown>);

  /** 기준점에 쓰는 값이 이벤트에서 복원한 세션과 같은지 본다 */
  function expectSameAfterReplay(sessionId: string): void {
    const pick = (s: ExecuteSession) => ({
      taskBaseline: s.taskBaseline,
      taskCheckpoints: s.taskCheckpoints,
      taskCheckpointIds: s.taskCheckpointIds,
      reasonPendingFiles: s.reasonPendingFiles,
      taskResults: s.taskResults,
      taskFailures: s.taskFailures,
    });
    const restored = new PassthroughExecuteEngine(store).getSession(sessionId);
    expect(pick(restored)).toEqual(pick(engine.getSession(sessionId)));
  }

  /** 태스크별 기준점이 생기기 전 버전이 남긴 세션을 만든다 */
  function asOldSession(sessionId: string): PassthroughExecuteEngine {
    const old = new EventStore(join(home, `old-${randomUUID()}.db`));
    for (const e of store.replay('execute', sessionId)) {
      if (e.eventType === EventType.EXECUTE_TASK_CHECKPOINT) continue;
      const { taskBaseline: _none, ...payload } = e.payload as Record<string, unknown>;
      old.append('execute', sessionId, e.eventType, payload);
    }
    return new PassthroughExecuteEngine(old);
  }

  it('앞 태스크가 바꾼 파일은 뒤 태스크의 변경으로 인정하지 않는다', async () => {
    const sessionId = await start(CHAIN);
    write('a.ts', 'export const v = 2;\n');
    expect((await submit(sessionId, { taskId: 'a', artifacts: ['a.ts'] })).verification).toEqual(
      expect.objectContaining({ verified: true, baselineScope: 'task' }),
    );

    const refused = await submit(sessionId, { taskId: 'b', artifacts: ['a.ts'] });
    expect(refused.verification).toMatchObject({
      verified: false,
      baselineScope: 'task',
      files: [{ path: 'a.ts', status: 'unchanged' }],
    });
    expect(recorded(sessionId, 'b')).toBeUndefined();
    expectSameAfterReplay(sessionId);

    const whole = withConfig({ taskBaseline: 'session' });
    git('checkout', '--', 'a.ts');
    const other = await start(CHAIN, whole);
    write('a.ts', 'export const v = 3;\n');
    await submit(other, { taskId: 'a', artifacts: ['a.ts'] }, whole);
    const passed = await submit(other, { taskId: 'b', artifacts: ['a.ts'] }, whole);
    expect(passed.verification).toMatchObject({ verified: true, baselineScope: 'session' });
    expect(whole.getSession(other).taskCheckpoints).toBeUndefined();
  });

  it('형제 태스크의 계획이나 보고에 있는 변경만 표시하고 통과시킨다', async () => {
    const sessionId = await start(SIBLINGS);
    for (const name of ['a.ts', 'd.ts', 'e.ts']) write(name, 'export const v = 2;\n');
    write('extra.ts', '');
    write('stray.ts', '');
    const reason = { path: 'extra.ts', reason: 'd가 쓰는 도우미' };
    // stray.ts는 아무도 안 적어서 d도 먼저 이유를 요구받는다
    const first = await submit(sessionId, {
      taskId: 'd',
      artifacts: ['d.ts', 'extra.ts'],
      fileReasons: [reason],
    });
    expect(first.verification).toMatchObject({
      verified: false,
      reasonGaps: [{ path: 'stray.ts', cause: 'unreported', reported: false }],
    });
    unlinkSync(join(repo, 'stray.ts'));
    await submit(sessionId, {
      taskId: 'd',
      artifacts: ['d.ts', 'extra.ts'],
      fileReasons: [reason],
    });
    expect(recorded(sessionId, 'd')).toMatchObject({ fileReasons: [reason] });

    write('stray.ts', '');
    const stray = await submit(sessionId, { taskId: 'a', artifacts: ['a.ts'] });
    expect(stray.verification!.reasonGaps!.map((g) => g.path)).toEqual(['stray.ts']);
    expect(recorded(sessionId, 'a')).toBeUndefined();
    unlinkSync(join(repo, 'stray.ts'));

    // d.ts와 e.ts는 형제의 계획에, extra.ts는 형제 d의 보고에 있다
    const passed = await submit(sessionId, { taskId: 'a', artifacts: ['a.ts'] });
    const shared = {
      baselineScope: 'task',
      attribution: 'shared',
      sharedFiles: ['d.ts', 'e.ts', 'extra.ts'],
    };
    expect(passed.verification).toMatchObject({ verified: true, changeCheck: shared });
    expect(recorded(sessionId, 'a')).toMatchObject({ changeCheck: shared });
    expect(payloads(sessionId, EventType.EXECUTE_TASK_COMPLETED).at(-1)).toMatchObject({
      taskId: 'a',
      changeCheck: shared,
    });
    expectSameAfterReplay(sessionId);
  });

  it('files가 없는 형제가 있으면 보고에 없는 변경을 표시만 하고 통과시킨다', async () => {
    const sessionId = await start([task('a', [], ['a.ts']), task('d', [])]);
    write('a.ts', 'export const v = 2;\n');
    write('stray.ts', '');
    const passed = await submit(sessionId, { taskId: 'a', artifacts: ['a.ts'] });
    expect(passed.verification).toMatchObject({
      verified: true,
      changeCheck: { attribution: 'shared', sharedFiles: ['stray.ts'] },
    });
  });

  it('막혀서 답을 기다리는 태스크도 형제로 친다', async () => {
    const sessionId = await start([task('a', [], ['a.ts']), task('d', [], ['d.ts']), CHAIN[1]!]);
    for (let i = 0; i < 3; i++) await submit(sessionId, { taskId: 'd', status: 'failed' });
    expect(engine.getSession(sessionId).taskBlocks).toMatchObject([{ taskId: 'd' }]);
    write('a.ts', 'export const v = 2;\n');
    await submit(sessionId, { taskId: 'a', artifacts: ['a.ts'] });

    write('d.ts', 'export const v = 2;\n');
    write('b.ts', 'export const v = 2;\n');
    const passed = await submit(sessionId, { taskId: 'b', artifacts: ['b.ts'] });
    expect(passed.verification).toMatchObject({
      verified: true,
      baselineScope: 'task',
      changeCheck: { attribution: 'shared', sharedFiles: ['d.ts'] },
    });
  });

  it('내가 시작하기 전에 끝난 태스크는 형제로 치지 않는다', async () => {
    const sessionId = await start(CHAIN);
    write('a.ts', 'export const v = 2;\n');
    await submit(sessionId, { taskId: 'a', artifacts: ['a.ts'] });

    write('a.ts', 'export const v = 3;\n');
    write('b.ts', 'export const v = 2;\n');
    const refused = await submit(sessionId, { taskId: 'b', artifacts: ['b.ts'] });
    expect(refused.verification).toMatchObject({
      verified: false,
      changeCheck: { attribution: 'exclusive' },
      reasonGaps: [{ path: 'a.ts', cause: 'unreported' }],
    });
  });

  it('기준점이 없으면 세션 기준점으로 대조하고 그 사실을 드러낸다', async () => {
    const sessionId = await start(CHAIN);
    write('a.ts', 'export const v = 2;\n');
    capture.mockRejectedValueOnce(new Error('git 실행 실패'));
    await submit(sessionId, { taskId: 'a', artifacts: ['a.ts'] });
    expect(engine.getSession(sessionId).taskCheckpoints!.at(-1)).toMatchObject({
      baselineSkipped: 'baseline_failed',
    });

    const old = asOldSession(sessionId);
    expect(old.getSession(sessionId).taskCheckpoints).toBeUndefined();

    write('b.ts', 'export const v = 2;\n');
    write('stray.ts', '');
    for (const via of [engine, old]) {
      const refused = await submit(sessionId, { taskId: 'b', artifacts: ['b.ts'] }, via);
      // a.ts는 앞 태스크가 보고한 파일이라 표시만 하고 어디에도 없는 파일은 이유를 묻는다
      expect(refused.verification).toMatchObject({
        verified: false,
        baselineScope: 'session',
        changeCheck: { baselineScope: 'session', sharedFiles: ['a.ts'] },
        reasonGaps: [{ path: 'stray.ts' }],
      });
    }
    unlinkSync(join(repo, 'stray.ts'));
    for (const via of [engine, old]) {
      const passed = await submit(sessionId, { taskId: 'b', artifacts: ['b.ts'] }, via);
      expect(passed.verification).toMatchObject({ verified: true, baselineScope: 'session' });
      expect(recorded(sessionId, 'b', via)).toMatchObject({
        changeCheck: { baselineScope: 'session' },
      });
    }
  });

  it('새로 열린 태스크의 기준점을 워크트리마다 잡고 결과를 낸 워크트리의 것과 견준다', async () => {
    const other = `${repo}-other`;
    git('worktree', 'add', '-q', '-b', 'other', other);
    try {
      const sessionId = await start([...CHAIN, task('c', ['b'], ['d.ts'])]);
      const first = engine.getSession(sessionId).workingTreeBaseline!;
      const second = (await captureWorkingTreeBaseline(other))!;
      engine.getSessionManager().addWorktreeBaseline(sessionId, second);
      expect(taskBaselineOf(engine.getSession(sessionId), 'a', second.repoRoot)).toEqual({
        baseline: second,
        scope: 'task',
      });

      writeFileSync(join(other, 'a.ts'), 'export const v = 2;\n');
      const r = await engine.submitTaskResult(
        sessionId,
        { taskId: 'a', status: 'completed', output: '끝', artifacts: ['a.ts'] },
        other,
      );
      expect(r.ok && r.value.verification?.verified).toBe(true);

      const session = engine.getSession(sessionId);
      expect(session.taskCheckpoints?.at(-1)).toMatchObject({
        reason: 'task_recorded',
        taskId: 'a',
        worktree: second.repoRoot,
      });
      expect(taskBaselineOf(session, 'b', second.repoRoot)).toMatchObject({
        scope: 'task',
        baseline: { repoRoot: second.repoRoot, dirty: { 'a.ts': expect.any(String) } },
      });
      expect(taskBaselineOf(session, 'b')).toMatchObject({
        scope: 'task',
        baseline: { repoRoot: first.repoRoot, dirty: {} },
      });
      expect(taskBaselineOf(session, 'b', '/no-such-worktree')).toBeNull();
      expectSameAfterReplay(sessionId);
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  it('새로 열린 태스크가 없는 기록에서는 git을 다시 안 부르고 열린 태스크의 기준점도 그대로 둔다', async () => {
    const sessionId = await start(SIBLINGS);
    const before = engine.getSession(sessionId).taskCheckpointIds;
    capture.mockClear();
    write('d.ts', 'export const v = 2;\n');
    await submit(sessionId, { taskId: 'd', artifacts: ['d.ts'] });
    await submit(sessionId, { taskId: 'a', status: 'failed' });
    expect(capture).not.toHaveBeenCalled();
    expect(engine.getSession(sessionId).taskCheckpointIds).toEqual(before);
    expect(taskBaselineOf(engine.getSession(sessionId), 'e')!.scope).toBe('task');
  });

  it('dirty 파일이 상한을 넘는 기준점은 이벤트에 사유만 남기고 같은 프로세스에서만 쓴다', async () => {
    const sessionId = await start(CHAIN);
    write('a.ts', 'export const v = 2;\n');
    const head = engine.getSession(sessionId).workingTreeBaseline!;
    const dirty = Object.fromEntries(
      Array.from({ length: BASELINE_EVENT_DIRTY_LIMIT + 1 }, (_, i) => [`gen/${i}.ts`, 'h']),
    );
    const big: WorkingTreeBaseline = { ...head, dirty };
    capture.mockResolvedValueOnce(big);
    await submit(sessionId, { taskId: 'a', artifacts: ['a.ts'] });

    const event = payloads(sessionId, EventType.EXECUTE_TASK_CHECKPOINT).at(-1)!;
    expect(event).toMatchObject({
      checkpoint: { baselineSkipped: 'baseline_truncated' },
      assignedTaskIds: ['b'],
      baselineDirtyCount: BASELINE_EVENT_DIRTY_LIMIT + 1,
    });
    expect(event['checkpoint']).not.toHaveProperty('baseline');
    // 다른 자리에서 이벤트가 쌓여 세션을 다시 읽어도 메모리의 기준점이 붙는다
    store.append('execute', sessionId, EventType.EXECUTE_TASK_CHECKPOINT, {
      checkpoint: { checkpointId: 'cp-x', reason: 'task_recorded', activeTaskIds: [] },
      assignedTaskIds: [],
    });
    expect(taskBaselineOf(engine.getSession(sessionId), 'b')).toEqual({
      baseline: big,
      scope: 'task',
    });
    const other = new PassthroughExecuteEngine(store).getSession(sessionId);
    expect(taskBaselineOf(other, 'b')).toMatchObject({ scope: 'session' });
  });

  it('시작 기준을 못 읽은 프로세스가 연 태스크는 기준이 있는 프로세스에서 시작 기준과 견준다', async () => {
    const dirty = Object.fromEntries(
      Array.from({ length: BASELINE_EVENT_DIRTY_LIMIT + 1 }, (_, i) => [`gen/${i}.ts`, 'h']),
    );
    const sessionId = await start(CHAIN, engine, dirty);
    const other = new PassthroughExecuteEngine(store);
    expect(other.getSession(sessionId).workingTreeBaseline).toBeUndefined();

    await submit(sessionId, { taskId: 'a', status: 'skipped' }, other);

    expect(taskBaselineOf(engine.getSession(sessionId), 'b')).toMatchObject({ scope: 'session' });
  });

  describe('막힌 태스크의 답을 받은 뒤', () => {
    async function blockA(): Promise<string> {
      const sessionId = await start(CHAIN);
      write('a.ts', 'export const v = 2;\n');
      for (let i = 0; i < 3; i++) await submit(sessionId, { taskId: 'a', status: 'failed' });
      return sessionId;
    }

    function answer(sessionId: string, choice: 'skip' | 'retry'): void {
      const manager = engine.getSessionManager();
      syncBlockedTasks(manager, sessionId, repo);
      answerBlockedTask(listBlockedTasks()[0]!.id, choice, {
        answeredAt: '2026-12-01T01:00:00.000Z',
      });
      expect(syncBlockedTasks(manager, sessionId, repo)).toEqual([]);
    }

    it('새로 열린 태스크는 그때 기준점을 받아 앞 변경과 안 섞인다', async () => {
      const sessionId = await blockA();
      answer(sessionId, 'skip');
      await checkpointUnblockedTasks(engine.getSessionManager(), sessionId);
      expect(engine.getSession(sessionId).taskCheckpoints!.at(-1)).toMatchObject({
        reason: 'task_unblocked',
      });
      const count = engine.getSession(sessionId).taskCheckpoints!.length;
      await checkpointUnblockedTasks(engine.getSessionManager(), sessionId);
      expect(engine.getSession(sessionId).taskCheckpoints).toHaveLength(count);

      write('b.ts', 'export const v = 2;\n');
      const passed = await submit(sessionId, { taskId: 'b', artifacts: ['b.ts'] });
      expect(passed.verification).toMatchObject({
        verified: true,
        baselineScope: 'task',
        changeCheck: { changedFiles: ['b.ts'] },
      });
      expectSameAfterReplay(sessionId);
    });

    it('이번 호출로 결과를 내는 태스크는 지금 트리를 기준점으로 받지 않는다', async () => {
      const sessionId = await blockA();
      answer(sessionId, 'skip');
      write('b.ts', 'export const v = 2;\n');
      await checkpointUnblockedTasks(engine.getSessionManager(), sessionId, 'b');
      const passed = await submit(sessionId, { taskId: 'b', artifacts: ['b.ts'] });
      expect(passed.verification).toMatchObject({ verified: true, baselineScope: 'session' });
    });

    it('다시 시도하는 태스크는 처음 기준점을 지켜 앞 시도의 변경까지 견준다', async () => {
      const sessionId = await blockA();
      answer(sessionId, 'retry');
      await checkpointUnblockedTasks(engine.getSessionManager(), sessionId);
      const passed = await submit(sessionId, { taskId: 'a', artifacts: ['a.ts'] });
      expect(passed.verification).toMatchObject({ verified: true, baselineScope: 'task' });
    });
  });

  it('차단 기준이 0이면 실패한 태스크 뒤에 열린 태스크도 기준점을 받고 반려가 이어져도 안 막힌다', async () => {
    engine = withConfig({ taskBreakerThreshold: 0 });
    const sessionId = await start(CHAIN);
    write('a.ts', 'export const v = 2;\n');
    await submit(sessionId, { taskId: 'a', status: 'failed' });
    write('b.ts', 'export const v = 2;\n');
    write('stray.ts', '');
    for (let i = 0; i < 4; i++) {
      const refused = await submit(sessionId, { taskId: 'b', artifacts: ['b.ts'] });
      expect(refused.verification).toMatchObject({ verified: false, baselineScope: 'task' });
      expect(refused.verification!.reasonGaps!.map((g) => g.path)).toEqual(['stray.ts']);
    }
    expect(engine.getSession(sessionId).taskBlocks).toBeUndefined();
  });

  it('기록에 남기는 파일 목록은 상한에서 자르고 개수는 그대로 둔다', async () => {
    const sessionId = await start([task('a', [])]);
    const names = Array.from({ length: CHANGED_FILE_LIST_LIMIT + 5 }, (_, i) => `n${i}.ts`);
    for (const name of names) write(name, '');
    await submit(sessionId, { taskId: 'a', artifacts: names });
    const check = recorded(sessionId, 'a')!.changeCheck!;
    expect(check.changedFiles).toHaveLength(CHANGED_FILE_LIST_LIMIT);
    expect(check).toMatchObject({ truncated: true, counts: { changed: names.length } });
  });

  it('이유는 목록을 자르는 상한과 상관없이 요구받은 파일 것을 모두 남긴다', async () => {
    const sessionId = await start([task('a', [])]);
    const names = Array.from({ length: CHANGED_FILE_LIST_LIMIT + 5 }, (_, i) => `n${i}.ts`);
    for (const name of names) write(name, '');
    await submit(sessionId, { taskId: 'a', artifacts: [] });
    expect(recorded(sessionId, 'a')).toBeUndefined();

    const fileReasons = names.map((path) => ({ path, reason: '도우미' }));
    await submit(sessionId, { taskId: 'a', artifacts: names, fileReasons });
    expect(recorded(sessionId, 'a')!.fileReasons).toHaveLength(names.length);
  });
});
