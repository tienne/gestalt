import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { EventStore } from '#core/events/store.js';
import { handleExecutePassthrough } from '../../../src/mcp/tools/execute-passthrough.js';
import { validateDAG } from '#engine/execute/dag-validator.js';
import { BASELINE_EVENT_DIRTY_LIMIT } from '#core/core/constants.js';
import { answerBlockedTask } from '#engine/execute/blocked-task-pending.js';
import type { ExecuteInput } from '../../../src/mcp/schemas.js';
import type {
  Spec,
  AtomicTask,
  TaskGroup,
  TaskExecutionResult,
  FigureGroundResult,
  ClosureResult,
  ProximityResult,
  ContinuityResult,
} from '#core/core/types.js';

/**
 * execute_task의 completed 보고를 git 작업 트리와 대조하는 경로.
 * 태스크별 기준점과 대조하고 태스크 기준점이 없으면 실행 시작 기준점을 쓴다.
 * 대조에 실패하면 결과를 기록하지 않고 재확인을 요구한다.
 */

function makeTask(taskId: string, dependsOn: string[], acIndex: number): AtomicTask {
  return {
    taskId,
    title: `Task ${taskId}`,
    description: `Implement ${taskId}`,
    sourceAC: [acIndex],
    isImplicit: false,
    estimatedComplexity: 'low',
    dependsOn,
  };
}

function makeGroups(tasks: AtomicTask[]): TaskGroup[] {
  return [
    {
      groupId: 'group-0',
      name: 'All',
      domain: 'core',
      taskIds: tasks.map((t) => t.taskId),
      reasoning: 'single group',
    },
  ];
}

function createTestSpec(): Spec {
  return {
    version: '1.0',
    goal: 'Expose the ready task set',
    constraints: ['TypeScript'],
    acceptanceCriteria: ['AC0', 'AC1', 'AC2', 'AC3'],
    ontologySchema: {
      entities: [{ name: 'Task', description: 'A task', attributes: ['taskId'] }],
      relations: [{ from: 'Task', to: 'Task', type: 'depends_on' }],
    },
    gestaltAnalysis: [{ principle: 'closure' as const, finding: 'Ready set', confidence: 0.9 }],
    metadata: {
      specId: `spec-${randomUUID()}`,
      interviewSessionId: `interview-${randomUUID()}`,
      resolutionScore: 0.85,
      generatedAt: new Date().toISOString(),
    },
  };
}

function figureGround(spec: Spec): FigureGroundResult {
  return {
    principle: 'figure_ground',
    classifiedACs: spec.acceptanceCriteria.map((acText, acIndex) => ({
      acIndex,
      acText,
      classification: 'figure' as const,
      priority: 'high' as const,
      reasoning: 'Core',
    })),
  };
}

const tasks: AtomicTask[] = [makeTask('task-0', [], 0), makeTask('task-1', ['task-0'], 1)];

interface TaskResponse {
  status: string;
  recorded?: boolean;
  serverError?: boolean;
  problems?: Array<{ path: string; status: string }>;
  reasonRequired?: Array<{ path: string; cause: string; reported: boolean }>;
  baselineScope?: string;
  attribution?: string;
  sharedFiles?: string[];
  taskAttempts?: { consecutiveFailures: number; remaining: number; blocked: boolean };
  artifactCheck?: string;
  message?: string;
  nextAction?: string;
  completedTasks?: number;
  blockedTasks?: Array<{ taskId: string; decisionId: string }>;
  progress?: { completed: number; total: number; percent: number };
}

interface StartResponse {
  status: string;
  artifactCheck?: { repoRoot: string; baseline: string; error?: string };
}

