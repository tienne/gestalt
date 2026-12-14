import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { BASE_SKIP_DIRS, walkFiles } from '#core/utils/walk-files.js';

const dirs: string[] = [];
afterEach(() => {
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

  it('followDirSymlinks는 재귀 readdirSync와 같은 파일을 모은다', () => {
    const root = tree(['real/sub/a.md', 'skip/b.md', 'c.md']);
    symlinkSync('real', join(root, 'link'));
    symlinkSync('real/sub/a.md', join(root, 'file.md'));
    symlinkSync('missing', join(root, 'broken'));
    const viaReaddir = readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => relative(root, join(e.parentPath, e.name)).split(sep).join('/'))
      .sort();
    const walked = walkFiles(root, { followDirSymlinks: true }).sort();
    expect(walked).toEqual(viaReaddir);
    expect(walked).toContain('link/sub/a.md');
    expect(walked).not.toContain('file.md');
  });

  it('followDirSymlinks여도 조상을 가리키는 심링크는 건너뛰고 건너뛸 이름의 심링크는 안 들어간다', () => {
    const root = tree(['a/f.md', 'real/g.md']);
    symlinkSync('..', join(root, 'a', 'up'));
    symlinkSync('real', join(root, 'node_modules'));
    expect(walkFiles(root, { followDirSymlinks: true })).toEqual(['a/f.md', 'real/g.md']);
  });

  it('못 읽는 디렉토리는 기본으로 건너뛰고 onReadError가 throw면 던진다', () => {
    const missing = join(tmpdir(), `walk-files-missing-${randomUUID()}`);
    expect(walkFiles(missing)).toEqual([]);
    expect(() => walkFiles(missing, { onReadError: 'throw' })).toThrow(/ENOENT/);
  });
});
