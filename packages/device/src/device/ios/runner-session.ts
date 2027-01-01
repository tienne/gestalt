import { spawn, spawnSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { errorMessage } from '#core/core/errors.js';
import { withFileLock } from '#core/core/file-lock.js';
import { gestaltPath } from '#core/core/home.js';
import { isPlainObject, writeJsonAtomic } from '#core/core/json-file.js';
import { log } from '#core/core/log.js';
import type { CleanupRegistrar } from '../cleanup.js';
import type { DeviceQuery } from '../driver.js';
import { findFreePort } from '../local-transport.js';
import { createSessionToken } from '../session-token.js';
import { ABORTED, DeviceError } from '../types.js';
import type { RunnerTarget } from './runner-build.js';
import { RunnerClient } from './runner-client.js';
import {
  RUNNER_ENV_PREFIX,
  RUNNER_PORT_VARIABLE,
  RUNNER_TOKEN_VARIABLE,
} from './runner-protocol.js';
import { originalError, xcodebuildError } from './signing-errors.js';
import type { Xcode } from './xcode.js';

/**
 * 러너는 띄우는 데 10초에서 1분 넘게 걸리고 CLI는 명령마다 프로세스가 끝난다.
 * 그래서 명령이 끝나도 러너를 끄지 않고 다음 명령이 이어 쓴다. 다른 프로세스가 찾을 수 있게
 * 포트와 토큰을 사용자만 읽는 폴더에 적어 둔다. 러너는 5분 동안 접속이 없으면 스스로 끝나고
 * 그때 아래 스크립트가 폴더를 지운다. 띄운 gestalt가 먼저 죽어도 마찬가지다.
 */
const SESSION_FILE = 'session.json';
/** 첫 확인에 답한 세션에 만든다 */
const READY_FILE = 'ready';
/** 첫 확인에 답하기 전에 끝난 세션에만 생긴다 */
const EXIT_FILE = 'exit';
const LOG_FILE = 'log';

/** 토큰은 xcodebuild의 결과 묶음에도 적힌다. 못 뜬 세션은 띄운 쪽이 로그를 읽도록 잠깐 남긴다 */
const KEEP_FAILED_LOG_SECONDS = 10;
const SUPERVISOR = [
  'dir=$1; shift',
  `"$@" >"$dir/${LOG_FILE}" 2>&1 </dev/null; code=$?`,
  `rm -rf "$dir/${SESSION_FILE}" "$dir/result.xcresult" "$dir/derived"`,
  `if [ ! -f "$dir/${READY_FILE}" ]; then echo $code >"$dir/${EXIT_FILE}"; sleep ${KEEP_FAILED_LOG_SECONDS}; fi`,
  'rm -rf "$dir"',
].join('\n');
const SUPERVISOR_NAME = 'gestalt-ios-runner';

/** 컴퓨터가 바쁘면 첫 기동이 80초를 넘기도 한다 */
const START_TIMEOUT_MS = 180_000;
/** 떠 있는 러너가 앞 요청을 처리하는 동안 기다리는 시간 */
const BUSY_TIMEOUT_MS = 45_000;
const POLL_MS = 300;
const CLOSE_WAIT_MS = 3_000;
const TERMINATE_WAIT_MS = 2_000;
const ABANDONED_AFTER_MS = 60_000;
const MAX_ATTEMPTS = 3;
const PS_MAX_BUFFER = 64 * 1024 * 1024;
const PRIVATE_DIR_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
/** 기기 안에서 빈 포트를 미리 알 수 없어 임시로 쓰라고 비워 둔 범위에서 고른다 */
const DEVICE_PORT_RANGE = [49_152, 65_536] as const;

export interface RunnerLaunch {
  xcode: Xcode;
  kind: RunnerTarget['kind'];
  deviceId: string;
  xctestrun: string;
}

interface SessionRecord {
  deviceId: string;
  kind: RunnerTarget['kind'];
  xctestrun: string;
  token: string;
  port: number;
  /** 스크립트의 pid이자 프로세스 그룹 */
  pid: number;
}

interface Session {
  dir: string;
  record: SessionRecord;
}

export interface RunnerConnectorOptions {
  cleanup: CleanupRegistrar;
  signal?: AbortSignal;
  startTimeoutMs?: number;
  busyTimeoutMs?: number;
}

function sessionsDir(): string {
  return gestaltPath('cache', 'device', 'ios-sessions');
}

function isSessionRecord(value: unknown): value is SessionRecord {
  return (
    isPlainObject(value) &&
    ['deviceId', 'xctestrun', 'token'].every((key) => typeof value[key] === 'string') &&
    ['simulator', 'real'].includes(String(value['kind'])) &&
    ['port', 'pid'].every((key) => Number.isInteger(value[key]) && Number(value[key]) > 1)
  );
}

function readSession(dir: string): Session | null {
  try {
    const record: unknown = JSON.parse(readFileSync(join(dir, SESSION_FILE), 'utf8'));
    return isSessionRecord(record) ? { dir, record } : null;
  } catch {
    // 막 끝난 세션이면 파일이 이미 없다
    return null;
  }
}

/**
 * 세션이 끝난 뒤 다른 프로그램이 같은 번호를 받았을 수 있어 명령줄에 이 세션의 폴더가 있는지까지 본다.
 * ps는 로케일에 따라 한글 경로를 다른 글자로 바꿔 적어서 영문과 숫자뿐인 폴더 이름만 맞춰 본다.
 */
function isRunning(session: Session): boolean {
  if (!signalGroup(session, 0)) return false;
  const { stdout } = spawnSync('ps', ['-ax', '-ww', '-o', 'pgid=,command='], {
    encoding: 'utf8',
    maxBuffer: PS_MAX_BUFFER,
  });
  const name = basename(session.dir);
  return (stdout ?? '')
    .split('\n')
    .some((line) => parseInt(line, 10) === session.record.pid && line.includes(name));
}

function sessionFolders(deviceId?: string): string[] {
  const root = sessionsDir();
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.endsWith('.lock'))
    .filter(({ name }) => deviceId === undefined || name.startsWith(`${folderKey(deviceId)}.`))
    .map(({ name }) => join(root, name));
}

