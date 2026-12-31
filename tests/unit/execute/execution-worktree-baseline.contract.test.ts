import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AtomicTask, TaskExecutionResult } from '#core/core/types.js';
import { readOutcomeFile } from '#core/memory/outcome/store.js';
import { PlanRepositoryError } from '#core/core/errors.js';
import { captureWorkingTreeBaseline } from '#engine/execute/artifact-verifier.js';
import { answerBlockedTask, listBlockedTasks } from '#engine/execute/blocked-task-pending.js';
import {
  createExecuteFixture,
  makeTask,
  type ExecuteFixture,
} from '../../helpers/execute-fixture.js';

/**
 * 한 세션의 태스크를 여러 워크트리에서 나눠 돌리고 저마다 결과를 내는 경로.
 * 워크트리마다 execute_start로 기준을 잡고 execute_task는 넘긴 cwd의 기준하고만 대조한다.
 */

interface StartReply {
  status?: string;
  error?: string;
  taskContext?: { currentTask: { taskId: string } } | null;
  artifactCheck?: { repoRoot: string; baseline: string };
  nextTaskIds?: string[];
  nextAction?: string;
  nextActionParams?: { sessionId: string; cwd?: string };
  message?: string;
  hint?: string;
  nextStep?: string;
}

interface TaskReply extends Omit<StartReply, 'artifactCheck'> {
  recorded?: boolean;
  artifactCheck?: string;
  baselineScope?: string;
  problems?: Array<{ path: string; status: string }>;
  reasonRequired?: Array<{ path: string; cause: string }>;
  taskAttempts?: { consecutiveFailures: number };
}

const TASKS = [
  makeTask('task-0', [], 0),
  makeTask('task-1', [], 1),
  makeTask('task-2', ['task-1'], 1),
];

