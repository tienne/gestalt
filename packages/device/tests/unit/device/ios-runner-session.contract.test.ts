import { spawn, spawnSync } from 'node:child_process';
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
import { IosRunnerDriver } from '#device/device/ios/runner-driver.js';
import {
  RunnerConnector,
  stopRunnerSessions,
  type RunnerConnectorOptions,
  type RunnerLaunch,
} from '#device/device/ios/runner-session.js';
import { DeviceService } from '#device/device/service.js';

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

type SessionRecord = Omit<RunnerLaunch, 'xcode'> & { token: string; port: number; pid: number };

function record(session: string): SessionRecord {
  return JSON.parse(readFileSync(join(session, 'session.json'), 'utf8')) as SessionRecord;
}

function writeRecord(session: string, value: SessionRecord): void {
  writeFileSync(join(session, 'session.json'), JSON.stringify(value));
}

/** device stop과 MCP의 stop이 부르는 길 */
function stop(target: { deviceId?: string; kind?: 'simulator' | 'real' }) {
  const service = new DeviceService({
    createDrivers: ({ cleanup }) => [new IosRunnerDriver({ cleanup })],
  });
  return service.run({ type: 'stop' }, { target });
}

function errorOf(outcome: object): Error {
  return (outcome as { error: Error }).error;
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

  const { xctestrun } = launch();
  expect(await stop({ deviceId: 'SIM-2' })).toMatchObject({ status: 'done', stopped: [] });
  expect(existsSync(`${xctestrun}.closed`)).toBe(false);
  expect(await stop({ deviceId: 'SIM-1' })).toMatchObject({ status: 'done', stopped: ['SIM-1'] });
  // 강제로 끄기 전에 러너에 먼저 끝내라고 한다
  expect(existsSync(`${xctestrun}.closed`)).toBe(true);
  expect(sessions()).toEqual([]);
  expect(processes()).toEqual([]);
});

it('종류를 주면 그 종류의 러너만 끈다', async () => {
  await command(launch());
  await command({ ...launch(), deviceId: 'SIM-2' });
  const other = sessions().find((session) => record(session).deviceId === 'SIM-2')!;
  const simulator = record(other);
  writeRecord(other, { ...simulator, kind: 'real' });
  expect(await stop({ kind: 'simulator' })).toMatchObject({ stopped: ['SIM-1'] });
  expect(sessions()).toEqual([other]);
  writeRecord(other, simulator);
});

it('폴더 이름에 한글이 있고 로케일을 안 정했어도 떠 있는 러너를 알아본다', async () => {
  vi.stubEnv('GESTALT_HOME', join(dir, '홈 폴더'));
  vi.stubEnv('LC_ALL', 'C');
  await command(launch());
  const [first] = sessions();
  expect(await command(launch())).toMatchObject(DONE);
  expect(sessions()).toEqual([first]);
  expect(await stop({})).toMatchObject({ stopped: ['SIM-1'] });
  expect(processes()).toEqual([]);
});

it('띄운 스크립트만 죽고 xcodebuild가 남았어도 stop이 마저 끈다', async () => {
  await command(launch());
  const [session] = sessions();
  process.kill(record(session!).pid, 'SIGKILL');
  expect(processes().length).toBeGreaterThan(0);
  expect(await stop({})).toMatchObject({ stopped: ['SIM-1'] });
  expect(sessions()).toEqual([]);
  expect(processes()).toEqual([]);
});

it('세션의 pid를 다른 프로그램이 받았으면 그 프로그램은 두고 폴더만 지운다', async () => {
  await command(launch());
  const [first] = sessions();
  const stale = record(first!);
  await stopRunnerSessions();
  const other = spawn('/bin/sleep', ['30'], { detached: true, stdio: 'ignore' });
  try {
    mkdirSync(first!, { recursive: true });
    writeRecord(first!, { ...stale, pid: other.pid! });
    expect(await stopRunnerSessions()).toEqual([]);
    expect(process.kill(other.pid!, 0)).toBe(true);
    expect(sessions()).toEqual([]);
  } finally {
    other.kill('SIGKILL');
  }
});

it('다른 명령이 러너를 띄우는 중이면 새로 띄우지 않고 알린다', async () => {
  const lock = gestaltPath('cache', 'device', 'ios-sessions', 'SIM-1.lock');
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, 'owner'), JSON.stringify({ token: 'x', pid: process.pid }));
  const outcome = await command(launch());
  expect(outcome.status).toBe('failed');
  expect(errorOf(outcome).message).toContain('다른 작업이 iOS 러너를 띄우는 중');
  expect(sessions()).toEqual([]);
  rmSync(lock, { recursive: true });
});

it('이어 쓰던 러너는 중단하거나 답이 없어도 남긴다', async () => {
  await command(launch());
  const [first] = sessions();
  const abort = new AbortController();
  const aborted = await command(launch(), { signal: abort.signal }, async () => {
    abort.abort();
    await new Promise(() => {});
  });
  expect(aborted).toMatchObject({ status: 'aborted', leftovers: [] });
  expect(sessions()).toEqual([first]);

  const { pid } = record(first!);
  process.kill(-pid, 'SIGSTOP');
  try {
    const busy = await command(launch(), { busyTimeoutMs: 500 });
    expect(busy).toMatchObject({ status: 'failed', error: { code: 'timeout' } });
    expect(errorOf(busy).message).toContain('device stop에 기기 id(SIM-1)를 지정해');
    expect(sessions()).toEqual([first]);
  } finally {
    process.kill(-pid, 'SIGCONT');
  }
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
  const abort = new AbortController();
  const running = command(launch('deaf'), { signal: abort.signal });
  await vi.waitFor(() => expect(processes().length).toBeGreaterThan(1), { timeout: 5_000 });
  abort.abort();
  expect(await running).toMatchObject({ status: 'aborted', leftovers: [] });
  expect(sessions()).toEqual([]);
  expect(processes()).toEqual([]);
});

it('띄운 러너를 쓰는 중에 중단해도 남기지 않는다', async () => {
  const abort = new AbortController();
  const outcome = await command(launch(), { signal: abort.signal }, async () => {
    abort.abort();
    await new Promise(() => {});
  });
  expect(outcome).toMatchObject({ status: 'aborted', leftovers: [] });
  expect(sessions()).toEqual([]);
  expect(processes()).toEqual([]);
});

it('제때 안 뜨면 이유를 알리고 신호를 무시하는 러너도 끈다', async () => {
  const outcome = await command(launch('deaf'), { startTimeoutMs: 5_000 });
  expect(outcome).toMatchObject({ status: 'failed', error: { code: 'timeout' }, leftovers: [] });
  const { message } = errorOf(outcome);
  expect(message).toContain('제때 안 떴어요');
  expect(message).toContain('기기가 잠겨 있다 GESTALT_TOKEN=(토큰)');
  expect(sessions()).toEqual([]);
  expect(processes()).toEqual([]);
});

it('러너가 못 뜨면 xcodebuild의 이유를 토큰 없이 알린다', async () => {
  const outcome = await command(launch('fail'));
  const { message } = errorOf(outcome);
  expect(message).toContain('러너를 못 깔았다 GESTALT_TOKEN=(토큰)');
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
