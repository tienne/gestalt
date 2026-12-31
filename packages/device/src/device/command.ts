import { spawn } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { basename } from 'node:path';
import { errorMessage } from '#core/core/errors.js';
import { DeviceError } from './types.js';

export const COMMAND_TIMEOUT_MS = 20_000;

export interface CommandResult {
  stdout: Buffer;
  stderr: string;
  code: number;
}

export interface CommandOptions {
  timeoutMs?: number;
  /** 명령줄에 남기면 안 되는 값을 넘길 때 쓴다 */
  stdin?: string;
  cwd?: string;
  /** 이 명령에만 더하는 환경변수. 나머지는 지금 프로세스의 값을 물려받는다 */
  env?: Record<string, string>;
}

/**
 * 0이 아닌 값으로 끝나도 던지지 않는다. 실행을 못 하면 tool_missing,
 * 제때 안 끝나면 timeout으로 DeviceError를 던진다.
 */
export type CommandRunner = (
  file: string,
  args: readonly string[],
  options?: CommandOptions,
) => Promise<CommandResult>;

export const runCommand: CommandRunner = (
  file,
  args,
  { timeoutMs = COMMAND_TIMEOUT_MS, stdin, cwd, env } = {},
) =>
  new Promise((resolve, reject) => {
    const name = basename(file);
    const child = spawn(file, args, {
      cwd,
      env: { ...process.env, ...env },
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
      reject(new DeviceError('tool_missing', `${name} 실행을 못 했어요 (${errorMessage(e)})`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new DeviceError('timeout', `${name} 명령이 ${timeoutMs}ms 안에 안 끝났어요`));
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

/** 세션이 끝날 때까지 띄워 두는 명령 */
export interface RunningCommand {
  /** 출력에 이 글자가 나올 때까지 기다린다. 그 전에 끝나거나 시간이 지나면 DeviceError를 던진다 */
  waitForOutput(marker: string, timeoutMs: number): Promise<void>;
  stop(): Promise<void>;
}

export type CommandStarter = (
  file: string,
  args: readonly string[],
  options?: Pick<CommandOptions, 'stdin' | 'cwd' | 'env'>,
) => RunningCommand;

export const startCommand: CommandStarter = (file, args, { stdin, cwd, env } = {}) => {
  const name = basename(file);
  const child = spawn(file, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
  let output = '';
  let waiting = true;
  let ended: string | null = null;
  const listeners = new Set<() => void>();
  const notify = (): void => listeners.forEach((listener) => listener());
  const collect = (chunk: string): void => {
    // 기다리는 쪽이 없으면 파이프만 비우고 쌓아 두지 않는다
    if (!waiting) return;
    output += chunk;
    notify();
  };
  child.stdout!.setEncoding('utf8').on('data', collect);
  child.stderr!.setEncoding('utf8').on('data', collect);
  child.stdin?.on('error', () => {});
  child.stdin?.end(stdin);

  const closed = new Promise<void>((resolve) => {
    const end = (reason: string): void => {
      ended ??= reason;
      notify();
      resolve();
    };
    child.on('error', (e) => end(errorMessage(e)));
    child.on('close', (code) => end(`종료값 ${code ?? '없음'}`));
  });

  return {
    waitForOutput(marker, timeoutMs) {
      return new Promise((resolve, reject) => {
        const finish = (error?: DeviceError): void => {
          clearTimeout(timer);
          listeners.delete(check);
          waiting = false;
          if (error) reject(error);
          else resolve();
        };
        const check = (): void => {
          if (output.includes(marker)) finish();
          else if (ended !== null) {
            const detail = output.trim() || ended;
            finish(new DeviceError('failed', `${name} 명령이 바로 끝났어요 (${detail})`));
          }
        };
        const timer = setTimeout(
          () => finish(new DeviceError('timeout', `${name} 명령이 ${timeoutMs}ms 안에 안 떴어요`)),
          timeoutMs,
        );
        listeners.add(check);
        check();
      });
    },
    async stop() {
      if (ended === null) child.kill();
      await closed;
    },
  };
};

export function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
