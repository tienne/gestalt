import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { format } from 'node:util';

export interface CliResult {
  /** 종료 코드. 하위 프로세스가 시그널로 끝났으면 -1이다 */
  status: number;
  stdout: string;
  stderr: string;
}

export interface CliOptions {
  /** 명령을 돌릴 작업 디렉토리. 생략하면 지금 디렉토리 */
  cwd?: string;
  /** 덮어쓸 환경변수. 값이 undefined면 그 키를 지운다 */
  env?: Record<string, string | undefined>;
}

export interface CliProcessOptions extends CliOptions {
  /** 이 시간이 지나면 하위 프로세스를 죽이고 reject한다. 기본 60초 */
  timeoutMs?: number;
}

/** 레포의 CLI 진입점. 하위 프로세스 헬퍼가 띄운다 */
export const CLI_BIN = fileURLToPath(new URL('../../bin/gestalt.ts', import.meta.url));

// `--import tsx`는 하위 프로세스의 cwd에서 패키지를 찾는다. 픽스처 레포처럼
// node_modules가 없는 곳에서 띄워도 풀리게 레포의 tsx 로더를 절대 URL로 넘긴다
const TSX_LOADER = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

class CliExit extends Error {
  constructor(readonly code: number) {
    super(`process.exit(${code})`);
  }
}

type Writer = typeof process.stdout.write;
type ConsoleMethod = 'log' | 'info' | 'debug' | 'warn' | 'error';
const CONSOLE_TO_STDOUT: ReadonlySet<ConsoleMethod> = new Set(['log', 'info', 'debug']);

function chunkToString(chunk: unknown, encoding: unknown): string {
  if (typeof chunk === 'string') return chunk;
  if (chunk instanceof Uint8Array) {
    return Buffer.from(chunk).toString(
      typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf-8',
    );
  }
  return String(chunk);
}

/**
 * `gestalt <args>`를 테스트 워커 프로세스 안에서 돌리고 종료 코드와 출력을 돌려준다.
 *
 * 하위 프로세스를 띄우면 호출마다 tsx가 소스를 다시 변환해서 몇 초씩 든다. 여기서는
 * `createCli()`를 바로 부르고 `process.exit`과 stdout, stderr, console을 가로챈다.
 * `process.exit`은 첫 호출의 코드를 기록하고 예외를 던져 남은 동작을 끊는다. 진짜
 * 프로세스라면 거기서 끝났을 것이므로 그 뒤에 찍힌 출력은 버린다.
 *
 * 전역(`process.exit`, cwd, env, 출력)을 잠깐 바꾸므로 `it.concurrent`처럼 같은
 * 파일 안에서 겹쳐 부르면 안 된다. `process.chdir`을 쓰므로 vitest의 forks 풀에서만 돈다.
 *
 * 인자 파싱이나 종료 코드, stdout 형식처럼 프로세스 경계를 봐야 하는 케이스는
 * {@link runCliProcess}로 남긴다.
 */
export async function runCli(args: string[], options: CliOptions = {}): Promise<CliResult> {
  const { createCli } = await import('../../src/cli/index.js');

  let stdout = '';
  let stderr = '';
  let exitCode: number | undefined;

  const prevCwd = process.cwd();
  const prevEnv = new Map<string, string | undefined>();
  const prevExit = process.exit;
  const prevExitCode = process.exitCode;
  const prevStdoutWrite = process.stdout.write;
  const prevStderrWrite = process.stderr.write;
  const prevConsole = new Map<ConsoleMethod, (...a: unknown[]) => void>();

  const capture = (target: 'stdout' | 'stderr'): Writer =>
    ((chunk: unknown, encoding?: unknown, callback?: unknown) => {
      if (exitCode === undefined) {
        const text = chunkToString(chunk, encoding);
        if (target === 'stdout') stdout += text;
        else stderr += text;
      }
      const cb = typeof encoding === 'function' ? encoding : callback;
      if (typeof cb === 'function') (cb as () => void)();
      return true;
    }) as Writer;

  try {
    for (const [key, value] of Object.entries(options.env ?? {})) {
      prevEnv.set(key, process.env[key]);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (options.cwd) process.chdir(options.cwd);

    process.exitCode = undefined;
    process.exit = ((code?: number | string | null) => {
      if (exitCode === undefined) {
        exitCode = Number(code ?? process.exitCode ?? 0);
      }
      throw new CliExit(exitCode);
    }) as typeof process.exit;
    process.stdout.write = capture('stdout');
    process.stderr.write = capture('stderr');
    for (const method of ['log', 'info', 'debug', 'warn', 'error'] as const) {
      prevConsole.set(method, console[method]);
      console[method] = (...a: unknown[]) => {
        if (exitCode !== undefined) return;
        const line = `${format(...a)}\n`;
        if (CONSOLE_TO_STDOUT.has(method)) stdout += line;
        else stderr += line;
      };
    }

    try {
      await createCli().parseAsync(['node', 'gestalt', ...args]);
    } catch (error) {
      // 진짜 프로세스에선 처리 안 된 rejection이 스택을 stderr에 찍고 1로 끝난다
      if (exitCode === undefined) {
        stderr += `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`;
        exitCode = 1;
      }
    }

    return { status: exitCode ?? Number(process.exitCode ?? 0), stdout, stderr };
  } finally {
    for (const [method, fn] of prevConsole) console[method] = fn;
    process.stdout.write = prevStdoutWrite;
    process.stderr.write = prevStderrWrite;
    process.exit = prevExit;
    process.exitCode = prevExitCode;
    if (process.cwd() !== prevCwd) process.chdir(prevCwd);
    for (const [key, value] of prevEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

/**
 * `node --import tsx bin/gestalt.ts <args>`를 하위 프로세스로 띄운다.
 *
 * `npx`를 거치지 않아서 패키지 해석 비용이 빠진다. stdin은 비워 둔다. 인자 파싱과
 * 종료 코드, stdout 형식처럼 진짜 프로세스 경계를 봐야 하는 케이스에만 쓴다.
 * 나머지는 {@link runCli}가 훨씬 빠르다.
 */
export function runCliProcess(args: string[], options: CliProcessOptions = {}): Promise<CliResult> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  const timeoutMs = options.timeoutMs ?? 60_000;

  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, ['--import', TSX_LOADER, CLI_BIN, ...args], {
      cwd: options.cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`gestalt ${args.join(' ')}가 ${timeoutMs}ms 안에 안 끝났어요\n${stderr}`));
    }, timeoutMs);
    child.stdout.setEncoding('utf-8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf-8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (status) => {
      clearTimeout(timer);
      resolvePromise({ status: status ?? -1, stdout, stderr });
    });
  });
}
