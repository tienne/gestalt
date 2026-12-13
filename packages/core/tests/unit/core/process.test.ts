import { spawn } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isProcessAlive, sleepSync } from '#core/core/process.js';

describe('isProcessAlive', () => {
  afterEach(() => vi.restoreAllMocks());

  it('지금 도는 자기 프로세스는 살아 있다', () => {
    expect(isProcessAlive(process.pid)).toBe(true);
  });

  it('끝난 자식 프로세스는 살아 있지 않다', async () => {
    const child = spawn(process.execPath, ['-e', '']);
    await new Promise<void>((resolve) => child.once('exit', () => resolve()));
    expect(isProcessAlive(child.pid!)).toBe(false);
  });

  const killFails = (code: string) =>
    vi.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error(code), { code });
    });

  it('신호를 보낼 권한이 없으면(EPERM) 살아 있는 것으로 본다', () => {
    killFails('EPERM');
    expect(isProcessAlive(4242)).toBe(true);
  });

  it('그런 프로세스가 없으면(ESRCH) 살아 있지 않다', () => {
    killFails('ESRCH');
    expect(isProcessAlive(4242)).toBe(false);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    '실제 pid 1은 일반 사용자에게 EPERM이라 살아 있는 것으로 본다',
    () => {
      expect(isProcessAlive(1)).toBe(true);
    },
  );
});

describe('sleepSync', () => {
  it('주어진 시간만큼 동기로 멈춘다', () => {
    const start = Date.now();
    sleepSync(30);
    expect(Date.now() - start).toBeGreaterThanOrEqual(25);
  });
});
