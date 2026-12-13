import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { isProcessAlive, sleepSync } from '#core/core/process.js';

describe('isProcessAlive', () => {
  it('지금 도는 자기 프로세스는 살아 있다', () => {
    expect(isProcessAlive(process.pid)).toBe(true);
  });

  it('끝난 자식 프로세스는 살아 있지 않다', async () => {
    const child = spawn(process.execPath, ['-e', '']);
    await new Promise<void>((resolve) => child.once('exit', () => resolve()));
    expect(isProcessAlive(child.pid!)).toBe(false);
  });

  it('권한이 없어 신호를 못 보내는(EPERM) pid는 살아 있는 것으로 본다', () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return;
    // pid 1은 늘 있고 일반 사용자는 신호 권한이 없다
    expect(isProcessAlive(1)).toBe(true);
  });
});

describe('sleepSync', () => {
  it('주어진 시간만큼 동기로 멈춘다', () => {
    const start = Date.now();
    sleepSync(30);
    expect(Date.now() - start).toBeGreaterThanOrEqual(25);
  });
});
