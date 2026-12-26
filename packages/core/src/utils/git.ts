import {
  execFile,
  execFileSync,
  spawnSync,
  type SpawnSyncReturns,
  type StdioOptions,
} from 'node:child_process';
import { promisify } from 'node:util';
import { errorMessage } from '../core/errors.js';

/**
 * git 출력 상한 기본값. 기본 1MB를 넘으면 ENOBUFS로 출력이 잘린 채 예외가 나는데,
 * 그걸 잡아 넘기는 호출부에서는 부분 수집이 성공으로 바뀐다
 */
export const GIT_MAX_BUFFER = 64 * 1024 * 1024;

/**
 * 읽기 명령에 붙이는 설정. fsmonitor 훅을 띄우지 않고 한글 경로를 따옴표와 8진수로 이스케이프하지 않는다.
 * 레포 config의 fsmonitor는 명령을 실행하는 자리라 남의 레포를 읽을 때 끈다
 */
export const GIT_READ_CONFIG: Readonly<Record<string, string>> = {
  'core.fsmonitor': '',
  'core.quotepath': 'false',
};

/**
 * 네트워크를 쓰면 안 되는 읽기에 더하는 환경 변수. 부분 클론은 빠진 객체를 읽을 때 원격에서 받아 온다.
 * 오래된 git은 GIT_NO_LAZY_FETCH를 몰라서 전송 프로토콜도 함께 막는다
 */
