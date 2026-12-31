import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeBlockContainingIn, loadSkillBody } from '../../helpers/skill-section.js';

const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8');
const review = loadSkillBody('plugin/skills/review/SKILL.md', read);
const HEADING = '### 3.8단계: 실행 증거 (critical, high 이슈만)';
const block = (needle: string): string => codeBlockContainingIn(review, HEADING, needle);

// 이메일은 포크 작성자가 꾸밀 수 있어서 모든 커밋이 같은 이메일을 쓴다
const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
};

describe('실행 증거 단계의 출처 확인 명령', { timeout: 60_000 }, () => {
  let root: string;
  let base: string;
  let clone: string;

  const run = (cwd: string, command: string, ...args: string[]): string =>
    execFileSync(command, args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();
  const git = (cwd: string, ...args: string[]): string => run(cwd, 'git', ...args);
  const commit = (cwd: string, name: string, message = name): string => {
    writeFileSync(join(cwd, name), name);
    git(cwd, 'add', name);
    git(cwd, 'commit', '-qm', message);
    return git(cwd, 'rev-parse', 'HEAD');
  };
  // 문서에 적힌 명령을 그대로 꺼내 자리 표시만 채워 돌린다
  const runDoc = (needle: string, values: Record<string, string>): string => {
    const script = Object.entries(values).reduce(
      (text, [key, value]) => text.replaceAll(`<${key}>`, value),
      block(needle),
    );
    return run(clone, 'sh', '-c', `${script}\n:`);
  };
  const origin = (rev: string, baseRemote = 'origin'): string =>
    runDoc('git ls-remote', { headSha: git(clone, 'rev-parse', rev), baseRemote });
  const branchFrom = (name: string, start: string): void => {
    git(clone, 'checkout', '-q', '--no-track', '-b', name, start);
  };

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'evidence-origin-'));
    base = join(root, 'base.git');
    clone = join(root, 'clone');
    const author = join(root, 'author');
    mkdirSync(author);
    git(root, 'init', '-q', '--bare', '-b', 'main', base);
    git(author, 'init', '-q', '-b', 'main');
    git(author, 'remote', 'add', 'origin', base);
    commit(author, 'base.txt');
    git(author, 'push', '-q', 'origin', 'main');
    git(author, 'checkout', '-q', '-b', 'feat/same');
    commit(author, 'same-1.txt');
    commit(author, 'same-2.txt');
    git(author, 'push', '-q', 'origin', 'feat/same', 'HEAD:refs/pull/3/head');
    // GitHub처럼 포크 커밋은 base 저장소의 refs/pull/N/head에만 있다
    git(author, 'checkout', '-q', '-b', 'fork', 'main');
    commit(author, 'fork.txt', "merge x: Merge made by the 'ort' strategy.");
    git(author, 'push', '-q', 'origin', 'HEAD:refs/pull/7/head');

    git(root, 'clone', '-q', base, clone);
    const prRefs = '+refs/pull/*/head:refs/remotes/origin/pr/*';
    git(clone, 'config', '--add', 'remote.origin.fetch', prRefs);
    git(clone, 'fetch', '-q', 'origin');
    // 받아 둔 뒤 포크 작성자가 커밋을 더 올려 PR ref가 옮겨 간 상태
    git(author, 'checkout', '-q', 'fork');
    commit(author, 'fork-more.txt');
    git(author, 'push', '-q', 'origin', 'HEAD:refs/pull/7/head');
    // 마지막 fetch 뒤에 올라온 브랜치라 clone에는 이 커밋이 없다
    git(author, 'checkout', '-q', '-b', 'later', 'main');
    commit(author, 'later.txt');
    git(author, 'push', '-q', 'origin', 'later');
  }, 60_000);

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('base 저장소의 브랜치에 있는 커밋은 누가 썼든 SAME_REPO다', () => {
    expect(origin('origin/feat/same')).toBe('SAME_REPO');
    expect(origin('origin/feat/same~1')).toBe('SAME_REPO');
    expect(origin('origin/feat/same~1', base)).toBe('SAME_REPO');
  });

  it('푸시하지 않은 커밋은 여기서 직접 커밋한 것만 SAME_REPO다', () => {
    branchFrom('mine', 'origin/main');
    commit(clone, 'mine.txt');
    expect(origin('mine')).toBe('SAME_REPO');

    git(clone, 'merge', '-q', '--no-edit', 'origin/feat/same');
    expect(origin('mine')).toBe('SAME_REPO');
  });

  it('pull로 병합하거나 충돌을 풀고 커밋한 병합도 SAME_REPO다', () => {
    branchFrom('pulled', 'origin/main');
    commit(clone, 'pulled.txt');
    git(clone, 'pull', '-q', '--no-rebase', '--no-edit', 'origin', 'feat/same');
    expect(origin('pulled')).toBe('SAME_REPO');

    branchFrom('conflicted', 'origin/main');
    writeFileSync(join(clone, 'same-1.txt'), '다른 내용');
    git(clone, 'add', 'same-1.txt');
    git(clone, 'commit', '-qm', 'conflict');
    expect(() => git(clone, 'merge', '-q', 'origin/feat/same')).toThrow();
    writeFileSync(join(clone, 'same-1.txt'), '합친 내용');
    git(clone, 'add', 'same-1.txt');
    git(clone, 'commit', '-q', '--no-edit');
    expect(origin('conflicted')).toBe('SAME_REPO');
  });

  it('PR ref가 옮겨 간 뒤에도 받아 둔 포크 커밋을 알아본다', () => {
    const forkSha = git(clone, 'rev-parse', 'origin/pr/7');
    expect(git(clone, 'ls-remote', 'origin')).not.toContain(forkSha);
    expect(origin('origin/pr/7')).toBe(`NOT_MINE ${forkSha}`);

    branchFrom('on-fork', 'origin/pr/7');
    commit(clone, 'on-fork.txt');
    expect(origin('on-fork')).toBe(`NOT_MINE ${forkSha}`);
  });

  it('포크 커밋을 병합하거나 fast-forward로 받아도 알아본다', () => {
    const forkSha = git(clone, 'rev-parse', 'origin/pr/7');
    branchFrom('merged-fork', 'origin/main');
    git(clone, 'merge', '-q', '--ff-only', 'origin/pr/7');
    expect(origin('merged-fork')).toBe(`NOT_MINE ${forkSha}`);

    git(clone, 'reset', '-q', '--hard', 'origin/main');
    commit(clone, 'before-merge.txt');
    git(clone, 'merge', '-q', '--no-edit', 'origin/pr/7');
    expect(origin('merged-fork')).toBe(`NOT_MINE ${forkSha}`);
  });

  it('cherry-pick과 amend로 다시 만든 포크 커밋은 제목을 꾸며도 내 것으로 안 본다', () => {
    branchFrom('picked', 'origin/feat/same');
    git(clone, 'cherry-pick', 'origin/pr/7');
    expect(git(clone, 'log', '-g', '-1', '--format=%gs', 'picked')).toContain('Merge made by');
    expect(origin('picked')).toBe(`NOT_MINE ${git(clone, 'rev-parse', 'picked')}`);

    git(clone, 'commit', '-q', '--amend', '--no-edit', '--reset-author');
    expect(origin('picked')).toBe(`NOT_MINE ${git(clone, 'rev-parse', 'picked')}`);
  });

  it('squash 병합, pull --rebase, revert로 만든 커밋도 내 것으로 안 본다', () => {
    const notMine = (name: string): void =>
      expect(origin(name)).toBe(`NOT_MINE ${git(clone, 'rev-parse', name)}`);

    branchFrom('squashed', 'origin/main');
    git(clone, 'merge', '-q', '--squash', 'origin/pr/7');
    git(clone, 'commit', '-q', '--no-edit');
    notMine('squashed');

    branchFrom('rebased', 'origin/pr/7');
    git(clone, 'pull', '-q', '--rebase', 'origin', 'feat/same');
    expect(git(clone, 'log', '-g', '-2', '--format=%gs', 'HEAD')).toContain('Merge made by');
    notMine('rebased');

    branchFrom('reverted', 'origin/feat/same');
    git(clone, 'revert', '--no-edit', 'HEAD');
    notMine('reverted');
  });

  it('조회가 실패하거나 값이 비면 아무것도 내지 않는다', () => {
    expect(origin('origin/feat/same', 'no-such-remote')).toBe('');
    expect(origin('origin/feat/same', '')).toBe('');
    expect(runDoc('git ls-remote', { headSha: '0'.repeat(40), baseRemote: 'origin' })).toBe('');
  });
});

