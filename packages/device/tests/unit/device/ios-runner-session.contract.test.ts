import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { gestaltPath } from '#core/core/home.js';
import { runWithCleanup } from '#device/device/cleanup.js';
import type { RunnerClient } from '#device/device/ios/runner-client.js';
import {
  RunnerConnector,
  stopRunnerSessions,
  type RunnerConnectorOptions,
  type RunnerLaunch,
} from '#device/device/ios/runner-session.js';

const FAKE = fileURLToPath(
  new URL('../../fixtures/ios-runner/fake-xcodebuild.mjs', import.meta.url),
);
type Mode = 'ok' | 'fail' | 'deaf';

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), `gestalt-ios-session-${randomUUID()}-`)));
  vi.stubEnv('GESTALT_HOME', join(dir, 'home'));
  const bin = join(dir, 'usr', 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'xcodebuild'), `#!/bin/sh\nexec '${process.execPath}' '${FAKE}' "$@"\n`);
  chmodSync(join(bin, 'xcodebuild'), 0o755);
});
afterEach(async () => {
  await stopRunnerSessions();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function launch(mode: Mode = 'ok', name = mode as string): RunnerLaunch {
  const xctestrun = join(dir, `${name}.xctestrun`);
  writeFileSync(xctestrun, mode);
  const xcode = { developerDir: dir, version: '27.1', build: '27A1' };
  return { xcode, kind: 'simulator', deviceId: 'SIM-1', xctestrun };
}

/** 명령 하나처럼 러너에 잇고 정리까지 한다 */
function command(
  target: RunnerLaunch,
  options: Partial<RunnerConnectorOptions> = {},
  use: (client: RunnerClient) => Promise<void> = (client) => client.back(),
) {
  return runWithCleanup(
    async (cleanup) => use(await new RunnerConnector({ ...options, cleanup }).connect(target)),
    { signal: options.signal },
  );
}

function sessions(): string[] {
  const root = gestaltPath('cache', 'device', 'ios-sessions');
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((name) => !name.endsWith('.lock'))
    .map((name) => join(root, name));
}

function record(session: string): { token: string; pid: number } {
  return JSON.parse(readFileSync(join(session, 'session.json'), 'utf8')) as {
    token: string;
    pid: number;
  };
}

/** 이 테스트가 띄운 프로세스의 명령줄 */
function processes(): string[] {
  const { stdout } = spawnSync('ps', ['-ax', '-ww', '-o', 'command='], { encoding: 'utf8' });
  return stdout.split('\n').filter((line) => line.includes(dir));
}

const DONE = { status: 'success', leftovers: [] };

it('명령이 끝나도 러너를 남겨 다음 명령이 이어 쓰고 stop이 모두 치운다', async () => {
  expect(await command(launch())).toMatchObject(DONE);
  const [first] = sessions();
  const { token } = record(first!);
  expect(await command(launch())).toMatchObject(DONE);
  expect(sessions()).toEqual([first]);

  expect(statSync(first!).mode & 0o777).toBe(0o700);
  expect(statSync(join(first!, 'session.json')).mode & 0o777).toBe(0o600);
  expect(processes().length).toBeGreaterThan(0);
  expect(processes().join('\n')).not.toContain(token);
  expect(readFileSync(join(first!, 'log'), 'utf8')).not.toContain(token);

  expect(await stopRunnerSessions({ deviceId: 'SIM-2' })).toEqual([]);
  expect(await stopRunnerSessions({ deviceId: 'SIM-1' })).toEqual(['SIM-1']);
  expect(sessions()).toEqual([]);
  expect(processes()).toEqual([]);
});

it('명령 여럿이 한꺼번에 불러도 러너는 하나만 뜬다', async () => {
  const outcomes = await Promise.all([1, 2, 3].map(() => command(launch())));
  for (const outcome of outcomes) expect(outcome).toMatchObject(DONE);
  expect(sessions()).toHaveLength(1);
});

it('러너가 스스로 끝나면 아무도 안 불러도 토큰 파일이 지워진다', async () => {
  await command(launch(), {}, (client) => client.requestClose());
  await vi.waitFor(() => expect(sessions()).toEqual([]), { timeout: 5_000 });
});

it('띄우는 중에 중단하면 러너와 토큰 파일을 남기지 않는다', async () => {
  const stop = new AbortController();
  const running = command(launch('deaf'), { signal: stop.signal });
  await vi.waitFor(() => expect(processes().length).toBeGreaterThan(1), { timeout: 5_000 });
  stop.abort();
  expect(await running).toMatchObject({ status: 'aborted', leftovers: [] });
  expect(sessions()).toEqual([]);
  expect(processes()).toEqual([]);
});

it('띄운 러너를 쓰는 중에 중단해도 남기지 않는다', async () => {
  const stop = new AbortController();
  const outcome = await command(launch(), { signal: stop.signal }, async () => {
    stop.abort();
    await new Promise(() => {});
  });
  expect(outcome).toMatchObject({ status: 'aborted', leftovers: [] });
  expect(sessions()).toEqual([]);
  expect(processes()).toEqual([]);
});

it('제때 안 뜨면 이유를 알리고 신호를 무시하는 러너도 끈다', async () => {
  const outcome = await command(launch('deaf'), { startTimeoutMs: 500 });
  expect(outcome).toMatchObject({ status: 'failed', error: { code: 'timeout' }, leftovers: [] });
  expect(sessions()).toEqual([]);
  expect(processes()).toEqual([]);
});

it('러너가 못 뜨면 xcodebuild의 이유를 토큰 없이 알린다', async () => {
  const outcome = await command(launch('fail'));
  const { message } = (outcome as { error: Error }).error;
  expect(message).toContain('러너를 못 깔았다');
  expect(message).not.toMatch(/[0-9a-f]{32}/);
  expect(sessions()).toEqual([]);
});

it('강제로 꺼진 러너가 남긴 폴더를 지우고 새로 띄운다', async () => {
  await command(launch());
  const [dead] = sessions();
  process.kill(-record(dead!).pid, 'SIGKILL');
  await vi.waitFor(() => expect(processes()).toEqual([]), { timeout: 5_000 });
  expect(sessions()).toEqual([dead]);

  expect(await command(launch())).toMatchObject(DONE);
  expect(sessions()).toHaveLength(1);
  expect(sessions()).not.toEqual([dead]);
});

it('러너를 새로 빌드했으면 떠 있던 것을 끄고 새것을 띄운다', async () => {
  await command(launch('ok', 'old'));
  const [old] = sessions();
  expect(await command(launch('ok', 'new'))).toMatchObject(DONE);
  expect(sessions()).toHaveLength(1);
  expect(sessions()).not.toEqual([old]);
});
