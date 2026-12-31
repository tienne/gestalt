import { describe, expect, it } from 'vitest';
import { createAdbRunner } from '#device/device/android/adb.js';
import { runCommand, startCommand } from '#device/device/command.js';

const node = (script: string): [string, string[]] => [process.execPath, ['-e', script]];

describe('명령 실행', () => {
  it('표준 입력을 넘기고 출력과 종료값을 돌려준다', async () => {
    const result = await runCommand(
      ...node('process.stdin.pipe(process.stdout); console.error("err"); process.exitCode = 3;'),
      { stdin: '서울시' },
    );
    expect(result.stdout.toString('utf8')).toBe('서울시');
    expect(result).toMatchObject({ stderr: 'err\n', code: 3 });
  });

  it('환경변수를 그 명령에만 더한다', async () => {
    const script = 'console.log(process.env.GESTALT_TEST_VALUE, Boolean(process.env.PATH))';
    const env = { GESTALT_TEST_VALUE: 'ready' };
    const result = await runCommand(...node(script), { env });
    expect(result.stdout.toString('utf8')).toBe('ready true\n');
    expect(process.env['GESTALT_TEST_VALUE']).toBeUndefined();

    const started = startCommand(...node(script), { env });
    await started.waitForOutput('ready true', 5_000);
    await started.stop();
  });

  it('안 끝나는 명령은 timeout으로, 없는 명령은 tool_missing으로 알린다', async () => {
    await expect(
      runCommand(...node('setInterval(() => {}, 1000)'), { timeoutMs: 100 }),
    ).rejects.toMatchObject({ code: 'timeout' });
    await expect(runCommand('/nonexistent/gestalt-tool', [])).rejects.toMatchObject({
      code: 'tool_missing',
    });
    await expect(createAdbRunner(() => null).run([])).rejects.toMatchObject({
      code: 'tool_missing',
    });
  });

  it('띄운 명령은 정해 둔 글자가 나올 때까지 기다리고 멈추면 끝난다', async () => {
    const command = startCommand(
      ...node('process.stdin.pipe(process.stdout); setInterval(() => {}, 1000)'),
      { stdin: 'ready=1\n' },
    );
    await command.waitForOutput('ready=1', 5_000);
    await command.stop();
    await expect(command.waitForOutput('더 안 나올 글자', 5_000)).rejects.toMatchObject({
      code: 'failed',
    });
  });

  it('글자가 나오기 전에 끝나거나 시간이 지나면 이유를 알린다', async () => {
    const exited = startCommand(...node('console.error("못 떠요")'));
    await expect(exited.waitForOutput('ready', 5_000)).rejects.toMatchObject({ code: 'failed' });

    const silent = startCommand(...node('setInterval(() => {}, 1000)'));
    await expect(silent.waitForOutput('ready', 100)).rejects.toMatchObject({ code: 'timeout' });
    await silent.stop();
  });
});
