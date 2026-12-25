import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runGit } from '#core/utils/git.js';
import { outcomeFilePath } from '#core/memory/outcome/path.js';

const IDENTITY = { 'user.name': 'test', 'user.email': 'test@example.com' };

describe('outcomeFilePath', () => {
  let root: string;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'gestalt-outcome-path-')));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function initRepo(name: string): string {
    const dir = join(root, name);
    mkdirSync(dir);
    runGit(dir, ['init', '-q']);
    writeFileSync(join(dir, 'a.txt'), 'a');
    runGit(dir, ['add', '.']);
    runGit(dir, ['commit', '-q', '-m', 'init'], { config: IDENTITY });
    return dir;
  }

  it('워크트리, bare, 서브모듈, git 아닌 폴더의 경로를 가른다', () => {
    const main = initRepo('main');
    const worktree = join(root, 'worktree');
    runGit(main, ['worktree', 'add', '-q', '-b', 'side', worktree]);
    mkdirSync(join(worktree, 'src'));
    const mainFile = join(main, '.gestalt', 'outcomes.json');
    expect(outcomeFilePath(main)).toBe(mainFile);
    expect(outcomeFilePath(worktree)).toBe(mainFile);
    expect(outcomeFilePath(join(worktree, 'src'))).toBe(mainFile);

    const bare = join(root, 'bare.git');
    runGit(root, ['clone', '-q', '--bare', main, bare]);
    const bareWorktree = join(root, 'bare-worktree');
    runGit(bare, ['worktree', 'add', '-q', '-b', 'from-bare', bareWorktree]);
    const bareFile = join(bare, 'gestalt', 'outcomes.json');
    expect(outcomeFilePath(bare)).toBe(bareFile);
    expect(outcomeFilePath(bareWorktree)).toBe(bareFile);

    const parent = initRepo('parent');
    for (const name of ['sub-a', 'sub-b']) {
      runGit(parent, ['submodule', '--quiet', 'add', main, name], {
        config: { 'protocol.file.allow': 'always' },
      });
      expect(outcomeFilePath(join(parent, name))).toBe(
        join(parent, '.git', 'modules', name, 'gestalt', 'outcomes.json'),
      );
    }

    const plain = join(root, 'plain');
    mkdirSync(plain);
    expect(outcomeFilePath(plain)).toBeNull();
    expect(outcomeFilePath(join(root, 'missing'))).toBeNull();
  });
});
