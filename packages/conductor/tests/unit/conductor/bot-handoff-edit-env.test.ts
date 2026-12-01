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

  it('env 없이 부르면 spawn 옵션에 env를 싣지 않아 이 프로세스의 환경을 물려준다', async () => {
    spawn.mockImplementation(exitingChild);

    await launchAutomationEdit(job);

    expect(spawn.mock.calls[0]![2]).not.toHaveProperty('env');
  });
});
