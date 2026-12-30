import { spawn } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { errorMessage } from '#core/core/errors.js';
import type { SendResult } from '../driver.js';
import { DeviceError, type FailCode, type FailReason } from '../types.js';

const DEFAULT_TIMEOUT_MS = 20_000;
const ADB_FILE = process.platform === 'win32' ? 'adb.exe' : 'adb';

export interface AdbResult {
  stdout: Buffer;
  stderr: string;
  code: number;
}

export interface AdbRunOptions {
  timeoutMs?: number;
  /** 명령줄에 남기면 안 되는 값을 넘길 때 쓴다 */
  stdin?: string;
}

export interface AdbRunner {
  /**
   * 명령이 0이 아닌 값으로 끝나도 던지지 않는다. adb가 없으면 tool_missing,
   * 제때 안 끝나면 timeout으로 DeviceError를 던진다.
   */
  run(args: readonly string[], options?: AdbRunOptions): Promise<AdbResult>;
}

/** Android SDK가 있을 만한 자리. 환경변수로 정한 곳이 먼저다 */
export function sdkRootCandidates(env: NodeJS.ProcessEnv = process.env): string[] {
  const home = homedir();
  return [
    env['ANDROID_HOME'],
    env['ANDROID_SDK_ROOT'],
    join(home, 'Library', 'Android', 'sdk'),
    join(home, 'Android', 'Sdk'),
    env['LOCALAPPDATA'] && join(env['LOCALAPPDATA'], 'Android', 'Sdk'),
  ].filter((path): path is string => Boolean(path));
}

export function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function findAdb(env: NodeJS.ProcessEnv = process.env): string | null {
  const candidates = [
    ...sdkRootCandidates(env).map((root) => join(root, 'platform-tools', ADB_FILE)),
    ...(env['PATH'] ?? '')
      .split(delimiter)
      .filter(Boolean)
      .map((dir) => join(dir, ADB_FILE)),
  ];
  return candidates.find(isExecutableFile) ?? null;
}

export function createAdbRunner(locate: () => string | null = findAdb): AdbRunner {
  return {
    run(args, options = {}) {
      const adb = locate();
      if (adb === null) {
        return Promise.reject(
          new DeviceError(
            'tool_missing',
            'adb를 못 찾았어요. Android SDK의 platform-tools를 깔고 ANDROID_HOME이나 PATH를 맞춰 주세요',
          ),
        );
      }
      return runProcess(adb, args, options);
    },
  };
}

function runProcess(
  file: string,
  args: readonly string[],
  { timeoutMs = DEFAULT_TIMEOUT_MS, stdin }: AdbRunOptions,
): Promise<AdbResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout!.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr!.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new DeviceError('tool_missing', `adb를 실행하지 못했어요 (${errorMessage(e)})`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new DeviceError('timeout', `adb가 ${timeoutMs}ms 안에 안 끝났어요`));
        return;
      }
      resolve({
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr).toString('utf8'),
        code: code ?? -1,
      });
    });
    // 명령이 입력을 다 읽기 전에 끝나면 EPIPE가 난다. 결과는 종료값으로 판단한다
    child.stdin?.on('error', () => {});
    child.stdin?.end(stdin);
  });
}

/** 기기 셸이 글자를 해석하지 않게 묶는다. adb shell은 인자를 이어 붙여 셸에 넘긴다 */
export function quoteForShell(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

export function shellCommand(argv: readonly string[]): string {
  return argv.map(quoteForShell).join(' ');
}

/** 기기에 닿기 전에 adb가 거절한 경우. 이때는 아무것도 안 보냈다고 말할 수 있다 */
const NOT_REACHED: { pattern: RegExp; code: FailCode; message: string }[] = [
  {
    pattern: /device '.*' not found|no devices\/emulators found/,
    code: 'device_not_found',
    message: '기기를 못 찾았어요. 연결을 확인해 주세요',
  },
  {
    pattern: /device unauthorized/,
    code: 'device_unavailable',
    message: '기기 화면에서 USB 디버깅을 허용해 주세요',
  },
  {
    pattern: /device offline|device still (?:connecting|authorizing)/,
    code: 'device_unavailable',
    message: '기기가 응답하지 않아요. 케이블을 다시 꽂거나 기기를 다시 켜 주세요',
  },
  {
    pattern: /cannot connect to daemon|failed to start daemon/,
    code: 'connection_failed',
    message: 'adb 서버에 연결하지 못했어요',
  },
];

function notReached(result: AdbResult): FailReason | null {
  if (result.code === 0) return null;
  const hit = NOT_REACHED.find(({ pattern }) => pattern.test(result.stderr));
  return hit ? { code: hit.code, message: hit.message } : null;
}

function outputOf(result: AdbResult): string {
  return `${result.stdout.toString('utf8')}\n${result.stderr}`.trim();
}

/** 자세한 출력은 길고 스택까지 붙어 있어 이유가 적힌 줄만 남긴다 */
function shortReason(output: string): string {
  const lines = output.split('\n').map((line) => line.trim());
  return (lines.find((line) => /exception|error/i.test(line)) ?? lines[0] ?? '').slice(0, 200);
}

/** 읽기 명령이 실패했으면 던지고 아니면 출력을 돌려준다 */
export function readOutput(result: AdbResult, doing: string): string {
  const unreachable = notReached(result);
  if (unreachable) throw new DeviceError(unreachable.code, unreachable.message);
  if (result.code !== 0) {
    throw new DeviceError('failed', `${doing} 실패했어요 (${shortReason(outputOf(result))})`);
  }
  return result.stdout.toString('utf8');
}

/** 조작 명령의 결과를 옮긴다. 거절했다고 확실히 말할 수 없으면 unknown이다 */
export function sendResultOf(result: AdbResult): SendResult {
  const unreachable = notReached(result);
  if (unreachable) return { status: 'not_sent', failReason: unreachable };

  const output = outputOf(result);
  // 일부 제조사는 권한이 없어도 0으로 끝낸다
  if (/SecurityException|INJECT_EVENTS/.test(output)) {
    return {
      status: 'not_sent',
      failReason: {
        code: 'permission_denied',
        message:
          '기기가 입력을 막았어요. 개발자 옵션에서 "USB 디버깅(보안 설정)"처럼 입력을 허용하는 항목을 켜 주세요',
      },
    };
  }
  if (result.code === 0) return { status: 'done' };
  return {
    status: 'unknown',
    failReason: {
      code: 'failed',
      message: `기기가 받았는지 알 수 없어요 (${shortReason(output) || `종료값 ${result.code}`})`,
    },
  };
}

/** 조작을 보내다 던져진 에러를 결과로 바꾼다. 시간이 지난 것은 기기가 받았을 수 있다 */
export function sendFailureOf(error: unknown): SendResult {
  if (!(error instanceof DeviceError)) throw error;
  return {
    status: error.code === 'timeout' ? 'unknown' : 'not_sent',
    failReason: error.failReason,
  };
}

export interface AdbDeviceLine {
  serial: string;
  state: string;
  model: string | null;
}

export function parseDeviceList(output: string): AdbDeviceLine[] {
  return output.split('\n').flatMap((line) => {
    // 권한이 없으면 상태 자리에 "no permissions (...)"처럼 공백이 든 문장이 온다
    const match = /^(\S+)\s+(no permissions|\S+)(.*)$/.exec(line.trim());
    if (!match || line.startsWith('*') || line.startsWith('List of devices')) return [];
    const model = /\bmodel:(\S+)/.exec(match[3]!)?.[1] ?? null;
    return [{ serial: match[1]!, state: match[2]!, model }];
  });
}