function folderKey(deviceId: string): string {
  return encodeURIComponent(deviceId);
}

/** 떠 있는 세션을 찾고 죽은 세션이 남긴 폴더는 지운다 */
function runningSessions(deviceId?: string): Session[] {
  return sessionFolders(deviceId).flatMap((dir) => {
    const session = readSession(dir);
    if (session && isRunning(session)) return [session];
    const changedAt = statSync(dir, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    // 방금 실패한 세션의 폴더는 띄운 쪽이 로그를 읽는 중이다
    if (session || Date.now() - changedAt > ABANDONED_AFTER_MS) {
      rmSync(dir, { recursive: true, force: true });
    }
    return [];
  });
}

function startSession({ xcode, ...launch }: RunnerLaunch, port: number): Session {
  const dir = join(sessionsDir(), `${folderKey(launch.deviceId)}.${randomUUID()}`);
  mkdirSync(dir, { mode: PRIVATE_DIR_MODE });
  const token = createSessionToken();
  const xcodebuild = [
    ...[join(xcode.developerDir, 'usr', 'bin', 'xcodebuild'), 'test-without-building'],
    ...['-xctestrun', launch.xctestrun, '-destination', `id=${launch.deviceId}`],
    ...['-resultBundlePath', join(dir, 'result.xcresult')],
    ...['-derivedDataPath', join(dir, 'derived')],
  ];
  // 터미널에서 Ctrl-C를 눌러도 러너까지 끊기지 않게 프로세스 그룹을 따로 둔다
  const child = spawn('/bin/sh', ['-c', SUPERVISOR, SUPERVISOR_NAME, dir, ...xcodebuild], {
    detached: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      DEVELOPER_DIR: xcode.developerDir,
      [`${RUNNER_ENV_PREFIX}${RUNNER_TOKEN_VARIABLE}`]: token,
      [`${RUNNER_ENV_PREFIX}${RUNNER_PORT_VARIABLE}`]: String(port),
    },
  });
  child.on('error', (e) => log(`iOS 러너를 띄우지 못했어요 (${errorMessage(e)})`));
  child.unref();
  if (child.pid === undefined) {
    rmSync(dir, { recursive: true, force: true });
    throw new DeviceError('failed', 'iOS 러너를 띄우지 못했어요');
  }
  const record: SessionRecord = { ...launch, token, port, pid: child.pid };
  writeJsonAtomic(join(dir, SESSION_FILE), record, { mode: PRIVATE_FILE_MODE });
  return { dir, record };
}

