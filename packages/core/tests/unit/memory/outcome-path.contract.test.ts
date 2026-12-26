import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runGit } from '#core/utils/git.js';
import { excludeOutcomeFile, outcomeFilePath } from '#core/memory/outcome/path.js';
import { updateOutcomeFile } from '#core/memory/outcome/store.js';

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

  it('다른 레포 안에 놓인 bare 레포와 그 워크트리는 바깥 레포에 적지 않는다', () => {
    const outer = initRepo('outer');
    const bare = join(outer, 'inner.git');
    runGit(root, ['clone', '-q', '--bare', outer, bare]);
    const worktree = join(root, 'inner-worktree');
    runGit(bare, ['worktree', 'add', '-q', '-b', 'inner', worktree]);

    const bareFile = join(bare, 'gestalt', 'outcomes.json');
    expect(outcomeFilePath(bare)).toBe(bareFile);
    expect(outcomeFilePath(worktree)).toBe(bareFile);
  });

  it('git 디렉토리를 다른 곳에 둔 레포는 그 디렉토리 안에 적는다', () => {
    const separate = join(root, 'separate');
    runGit(root, ['init', '-q', '--separate-git-dir', join(root, 'separate-git'), separate]);
    expect(outcomeFilePath(separate)).toBe(join(root, 'separate-git', 'gestalt', 'outcomes.json'));

    const main = initRepo('main');
    const project = join(root, 'project');
    mkdirSync(project);
    runGit(root, ['clone', '-q', '--bare', main, join(project, '.bare')]);
    writeFileSync(join(project, '.git'), 'gitdir: ./.bare\n');
    expect(outcomeFilePath(project)).toBe(join(project, '.bare', 'gestalt', 'outcomes.json'));
  });

  it('하위 폴더를 가리키는 심링크로 불러도 본체 경로가 나온다', () => {
    const main = initRepo('main');
    mkdirSync(join(main, 'src', 'deep'), { recursive: true });
    const link = join(initRepo('other'), 'link');
    symlinkSync(join(main, 'src', 'deep'), link);

    expect(outcomeFilePath(link)).toBe(join(main, '.gestalt', 'outcomes.json'));
  });

  describe('excludeOutcomeFile', () => {
    const LINE = '.gestalt/outcomes.json*';

    it('본체에 두는 기록은 info/exclude에 한 번만 적고 원래 줄은 남긴다', () => {
      const main = initRepo('main');
      const exclude = join(main, '.git', 'info', 'exclude');
      mkdirSync(join(main, '.git', 'info'), { recursive: true });
      writeFileSync(exclude, 'mine.txt');
      const path = outcomeFilePath(main)!;

      excludeOutcomeFile(path);
      excludeOutcomeFile(path);

      expect(readFileSync(exclude, 'utf8')).toBe(`mine.txt\n${LINE}\n`);
      mkdirSync(join(main, '.gestalt'));
      writeFileSync(path, '{');
      updateOutcomeFile(path, () => {});
      expect(readdirSync(join(main, '.gestalt')).join()).toContain('.corrupt-');
      writeFileSync(`${path}.123.abc.tmp`, '');
      writeFileSync(`${path}.lock`, '');
      expect(runGit(main, ['status', '--porcelain'])).toBe('');
    });

    it('레포의 .gitignore가 다시 보이게 해도 같은 줄을 한 번만 적는다', () => {
      const main = initRepo('main');
      const exclude = join(main, '.git', 'info', 'exclude');
      mkdirSync(join(main, '.git', 'info'), { recursive: true });
      writeFileSync(exclude, 'mine.txt');
      writeFileSync(join(main, '.gitignore'), `!${LINE}\n`);
      const path = outcomeFilePath(main)!;

      excludeOutcomeFile(path);
      excludeOutcomeFile(path);

      expect(readFileSync(exclude, 'utf8')).toBe(`mine.txt\n${LINE}\n`);
    });

    it('이미 무시되는 레포와 bare 레포에서는 아무것도 안 적는다', () => {
      const main = initRepo('main');
      writeFileSync(join(main, '.gitignore'), '.gestalt/\n');
      const exclude = join(main, '.git', 'info', 'exclude');
      const before = existsSync(exclude) ? readFileSync(exclude, 'utf8') : null;
      excludeOutcomeFile(outcomeFilePath(main)!);
      expect(existsSync(exclude) ? readFileSync(exclude, 'utf8') : null).toBe(before);

      const bare = join(root, 'bare.git');
      runGit(root, ['clone', '-q', '--bare', main, bare]);
      const bareExclude = join(bare, 'info', 'exclude');
      excludeOutcomeFile(outcomeFilePath(bare)!);
      expect(existsSync(bareExclude) && readFileSync(bareExclude, 'utf8').includes(LINE)).toBe(
        false,
      );
    });
  });
});