describe('실행 증거 단계의 임시 워크트리 명령', { timeout: 60_000 }, () => {
  let root: string;
  let repo: string;
  let remote: string;
  let prSha: string;
  const sh = (script: string, tmp: string, cwd = repo): string =>
    execFileSync('sh', ['-c', script], {
      cwd,
      env: { ...env, TMPDIR: tmp },
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'evidence-worktree-'));
    repo = join(root, 'repo');
    mkdirSync(repo);
    sh('git init -q && git commit -q --allow-empty -m a', root);
    const hook = join(repo, '.git/hooks/post-checkout');
    mkdirSync(join(repo, '.git/hooks'), { recursive: true });
    writeFileSync(hook, `#!/bin/sh\ntouch '${join(root, 'hook-ran')}'\n`, { mode: 0o755 });

    // PR 커밋은 원격의 refs/pull/5/head에만 있고 repo에는 없다
    remote = join(root, 'remote.git');
    const author = join(root, 'author');
    mkdirSync(author);
    sh(`git init -q --bare '${remote}' && git init -q`, root, author);
    sh('git commit -q --allow-empty -m pr', root, author);
    sh(`git push -q '${remote}' HEAD:refs/pull/5/head`, root, author);
    prSha = sh('git rev-parse HEAD', root, author);
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const create = (tmp: string, sha = sh('git rev-parse HEAD', root)): string =>
    sh(
      block('worktree add')
        .replaceAll('<headSha>', sha)
        .replaceAll('<baseRemote>', remote)
        .replaceAll('<번호>', '5'),
      tmp,
    );

  it('레포 밖에 워크트리를 만들고 checkout 훅은 돌리지 않는다', () => {
    const path = create(root).split('\n')[0]!;
    expect(path.startsWith(join(realpathSync(root), 'gestalt-evidence.'))).toBe(true);
    expect(existsSync(join(path, '.git'))).toBe(true);
    expect(existsSync(join(root, 'hook-ran'))).toBe(false);
  });

  it('커밋이 로컬에 없으면 PR ref에서 받아 그 커밋을 꺼낸다', () => {
    const path = create(root, prSha).split('\n')[0]!;
    expect(sh('git rev-parse HEAD', root, path)).toBe(prSha);
  });

  it('받아도 없는 커밋이면 실패를 알리고 임시 폴더를 남기지 않는다', () => {
    const tmp = mkdtempSync(join(root, 'tmp-'));
    expect(create(tmp, '0'.repeat(40))).toContain('EVIDENCE_WORKTREE_FAILED');
    expect(readdirSync(tmp)).toEqual([]);
  });

  it('임시 폴더를 못 만들면 멈추고 레포 안에 아무것도 만들지 않는다', () => {
    expect(create(join(root, 'missing'))).toBe('EVIDENCE_WORKTREE_FAILED');
    expect(existsSync(join(repo, 'head'))).toBe(false);
  });
});