export const GIT_OFFLINE_ENV = { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' } as const;

/** 테스트가 git 대신 끼우는 실행 함수 꼴. cwd에서 git args를 돌려 stdout을 돌려준다 */
export type ExecGit = (cwd: string, args: string[]) => string;

export interface RunGitOptions {
  /**
   * 하위 명령 앞에 `-c 키=값`으로 붙일 설정. 넣은 순서대로 붙는다.
   * 예: `{ 'core.fsmonitor': '', 'core.quotepath': 'false' }`
   */
  config?: Readonly<Record<string, string>>;
  /** 기본은 GIT_MAX_BUFFER */
  maxBuffer?: number;
  /**
   * 기본은 'pipe'다. 실패한 에러의 stderr에 git이 쓴 글이 실리고 부모 stderr로는 안 나간다.
   * stdout이나 stderr를 'ignore'나 'inherit'로 주면 그 출력은 빈 문자열(buffer면 빈 Buffer)로 돌아온다
   */
  stdio?: StdioOptions;
  input?: string | Buffer;
  timeout?: number;
  env?: NodeJS.ProcessEnv;
}

export interface GitDeadline {
  /**
   * 이 시각(epoch ms)까지 안 끝나면 SIGKILL로 끊고 ETIMEDOUT 에러로 실패한다. 이미 지났으면 git을 안 띄운다.
   * 끊긴 git이 잠금 파일을 남길 수 있어서 읽기 명령에만 쓴다
   */
  deadline?: number;
}

export interface RunGitBufferOptions extends RunGitOptions {
  /** 바이너리 출력(git show로 읽는 파일, git archive)은 문자열로 풀지 않고 받는다 */
  encoding: 'buffer';
}

export interface SpawnGitResult<T extends string | Buffer = string> {
  /** 시그널로 끝났거나 띄우지 못했으면 null */
  status: number | null;
  /** 받지 않는 stdio였거나 git을 띄우지 못했으면 비어 있다 */
  stdout: T;
  /** 받지 않는 stdio였거나 git을 띄우지 못했으면 비어 있다 */
  stderr: T;
  /** git을 띄우지 못했거나 시간이 넘었을 때만 있다 */
  error?: Error;
}

function gitArgs(args: readonly string[], config: RunGitOptions['config']): string[] {
  const prefix: string[] = [];
  for (const [key, value] of Object.entries(config ?? {})) prefix.push('-c', `${key}=${value}`);
  return [...prefix, ...args];
}

/** 시간이 넘어 끊긴 git의 에러인지 */
export function isGitTimeout(e: unknown): boolean {
  return (e as { code?: unknown } | null)?.code === 'ETIMEDOUT';
}

function assertTimeLeft({ deadline }: GitDeadline): void {
  if (deadline === undefined || Date.now() < deadline) return;
  throw Object.assign(new Error('git을 부를 시간이 안 남았어요'), { code: 'ETIMEDOUT' });
}

// timeout이 0이면 Node는 상한이 없는 것으로 본다
function timeLimit({ timeout, deadline }: RunGitOptions & GitDeadline) {
  if (deadline === undefined) return timeout === undefined ? {} : { timeout };
  const left = Math.max(1, deadline - Date.now());
  return { timeout: Math.min(timeout || left, left), killSignal: 'SIGKILL' as const };
}

function execOptions(cwd: string | undefined, opts: RunGitOptions & GitDeadline) {
  return {
    ...(cwd === undefined ? {} : { cwd }),
    maxBuffer: opts.maxBuffer ?? GIT_MAX_BUFFER,
    stdio: opts.stdio ?? 'pipe',
    ...(opts.input === undefined ? {} : { input: opts.input }),
    ...timeLimit(opts),
    ...(opts.env === undefined ? {} : { env: opts.env }),
  };
}

function isBufferOptions(opts: RunGitOptions | RunGitBufferOptions): opts is RunGitBufferOptions {
  return 'encoding' in opts && opts.encoding === 'buffer';
}

/**
 * git을 돌려 stdout을 돌려준다. 0이 아닌 코드로 끝나면 던진다.
 * 셸을 거치지 않아 셸 주입은 없지만 git은 `-`로 시작하는 인자를 옵션으로 읽는다. 바깥에서 온 값은 부르는 쪽이 거른다
 *
 * @param cwd git을 돌릴 자리. undefined면 이 프로세스의 작업 디렉토리다(`-C`를 args에 직접 넣는 호출부)
 */
export function runGit(
  cwd: string | undefined,
  args: readonly string[],
  opts: RunGitBufferOptions,
): Buffer;
export function runGit(
  cwd: string | undefined,
  args: readonly string[],
  opts?: RunGitOptions & GitDeadline,
): string;
export function runGit(
  cwd: string | undefined,
  args: readonly string[],
  opts: (RunGitOptions & GitDeadline) | RunGitBufferOptions = {},
): string | Buffer {
  const full = gitArgs(args, opts.config);
  // stdout을 받지 않는 stdio면 Node가 null을 준다. 타입은 이걸 안 드러내서 여기서 빈 값으로 맞춘다
  if (isBufferOptions(opts)) {
    return execFileSync('git', full, execOptions(cwd, opts)) ?? Buffer.alloc(0);
  }
  assertTimeLeft(opts);
  return execFileSync('git', full, { ...execOptions(cwd, opts), encoding: 'utf-8' }) ?? '';
}

/** runGit과 같지만 실패하면 던지지 않고 null을 돌려준다 */
export function tryGit(
  cwd: string | undefined,
  args: readonly string[],
  opts: RunGitOptions & GitDeadline = {},
): string | null {
  try {
    return runGit(cwd, args, opts);
  } catch {
    // 레포가 아니거나 ref가 없는 경우를 부르는 쪽이 null 하나로 받는다
    return null;
  }
}

/** 종료 코드를 보고 갈라야 하는 호출부용. 0이 아닌 코드로 끝나도 던지지 않는다 */
export function spawnGit(
  cwd: string | undefined,
  args: readonly string[],
  opts: RunGitBufferOptions,
): SpawnGitResult<Buffer>;
export function spawnGit(
  cwd: string | undefined,
  args: readonly string[],
  opts?: RunGitOptions,
): SpawnGitResult;
export function spawnGit(
  cwd: string | undefined,
  args: readonly string[],
  opts: RunGitOptions | RunGitBufferOptions = {},
): SpawnGitResult<string> | SpawnGitResult<Buffer> {
  const full = gitArgs(args, opts.config);
  if (isBufferOptions(opts)) {
    return spawnResult(spawnSync('git', full, execOptions(cwd, opts)), Buffer.alloc(0));
  }
  return spawnResult(spawnSync('git', full, { ...execOptions(cwd, opts), encoding: 'utf-8' }), '');
}

// 받지 않는 stdio면 null, 띄우지 못했으면 undefined가 온다. Node 타입은 둘 다 안 드러낸다
function spawnResult<T extends string | Buffer>(
  r: SpawnSyncReturns<T>,
  empty: T,
): SpawnGitResult<T> {
  return {
    status: r.status,
    stdout: r.stdout ?? empty,
    stderr: r.stderr ?? empty,
    ...(r.error ? { error: r.error } : {}),
  };
}

export interface RunGitAsyncOptions extends Pick<RunGitOptions, 'config' | 'maxBuffer' | 'env'> {
  /** 중단하면 돌던 git을 바로 죽이고 AbortError로 던진다 */
  signal?: AbortSignal;
}

const execFileAsync = promisify(execFile);

/** runGit의 비동기판. 기다리는 동안 이벤트 루프를 막지 않고 중간에 멈출 수 있다 */
export async function runGitAsync(
  cwd: string,
  args: readonly string[],
  opts: RunGitAsyncOptions = {},
): Promise<string> {
  const { stdout } = await execFileAsync('git', gitArgs(args, opts.config), {
    cwd,
    encoding: 'utf-8',
    maxBuffer: opts.maxBuffer ?? GIT_MAX_BUFFER,
    killSignal: 'SIGKILL',
    ...(opts.env === undefined ? {} : { env: opts.env }),
    ...(opts.signal === undefined ? {} : { signal: opts.signal }),
  });
  return stdout;
}

/** 실패한 git의 stderr 전체. 비어 있으면 에러 메시지다 */
export function gitErrorText(e: unknown): string {
  if (typeof e === 'object' && e !== null) {
    const stderr = (e as { stderr?: unknown }).stderr;
    if (stderr !== undefined && stderr !== null && String(stderr).trim() !== '') {
      return String(stderr).trim();
    }
  }
  return errorMessage(e);
}

/**
 * 실패한 git의 원인 한 줄. git은 원인을 `fatal:`이나 `error:` 줄에 쓰고 그 뒤에 안내 문단을 붙여서
 * 마지막 줄만 보면 원인이 빠진다. 그런 줄이 없으면 마지막 줄이다
 */
export function gitErrorLine(e: unknown): string {
  const lines = gitErrorText(e).split('\n');
  return lines.find((l) => /^(fatal|error):/.test(l)) ?? lines.at(-1)!;
}
