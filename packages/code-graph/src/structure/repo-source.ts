import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { GIT_READ_CONFIG, runGit as runCoreGit, spawnGit } from '#core/utils/git.js';
import { walkFiles } from '#core/utils/walk-files.js';
import { compareCodeUnits } from './serialize.js';

/**
 * 추출기가 읽는 한 시점의 레포. 작업 트리와 git 커밋을 같은 모양으로 감싸서 추출기는
 * 어느 시점을 읽는지 모른다. 그래서 base 커밋도 체크아웃 없이 뽑는다.
 */
export interface RepoSource {
  /** 출력에 쓰는 시점 이름. 작업 트리면 `worktree`, 커밋이면 sha */
  point: string;
  /** 커밋 시점이면 sha. 캐시 키에 쓴다. 작업 트리는 내용이 계속 바뀌어서 캐시하지 않는다 */
  commit?: string;
  /** 레포 루트 절대 경로. 툴체인 추출기가 작업 디렉토리를 만들 때 쓴다 */
  root?: string;
  /** 레포 루트 기준 파일 경로 전부. `/` 구분, 코드 단위 순 */
  listFiles(): readonly string[];
  /** 파일 내용. 없거나 못 읽으면 undefined */
  readFile(path: string): string | undefined;
  /** 여러 파일을 한 번에 읽어 둔다. 커밋 시점에서 파일마다 git을 띄우지 않으려는 것이다 */
  prefetch?(paths: readonly string[]): void;
}

export const WORKTREE_POINT = 'worktree';

/** 걸어 들어가지 않는 디렉토리. git을 못 쓰는 자리에서만 쓴다 */
const WALK_SKIP = new Set(['.git', 'node_modules', '.gestalt']);

/** 작업 트리 목록에서 늘 빼는 자리. 구조 캐시가 여기 쌓여서 레포가 gitignore에 안 넣었어도 뺀다 */
const GESTALT_STATE_PREFIX = '.gestalt/';

const MEBIBYTE = 1024 * 1024;
/** git 명령 출력 상한. 기본 1MB를 넘으면 출력이 잘린 채 예외가 난다 */
const GIT_OUTPUT_MAX_BYTES = 256 * MEBIBYTE;
/** cat-file --batch로 여러 파일을 한 번에 읽을 때의 출력 상한 */
const GIT_BATCH_MAX_BYTES = 512 * MEBIBYTE;

/**
 * 구조 추출이 쓰는 git 명령. 트리 전체를 훑는 출력이 커서 상한을 core 기본값보다 늘려 둔다
 * @internal
 */
export function runGit(repoRoot: string, args: string[]): string {
  return runCoreGit(repoRoot, args, { config: GIT_READ_CONFIG, maxBuffer: GIT_OUTPUT_MAX_BYTES });
}

/** repoRoot가 git 작업 트리의 최상위인지. 하위 디렉토리면 파일 목록을 직접 걷는다 */
export function isGitToplevel(repoRoot: string): boolean {
  try {
    const top = runGit(repoRoot, ['rev-parse', '--show-toplevel']).trim();
    return realpathSync(top) === realpathSync(repoRoot);
  } catch {
    // git이 없거나 레포가 아니면 파일을 직접 걷는다
    return false;
  }
}

// 워크트리의 `.git`은 파일이라 디렉토리 목록만으로는 안 빠진다. 같은 이름의 파일도 거른다
function walk(root: string): string[] {
  return walkFiles(root, {
    skipDirs: WALK_SKIP,
    filter: (rel) => !WALK_SKIP.has(posix.basename(rel)),
    onReadError: 'throw',
  });
}

function splitNul(raw: string): string[] {
  return raw.split('\0').filter((s) => s.length > 0);
}

function readWorkingFile(repoRoot: string, path: string): string | undefined {
  const abs = join(repoRoot, path);
  try {
    if (!statSync(abs).isFile()) return undefined;
    return readFileSync(abs, 'utf-8');
  } catch {
    // 목록을 뽑은 뒤 지워졌으면 없는 파일로 본다
    return undefined;
  }
}

/**
 * 작업 트리. git 최상위면 추적 중인 파일과 무시 안 된 새 파일을, 아니면 디렉토리를 걸어
 * 파일을 모은다. 걷는 경우 `.git`과 `node_modules`는 들어가지 않는다
 */
