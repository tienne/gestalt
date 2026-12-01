import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { launchAutomationEdit } from '#conductor/conductor/bot-handoff-edit.js';
import { handoffDeps } from '#conductor/conductor/bot-handoff.js';

const spawn = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawn,
}));

const job = {
  store: '/state',
  coordinationDir: '/coordination',
  request: 'req-1',
  approval: 'appr-1',
  attempt: 'att-1',
};

/** 띄우자마자 0으로 끝나는 가짜 자식 프로세스 */
function exitingChild() {
  const child = new EventEmitter();
  queueMicrotask(() => child.emit('exit', 0));
  return child;
}

afterEach(() => spawn.mockReset());

describe('편집 자식 프로세스의 환경', () => {
  it('handoffDeps(env).launchEdit은 넘겨받은 env를 자식의 환경 전체로 준다', async () => {
    spawn.mockImplementation(exitingChild);
    const env = { PATH: '/injected/bin', ORCA_CLI_COMMAND: '/injected/orca' };

    await handoffDeps(env).launchEdit(job);

    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn.mock.calls[0]![2]).toMatchObject({ env, detached: true });
  });

  it('launchAutomationEdit은 받은 env를 자식의 환경 전체로 주고 진입점 파일을 띄운다', async () => {
    spawn.mockImplementation(exitingChild);
    const env = { PATH: '/only/bin' };

    await launchAutomationEdit(job, env);

    const [, args, options] = spawn.mock.calls[0]! as [string, string[], { env: unknown }];
    expect(options.env).toBe(env);
    expect(args.some((a) => /bot-handoff-edit-main\.(ts|js)$/.test(a))).toBe(true);
  });
});
