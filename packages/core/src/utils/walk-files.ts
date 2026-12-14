import { readdirSync, realpathSync, statSync, type Dirent } from 'node:fs';
import { join, sep } from 'node:path';

/** 어느 순회든 들어가지 않는 디렉토리. 자리마다 더 뺄 목록은 호출처가 이 위에 얹는다 */
export const BASE_SKIP_DIRS: readonly string[] = ['.git', 'node_modules'];

export interface WalkFilesOptions {
  /** 이름이 같으면 내려가지 않는 디렉토리. 기본은 BASE_SKIP_DIRS */
  skipDirs?: Iterable<string>;
  /** 루트를 0으로 셀 때 이보다 깊은 디렉토리는 읽지 않는다. 기본은 끝까지 */
  maxDepth?: number;
  /** 모은 파일이 이 개수에 닿으면 멈춘다 */
  limit?: number;
  /** false면 그 파일을 뺀다. 인자는 루트 기준 posix 상대 경로다 */
  filter?: (rel: string) => boolean;
  /**
   * true면 디렉토리를 가리키는 심링크 안으로도 내려간다. `readdirSync({ recursive: true })`와 같은 동작이다.
   * 조상 디렉토리를 다시 가리키는 심링크는 돌고 돌지 않게 건너뛴다. 심링크 파일 자체는 이때도 안 모은다
   */
  followDirSymlinks?: boolean;
  /** 'throw'면 디렉토리를 못 읽을 때 예외를 그대로 던진다. 기본은 그 디렉토리를 건너뛴다 */
  onReadError?: 'skip' | 'throw';
}

interface DirFrame {
  abs: string;
  rel: string;
  depth: number;
  /** followDirSymlinks일 때만 채운다. 심링크가 조상을 가리키는지 볼 때 쓴다 */
  real?: string;
}

type Item = { file: string } | { dir: DirFrame };

function byName(a: Dirent, b: Dirent): number {
  if (a.name === b.name) return 0;
  return a.name < b.name ? -1 : 1;
}

/**
 * root 아래 파일을 루트 기준 posix 상대 경로로 모은다. 디렉토리마다 이름순으로 깊이 우선으로 돈다.
 * 건너뛸 디렉토리는 내려가기 전에 잘라서 node_modules 같은 큰 트리를 읽지 않는다.
 * 기본으로 심링크는 따라가지 않는다
 */
export function walkFiles(root: string, opts: WalkFilesOptions = {}): string[] {
  const skip = new Set(opts.skipDirs ?? BASE_SKIP_DIRS);
  const maxDepth = opts.maxDepth ?? Infinity;
  const limit = opts.limit ?? Infinity;
  const out: string[] = [];
  const rootFrame: DirFrame = { abs: root, rel: '', depth: 0 };
  if (opts.followDirSymlinks) rootFrame.real = realOrUndefined(root);
  const stack: Item[] = [{ dir: rootFrame }];

  while (stack.length > 0 && out.length < limit) {
    const item = stack.pop()!;
    if ('file' in item) {
      out.push(item.file);
      continue;
    }
    const frame = item.dir;
    if (frame.depth > maxDepth) continue;
    let entries: Dirent[];
    try {
      entries = readdirSync(frame.abs, { withFileTypes: true });
    } catch (err) {
      if (opts.onReadError === 'throw') throw err;
      // 권한이 없거나 목록을 뽑는 사이 지워진 디렉토리는 빈 디렉토리로 본다
      continue;
    }
    const children: Item[] = [];
    for (const e of entries.sort(byName)) {
      const rel = frame.rel === '' ? e.name : `${frame.rel}/${e.name}`;
      const abs = join(frame.abs, e.name);
      if (e.isFile()) {
        if (!opts.filter || opts.filter(rel)) children.push({ file: rel });
      } else if (e.isDirectory()) {
        if (skip.has(e.name)) continue;
        const real = frame.real === undefined ? undefined : join(frame.real, e.name);
        children.push({ dir: { abs, rel, depth: frame.depth + 1, real } });
      } else if (opts.followDirSymlinks && e.isSymbolicLink() && !skip.has(e.name)) {
        const real = symlinkedDir(abs, frame.real);
        if (real !== undefined) children.push({ dir: { abs, rel, depth: frame.depth + 1, real } });
      }
    }
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!);
  }
  return out;
}

function realOrUndefined(path: string): string | undefined {
  try {
    return realpathSync(path);
  } catch {
    // 루트를 못 풀면 조상 비교를 못 하므로 심링크마다 실제 경로만 본다
    return undefined;
  }
}

/** 심링크가 디렉토리를 가리키면 그 실제 경로를, 아니거나 조상을 가리키면 undefined를 돌려준다 */
function symlinkedDir(abs: string, parentReal: string | undefined): string | undefined {
  let real: string;
  try {
    if (!statSync(abs).isDirectory()) return undefined;
    real = realpathSync(abs);
  } catch {
    // 대상이 없는 심링크는 재귀 readdir처럼 건너뛴다
    return undefined;
  }
  if (parentReal !== undefined && (parentReal === real || parentReal.startsWith(real + sep))) {
    return undefined;
  }
  return real;
}