export function workingTreeSource(repoRoot: string): RepoSource {
  let files: string[] | undefined;
  return {
    point: WORKTREE_POINT,
    root: repoRoot,
    listFiles() {
      if (files) return files;
      if (isGitToplevel(repoRoot)) {
        const listed = splitNul(
          runGit(repoRoot, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']),
        );
        // --cached는 지웠지만 아직 스테이징 안 한 파일도 낸다
        files = [...new Set(listed)].filter(
          (p) => !p.startsWith(GESTALT_STATE_PREFIX) && existsSync(join(repoRoot, p)),
        );
      } else {
        files = walk(repoRoot);
      }
      files.sort(compareCodeUnits);
      return files;
    },
    readFile: (path) => readWorkingFile(repoRoot, path),
  };
}

/**
 * 심링크인 파일과 심링크 디렉토리 아래 파일을 안 읽는 작업 트리. 링크가 레포 밖을 가리키면 밖의 파일을 읽게 되고
 * 레포 안을 가리켜도 목록에 적힌 경로와 다른 파일 내용이 그 경로 것으로 잡힌다. 커밋 시점은 링크를 안 따라가서 필요 없다
 */
export function withoutSymlinks(source: RepoSource, repoRoot: string): RepoSource {
  const realRoot = realpathSync(repoRoot);
  const isPlain = (path: string): boolean => {
    try {
      return realpathSync(join(realRoot, path)) === join(realRoot, path);
    } catch {
      // 목록을 뽑은 뒤 지워졌으면 없는 파일로 본다
      return false;
    }
  };
  return { ...source, readFile: (path) => (isPlain(path) ? source.readFile(path) : undefined) };
}

/** ref를 커밋 sha로 푼다. 못 풀면 던진다 */
export function resolveCommit(repoRoot: string, ref: string): string {
  try {
    return runGit(repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim();
  } catch {
    throw new Error(`커밋으로 풀 수 없는 ref입니다: ${ref}`);
  }
}

/** `git cat-file --batch` 출력을 경로별 내용으로 나눈다 */
function parseCatFileBatch(paths: readonly string[], out: Buffer): Map<string, string> {
  const result = new Map<string, string>();
  let offset = 0;
  for (const path of paths) {
    const newline = out.indexOf(0x0a, offset);
    if (newline === -1) break;
    const header = out.subarray(offset, newline).toString('utf-8');
    offset = newline + 1;
    const match = /^[0-9a-f]+ (\w+) (\d+)$/.exec(header);
    if (!match) continue; // `<이름> missing` 같은 줄은 내용이 없다
    const size = Number(match[2]!);
    if (match[1] === 'blob')
      result.set(path, out.subarray(offset, offset + size).toString('utf-8'));
    offset += size + 1;
  }
  return result;
}

/** 커밋 시점. 체크아웃하지 않고 git 객체에서 바로 읽는다 */
export function gitRefSource(repoRoot: string, ref: string): RepoSource {
  const commit = resolveCommit(repoRoot, ref);
  let files: string[] | undefined;
  const contents = new Map<string, string | undefined>();
  const source: RepoSource = {
    point: commit,
    commit,
    root: repoRoot,
    listFiles() {
      if (!files) {
        files = splitNul(runGit(repoRoot, ['ls-tree', '-r', '-z', '--name-only', commit]));
        files.sort(compareCodeUnits);
      }
      return files;
    },
    prefetch(paths) {
      const wanted = paths.filter((p) => !contents.has(p));
      if (wanted.length === 0) return;
      const res = spawnGit(
        repoRoot,
        ['cat-file', '--batch=%(objectname) %(objecttype) %(objectsize)'],
        {
          config: { 'core.quotepath': 'false' },
          encoding: 'buffer',
          input: wanted.map((p) => `${commit}:${p}`).join('\n') + '\n',
          maxBuffer: GIT_BATCH_MAX_BYTES,
        },
      );
      if (res.status !== 0 || !res.stdout) {
        throw new Error(
          `git cat-file 실패: ${res.stderr?.toString('utf-8') ?? res.error?.message}`,
        );
      }
      const read = parseCatFileBatch(wanted, res.stdout);
      for (const p of wanted) contents.set(p, read.get(p));
    },
    readFile(path) {
      if (!contents.has(path)) source.prefetch!([path]);
      return contents.get(path);
    },
  };
  return source;
}

/** ref가 없으면 작업 트리, 있으면 그 커밋 */
export function openRepoSource(repoRoot: string, ref?: string): RepoSource {
  return ref ? gitRefSource(repoRoot, ref) : workingTreeSource(repoRoot);
}

/**
 * base와 head 사이에 바뀐 파일. head가 없으면 base와 작업 트리(스테이징 안 한 변경과
 * 무시 안 된 새 파일 포함)를 비교한다. 이름 바꿈은 옛 경로와 새 경로를 둘 다 낸다
 */
export function changedFilesBetween(repoRoot: string, base: string, head?: string): string[] {
  const args = ['diff', '--name-only', '-z', '--no-renames', base];
  if (head) args.push(head);
  const changed = new Set(splitNul(runGit(repoRoot, args)));
  if (!head) {
    for (const p of splitNul(
      runGit(repoRoot, ['ls-files', '-z', '--others', '--exclude-standard']),
    )) {
      if (!p.startsWith(GESTALT_STATE_PREFIX)) changed.add(p);
    }
  }
  return [...changed].sort(compareCodeUnits);
}
