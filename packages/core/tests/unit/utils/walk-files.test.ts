import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { BASE_SKIP_DIRS, walkFiles } from '#core/utils/walk-files.js';

// 중간 디렉토리의 읽기 실패를 만들려고 readdirSync만 감싼다. 기본 구현은 실제 함수다
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, readdirSync: vi.fn(actual.readdirSync) };
});
const actualFs = await vi.importActual<typeof import('node:fs')>('node:fs');

const dirs: string[] = [];
afterEach(() => {
  vi.mocked(readdirSync).mockImplementation(actualFs.readdirSync);
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tree(files: string[]): string {
  const root = resolve(tmpdir(), `walk-files-${randomUUID()}`);
  dirs.push(root);
  mkdirSync(root, { recursive: true });
  for (const f of files) {
    mkdirSync(join(root, f, '..'), { recursive: true });
    writeFileSync(join(root, f), '');
  }
  return root;
}

describe('walkFiles', () => {
  it('posix 상대 경로를 디렉토리마다 이름순 깊이 우선으로 모으고 기본 목록 디렉토리는 안 들어간다', () => {
    const root = tree(['b.txt', 'a/z.ts', 'a/b/c.ts', 'a.txt', '.git/HEAD', 'node_modules/x/i.js']);
    expect(walkFiles(root)).toEqual(['a/b/c.ts', 'a/z.ts', 'a.txt', 'b.txt']);
    expect(BASE_SKIP_DIRS).toEqual(['.git', 'node_modules']);
  });

  it('skipDirs는 기본 목록을 대신하고 같은 이름의 파일은 거르지 않는다', () => {
    const root = tree(['dist/a.js', 'src/dist', 'node_modules/b.js']);
    expect(walkFiles(root, { skipDirs: ['dist'] })).toEqual(['node_modules/b.js', 'src/dist']);
  });

  it('maxDepth보다 깊은 디렉토리는 읽지 않는다', () => {
    const root = tree(['0.txt', 'a/1.txt', 'a/b/2.txt', 'a/b/c/3.txt']);
    expect(walkFiles(root, { maxDepth: 0 })).toEqual(['0.txt']);
    expect(walkFiles(root, { maxDepth: 2 })).toEqual(['0.txt', 'a/1.txt', 'a/b/2.txt']);
  });

  it('limit에 닿으면 순회 순서상 앞선 파일만 남기고 멈춘다', () => {
    const root = tree(['a/1.txt', 'a/2.txt', 'b.txt', 'c/3.txt']);
    expect(walkFiles(root, { limit: 3 })).toEqual(['a/1.txt', 'a/2.txt', 'b.txt']);
  });

  it('filter가 false인 파일은 빼고 개수에도 안 센다', () => {
    const root = tree(['a.md', 'b.ts', 'c/d.md', 'e.md']);
    expect(walkFiles(root, { filter: (rel) => rel.endsWith('.md'), limit: 2 })).toEqual([
      'a.md',
      'c/d.md',
    ]);
  });

  it('기본으로 심링크는 디렉토리든 파일이든 따라가지 않는다', () => {
    const root = tree(['real/a.md']);
    symlinkSync('real', join(root, 'link'));
    symlinkSync('real/a.md', join(root, 'file.md'));
    expect(walkFiles(root)).toEqual(['real/a.md']);
  });

  it('followDirSymlinks는 디렉토리 심링크 안으로 들어가고 파일 심링크와 깨진 심링크는 건너뛴다', () => {
    const root = tree(['real/sub/a.md', 'c.md']);
    symlinkSync('real', join(root, 'link'));
    symlinkSync('real/sub/a.md', join(root, 'file.md'));
    symlinkSync('missing', join(root, 'broken'));
    const walked = walkFiles(root, { followDirSymlinks: true });
    expect(walked).toEqual(['c.md', 'link/sub/a.md', 'real/sub/a.md']);
    const viaReaddir = readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => relative(root, join(e.parentPath, e.name)).split(sep).join('/'))
      .sort();
    expect([...walked].sort()).toEqual(viaReaddir);
  });

  it('followDirSymlinks여도 조상을 가리키는 심링크는 건너뛰고 건너뛸 이름의 심링크는 안 들어간다', () => {
    const root = tree(['a/f.md', 'real/g.md']);
    symlinkSync('..', join(root, 'a', 'up'));
    symlinkSync('real', join(root, 'node_modules'));
    expect(walkFiles(root, { followDirSymlinks: true })).toEqual(['a/f.md', 'real/g.md']);
  });

  it('두 단계 위 루트나 루트 바깥 조상을 가리키는 심링크도 건너뛴다', () => {
    const root = tree(['a/b/f.md']);
    symlinkSync('../..', join(root, 'a', 'b', 'up1'));
    symlinkSync('../../..', join(root, 'a', 'b', 'up2'));
    expect(walkFiles(root, { followDirSymlinks: true })).toEqual(['a/b/f.md']);
  });

  it('두 디렉토리가 서로를 가리키는 맞물린 순환은 한 바퀴에서 끊는다', () => {
    const root = tree(['A/f', 'B/g']);
    symlinkSync(join('..', 'B'), join(root, 'A', 'x'));
    symlinkSync(join('..', 'A'), join(root, 'B', 'y'));
    expect(walkFiles(root, { followDirSymlinks: true })).toEqual(['A/f', 'A/x/g', 'B/g', 'B/y/f']);
  });

  it('못 읽는 디렉토리는 기본으로 건너뛰고 onReadError가 throw면 던진다', () => {
    const missing = join(tmpdir(), `walk-files-missing-${randomUUID()}`);
    expect(walkFiles(missing)).toEqual([]);
    expect(() => walkFiles(missing, { onReadError: 'throw' })).toThrow(/ENOENT/);
  });

  it('중간 디렉토리를 못 읽으면 그 디렉토리만 건너뛰고 onReadError가 throw면 던진다', () => {
    const root = tree(['a.md', 'locked/x.md', 'z/y.md']);
    const locked = join(root, 'locked');
    vi.mocked(readdirSync).mockImplementation(((
      path: Parameters<typeof readdirSync>[0],
      options?: unknown,
    ) => {
      if (String(path) === locked) {
        throw Object.assign(new Error(`EACCES: permission denied, scandir '${locked}'`), {
          code: 'EACCES',
        });
      }
      return (actualFs.readdirSync as (p: unknown, o?: unknown) => unknown)(path, options);
    }) as typeof readdirSync);
    expect(walkFiles(root)).toEqual(['a.md', 'z/y.md']);
    expect(() => walkFiles(root, { onReadError: 'throw' })).toThrow(/EACCES/);
  });
});
