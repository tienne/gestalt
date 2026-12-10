import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { runGit } from './repo-source.js';

/**
 * 비교 지점 북마크. 구조 그림을 다시 열 base와 head, 추출기를 이름 붙여 남긴다.
 * 워크트리 여럿이 같은 레포를 보므로 git common dir 옆(`<메인 체크아웃>/.gestalt/structure/bookmarks.json`)에
 * 두고 같이 쓴다. ref는 받은 그대로 저장한다. 브랜치 이름을 넣으면 다시 열 때의 브랜치 끝을 본다
 */

export const BOOKMARKS_FILE_VERSION = 1;

export interface StructureBookmark {
  name: string;
  base: string;
  /** 비우면 작업 트리와 비교한다 */
  head?: string;
  /** 그릴 추출기 ID */
  extractor: string;
  /** 비우면 기본 렌더러 */
  renderer?: string;
  note?: string;
  createdAt: string;
}

export type NewBookmark = Omit<StructureBookmark, 'createdAt'>;

interface BookmarksFile {
  version: typeof BOOKMARKS_FILE_VERSION;
  bookmarks: StructureBookmark[];
}

const MAX_NAME_LENGTH = 100;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export class BookmarkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BookmarkError';
  }
}

/** 레포의 북마크 파일 경로. 워크트리면 메인 체크아웃 쪽을 가리킨다 */
export function defaultBookmarksPath(repoRoot: string): string {
  let home = repoRoot;
  try {
    const common = runGit(repoRoot, ['rev-parse', '--git-common-dir']).trim();
    const abs = isAbsolute(common) ? common : resolve(repoRoot, common);
    if (basename(abs) === '.git') home = dirname(abs);
  } catch {
    // git 레포가 아니면 레포 루트에 둔다
  }
  return join(home, '.gestalt', 'structure', 'bookmarks.json');
}

function validName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new BookmarkError('북마크 이름이 비었습니다');
  if (trimmed.length > MAX_NAME_LENGTH) {
    throw new BookmarkError(`북마크 이름은 ${MAX_NAME_LENGTH}자까지입니다`);
  }
  if (CONTROL_CHARS.test(trimmed))
    throw new BookmarkError('북마크 이름에 제어 문자를 넣을 수 없습니다');
  return trimmed;
}

function isBookmark(value: unknown): value is StructureBookmark {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  const optional = (k: string) => v[k] === undefined || typeof v[k] === 'string';
  return (
    typeof v['name'] === 'string' &&
    typeof v['base'] === 'string' &&
    typeof v['extractor'] === 'string' &&
    typeof v['createdAt'] === 'string' &&
    optional('head') &&
    optional('renderer') &&
    optional('note')
  );
}

export interface BookmarkStore {
  readonly path: string;
  list(): StructureBookmark[];
  get(name: string): StructureBookmark | undefined;
  /** 같은 이름이 있으면 force 없이는 던진다 */
  save(bookmark: NewBookmark, opts?: { force?: boolean; now?: Date }): StructureBookmark;
  /** 지웠으면 true */
  remove(name: string): boolean;
}

export function fileBookmarkStore(path: string): BookmarkStore {
  function read(): StructureBookmark[] {
    let raw: string;
    try {
      raw = readFileSync(path, 'utf8');
    } catch {
      return [];
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new BookmarkError(`북마크 파일을 읽을 수 없습니다: ${path}`);
    }
    const file = parsed as Partial<BookmarksFile>;
    if (file.version !== BOOKMARKS_FILE_VERSION || !Array.isArray(file.bookmarks)) {
      throw new BookmarkError(`북마크 파일 형식이 맞지 않습니다: ${path}`);
    }
    return file.bookmarks.filter(isBookmark);
  }

  function write(bookmarks: StructureBookmark[]): void {
    mkdirSync(dirname(path), { recursive: true });
    const sorted = [...bookmarks].sort((a, b) => (a.name < b.name ? -1 : Number(a.name > b.name)));
    const body: BookmarksFile = { version: BOOKMARKS_FILE_VERSION, bookmarks: sorted };
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`);
    renameSync(tmp, path);
  }

  return {
    path,
    list: () => read(),
    get(name) {
      const key = name.trim();
      return read().find((b) => b.name === key);
    },
    save(input, opts = {}) {
      const name = validName(input.name);
      if (!input.base.trim()) throw new BookmarkError('base가 비었습니다');
      if (!input.extractor.trim()) throw new BookmarkError('추출기가 비었습니다');
      const all = read();
      if (all.some((b) => b.name === name) && !opts.force) {
        throw new BookmarkError(`같은 이름의 북마크가 있습니다: ${name}`);
      }
      const saved: StructureBookmark = {
        name,
        base: input.base.trim(),
        ...(input.head?.trim() ? { head: input.head.trim() } : {}),
        extractor: input.extractor.trim(),
        ...(input.renderer?.trim() ? { renderer: input.renderer.trim() } : {}),
        ...(input.note?.trim() ? { note: input.note.trim() } : {}),
        createdAt: (opts.now ?? new Date()).toISOString(),
      };
      write([...all.filter((b) => b.name !== name), saved]);
      return saved;
    },
    remove(name) {
      const key = name.trim();
      const all = read();
      const rest = all.filter((b) => b.name !== key);
      if (rest.length === all.length) return false;
      write(rest);
      return true;
    },
  };
}

export function repoBookmarkStore(repoRoot: string): BookmarkStore {
  return fileBookmarkStore(defaultBookmarksPath(repoRoot));
}