// git을 여러 번 띄우므로 부하가 걸린 머신에서는 기본 5초를 넘긴다
describe('워크트리마다 잡는 execute_start 기준', { timeout: 30_000 }, () => {
  let fx: ExecuteFixture;
  let dir: string;
  let first: string;
  let second: string;
  let home: string;
  let previousHome: string | undefined;
  let sessionId: string;

  beforeEach(async () => {
    previousHome = process.env['GESTALT_HOME'];
    home = resolve('.gestalt-test', `worktree-baseline-home-${randomUUID()}`);
    process.env['GESTALT_HOME'] = home;
    fx = createExecuteFixture('execution-worktree-baseline');

    dir = realpathSync(mkdtempSync(join(tmpdir(), 'gestalt-worktree-baseline-')));
    first = join(dir, 'first');
    second = join(dir, 'second');
    mkdirSync(first);
    initRepo(first);
    gitAt(first, 'worktree', 'add', '-q', '-b', 'second', second);

    sessionId = fx.plannedSession(TASKS).sessionId;
    expect((await start(first)).artifactCheck).toEqual({ repoRoot: first, baseline: 'captured' });
  });

  afterEach(() => {
    fx.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env['GESTALT_HOME'];
    else process.env['GESTALT_HOME'] = previousHome;
  });

  const gitAt = (root: string, ...args: string[]) =>
    execFileSync('git', args, { cwd: root, stdio: 'ignore' });

  const initRepo = (root: string) => {
    gitAt(root, 'init', '-q');
    gitAt(root, 'config', 'user.email', 'test@example.com');
    gitAt(root, 'config', 'user.name', 'test');
    gitAt(root, 'config', 'commit.gpgsign', 'false');
    write(root, 'app.ts', 1);
    write(root, 'lib.ts', 1);
    gitAt(root, 'add', '.');
    gitAt(root, 'commit', '-q', '-m', 'init');
  };

  const write = (root: string, name: string, v: number) =>
    writeFileSync(join(root, name), `export const v = ${v};\n`);

  const start = (cwd?: string) =>
    fx.call<StartReply>({ action: 'execute_start', sessionId, ...(cwd ? { cwd } : {}) });

  const submit = (taskResult: Partial<TaskExecutionResult> & { taskId: string }, cwd?: string) =>
    fx.call<TaskReply>({
      action: 'execute_task',
      sessionId,
      ...(cwd ? { cwd } : {}),
      taskResult: { status: 'completed', output: '끝', artifacts: [], ...taskResult },
    });

  /** rev-parse는 되고 git status만 실패하게 만든다 */
  const breakIndex = (name: string) =>
    writeFileSync(join(first, '.git', 'worktrees', name, 'index'), 'broken');

  const repairIndex = (name: string) => {
    rmSync(join(first, '.git', 'worktrees', name, 'index'));
    gitAt(join(dir, name), 'reset', '-q');
  };

  const session = () => fx.engine.getSession(sessionId);

  const worktrees = () => Object.keys(session().worktreeBaselines ?? {});

  /** 다른 계획으로 새 세션을 만들어 처음 워크트리에서 시작한다 */
  const restart = async (tasks: AtomicTask[]) => {
    sessionId = fx.plannedSession(tasks).sessionId;
    await start(first);
  };

  const planned = (taskId: string, dependsOn: string[], files: string[]): AtomicTask => ({
    ...makeTask(taskId, dependsOn, 0),
    files,
  });

  const changeCheckOf = (taskId: string) =>
    session().taskResults.find((r) => r.taskId === taskId)?.changeCheck;

  const commitIgnore = (root: string) => {
    writeFileSync(
      join(root, 'gestalt.json'),
      JSON.stringify({ execute: { changeCheckIgnore: ['gen/'] } }),
    );
    gitAt(root, 'add', '-f', 'gestalt.json');
    gitAt(root, 'commit', '-q', '-m', 'ignore');
  };

  it('다른 워크트리에서 execute_start를 다시 부르면 기준이 더해지고 그곳의 execute_task가 통과한다', async () => {
    const firstBaseline = session().workingTreeBaseline;

    const joined = await start(second);

    expect(joined).toMatchObject({
      status: 'executing',
      taskContext: { currentTask: { taskId: 'task-0' } },
      nextTaskIds: ['task-0', 'task-1'],
      artifactCheck: { repoRoot: second, baseline: 'captured' },
      nextAction: 'execute_task',
      nextActionParams: { sessionId, cwd: second },
    });
    expect(joined.message).toContain('Worktree baseline is ready.');
    expect(joined.hint).not.toContain('대조하지 않고 받습니다');
    expect(session().workingTreeBaseline).toEqual(firstBaseline);
    expect(worktrees()).toEqual([first, second]);

    write(second, 'app.ts', 2);
    expect(await submit({ taskId: 'task-1', artifacts: ['app.ts'] }, second)).toMatchObject({
      status: 'executing',
      artifactCheck: 'verified',
      baselineScope: 'task',
      nextActionParams: { cwd: second },
    });

    // task-1을 낸 뒤 열린 태스크는 그 워크트리에서 잡은 기준점과 견준다
    expect(await submit({ taskId: 'task-2', artifacts: ['app.ts'] }, second)).toMatchObject({
      status: 'verification_failed',
      baselineScope: 'task',
      problems: [{ path: 'app.ts', status: 'unchanged' }],
    });
    write(second, 'lib.ts', 2);
    expect(await submit({ taskId: 'task-2', artifacts: ['lib.ts'] }, second)).toMatchObject({
      status: 'executing',
      baselineScope: 'task',
    });

    // cwd를 안 주면 처음 워크트리와 견준다
    write(first, 'app.ts', 3);
    expect(await submit({ taskId: 'task-0', artifacts: ['app.ts'] })).toMatchObject({
      status: 'all_tasks_completed',
      artifactCheck: 'verified',
    });
  });

  it('같은 워크트리에서 다시 부르면 처음 기준을 그대로 써서 그사이 고친 파일을 인정한다', async () => {
    await start(second);
    write(second, 'app.ts', 2);

    expect((await start(second)).artifactCheck).toEqual({
      repoRoot: second,
      baseline: 'already_captured',
    });
    expect((await submit({ taskId: 'task-1', artifacts: ['app.ts'] }, second)).status).toBe(
      'executing',
    );
  });

  it('실행 중인 세션에 cwd 없이 부르거나 git 작업 트리가 아닌 폴더로 부르면 기준을 안 더한다', async () => {
    const outside = join(dir, 'plain');
    mkdirSync(outside);

    expect((await start()).error).toContain('already started');
    expect((await start(outside)).error).toContain('not a git work tree');
    expect(worktrees()).toEqual([first]);
  });

  it('기준이 없는 워크트리의 결과는 기록하지 않고 execute_start를 안내한다', async () => {
    write(second, 'app.ts', 2);

    // 막히는 횟수만큼 되풀이해도 연속 실패로 세지 않는다
    for (let i = 0; i < 3; i += 1) {
      const refused = await submit({ taskId: 'task-1', artifacts: ['app.ts'] }, second);
      expect(refused).toMatchObject({
        status: 'worktree_not_started',
        recorded: false,
        nextAction: 'execute_start',
        nextActionParams: { sessionId, cwd: second },
      });
      expect(refused.message).toContain('execute_start');
    }
    expect(session().taskResults).toEqual([]);
    expect(session().taskFailures).toBeUndefined();
    expect(session().taskBlocks).toBeUndefined();

    // 안내대로 변경을 치우고 기준을 잡은 뒤 되돌려 놓으면 통과한다
    write(second, 'app.ts', 1);
    await start(second);
    write(second, 'app.ts', 2);
    expect(await submit({ taskId: 'task-1', artifacts: ['app.ts'] }, second)).toMatchObject({
      status: 'executing',
      artifactCheck: 'verified',
    });
  });

  it('기준이 없는 워크트리에서 온 실패 보고는 그대로 기록한다', async () => {
    const res = await submit({ taskId: 'task-1', status: 'failed' }, second);

    expect(res.status).toBe('executing');
    expect(session().taskResults).toMatchObject([{ taskId: 'task-1', status: 'failed' }]);
  });

  it('다른 워크트리의 변경을 내 cwd로 내면 verification_failed다', async () => {
    await start(second);
    write(first, 'app.ts', 2);

    expect(await submit({ taskId: 'task-1', artifacts: ['app.ts'] }, second)).toMatchObject({
      status: 'verification_failed',
      recorded: false,
      problems: [{ path: 'app.ts', status: 'unchanged' }],
      taskAttempts: { consecutiveFailures: 1 },
    });
    // 반대 방향도 같다
    write(first, 'app.ts', 1);
    write(second, 'app.ts', 2);
    expect(await submit({ taskId: 'task-0', artifacts: ['app.ts'] }, first)).toMatchObject({
      status: 'verification_failed',
      problems: [{ path: 'app.ts', status: 'unchanged' }],
    });
    expect(session().taskResults).toEqual([]);
  });

  it('반려한 뒤 다시 내라는 안내에 cwd를 싣고 evaluate로 넘어갈 때는 뺀다', async () => {
    await restart([makeTask('task-0', [], 0)]);
    await start(second);

    const refused = () => submit({ taskId: 'task-0', artifacts: ['app.ts'] }, second);
    expect(await refused()).toMatchObject({
      status: 'verification_failed',
      nextAction: 'execute_task',
      nextActionParams: { sessionId, cwd: second },
    });
    await refused();
    const blocked = await refused();
    expect(blocked.nextAction).toBe('evaluate');
    expect(blocked.nextActionParams).toEqual({ sessionId });
  });

  it('하위 폴더를 cwd로 줘도 그 워크트리의 기준으로 대조한다', async () => {
    const nested = join(second, 'src');
    mkdirSync(nested);
    await start(second);
    expect((await start(nested)).artifactCheck).toEqual({
      repoRoot: second,
      baseline: 'already_captured',
    });

    write(second, 'app.ts', 2);
    expect(await submit({ taskId: 'task-1', artifacts: ['app.ts'] }, nested)).toMatchObject({
      status: 'executing',
      artifactCheck: 'verified',
    });
  });

  it('git 작업 트리로 확인되지 않는 cwd의 결과는 기록하지 않는다', async () => {
    const outside = join(dir, 'plain');
    mkdirSync(outside);
    write(first, 'app.ts', 2);

    for (const cwd of [outside, join(dir, 'gone')]) {
      const refused = await submit({ taskId: 'task-0', artifacts: ['app.ts'] }, cwd);
      expect(refused).toMatchObject({
        status: 'worktree_not_found',
        recorded: false,
        nextAction: 'execute_task',
      });
      expect(refused.message).toContain(cwd);
    }
    expect(session().taskResults).toEqual([]);
    expect(session().taskFailures).toBeUndefined();
  });

  it('기준을 기록하지 않은 세션은 cwd를 줘도 전처럼 대조하지 않고 받는다', async () => {
    sessionId = fx.executingSession(TASKS).sessionId;

    const res = await submit({ taskId: 'task-1', artifacts: ['app.ts'] }, second);

    expect(res.status).toBe('executing');
    expect(session().taskResults).toMatchObject([{ taskId: 'task-1', status: 'completed' }]);
  });

  it('git 밖에서 시작한 세션은 git 워크트리의 결과에만 execute_start를 안내한다', async () => {
    const outside = join(dir, 'plain');
    mkdirSync(outside);
    sessionId = fx.plannedSession(TASKS).sessionId;
    expect((await start(outside)).artifactCheck?.baseline).toBe('no_baseline');

    write(second, 'app.ts', 2);
    expect((await submit({ taskId: 'task-1', artifacts: ['app.ts'] }, second)).status).toBe(
      'worktree_not_started',
    );
    expect((await submit({ taskId: 'task-0', artifacts: ['app.ts'] }, outside)).status).toBe(
      'executing',
    );
  });

  it('git 밖에서 시작한 세션에는 서로 다른 레포의 워크트리도 더하고 저마다 대조한다', async () => {
    const outside = join(dir, 'plain');
    const other = join(dir, 'other');
    mkdirSync(outside);
    mkdirSync(other);
    initRepo(other);
    sessionId = fx.plannedSession([
      makeTask('task-0', [], 0),
      makeTask('task-1', [], 0),
      makeTask('task-2', [], 0),
    ]).sessionId;
    await start(outside);

    for (const [taskId, root] of [
      ['task-0', second],
      ['task-1', other],
    ] as const) {
      expect((await start(root)).artifactCheck).toEqual({ repoRoot: root, baseline: 'captured' });
      expect(await submit({ taskId, artifacts: ['app.ts'] }, root)).toMatchObject({
        status: 'verification_failed',
        problems: [{ path: 'app.ts', status: 'unchanged' }],
      });
      write(root, 'app.ts', 2);
      expect((await submit({ taskId, artifacts: ['app.ts'] }, root)).artifactCheck).toBe(
        'verified',
      );
    }

    const last = await submit({ taskId: 'task-2', artifacts: ['app.ts'] }, outside);
    expect(last.status).toBe('all_tasks_completed');
  });

  it('기준이 없는 폴더의 결과로 열린 태스크도 더해 둔 워크트리에서는 열린 때의 기준점과 견준다', async () => {
    const outside = join(dir, 'plain');
    mkdirSync(outside);
    sessionId = fx.plannedSession(TASKS).sessionId;
    await start(outside);
    await start(second);

    write(second, 'app.ts', 2);
    await submit({ taskId: 'task-0', artifacts: ['app.ts'] }, second);
    await submit({ taskId: 'task-1' }, outside);

    expect(await submit({ taskId: 'task-2', artifacts: ['app.ts'] }, second)).toMatchObject({
      status: 'verification_failed',
      baselineScope: 'task',
      problems: [{ path: 'app.ts', status: 'unchanged' }],
    });
    write(second, 'lib.ts', 2);
    expect(await submit({ taskId: 'task-2', artifacts: ['lib.ts'] }, second)).toMatchObject({
      status: 'all_tasks_completed',
      baselineScope: 'task',
    });
  });

  describe('git 밖에서 시작한 세션의 태스크가 결과를 하나도 기록하기 전에 막혔을 때', () => {
    beforeEach(async () => {
      const outside = join(dir, 'plain');
      mkdirSync(outside);
      sessionId = fx.plannedSession(TASKS).sessionId;
      await start(outside);
      await start(second);
      write(second, 'app.ts', 2);
      for (let i = 0; i < 3; i += 1) {
        await submit({ taskId: 'task-1', artifacts: ['lib.ts'] }, second);
      }
    });

    const answer = async (choice: 'skip' | 'retry') => {
      answerBlockedTask(listBlockedTasks()[0]!.id, choice, {
        answeredAt: '2026-12-01T01:00:00.000Z',
      });
      await start(second);
    };

    it('건너뛰어 열린 태스크는 앞 태스크가 바꾼 파일로 통과하지 못한다', async () => {
      await answer('skip');
      expect(await submit({ taskId: 'task-2', artifacts: ['app.ts'] }, second)).toMatchObject({
        status: 'verification_failed',
        baselineScope: 'task',
        problems: [{ path: 'app.ts', status: 'unchanged' }],
      });
    });

    it('다시 시도하는 태스크는 막히기 전에 바꾼 파일로 통과한다', async () => {
      await answer('retry');
      expect(await submit({ taskId: 'task-1', artifacts: ['app.ts'] }, second)).toMatchObject({
        status: 'executing',
        artifactCheck: 'verified',
      });
    });
  });

  it('워크트리를 더하기 전에 열린 태스크도 더한 뒤에는 태스크 기준점으로 견준다', async () => {
    const outside = join(dir, 'plain');
    mkdirSync(outside);
    sessionId = fx.plannedSession(TASKS).sessionId;
    await start(outside);
    await submit({ taskId: 'task-1' }, outside);
    await start(second);

    write(second, 'app.ts', 2);
    expect(await submit({ taskId: 'task-2', artifacts: ['app.ts'] }, second)).toMatchObject({
      status: 'executing',
      baselineScope: 'task',
    });
  });

  it('시작할 때 기준을 못 잡은 워크트리의 완료 보고는 대조하지 않고 받는다', async () => {
    sessionId = fx.plannedSession(TASKS).sessionId;
    breakIndex('second');
    expect((await start(second)).artifactCheck?.baseline).toBe('baseline_failed');
    expect(worktrees()).toEqual([second]);

    repairIndex('second');
    const again = await start(second);
    expect(again.artifactCheck?.baseline).toBe('baseline_failed');
    expect(again.message).toContain('without comparison');
    expect(again.hint).toContain('대조하지 않고 받습니다');

    const reply = await submit({ taskId: 'task-0', artifacts: ['app.ts'] }, second);
    expect(reply).toMatchObject({ status: 'executing', artifactCheck: 'baseline_failed' });
  });

  it('git 안에서 시작했지만 기준을 못 잡은 세션은 git 밖에서 시작한 세션처럼 느슨해지지 않는다', async () => {
    const outside = join(dir, 'plain');
    const other = join(dir, 'other');
    mkdirSync(outside);
    mkdirSync(other);
    initRepo(other);
    sessionId = fx.plannedSession(TASKS).sessionId;
    breakIndex('second');
    expect((await start(second)).artifactCheck?.baseline).toBe('baseline_failed');

    const refused = await start(other);
    expect(refused.error).toContain('not a worktree of the repository');
    expect(refused.error).not.toContain('Call execute_start again');
    expect(worktrees()).toEqual([second]);
    expect(await submit({ taskId: 'task-0', artifacts: ['app.ts'] }, outside)).toMatchObject({
      status: 'worktree_not_found',
      recorded: false,
    });
  });

  it('더하는 도중에 git이 실패하면 등록하지 않아서 다시 부르면 기준을 잡는다', async () => {
    breakIndex('second');
    expect((await start(second)).error).toContain('Call execute_start again');
    expect(worktrees()).toEqual([first]);

    repairIndex('second');
    expect((await start(second)).artifactCheck?.baseline).toBe('captured');
  });

  describe('더할 수 있는 워크트리', () => {
    it.each([
      ['따로 만든 레포', (root: string) => initRepo(root)],
      ['같은 레포를 clone한 폴더', (root: string) => gitAt(dir, 'clone', '-q', first, root)],
    ])('%s의 기준은 더하지 않는다', async (_label, prepare) => {
      const foreign = join(dir, 'foreign');
      mkdirSync(foreign);
      prepare(foreign);

      expect((await start(foreign)).error).toContain('not a worktree of the repository');
      expect(worktrees()).toEqual([first]);

      write(foreign, 'app.ts', 2);
      expect((await submit({ taskId: 'task-0', artifacts: ['app.ts'] }, foreign)).status).toBe(
        'worktree_not_started',
      );
    });

    it('작업 트리 안에서 새로 만든 레포의 기준은 더하지 않는다', async () => {
      const inner = join(second, 'inner');
      mkdirSync(inner);
      initRepo(inner);

      expect((await start(inner)).error).toContain('not a worktree of the repository');
      expect(worktrees()).toEqual([first]);
    });

    it('하위 모듈의 기준은 더한다', async () => {
      const library = join(dir, 'library');
      mkdirSync(library);
      initRepo(library);
      const add = ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', library, 'vendor'];
      gitAt(second, ...add);
      const vendor = join(second, 'vendor');

      expect((await start(vendor)).artifactCheck).toEqual({
        repoRoot: vendor,
        baseline: 'captured',
      });
    });

    it('배정된 워크트리가 있으면 같은 레포의 다른 워크트리도 더하지 않는다', async () => {
      gitAt(first, 'remote', 'add', 'origin', 'https://github.com/acme/widget.git');
      const live = session();
      live.targetRepository = { name: 'acme/widget', root: first };
      live.assignedWorktree = first;

      const capture = await fx.engine.captureBaseline(sessionId, second);
      expect(capture.baseline?.repoRoot).toBe(second);
      const joined = fx.engine.startExecution(sessionId, capture);

      expect(!joined.ok && joined.error).toBeInstanceOf(PlanRepositoryError);
      expect(!joined.ok && joined.error.message).toContain('배정된 워크트리에서');
      expect(worktrees()).toEqual([first]);
    });

    it('컨덕터 계획이면 대상 레포가 다른 워크트리를 더하지 않는다', async () => {
      gitAt(first, 'remote', 'add', 'origin', 'https://github.com/acme/widget.git');
      const live = session();
      live.targetRepository = { name: 'acme/widget', root: first };
      live.conductorPlan = true;
      const foreign = join(dir, 'foreign');
      mkdirSync(foreign);
      initRepo(foreign);
      gitAt(foreign, 'remote', 'add', 'origin', 'https://github.com/acme/other.git');

      const baseline = (await captureWorkingTreeBaseline(foreign))!;
      const joined = fx.engine.startExecution(sessionId, { repoRoot: foreign, baseline });

      expect(!joined.ok && joined.error).toBeInstanceOf(PlanRepositoryError);
      expect(!joined.ok && joined.error.message).toContain('acme/other');
      expect(worktrees()).toEqual([first]);
    });
  });

  describe('작업 폴더가 지워진 컨덕터 세션', () => {
    const REPO = 'acme/widget';

    beforeEach(() => gitAt(first, 'remote', 'add', 'origin', `https://github.com/${REPO}.git`));

    /** 컨덕터에 넘기려고 확정한 계획. 주문으로 배정되기 전의 원본 세션이다 */
    const conductorPlan = async (root: string) => {
      const planned = fx.plannedSession(TASKS, undefined, root);
      const ready = await fx.call({
        action: 'plan_complete',
        sessionId: planned.sessionId,
        conductor: true,
      });
      expect(ready).toMatchObject({ status: 'ready_for_conductor' });
      return planned.sessionId;
    };

    /** 주문을 받은 워커가 배정된 워크트리에서 복원한 세션 */
    const assignedWorker = async (root: string) => {
      const source = fx.engine.getSession(fx.plannedSession(TASKS, undefined, root).sessionId);
      const worker = fx.engine
        .getSessionManager()
        .restorePreparedPlan(
          randomUUID(),
          source.spec,
          structuredClone(source.executionPlan!),
          root,
          REPO,
        );
      expect(worker.assignedWorktree).toBe(root);
      expect(worker.conductorPlan).toBeUndefined();
      return worker.sessionId;
    };

    const reExecute = (cwd?: string) =>
      fx.call<TaskReply>({
        action: 'evolve_re_execute',
        sessionId,
        ...(cwd ? { cwd } : {}),
        reExecuteTaskResult: {
          taskId: 'task-0',
          status: 'completed',
          output: '끝',
          artifacts: ['app.ts'],
        },
      });

    it.each([
      ['컨덕터에 넘기려고 확정한 계획', conductorPlan, 'Spec으로 계획을 다시 준비해 주세요'],
      ['워크트리를 배정받은 워커', assignedWorker, 'worker report 명령에 --status stopped'],
    ])(
      '%s의 기록된 체크아웃이 지워지면 cwd와 상관없이 거절하고 할 일을 알려 준다',
      async (_label, prepare, nextStep) => {
        sessionId = await prepare(second);
        expect((await start(second)).artifactCheck?.baseline).toBe('captured');
        rmSync(second, { recursive: true, force: true });

        for (const cwd of [undefined, second, first]) {
          const replies = [
            await submit({ taskId: 'task-0', artifacts: ['app.ts'] }, cwd),
            await reExecute(cwd),
          ];
          for (const reply of replies) {
            expect(reply).toMatchObject({
              error: `기록된 체크아웃 ${JSON.stringify(second)} 폴더가 없어 대상 레포 ${REPO}을 확인할 수 없어요`,
              nextStep: expect.stringContaining(nextStep),
            });
            expect(reply.nextStep).not.toContain('git remote');
            expect(reply.status).toBeUndefined();
          }
        }
        expect(session().taskResults).toEqual([]);
        expect(session().taskFailures).toBeUndefined();
      },
    );

    it('기록된 체크아웃이 지워진 계획은 안내대로 다른 체크아웃에서 Spec으로 다시 준비할 수 있다', async () => {
      sessionId = await conductorPlan(second);
      rmSync(second, { recursive: true, force: true });
      const { spec } = session();

      expect(
        await fx.call({ action: 'prepare_conductor', sessionId, codeGraphRepoRoot: first }),
      ).toMatchObject({ nextStep: expect.stringContaining('prepare_conductor에 spec') });
      const prepared = await fx.call({
        action: 'prepare_conductor',
        spec,
        codeGraphRepoRoot: first,
      });
      expect(prepared).toMatchObject({ status: 'started', nextAction: 'plan_submit' });
      expect(prepared['sessionId']).not.toBe(sessionId);
    });

    it('기록된 체크아웃은 남고 실행한 워크트리만 지워지면 그 폴더를 cwd로 넘길 때만 거절한다', async () => {
      sessionId = await conductorPlan(first);
      expect((await start(second)).artifactCheck?.baseline).toBe('captured');
      rmSync(second, { recursive: true, force: true });

      expect(await submit({ taskId: 'task-0', artifacts: ['app.ts'] })).toMatchObject({
        status: 'verification_failed',
        serverError: true,
      });
      for (const reply of [
        await submit({ taskId: 'task-0', artifacts: ['app.ts'] }, second),
        await reExecute(second),
      ]) {
        expect(reply).toMatchObject({
          error: `현재 작업 위치의 폴더가 없어 계획의 대상 레포 ${REPO}을 확인할 수 없어요`,
          nextStep: expect.stringContaining('실제로 있는 체크아웃의 경로를 cwd로'),
        });
        expect(reply.nextStep).toContain(JSON.stringify(second));
        expect(reply.status).toBeUndefined();
      }
      // 폴더는 있고 origin만 없으면 origin을 확인하라고 한다
      expect(await submit({ taskId: 'task-0', artifacts: ['app.ts'] }, dir)).toMatchObject({
        error: `계획의 대상 레포 ${REPO}을 현재 작업 위치에서 확인할 수 없어요`,
        nextStep: `작업 위치에서 origin이 ${REPO}을 가리키는지 확인한 뒤 다시 시도해 주세요`,
      });
      // 안내대로 있는 체크아웃을 넘기면 거절이 풀리고 그 워크트리의 시작 절차로 이어진다
      expect(await submit({ taskId: 'task-0', artifacts: ['app.ts'] }, first)).toMatchObject({
        status: 'worktree_not_started',
      });
      expect(session().taskResults).toEqual([]);
      expect(await reExecute()).toMatchObject({ artifactCheck: 'worktree_missing' });
    });
  });

  describe('바뀐 파일 대조', () => {
    it('보고에 없는 파일은 그 워크트리에서 찾아 이유를 요구한다', async () => {
      await restart([planned('task-0', [], ['app.ts'])]);
      await start(second);
      write(first, 'elsewhere.ts', 1);
      write(second, 'app.ts', 2);
      write(second, 'lib.ts', 2);

      expect(await submit({ taskId: 'task-0', artifacts: ['app.ts'] }, second)).toMatchObject({
        status: 'verification_failed',
        reasonRequired: [{ path: 'lib.ts', cause: 'unreported' }],
      });
      const fileReasons = [{ path: 'lib.ts', reason: '함께 바꾼 도우미' }];
      await submit({ taskId: 'task-0', artifacts: ['app.ts', 'lib.ts'], fileReasons }, second);
      expect(changeCheckOf('task-0')?.changedFiles).toEqual(['app.ts', 'lib.ts']);
    });

    it('뒤에 더한 워크트리의 커밋에만 있는 제외 목록은 안 쓴다', async () => {
      commitIgnore(second);
      await start(second);
      mkdirSync(join(second, 'gen'));
      write(second, 'gen/x.ts', 1);
      write(second, 'app.ts', 2);

      await submit({ taskId: 'task-1', artifacts: ['app.ts'] }, second);
      expect(changeCheckOf('task-1')?.changedFiles).toEqual(['app.ts', 'gen/x.ts']);
    });

    it('처음 시작한 커밋의 제외 목록은 뒤에 더한 워크트리에도 쓴다', async () => {
      commitIgnore(first);
      await restart(TASKS);
      await start(second);
      mkdirSync(join(second, 'gen'));
      write(second, 'gen/x.ts', 1);
      write(second, 'app.ts', 2);

      await submit({ taskId: 'task-1', artifacts: ['app.ts'] }, second);
      expect(changeCheckOf('task-1')?.changedFiles).toEqual(['app.ts']);
    });

    it('아직 못 여는 태스크의 파일을 고치고 빼면 이유를 요구한다', async () => {
      await restart([planned('task-1', [], ['app.ts']), planned('task-2', ['task-1'], ['lib.ts'])]);
      await start(second);
      write(second, 'app.ts', 2);
      write(second, 'lib.ts', 2);

      expect(await submit({ taskId: 'task-1', artifacts: ['app.ts'] }, second)).toMatchObject({
        status: 'verification_failed',
        baselineScope: 'task',
        reasonRequired: [{ path: 'lib.ts', cause: 'unreported' }],
      });
    });

    it('태스크가 열린 뒤에 더한 워크트리는 시작 기준을 그 태스크의 기준점으로 쓴다', async () => {
      await restart([
        planned('task-0', [], ['app.ts']),
        planned('task-1', ['task-0'], ['lib.ts']),
        planned('task-2', ['task-1'], ['new.ts']),
      ]);
      write(first, 'app.ts', 2);
      await submit({ taskId: 'task-0', artifacts: ['app.ts'] }, first);
      await start(second);
      write(second, 'lib.ts', 2);
      write(second, 'new.ts', 1);

      expect(await submit({ taskId: 'task-1', artifacts: ['lib.ts'] }, second)).toMatchObject({
        status: 'verification_failed',
        baselineScope: 'task',
        reasonRequired: [{ path: 'new.ts', cause: 'unreported' }],
      });
    });

    it('다른 워크트리의 결과로 열린 태스크도 내 워크트리에서 그때 잡은 기준점과 견준다', async () => {
      await restart([
        planned('task-0', [], ['app.ts']),
        planned('task-1', [], ['lib.ts']),
        planned('task-2', ['task-0', 'task-1'], ['app.ts', 'new.ts']),
      ]);
      await start(second);
      write(first, 'app.ts', 2);
      await submit({ taskId: 'task-0', artifacts: ['app.ts'] }, first);
      write(second, 'lib.ts', 2);
      await submit({ taskId: 'task-1', artifacts: ['lib.ts'] }, second);

      expect(await submit({ taskId: 'task-2', artifacts: ['app.ts'] }, first)).toMatchObject({
        status: 'verification_failed',
        baselineScope: 'task',
        problems: [{ path: 'app.ts', status: 'unchanged' }],
      });
      write(first, 'new.ts', 1);
      expect((await submit({ taskId: 'task-2', artifacts: ['new.ts'] }, first)).status).toBe(
        'all_tasks_completed',
      );
    });
  });

  it('워크트리를 더해도 시작할 때 남긴 실행 기록을 다시 적지 않는다', async () => {
    const read = () =>
      readOutcomeFile(join(first, '.gestalt', 'outcomes.json')).executions[sessionId];
    const before = read();
    expect(before).toBeDefined();

    await start(second);

    expect(read()).toEqual(before);
  });

  it('남은 태스크가 없을 때 워크트리를 더하면 evaluate를 안내한다', async () => {
    await restart([makeTask('task-0', [], 0)]);
    write(first, 'app.ts', 2);
    await submit({ taskId: 'task-0', artifacts: ['app.ts'] });

    expect(await start(second)).toMatchObject({
      taskContext: null,
      nextAction: 'evaluate',
      artifactCheck: { repoRoot: second, baseline: 'captured' },
      message: 'Worktree baseline is ready. No task can start right now.',
    });
  });

  it('남은 태스크가 없을 때도 기준이 없는 워크트리면 대조하지 않는다고 알린다', async () => {
    sessionId = fx.plannedSession([makeTask('task-0', [], 0)]).sessionId;
    breakIndex('second');
    await start(second);
    await submit({ taskId: 'task-0', artifacts: ['app.ts'] }, second);

    repairIndex('second');
    const again = await start(second);
    expect(again.nextAction).toBe('evaluate');
    expect(again.message).toMatch(/without comparison\. No task can start right now\.$/);
  });
});