function clientOf({ record: { kind, deviceId, port, token } }: Session): RunnerClient {
  const endpoint = kind === 'real' ? { udid: deviceId, port } : { host: '127.0.0.1', port };
  return new RunnerClient(endpoint, token);
}

/** 스크립트만 먼저 끝나고 xcodebuild가 남을 수 있어 그룹 전체로 본다. 보낸 신호를 받을 프로세스가 없으면 false */
function signalGroup({ record }: Session, signal: NodeJS.Signals | 0): boolean {
  try {
    return process.kill(-record.pid, signal);
  } catch {
    return false;
  }
}

async function waitUntilGone(session: Session, timeoutMs: number): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (signalGroup(session, 0)) {
    if (Date.now() > until) return false;
    await sleep(POLL_MS / 3);
  }
  return true;
}

async function endProcesses(session: Session): Promise<void> {
  if (existsSync(join(session.dir, READY_FILE))) {
    try {
      await clientOf(session).requestClose();
      if (await waitUntilGone(session, CLOSE_WAIT_MS)) return;
    } catch (e) {
      log(`iOS 러너가 스스로 끝내지 못해 강제로 꺼요 (${errorMessage(e)})`);
    }
  }
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    signalGroup(session, signal);
    if (await waitUntilGone(session, TERMINATE_WAIT_MS)) return;
  }
  throw new DeviceError('failed', `iOS 러너가 안 꺼져요 (pid ${session.record.pid})`);
}

/** 러너에 끝내라고 하고 안 끝나면 강제로 끈다. 정리 하나에 주는 10초 안에 끝나야 한다 */
async function endSession(session: Session): Promise<void> {
  if (isRunning(session)) await endProcesses(session);
  rmSync(session.dir, { recursive: true, force: true });
}

/** 떠 있는 러너를 끄고 끈 기기를 돌려준다. 조건이 없으면 gestalt가 띄운 것을 모두 끈다 */
export async function stopRunnerSessions({ deviceId, kind }: DeviceQuery = {}): Promise<string[]> {
  const sessions = runningSessions(deviceId).filter(
    ({ record }) => kind === undefined || record.kind === kind,
  );
  await Promise.all(sessions.map(endSession));
  return sessions.map(({ record }) => record.deviceId);
}

function readLog({ dir, record }: Session): string {
  const path = join(dir, LOG_FILE);
  const output = existsSync(path) ? readFileSync(path, 'utf8') : '';
  return output.replaceAll(record.token, '(토큰)');
}

function startHint({ record }: Session): string {
  return record.kind === 'real'
    ? '. 기기의 잠금을 풀고 설정의 개발자 메뉴에서 UI 자동화를 켜 주세요. 무료 계정으로 서명했으면 설정의 VPN 및 기기 관리에서 개발자 앱을 신뢰해 주세요'
    : '';
}

function startFailure(session: Session): DeviceError {
  return xcodebuildError(readLog(session), `iOS 러너를 띄우지 못했어요${startHint(session)}`);
}

/** xcodebuild가 안 끝나고 멈춰 있을 때도 이유는 로그에 있다 */
function startTimeout(session: Session, { message }: DeviceError): DeviceError {
  const detail = originalError(readLog(session));
  return new DeviceError('timeout', `${message}${startHint(session)}${detail && `\n${detail}`}`);
}

