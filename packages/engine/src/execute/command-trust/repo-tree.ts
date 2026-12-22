import { GIT_READ_CONFIG, runGit, spawnGit } from '#core/utils/git.js';

/**
 * 한 커밋의 파일을 작업 트리가 아니라 git 객체에서 읽는다.
 *
 * 실행 중에 구현 에이전트가 고친 내용이 믿는 명령 목록에 섞이지 않게 하려는 것이다.
 * 실행 시작 커밋을 읽으면 작업 트리 변경도 실행 중 커밋도 안 보인다.
 */

/** 이보다 큰 파일은 명령을 줍지 않는다. 빌드 산출물이나 잠금 파일을 피하려는 상한이다 */
export const MAX_SOURCE_FILE_BYTES = 1024 * 1024;

export interface TreeFile {
  path: string;
  size: number;
}

export interface RepoTree {
  /** 풀어 낸 커밋 해시 */
  commit: string;
  files: TreeFile[];
}

/**
 * 커밋을 풀고 그 커밋의 파일 목록을 읽는다. 못 풀면 null이다.
 * `-`로 시작하는 값은 git이 옵션으로 읽으니 받지 않는다.
 */
export function readRepoTree(repoRoot: string, commit: string): RepoTree | null {
  if (commit === '' || commit.startsWith('-')) return null;
  const resolved = spawnGit(repoRoot, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`], {
    config: GIT_READ_CONFIG,
  });
  if (resolved.status !== 0) return null;
  const sha = resolved.stdout.trim();

  const out = runGit(repoRoot, ['ls-tree', '-r', '-l', '-z', sha], { config: GIT_READ_CONFIG });
  const files: TreeFile[] = [];
  for (const record of out.split('\0')) {
    // <mode> SP <type> SP <object> SP+ <size> TAB <path>
    const tab = record.indexOf('\t');
    if (tab === -1) continue;
    const meta = record.slice(0, tab).trim().split(/\s+/);
    if (meta[1] !== 'blob') continue;
    const size = Number(meta[3]);
    files.push({ path: record.slice(tab + 1), size: Number.isFinite(size) ? size : 0 });
  }
  return { commit: sha, files };
}

/** 커밋의 파일 여럿을 `git cat-file --batch` 한 번으로 읽는다. 없는 파일은 결과에 안 넣는다 */
export function readBlobs(
  repoRoot: string,
  commit: string,
  paths: readonly string[],
): Map<string, string> {
  const wanted = paths.filter((p) => !p.includes('\n'));
  const result = new Map<string, string>();
  if (wanted.length === 0) return result;

  const input = wanted.map((p) => `${commit}:${p}\n`).join('');
  const out = runGit(repoRoot, ['cat-file', '--batch'], {
    config: GIT_READ_CONFIG,
    input,
    encoding: 'buffer',
  });

  let offset = 0;
  for (const path of wanted) {
    const nl = out.indexOf(0x0a, offset);
    if (nl === -1) break;
    const header = out.subarray(offset, nl).toString('utf-8');
    offset = nl + 1;
    const parts = header.split(' ');
    if (parts.length < 3 || parts[1] === 'missing') continue;
    const size = Number(parts[2]);
    result.set(path, out.subarray(offset, offset + size).toString('utf-8'));
    // 내용 뒤에 줄바꿈 하나가 더 붙는다
    offset += size + 1;
  }
  return result;
}

/** 커밋 안에서 pattern이 든 파일 경로. git grep이 아무것도 못 찾으면 빈 배열이다 */
export function grepFiles(
  repoRoot: string,
  commit: string,
  pattern: string,
  pathspecs: readonly string[],
): string[] {
  const r = spawnGit(
    repoRoot,
    ['grep', '-l', '-z', '-I', '--fixed-strings', '-e', pattern, commit, '--', ...pathspecs],
    { config: GIT_READ_CONFIG },
  );
  // 1은 찾은 게 없다는 뜻이다
  if (r.status !== 0) return [];
  const prefix = `${commit}:`;
  return r.stdout
    .split('\0')
    .filter((p) => p !== '')
    .map((p) => (p.startsWith(prefix) ? p.slice(prefix.length) : p));
}
