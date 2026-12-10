import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, rmSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BookmarkError,
  defaultBookmarksPath,
  fileBookmarkStore,
} from '#code-graph/structure/bookmarks.js';
import { cleanupTempRepos, initGitRepo, makeTempRepo } from '../../helpers/structure-repo.js';

const dirs: string[] = [];

function tempPath(): string {
  const dir = resolve('.gestalt-test', `bookmarks-${randomUUID()}`);
  dirs.push(dir);
  return join(dir, 'bookmarks.json');
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  cleanupTempRepos();
});

const NOW = new Date('2026-12-10T00:00:00.000Z');

describe('fileBookmarkStore', () => {
  it('저장한 북마크가 새 저장소 객체에서도 남는다', () => {
    const path = tempPath();
    fileBookmarkStore(path).save(
      { name: '  릴리스 전후 ', base: 'v1.0.0', head: 'v1.1.0', extractor: 'workspace-deps' },
      { now: NOW },
    );
    // 세션을 다시 시작한 것처럼 저장소를 새로 연다
    const reopened = fileBookmarkStore(path);
    expect(reopened.list()).toEqual([
      {
        name: '릴리스 전후',
        base: 'v1.0.0',
        head: 'v1.1.0',
        extractor: 'workspace-deps',
        createdAt: NOW.toISOString(),
      },
    ]);
    expect(reopened.get('릴리스 전후')?.head).toBe('v1.1.0');
  });

  it('같은 이름은 force 없이 덮어쓰지 않는다', () => {
    const store = fileBookmarkStore(tempPath());
    store.save({ name: 'a', base: 'main', extractor: 'x' });
    expect(() => store.save({ name: 'a', base: 'dev', extractor: 'x' })).toThrow(BookmarkError);
    store.save({ name: 'a', base: 'dev', extractor: 'x', renderer: 'mine' }, { force: true });
    expect(store.get('a')).toMatchObject({ base: 'dev', renderer: 'mine' });
    expect(store.list()).toHaveLength(1);
  });

  it('지우면 목록에서 빠지고 없는 이름은 false다', () => {
    const store = fileBookmarkStore(tempPath());
    store.save({ name: 'b', base: 'main', extractor: 'x' });
    store.save({ name: 'a', base: 'main', extractor: 'x' });
    expect(store.list().map((b) => b.name)).toEqual(['a', 'b']);
    expect(store.remove('a')).toBe(true);
    expect(store.remove('a')).toBe(false);
    expect(store.list().map((b) => b.name)).toEqual(['b']);
  });

  it('파일이 없으면 빈 목록이고 이름과 base가 비면 던진다', () => {
    const store = fileBookmarkStore(tempPath());
    expect(store.list()).toEqual([]);
    expect(existsSync(store.path)).toBe(false);
    expect(() => store.save({ name: ' ', base: 'main', extractor: 'x' })).toThrow(BookmarkError);
    expect(() => store.save({ name: 'n', base: '', extractor: 'x' })).toThrow(BookmarkError);
  });

  it('형식이 깨진 파일은 덮어쓰지 않고 던진다', () => {
    const path = tempPath();
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, '{ broken');
    expect(() => fileBookmarkStore(path).save({ name: 'n', base: 'm', extractor: 'x' })).toThrow(
      BookmarkError,
    );
  });
});

describe('defaultBookmarksPath', () => {
  it('워크트리에서도 메인 체크아웃 쪽 파일을 가리킨다', () => {
    const repo = makeTempRepo({ 'a.txt': 'a\n' });
    initGitRepo(repo);
    const worktree = `${repo}-wt`;
    execFileSync('git', ['worktree', 'add', '-q', worktree], { cwd: repo });
    try {
      const main = realpathSync(repo);
      expect(realpathSync(join(defaultBookmarksPath(worktree), '..', '..', '..'))).toBe(main);
      expect(defaultBookmarksPath(repo)).toBe(
        join(repo, '.gestalt', 'structure', 'bookmarks.json'),
      );
    } finally {
      rmSync(worktree, { recursive: true, force: true });
    }
  });
});
