import { spawnSync } from 'node:child_process';
import { accessSync, constants, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import type { ToolchainContext, ToolchainRunOptions, ToolchainRunResult } from './extractor.js';
import { spawnGit } from '#core/utils/git.js';
import type { RepoSource } from './repo-source.js';

/**
 * 툴체인 추출기가 외부 명령을 찾고 돌리는 자리. 테스트는 이걸 바꿔 끼워서 툴체인이 없는
 * 환경과 있는 환경을 둘 다 흉내 낸다
 */
export interface ToolchainEnv {
  /** 명령을 찾을 수 있는지. `/`가 들어간 이름은 cwd 기준 파일로 본다 */
  available(command: string, cwd?: string): boolean;
  run(command: string, args: readonly string[], opts: ToolchainRunOptions): ToolchainRunResult;
}

/** 툴체인 하나가 끝날 때까지 기다리는 기본 시간. projections와 같게 5분이다 */
export const DEFAULT_TOOLCHAIN_TIMEOUT_MS = 5 * 60 * 1000;
const TOOL_OUTPUT_MAX_BYTES = 512 * 1024 * 1024;
const ARCHIVE_MAX_BYTES = 2 * 1024 * 1024 * 1024;

function isExecutable(path: string): boolean {
  try {
    accessSync(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    // 없거나 실행 권한이 없다
    return false;
  }
}

function windowsExtensions(): string[] {
  if (process.platform !== 'win32') return [''];
  return ['', ...(process.env['PATHEXT'] ?? '.EXE;.CMD;.BAT').split(';')];
}

/** 시스템 PATH와 child_process로 도는 기본 환경 */
export const systemToolchainEnv: ToolchainEnv = {
  available(command, cwd) {
    if (command.includes('/') || command.includes('\\')) {
      return isExecutable(isAbsolute(command) ? command : resolve(cwd ?? '.', command));
    }
    const dirs = (process.env['PATH'] ?? '').split(delimiter).filter(Boolean);
    return dirs.some((dir) =>
      windowsExtensions().some((ext) => isExecutable(join(dir, command + ext))),
    );
  },
  run(command, args, opts) {
    const res = spawnSync(command, [...args], {
      cwd: opts.cwd,
      input: opts.input,
      encoding: 'utf-8',
      timeout: opts.timeoutMs ?? DEFAULT_TOOLCHAIN_TIMEOUT_MS,
      maxBuffer: TOOL_OUTPUT_MAX_BYTES,
      env: opts.env ? { ...process.env, ...opts.env } : process.env,
    });
    if (res.error) {
      return { status: null, stdout: res.stdout ?? '', stderr: res.error.message };
    }
    return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
  },
};

/** 커밋 내용을 임시 디렉토리에 푼다. 체크아웃을 건드리지 않으려고 git archive를 쓴다 */
function exportCommit(repoRoot: string, commit: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'gestalt-structure-'));
  const archive = spawnGit(repoRoot, ['archive', '--format=tar', commit], {
    encoding: 'buffer',
    maxBuffer: ARCHIVE_MAX_BYTES,
  });
  if (archive.status !== 0 || !archive.stdout) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`git archive 실패: ${archive.stderr?.toString('utf-8') ?? ''}`);
  }
  const untar = spawnSync('tar', ['-x', '-C', dir], { input: archive.stdout });
  if (untar.status !== 0) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`tar 풀기 실패: ${untar.stderr?.toString('utf-8') ?? ''}`);
  }
  return dir;
}

/** 한 시점에서 툴체인 추출기에 넘기는 도구와 정리 함수 */
export interface ToolchainSession {
  context: ToolchainContext;
  /** 커밋을 풀어 둔 임시 디렉토리를 지운다 */
  dispose(): void;
}

export function openToolchainSession(source: RepoSource, env: ToolchainEnv): ToolchainSession {
  let dir: string | undefined;
  let temporary = false;
  const workdir = (): string => {
    if (dir) return dir;
    if (!source.root) throw new Error('레포 경로를 모르는 시점이라 툴체인을 돌릴 수 없습니다');
    if (source.commit) {
      dir = exportCommit(source.root, source.commit);
      temporary = true;
    } else {
      dir = source.root;
    }
    return dir;
  };
  return {
    context: {
      workdir,
      run: (command, args, opts = {}) =>
        env.run(command, args, { ...opts, cwd: opts.cwd ?? workdir() }),
    },
    dispose() {
      if (dir && temporary) rmSync(dir, { recursive: true, force: true });
      dir = undefined;
    },
  };
}

/** 툴체인 출력이 실패면 명령과 stderr 앞부분을 담아 던진다 */
export function expectSuccess(
  command: string,
  args: readonly string[],
  result: ToolchainRunResult,
): string {
  if (result.status === 0) return result.stdout;
  const stderr = result.stderr.trim().split('\n').slice(0, 5).join('\n');
  throw new Error(
    `${[command, ...args].join(' ')} 실패 (종료 코드 ${String(result.status)})${stderr ? `: ${stderr}` : ''}`,
  );
}
