import { errorMessage } from '#core/core/errors.js';
import {
  GIT_READ_CONFIG,
  gitErrorText,
  runGit,
  spawnGit,
  type SpawnGitResult,
} from '#core/utils/git.js';

/**
 * 한 커밋의 파일을 작업 트리가 아니라 git 객체에서 읽는다.
 *
 * 실행 중에 구현 에이전트가 고친 내용이 믿는 명령 목록에 섞이지 않게 하려는 것이다.
 * 실행 시작 커밋을 읽으면 작업 트리 변경도 실행 중 커밋도 안 보인다.
 */

/** 이보다 큰 파일은 명령을 줍지 않는다. 빌드 산출물이나 잠금 파일을 피하려는 상한이다 */
export const MAX_SOURCE_FILE_BYTES = 1024 * 1024;

/** 한 번에 읽는 파일 묶음의 크기. git 출력 상한(GIT_MAX_BUFFER)보다 넉넉히 작게 둔다 */
const BLOB_BATCH_BYTES = 32 * 1024 * 1024;

/**
 * `git replace`로 커밋을 바꿔치기하면 같은 해시를 읽어도 다른 내용이 나온다.
 * 작업 트리를 안 고치고도 목록을 바꿀 수 있는 길이라 끈다
 */
const TREE_READ_CONFIG = { ...GIT_READ_CONFIG, 'core.useReplaceRefs': 'false' };

export interface TreeFile {
  path: string;
  size: number;
}

export interface RepoTree {
  /** 풀어 낸 커밋 해시 */
  commit: string;
  files: TreeFile[];
}

function spawnFailure(r: SpawnGitResult, name: string): string {
  return r.stderr.trim() || (r.error ? errorMessage(r.error) : `${name} ${r.status}`);
}

const SYMLINK_MODE = '120000';

/**
 * 커밋을 풀고 그 커밋의 파일 목록을 읽는다. 없는 커밋이면 null이고 git이 실패하면 던진다.
 * `-`로 시작하는 값은 git이 옵션으로 읽으니 받지 않는다.
 */
export function readRepoTree(repoRoot: string, commit: string): RepoTree | null {
  if (commit === '' || commit.startsWith('-')) return null;
  const resolved = spawnGit(repoRoot, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`], {
    config: TREE_READ_CONFIG,
  });
  // --quiet라 없는 커밋이면 아무 말 없이 1로 끝난다
  if (resolved.status === 1) return null;
  if (resolved.status !== 0) throw new Error(spawnFailure(resolved, 'git rev-parse'));
  const sha = resolved.stdout.trim();

  const out = runGit(repoRoot, ['ls-tree', '-r', '-l', '-z', sha], { config: TREE_READ_CONFIG });
  const files: TreeFile[] = [];
  for (const record of out.split('\0')) {
    // <mode> SP <type> SP <object> SP+ <size> TAB <path>
    const tab = record.indexOf('\t');
    if (tab === -1) continue;
    const meta = record.slice(0, tab).trim().split(/\s+/);
    // 심링크의 내용은 가리키는 경로라 파일로 읽으면 안 된다
    if (meta[1] !== 'blob' || meta[0] === SYMLINK_MODE) continue;
    const size = Number(meta[3]);
    files.push({ path: record.slice(tab + 1), size: Number.isFinite(size) ? size : 0 });
  }
  return { commit: sha, files };
}

function batchBySize(files: readonly TreeFile[]): TreeFile[][] {
  const batches: TreeFile[][] = [];
  let bytes = 0;
  for (const file of files) {
    const current = batches.at(-1);
    if (current && bytes + file.size <= BLOB_BATCH_BYTES) {
      current.push(file);
      bytes += file.size;
    } else {
      batches.push([file]);
      bytes = file.size;
    }
  }
  return batches;
}

function readBatch(
  repoRoot: string,
  commit: string,
  files: readonly TreeFile[],
  texts: Map<string, string>,
): void {
  const out = runGit(repoRoot, ['cat-file', '--batch'], {
    config: TREE_READ_CONFIG,
    input: files.map((f) => `${commit}:${f.path}\n`).join(''),
    encoding: 'buffer',
  });
  let offset = 0;
  for (const file of files) {
    const nl = out.indexOf(0x0a, offset);
    const header = nl === -1 ? '' : out.subarray(offset, nl).toString('utf-8');
    const m = /^[0-9a-f]+ blob (\d+)$/.exec(header);
    if (!m) throw new Error(`git cat-file 응답을 읽지 못했어요: ${file.path}`);
    const start = nl + 1;
    const end = start + Number(m[1]);
    texts.set(file.path, out.subarray(start, end).toString('utf-8'));
    // 내용 뒤에 줄바꿈 하나가 더 붙는다
    offset = end + 1;
  }
}

export interface BlobTexts {
  texts: Map<string, string>;
  /** 못 읽은 파일이나 묶음의 이유 */
  errors: string[];
}

/** 커밋의 파일 여럿을 읽는다. 파일마다 git을 띄우지 않고 크기로 묶어 `git cat-file --batch`로 읽는다 */
export function readBlobs(repoRoot: string, commit: string, files: readonly TreeFile[]): BlobTexts {
  const texts = new Map<string, string>();
  const errors: string[] = [];
  const readable = files.filter((f) => {
    // --batch는 입력 한 줄을 파일 하나로 읽는다
    if (!f.path.includes('\n')) return true;
    errors.push(`${JSON.stringify(f.path)}: 이름에 줄바꿈이 있어서 읽지 않았어요`);
    return false;
  });
  for (const batch of batchBySize(readable)) {
    try {
      readBatch(repoRoot, commit, batch, texts);
    } catch (e) {
      errors.push(`커밋에서 파일 ${batch.length}개를 읽지 못했어요: ${gitErrorText(e)}`);
    }
  }
  return { texts, errors };
}

/** 커밋 안에서 pattern이 든 파일 경로. 못 찾으면 빈 배열이고 git이 실패하면 던진다 */
export function grepFiles(
  repoRoot: string,
  commit: string,
  pattern: string,
  pathspecs: readonly string[],
): string[] {
  const r = spawnGit(
    repoRoot,
    ['grep', '-l', '-z', '-I', '--fixed-strings', '-e', pattern, commit, '--', ...pathspecs],
    { config: TREE_READ_CONFIG },
  );
  // 1은 찾은 게 없다는 뜻이다
  if (r.status === 1) return [];
  if (r.status !== 0) {
    throw new Error(spawnFailure(r, 'git grep'));
  }
  const prefix = `${commit}:`;
  return r.stdout
    .split('\0')
    .filter((p) => p !== '')
    .map((p) => (p.startsWith(prefix) ? p.slice(prefix.length) : p));
}