// git을 여러 번 띄우므로 부하가 걸린 머신에서는 기본 5초를 넘긴다
describe('execute_task 완료 보고 대조', { timeout: 30_000 }, () => {
  let store: EventStore;
  let engine: PassthroughExecuteEngine;
  let dbPath: string;
  let repo: string;
  let home: string;
  let previousHome: string | undefined;

  beforeEach(() => {
    previousHome = process.env['GESTALT_HOME'];
    home = resolve('.gestalt-test', `artifact-verify-home-${randomUUID()}`);
    process.env['GESTALT_HOME'] = home;
    dbPath = `.gestalt-test/artifact-verify-${randomUUID()}.db`;
    store = new EventStore(dbPath);
    engine = new PassthroughExecuteEngine(store);

    repo = mkdtempSync(join(tmpdir(), 'gestalt-exec-verify-'));
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    git('config', 'commit.gpgsign', 'false');
    writeFileSync(join(repo, 'app.ts'), 'export const v = 1;\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
  });

  afterEach(() => {
    store.close();
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix);
    }
    rmSync(repo, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env['GESTALT_HOME'];
    else process.env['GESTALT_HOME'] = previousHome;
  });

  function planSession(planned = tasks): string {
    const spec = createTestSpec();
    const startResult = engine.start(spec);
    if (!startResult.ok) throw new Error('start failed');
    const { sessionId } = startResult.value.session;

    const groups = makeGroups(planned);
    const closure: ClosureResult = { principle: 'closure', atomicTasks: planned };
    const proximity: ProximityResult = { principle: 'proximity', taskGroups: groups };
    const continuity: ContinuityResult = {
      principle: 'continuity',
      dagValidation: validateDAG(planned, groups),
    };
    engine.planStep(sessionId, figureGround(spec));
    engine.planStep(sessionId, closure);
    engine.planStep(sessionId, proximity);
    engine.planStep(sessionId, continuity);
    engine.planComplete(sessionId);
    return sessionId;
  }

  async function startRaw(
    cwd = repo,
    planned = tasks,
  ): Promise<{ sessionId: string; res: StartResponse }> {
    const sessionId = planSession(planned);
    const raw = await handleExecutePassthrough(
      engine,
      { action: 'execute_start', sessionId, cwd } as ExecuteInput,
      'claude-code',
    );
    return { sessionId, res: JSON.parse(raw) as StartResponse };
  }

  async function startInRepo(cwd = repo, planned = tasks): Promise<string> {
    return (await startRaw(cwd, planned)).sessionId;
  }

  async function submit(
    sessionId: string,
    taskResult: Partial<TaskExecutionResult> & { taskId: string },
    via: PassthroughExecuteEngine = engine,
  ): Promise<TaskResponse> {
    const raw = await handleExecutePassthrough(
      via,
      {
        action: 'execute_task',
        sessionId,
        taskResult: { status: 'completed', output: 'done', artifacts: [], ...taskResult },
      } as ExecuteInput,
      'claude-code',
    );
    return JSON.parse(raw) as TaskResponse;
  }

  it('보고한 파일이 실제로 바뀌었으면 기록하고 다음 태스크로 넘어간다', async () => {
    const sessionId = await startInRepo();
    writeFileSync(join(repo, 'app.ts'), 'export const v = 2;\n');

    const res = await submit(sessionId, { taskId: 'task-0', artifacts: ['app.ts'] });

    expect(res.status).toBe('executing');
    expect(res.artifactCheck).toBe('verified');
    expect(res.progress).toEqual({ completed: 1, total: 2, percent: 50 });
    expect(engine.getSession(sessionId).completedTaskIds).toEqual(['task-0']);
  });

  it('마지막 태스크까지 내면 all_tasks_completed 응답에도 같은 꼴의 진행률을 싣는다', async () => {
    const sessionId = await startInRepo();
    writeFileSync(join(repo, 'app.ts'), 'export const v = 2;\n');
    expect((await submit(sessionId, { taskId: 'task-0', artifacts: ['app.ts'] })).status).toBe(
      'executing',
    );
    writeFileSync(join(repo, 'app.ts'), 'export const v = 3;\n');

    const res = await submit(sessionId, { taskId: 'task-1', artifacts: ['app.ts'] });

    expect(res.status).toBe('all_tasks_completed');
    expect(res.completedTasks).toBe(2);
    expect(res.progress).toEqual({ completed: 2, total: 2, percent: 100 });
  });

  it('보고한 파일이 그대로면 기록하지 않고 재확인을 요구한다', async () => {
    const sessionId = await startInRepo();

    const res = await submit(sessionId, { taskId: 'task-0', artifacts: ['app.ts', 'ghost.ts'] });

    expect(res.status).toBe('verification_failed');
    expect(res.recorded).toBe(false);
    expect(res.nextAction).toBe('execute_task');
    expect(res.problems).toEqual([
      expect.objectContaining({ path: 'app.ts', status: 'unchanged' }),
      expect.objectContaining({ path: 'ghost.ts', status: 'missing' }),
    ]);
    const session = engine.getSession(sessionId);
    expect(session.completedTaskIds).toEqual([]);
    expect(session.taskResults).toEqual([]);
  });

  it('거절된 뒤 실제로 고치고 다시 내면 통과한다', async () => {
    const sessionId = await startInRepo();
    expect((await submit(sessionId, { taskId: 'task-0', artifacts: ['app.ts'] })).status).toBe(
      'verification_failed',
    );

    writeFileSync(join(repo, 'app.ts'), 'export const v = 3;\n');
    const res = await submit(sessionId, { taskId: 'task-0', artifacts: ['app.ts'] });

    expect(res.status).toBe('executing');
    expect(engine.getSession(sessionId).completedTaskIds).toEqual(['task-0']);
  });

  it('artifacts가 비어 있고 noCodeChange 선언도 없으면 막는다', async () => {
    const sessionId = await startInRepo();

    const res = await submit(sessionId, { taskId: 'task-0' });

    expect(res.status).toBe('verification_failed');
    expect(res.message).toContain('noCodeChange');
    expect(engine.getSession(sessionId).completedTaskIds).toEqual([]);
  });

  it('noCodeChange를 선언한 태스크는 파일 변경 없이 통과하고 재시작 뒤에도 남는다', async () => {
    const sessionId = await startInRepo();

    const res = await submit(sessionId, { taskId: 'task-0', noCodeChange: true });

    expect(res.status).toBe('executing');
    expect(res.artifactCheck).toBe('no_code_change');

    const restored = new PassthroughExecuteEngine(store);
    restored.getSessionManager().loadFromStore();
    const session = restored.getSession(sessionId);
    expect(session.taskResults[0]!.noCodeChange).toBe(true);
    expect(session.workingTreeBaseline?.head).toMatch(/^[0-9a-f]{40}$/);
  });

  it('noCodeChange를 선언해도 artifacts가 있으면 대조한다', async () => {
    const sessionId = await startInRepo();

    const res = await submit(sessionId, {
      taskId: 'task-0',
      artifacts: ['app.ts'],
      noCodeChange: true,
    });

    expect(res.status).toBe('verification_failed');
  });

  it('failed 보고는 대조하지 않는다', async () => {
    const sessionId = await startInRepo();

    const res = await submit(sessionId, { taskId: 'task-0', status: 'failed' });

    expect(res.status).toBe('executing');
    expect(res.artifactCheck).toBeUndefined();
  });

  it('git 레포가 아닌 곳에서 시작하면 대조 없이 통과시키고 그 사실을 드러낸다', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'gestalt-exec-plain-'));
    try {
      const sessionId = await startInRepo(plain);

      const res = await submit(sessionId, { taskId: 'task-0' });

      expect(res.status).toBe('executing');
      expect(res.artifactCheck).toBe('no_baseline');
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it('재시작 뒤 resume된 세션도 시작 시점 기준으로 대조한다', async () => {
    const sessionId = await startInRepo();

    const restored = new PassthroughExecuteEngine(store);
    restored.getSessionManager().loadFromStore();
    const raw = await handleExecutePassthrough(
      restored,
      {
        action: 'execute_task',
        sessionId,
        taskResult: {
          taskId: 'task-0',
          status: 'completed',
          output: 'done',
          artifacts: ['app.ts'],
        },
      } as ExecuteInput,
      'claude-code',
    );

    expect((JSON.parse(raw) as TaskResponse).status).toBe('verification_failed');
  });

  it('execute_start 응답에 대조 기준 루트와 기준 트리를 잡았는지 싣는다', async () => {
    const { res } = await startRaw();
    expect(res.artifactCheck).toEqual({ repoRoot: repo, baseline: 'captured' });

    const plain = mkdtempSync(join(tmpdir(), 'gestalt-exec-plain-'));
    try {
      const { res: plainRes } = await startRaw(plain);
      expect(plainRes.artifactCheck?.baseline).toBe('no_baseline');
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it('git 호출이 실패하면 서버 쪽 실패라고 알리고 기록하지 않는다', async () => {
    const sessionId = await startInRepo();
    writeFileSync(join(repo, 'app.ts'), 'export const v = 2;\n');
    rmSync(join(repo, '.git'), { recursive: true, force: true });

    const res = await submit(sessionId, { taskId: 'task-0', artifacts: ['app.ts'] });

    expect(res.status).toBe('verification_failed');
    expect(res.serverError).toBe(true);
    expect(res.message).toContain('서버 쪽 실패');
    expect(res.message).toContain('git ');
    expect(engine.getSession(sessionId).completedTaskIds).toEqual([]);
  });

  it('작업 폴더가 지워진 뒤 cwd 없이 내면 서버 쪽 실패로 알리고 기록하지 않는다', async () => {
    const sessionId = await startInRepo();
    rmSync(repo, { recursive: true, force: true });

    const res = await submit(sessionId, { taskId: 'task-0', artifacts: ['app.ts'] });

    expect(res).toMatchObject({ status: 'verification_failed', serverError: true });
    expect(engine.getSession(sessionId).completedTaskIds).toEqual([]);
  });

  it('dirty 파일이 상한을 넘으면 이벤트에 해시를 안 남기고 재시작 뒤에는 그 사유로 통과시킨다', async () => {
    mkdirSync(join(repo, 'gen'));
    for (let i = 0; i <= BASELINE_EVENT_DIRTY_LIMIT; i++) {
      writeFileSync(join(repo, 'gen', `f${i}.txt`), `${i}\n`);
    }
    const sessionId = await startInRepo();

    // 같은 프로세스에서는 메모리의 기준 트리로 그대로 대조한다
    expect((await submit(sessionId, { taskId: 'task-0', artifacts: ['app.ts'] })).status).toBe(
      'verification_failed',
    );

    const restored = new PassthroughExecuteEngine(store);
    restored.getSessionManager().loadFromStore();
    const raw = await handleExecutePassthrough(
      restored,
      {
        action: 'execute_task',
        sessionId,
        taskResult: { taskId: 'task-0', status: 'completed', output: 'done', artifacts: [] },
      } as ExecuteInput,
      'claude-code',
    );
    const res = JSON.parse(raw) as TaskResponse;
    expect(res.status).toBe('executing');
    expect(res.artifactCheck).toBe('baseline_truncated');
  });

  it('dirty 파일이 상한을 넘어도 같은 프로세스에서는 이벤트가 쌓인 뒤에도 계속 대조한다', async () => {
    mkdirSync(join(repo, 'gen'));
    for (let i = 0; i <= BASELINE_EVENT_DIRTY_LIMIT; i++) {
      writeFileSync(join(repo, 'gen', `f${i}.txt`), `${i}\n`);
    }
    const sessionId = await startInRepo();

    // 대조 실패 이벤트가 쌓이면 세션 매니저가 스토어에서 세션을 다시 만든다. 그 뒤에도 기준 트리가 남아야 한다
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await submit(sessionId, { taskId: 'task-0', artifacts: ['app.ts'] });
      expect(res.status).toBe('verification_failed');
    }
    writeFileSync(join(repo, 'app.ts'), 'export const app = 2;\n');
    const ok = await submit(sessionId, { taskId: 'task-0', artifacts: ['app.ts'] });
    expect(ok.status).toBe('executing');
    expect(ok.artifactCheck).toBe('verified');
  });

  // dispatch 워커처럼 같은 DB를 쓰는 다른 서버 프로세스. loadFromStore 없이 get()이 스토어에서 세션을 연다
  it('다른 프로세스가 같은 세션을 열어도 기준 트리와 noCodeChange 기록이 이어진다', async () => {
    const sessionId = await startInRepo();
    const worker = new PassthroughExecuteEngine(store);

    expect(
      (await submit(sessionId, { taskId: 'task-0', artifacts: ['app.ts'] }, worker)).status,
    ).toBe('verification_failed');
    const done = await submit(sessionId, { taskId: 'task-0', noCodeChange: true }, worker);
    expect(done.artifactCheck).toBe('no_code_change');

    // 시작한 쪽 캐시는 워커가 쓴 이벤트를 보고 다시 만들어진다
    const session = engine.getSession(sessionId);
    expect(session.completedTaskIds).toEqual(['task-0']);
    expect(session.taskResults.find((r) => r.taskId === 'task-0')?.noCodeChange).toBe(true);
    expect((await submit(sessionId, { taskId: 'task-1', artifacts: ['app.ts'] })).status).toBe(
      'verification_failed',
    );
  });

  it('다른 프로세스가 열어도 기준 트리를 못 잡은 사유가 그대로 보인다', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'gestalt-exec-nogit-'));
    try {
      const sessionId = await startInRepo(outside);
      const worker = new PassthroughExecuteEngine(store);

      const res = await submit(sessionId, { taskId: 'task-0', artifacts: ['x.ts'] }, worker);
      expect(res.status).toBe('executing');
      expect(res.artifactCheck).toBe('no_baseline');
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('보고에 없는 변경은 artifacts와 이유를 받아야 기록한다', async () => {
    const sessionId = await startInRepo();
    writeFileSync(join(repo, 'app.ts'), 'export const v = 2;\n');
    writeFileSync(join(repo, 'extra.ts'), 'export {};\n');

    const refused = await submit(sessionId, { taskId: 'task-0', artifacts: ['app.ts'] });
    expect(refused).toMatchObject({
      status: 'verification_failed',
      recorded: false,
      baselineScope: 'task',
      reasonRequired: [{ path: 'extra.ts', cause: 'unreported', reported: false }],
      taskAttempts: { consecutiveFailures: 1, remaining: 2 },
      nextAction: 'execute_task',
    });
    expect(refused.problems).toBeUndefined();
    expect(refused.message).toContain('fileReasons');
    expect(refused.message).toContain('되돌리지 말고 똑같이 path를 artifacts에 넣은 뒤');

    // artifacts에 안 넣고 이유만 적으면 받지 않는다
    const artifacts = ['app.ts', 'extra.ts'];
    const noArtifact = await submit(sessionId, {
      taskId: 'task-0',
      artifacts: ['app.ts'],
      fileReasons: [{ path: 'extra.ts', reason: '도우미' }],
    });
    expect(noArtifact.recorded).toBe(false);
    expect(engine.getSession(sessionId).taskResults).toEqual([]);

    const restarted = new PassthroughExecuteEngine(store);
    const token = `ghp_${'a1B2'.repeat(9)}`;
    const done = await submit(
      sessionId,
      {
        taskId: 'task-0',
        artifacts,
        fileReasons: [{ path: './extra.ts', reason: `공용 도우미를\n뺐다 ${token}` }],
      },
      restarted,
    );
    expect(done).toMatchObject({ artifactCheck: 'verified', baselineScope: 'task' });
    const result = restarted.getSession(sessionId).taskResults[0]!;
    expect(result.changeCheck).toMatchObject({ unreportedFiles: ['extra.ts'] });
    expect(result.fileReasons![0]!.reason).toContain('공용 도우미를 뺐다');
    expect(JSON.stringify(store.replay('execute', sessionId))).not.toContain(token);
  });

  it('한 번 빠뜨렸던 파일은 artifacts에 넣기만 하고 이유가 없으면 다시 돌려보낸다', async () => {
    const sessionId = await startInRepo();
    writeFileSync(join(repo, 'app.ts'), 'export const v = 2;\n');
    writeFileSync(join(repo, 'extra.ts'), 'export {};\n');
    await submit(sessionId, { taskId: 'task-0', artifacts: ['app.ts'] });

    const again = await submit(
      sessionId,
      {
        taskId: 'task-0',
        artifacts: ['app.ts', 'extra.ts'],
        fileReasons: [{ path: 'extra.ts', reason: '  ' }],
      },
      new PassthroughExecuteEngine(store),
    );
    expect(again).toMatchObject({
      recorded: false,
      reasonRequired: [{ path: 'extra.ts', cause: 'unreported', reported: true }],
      taskAttempts: { consecutiveFailures: 2 },
    });

    rmSync(join(repo, 'extra.ts'));
    const reverted = await submit(sessionId, { taskId: 'task-0', artifacts: ['app.ts'] });
    expect(reverted.artifactCheck).toBe('verified');
  });

  it('noCodeChange를 선언해도 바뀐 파일이 있으면 이유를 요구한다', async () => {
    const sessionId = await startInRepo();
    writeFileSync(join(repo, 'extra.ts'), 'export {};\n');
    expect(await submit(sessionId, { taskId: 'task-0', noCodeChange: true })).toMatchObject({
      status: 'verification_failed',
      recorded: false,
      reasonRequired: [{ path: 'extra.ts', cause: 'unreported', reported: false }],
    });
  });

  it('gestalt.json의 제외 목록은 실행을 시작한 커밋의 것만 쓴다', async () => {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
    const setIgnore = (paths: string[]) => {
      writeFileSync(
        join(repo, 'gestalt.json'),
        JSON.stringify({ execute: { changeCheckIgnore: paths } }),
      );
      git('add', '-f', 'gestalt.json');
      git('commit', '-q', '-m', 'ignore');
    };
    setIgnore(['gen/']);
    const sessionId = await startInRepo();
    mkdirSync(join(repo, 'gen'));
    writeFileSync(join(repo, 'gen/x.ts'), 'export {};\n');
    writeFileSync(join(repo, 'app.ts'), 'export const v = 2;\n');
    setIgnore(['gen/', 'sneaky.ts']);
    const first = await submit(sessionId, {
      taskId: 'task-0',
      artifacts: ['app.ts', 'gestalt.json'],
    });
    expect(first.artifactCheck).toBe('verified');

    writeFileSync(join(repo, 'gen/y.ts'), 'export {};\n');
    writeFileSync(join(repo, 'sneaky.ts'), 'export {};\n');
    writeFileSync(join(repo, 'app.ts'), 'export const v = 3;\n');
    const refused = await submit(sessionId, { taskId: 'task-1', artifacts: ['app.ts'] });
    expect(refused.reasonRequired).toEqual([
      { path: 'sneaky.ts', cause: 'unreported', reported: false },
    ]);
  });

  it('이유는 요구받은 파일 것만 파일마다 하나씩 남긴다', async () => {
    const sessionId = await startInRepo();
    writeFileSync(join(repo, 'app.ts'), 'export const v = 2;\n');
    writeFileSync(join(repo, 'extra.ts'), 'export {};\n');
    await submit(sessionId, { taskId: 'task-0', artifacts: ['app.ts'] });
    await submit(sessionId, {
      taskId: 'task-0',
      artifacts: ['app.ts', 'extra.ts'],
      fileReasons: [
        { path: 'extra.ts', reason: '처음 적은 이유' },
        { path: './extra.ts', reason: '도우미를 뺐다' },
        { path: 'app.ts', reason: '묻지 않은 파일' },
        { path: 'none.ts', reason: '없는 파일' },
      ],
    });
    expect(engine.getSession(sessionId).taskResults[0]!.fileReasons).toEqual([
      { path: 'extra.ts', reason: '도우미를 뺐다' },
    ]);
  });

  describe('막힌 태스크에 사람이 답한 뒤', () => {
    async function skipFirstTask(): Promise<string> {
      const sessionId = await startInRepo();
      let last: TaskResponse | undefined;
      for (let i = 0; i < 3; i++) {
        last = await submit(sessionId, { taskId: 'task-0', status: 'failed' });
      }
      answerBlockedTask(last!.blockedTasks![0]!.decisionId, 'skip', {
        answeredAt: '2026-12-01T01:00:00.000Z',
      });
      return sessionId;
    }

    it('답 뒤의 첫 호출에서 새로 열린 태스크의 기준점을 잡는다', async () => {
      const sessionId = await skipFirstTask();
      await handleExecutePassthrough(
        engine,
        { action: 'status', sessionId } as ExecuteInput,
        'claude-code',
      );
      expect(engine.getSession(sessionId).taskCheckpoints!.at(-1)).toMatchObject({
        reason: 'task_unblocked',
      });
    });

    it('답 뒤의 첫 호출이 그 태스크의 제출이면 세션 기준점으로 대조한다', async () => {
      const sessionId = await skipFirstTask();
      writeFileSync(join(repo, 'app.ts'), 'export const v = 2;\n');
      expect(await submit(sessionId, { taskId: 'task-1', artifacts: ['app.ts'] })).toMatchObject({
        artifactCheck: 'verified',
        baselineScope: 'session',
      });
    });
  });

  it('계획 밖 파일은 이유를 요구하고 files가 없으면 판정하지 않는다', async () => {
    const planned = [
      { ...tasks[0]!, files: ['app.ts', 'src/ui/'] },
      { ...tasks[1]!, files: [] },
    ];
    const sessionId = await startInRepo(repo, planned);
    mkdirSync(join(repo, 'src/ui'), { recursive: true });
    for (const name of ['app.ts', 'src/ui/a.ts', 'other.ts']) {
      writeFileSync(join(repo, name), 'export const v = 2;\n');
    }
    const artifacts = ['app.ts', 'src/ui/a.ts', 'other.ts'];

    const refused = await submit(sessionId, { taskId: 'task-0', artifacts });
    expect(refused).toMatchObject({
      status: 'verification_failed',
      recorded: false,
      reasonRequired: [{ path: 'other.ts', cause: 'unplanned', reported: true }],
      taskAttempts: { consecutiveFailures: 1 },
    });
    const done = await submit(sessionId, {
      taskId: 'task-0',
      artifacts,
      fileReasons: [{ path: 'other.ts', reason: '타입을 옮겼다' }],
    });
    expect(done.artifactCheck).toBe('verified');
    expect(engine.getSession(sessionId).taskResults[0]).toMatchObject({
      changeCheck: { unplannedFiles: ['other.ts'], counts: { changed: 3, unplanned: 1 } },
    });

    const legacy = await startInRepo();
    writeFileSync(join(repo, 'other.ts'), 'export const v = 3;\n');
    const passed = await submit(legacy, { taskId: 'task-0', artifacts: ['other.ts'] });
    expect(passed.artifactCheck).toBe('verified');
    expect(engine.getSession(legacy).taskResults[0]).toMatchObject({
      changeCheck: { counts: { unplanned: 0 } },
    });
  });

  it('형제의 파일이 섞이면 응답에 귀속 불명 표시와 파일 목록을 싣는다', async () => {
    const planned = [
      { ...tasks[0]!, files: ['app.ts'] },
      { ...tasks[1]!, dependsOn: [], files: ['side.ts'] },
    ];
    const sessionId = await startInRepo(repo, planned);
    writeFileSync(join(repo, 'app.ts'), 'export const v = 2;\n');
    writeFileSync(join(repo, 'side.ts'), 'export {};\n');
    expect(await submit(sessionId, { taskId: 'task-0', artifacts: ['app.ts'] })).toMatchObject({
      artifactCheck: 'verified',
      attribution: 'shared',
      sharedFiles: ['side.ts'],
    });
  });

  it('하위 폴더에서 시작한 세션은 그 폴더 기준 경로로 이유를 묻고 받는다', async () => {
    mkdirSync(join(repo, 'pkg'));
    writeFileSync(join(repo, 'pkg/in.ts'), 'export {};\n');
    const sessionId = await startInRepo(join(repo, 'pkg'), [
      { ...tasks[0]!, files: ['in.ts'] },
      { ...tasks[1]!, files: ['pkg/later.ts'] },
    ]);
    writeFileSync(join(repo, 'pkg/in.ts'), 'export const v = 1;\n');
    writeFileSync(join(repo, 'app.ts'), 'export const v = 2;\n');
    const refused = await submit(sessionId, { taskId: 'task-0', artifacts: ['in.ts'] });
    expect(refused.reasonRequired).toEqual([
      { path: '../app.ts', cause: 'unreported', reported: false },
    ]);
    const done = await submit(sessionId, {
      taskId: 'task-0',
      artifacts: ['in.ts', '../app.ts'],
      fileReasons: [{ path: '../app.ts', reason: '부르는 쪽도 고쳤다' }],
    });
    expect(done.artifactCheck).toBe('verified');
  });
});
