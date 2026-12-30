import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { TaskExecutionResult } from '#core/core/types.js';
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
}

interface TaskReply extends Omit<StartReply, 'artifactCheck'> {
  recorded?: boolean;
  message?: string;
  artifactCheck?: string;
  baselineScope?: string;
  problems?: Array<{ path: string; status: string }>;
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
    const git = (...args: string[]) => execFileSync('git', args, { cwd: first, stdio: 'ignore' });
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    git('config', 'commit.gpgsign', 'false');
    write(first, 'app.ts', 1);
    write(first, 'lib.ts', 1);
    git('add', '.');
    git('commit', '-q', '-m', 'init');
    git('worktree', 'add', '-q', '-b', 'second', second);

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

  const session = () => fx.engine.getSession(sessionId);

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
    expect(session().workingTreeBaseline).toEqual(firstBaseline);
    expect(Object.keys(session().worktreeBaselines ?? {})).toEqual([first, second]);

    write(second, 'app.ts', 2);
    expect(await submit({ taskId: 'task-1', artifacts: ['app.ts'] }, second)).toMatchObject({
      status: 'executing',
      artifactCheck: 'verified',
      baselineScope: 'session',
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
    expect(Object.keys(session().worktreeBaselines ?? {})).toEqual([first]);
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
});