/** 러너를 찾거나 띄워서 요청할 준비가 된 연결을 돌려준다 */
export class RunnerConnector {
  constructor(private readonly options: RunnerConnectorOptions) {}

  connect(launch: RunnerLaunch): Promise<RunnerClient> {
    const { cleanup, signal } = this.options;
    const label = `${launch.deviceId}의 iOS 러너`;
    return cleanup.open(label, async () => {
      const { session, started } = await this.open(launch);
      if (started) {
        // 중단하지 않은 작업의 러너는 다음 명령이 이어 쓰게 남긴다
        cleanup.track(label, async () => {
          if (signal?.aborted) await endSession(session);
        });
      }
      return clientOf(session);
    });
  }

  private async open(launch: RunnerLaunch): Promise<{ session: Session; started: boolean }> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const reserved = await this.reserve(launch);
      const { session, started } = reserved;
      if (session.record.xctestrun !== launch.xctestrun) {
        log('러너를 새로 빌드해서 떠 있던 iOS 러너를 다시 띄워요');
        await endSession(session);
        continue;
      }
      if (started) log('iOS 러너를 띄우는 중이에요. 처음에는 1분 넘게 걸리기도 해요');
      try {
        if (await this.waitUntilReady(session)) return reserved;
      } catch (e) {
        if (!started) throw e;
        const timedOut = e instanceof DeviceError && e.code === 'timeout';
        const failure = timedOut ? startTimeout(session, e) : e;
        await endSession(session);
        throw failure;
      }
      if (started) {
        const failure = startFailure(session);
        rmSync(session.dir, { recursive: true, force: true });
        throw failure;
      }
      // 다른 명령이 띄우던 러너가 끝났다. 이번에는 직접 띄운다
    }
    throw new DeviceError('failed', 'iOS 러너가 자꾸 끝나서 연결하지 못했어요');
  }

  /** 명령 여럿이 한꺼번에 불러도 기기마다 하나만 띄운다 */
  private async reserve(launch: RunnerLaunch): Promise<{ session: Session; started: boolean }> {
    const port = launch.kind === 'real' ? randomInt(...DEVICE_PORT_RANGE) : await findFreePort();
    mkdirSync(sessionsDir(), { recursive: true, mode: PRIVATE_DIR_MODE });
    return withFileLock(
      join(sessionsDir(), `${folderKey(launch.deviceId)}.lock`),
      () => {
        const [running] = runningSessions(launch.deviceId);
        if (running) return { session: running, started: false };
        return { session: startSession(launch, port), started: true };
      },
      { busyMessage: '다른 작업이 iOS 러너를 띄우는 중이에요. 잠시 뒤에 다시 해 주세요' },
    );
  }

  /** 러너가 답하면 true, 답하기 전에 세션이 끝나면 false */
  private async waitUntilReady(session: Session): Promise<boolean> {
    const {
      signal,
      startTimeoutMs = START_TIMEOUT_MS,
      busyTimeoutMs = BUSY_TIMEOUT_MS,
    } = this.options;
    const readyFile = join(session.dir, READY_FILE);
    const wasReady = existsSync(readyFile);
    const until = Date.now() + (wasReady ? busyTimeoutMs : startTimeoutMs);
    const client = clientOf(session);
    for (;;) {
      if (signal?.aborted) throw new DeviceError(ABORTED.code, ABORTED.message);
      if (!existsSync(join(session.dir, SESSION_FILE)) || !signalGroup(session, 0)) {
        return false;
      }
      let reason: string;
      try {
        await client.hello();
        if (!wasReady) await writeFile(readyFile, '', { mode: PRIVATE_FILE_MODE });
        return true;
      } catch (e) {
        reason = errorMessage(e);
      }
      if (Date.now() > until) {
        throw new DeviceError(
          'timeout',
          wasReady
            ? `떠 있는 iOS 러너가 답하지 않아요 (${reason}). device stop에 기기 id(${session.record.deviceId})를 지정해 끄고 다시 해 주세요`
            : `iOS 러너가 제때 안 떴어요 (${reason})`,
        );
      }
      await sleep(POLL_MS);
    }
  }
}
