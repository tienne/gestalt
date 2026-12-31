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
  const runDoc = (needle: string, values: Record<string, string>, cwd = clone): string => {
    const script = Object.entries(values).reduce(
      (text, [key, value]) => text.replaceAll(`<${key}>`, value),
      block(needle),
    );
    return run(cwd, 'sh', '-c', `${script}\n:`);
  };
  const origin = (rev: string, baseRemote = 'origin'): string =>
    runDoc('git rev-list --stdin', { headSha: git(clone, 'rev-parse', rev), baseRemote });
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
    git(author, 'checkout', '-q', '-b', 'fork-still', 'main');
    commit(author, 'fork-still.txt');
    git(author, 'push', '-q', 'origin', 'HEAD:refs/pull/8/head');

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

  it('PR ref가 그대로 남아 있는 포크 커밋도 SAME_REPO로 보지 않는다', () => {
    const forkSha = git(clone, 'rev-parse', 'origin/pr/8');
    // 원격 PR ref가 지금도 이 커밋을 가리키는 상태여야 refs/heads 제한을 검사한다
    expect(git(clone, 'ls-remote', 'origin', 'refs/pull/8/head')).toContain(forkSha);
    expect(origin('origin/pr/8')).toBe(`NOT_MINE ${forkSha}`);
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

  // rebase나 pull --rebase가 충돌로 멈춘 자리를 git commit으로 푼다
  const commitInRebase = (cwd: string, ...args: string[]): void => {
    expect(() => git(cwd, ...args)).toThrow();
    writeFileSync(join(cwd, 'same-1.txt'), '합친 내용');
    git(cwd, 'add', 'same-1.txt');
    git(cwd, 'commit', '-q', '--no-edit');
  };
  const rebaseWithCommit = (cwd: string, ...args: string[]): void => {
    commitInRebase(cwd, ...args);
    git(cwd, 'rebase', '--continue');
  };
  const forkConflict = (name: string): void => {
    branchFrom(`${name}-src`, 'origin/main');
    writeFileSync(join(clone, 'same-1.txt'), '포크 내용');
    git(clone, 'add', 'same-1.txt');
    // 포크에서 받은 커밋처럼 이 clone의 reflog에 commit 기록을 남기지 않는다
    const tree = git(clone, 'write-tree');
    const sha = git(clone, 'commit-tree', tree, '-p', 'origin/main', '-m', 'evil');
    git(clone, 'reset', '-q', '--hard', sha);
  };

  it.each([
    ['rebase', ['rebase', 'origin/feat/same']],
    ['pull --rebase', ['pull', '-q', '--rebase', 'origin', 'feat/same']],
  ])('%s 충돌을 git commit으로 푼 포크 커밋도 내 것으로 안 본다', (name, args) => {
    const branch = `conflict-${name.replace(/\W+/g, '-')}`;
    forkConflict(branch);
    rebaseWithCommit(clone, ...args);
    expect(git(clone, 'log', '-g', '-3', '--format=%gs', 'HEAD')).toContain('commit: evil');
    expect(origin(`${branch}-src`)).toBe(`NOT_MINE ${git(clone, 'rev-parse', 'HEAD')}`);
  });

  it('다른 워크트리에서 한 rebase도 알아본다', () => {
    forkConflict('elsewhere');
    git(clone, 'checkout', '-q', '--detach');
    const other = join(root, 'other');
    git(clone, 'worktree', 'add', '-q', other, 'elsewhere-src');
    rebaseWithCommit(other, 'rebase', 'origin/feat/same');
    expect(origin('elsewhere-src')).toBe(`NOT_MINE ${git(other, 'rev-parse', 'HEAD')}`);
  });

  it('끝나지 않았거나 --quit한 rebase에서 git commit한 포크 커밋도 내 것으로 안 본다', () => {
    forkConflict('unfinished');
    git(clone, 'checkout', '-q', '--detach');
    // 끝나지 않은 rebase 기록이 clone의 HEAD reflog에 남지 않게 워크트리를 따로 쓴다
    const other = join(root, 'unfinished');
    git(clone, 'worktree', 'add', '-q', other, 'unfinished-src');
    // rebase를 시작하기 전에 커밋해 이 워크트리의 HEAD reflog에만 남은 커밋
    git(other, 'checkout', '-q', '--detach', 'origin/main');
    const before = commit(other, 'before.txt');
    git(other, 'checkout', '-q', 'unfinished-src');
    commitInRebase(other, 'rebase', 'origin/feat/same');
    const evil = git(other, 'rev-parse', 'HEAD');
    expect(origin(evil)).toBe(`NOT_MINE ${evil}`);
    expect(origin(before)).toBe('SAME_REPO');

    git(other, 'rebase', '--quit');
    git(other, 'checkout', '-q', '-b', 'after-quit');
    expect(origin('after-quit')).toBe(`NOT_MINE ${evil}`);

    git(other, 'checkout', '-q', '--no-track', '-b', 'fresh', 'origin/main');
    commit(other, 'fresh.txt');
    expect(origin('fresh')).toBe('SAME_REPO');
  });

  it('브랜치 이름에 괄호가 있어도 끝나지 않은 pull --rebase를 알아본다', () => {
    git(clone, 'push', '-q', 'origin', 'origin/feat/same:refs/heads/feat(x)');
    forkConflict('paren');
    git(clone, 'checkout', '-q', '--detach');
    const other = join(root, 'paren');
    git(clone, 'worktree', 'add', '-q', other, 'paren-src');
    commitInRebase(other, 'pull', '-q', '--rebase', 'origin', 'feat(x)');
    const evil = git(other, 'rev-parse', 'HEAD');
    expect(origin(evil)).toBe(`NOT_MINE ${evil}`);

    git(other, 'rebase', '--quit');
    git(other, 'checkout', '-q', '-b', 'paren-quit');
    expect(origin('paren-quit')).toBe(`NOT_MINE ${evil}`);
    git(other, 'checkout', '-q', '--no-track', '-b', 'paren-fresh', 'origin/main');
    commit(other, 'paren-fresh.txt');
    expect(origin('paren-fresh')).toBe('SAME_REPO');
    // 남겨 두면 feat/same의 커밋을 함께 가진 브랜치라 앞서간 원격 테스트가 가려진다
    git(clone, 'push', '-q', 'origin', '--delete', 'feat(x)');
  });

  it('rebase한 기록이 섞여 있어도 그 밖에서 직접 커밋한 것은 SAME_REPO다', () => {
    // 브랜치를 지워 HEAD reflog에만 남은 커밋
    branchFrom('deleted', 'origin/main');
    commit(clone, 'deleted.txt');
    git(clone, 'checkout', '-q', '--no-track', '-b', 'kept');
    git(clone, 'branch', '-q', '-D', 'deleted');
    // 워크트리를 지워 브랜치 reflog에만 남은 커밋
    const gone = join(root, 'gone');
    git(clone, 'worktree', 'add', '-q', '--no-track', '-b', 'z-gone', gone, 'origin/main');
    commit(gone, 'gone.txt');
    git(clone, 'worktree', 'remove', gone);

    forkConflict('mixed');
    rebaseWithCommit(clone, 'pull', '-q', '--rebase', 'origin', 'feat/same');
    expect(origin('kept')).toBe('SAME_REPO');
    expect(origin('z-gone')).toBe('SAME_REPO');
  });

  it('원격 브랜치가 앞서갔어도 문서대로 먼저 받으면 SAME_REPO다', () => {
    const upstream = join(root, 'upstream.git');
    const mate = join(root, 'mate');
    const stale = join(root, 'stale');
    git(root, 'clone', '-q', '--bare', base, upstream);
    // main과 feat/same의 커밋을 함께 가진 브랜치가 남아 있으면 앞서간 상태가 가려진다
    git(upstream, 'branch', '-q', '-D', 'later');
    git(root, 'clone', '-q', upstream, mate);
    git(root, 'clone', '-q', upstream, stale);
    for (const start of ['main', 'feat/same']) {
      git(stale, 'checkout', '-q', '--no-track', '-b', `on-${start}`, `origin/${start}`);
      commit(stale, 'stacked.txt', `on ${start}`);
      git(mate, 'checkout', '-q', start);
      commit(mate, `more-${start.replace('/', '-')}.txt`);
      git(mate, 'push', '-q', 'origin', start);
    }
    const check = (branch: string, baseRemote: string): string => {
      const headSha = git(stale, 'rev-parse', branch);
      return runDoc('git rev-list --stdin', { headSha, baseRemote }, stale);
    };
    expect(check('on-main', 'origin')).toContain('NOT_MINE');
    expect(check('on-feat/same', 'origin')).toContain('NOT_MINE');

    // baseRemote는 원격 이름 대신 URL일 수도 있다
    runDoc('git fetch -q --stdin', { baseRemote: upstream }, stale);
    expect(check('on-main', upstream)).toBe('SAME_REPO');
    expect(check('on-feat/same', 'origin')).toBe('SAME_REPO');
  });

  it('조회가 실패하거나 값이 비면 아무것도 내지 않는다', () => {
    expect(origin('origin/feat/same', 'no-such-remote')).toBe('');
    expect(origin('origin/feat/same', '')).toBe('');
    expect(runDoc('git rev-list --stdin', { headSha: '0'.repeat(40), baseRemote: 'origin' })).toBe(
      '',
    );
  });
});

describe('실행 증거 단계의 포크 원격 확인 명령', { timeout: 60_000 }, () => {
  let root: string;
  const check = (url: string | null, answer: string): string => {
    execFileSync('sh', ['-c', 'git remote remove origin 2>/dev/null; :'], { cwd: root, env });
    if (url) execFileSync('git', ['remote', 'add', 'origin', url], { cwd: root, env });
    const script = block('gh repo view').replaceAll('<baseRemote>', 'origin');
    return execFileSync('sh', ['-c', `${script}\n:`], {
      cwd: root,
      env: { ...env, PATH: `${join(root, 'bin')}:${process.env.PATH}`, GH_ANSWER: answer },
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();
  };
  const asked = (): string => readFileSync(join(root, 'asked'), 'utf8').trim();

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'evidence-fork-'));
    mkdirSync(join(root, 'bin'));
    execFileSync('git', ['init', '-q', root], { env });
    const stub = (name: string, body: string): void =>
      writeFileSync(join(root, 'bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    // 조회 대상을 남기고 정해 둔 답을 낸다. 답이 비면 조회 실패로 끝난다
    stub('gh', 'echo "$3" > asked\n[ -n "$GH_ANSWER" ] || exit 1\necho "$GH_ANSWER"');
    stub('ssh', 'case "$2" in work) echo "hostname github.com" ;; *) echo "hostname $2" ;; esac');
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it.each([
    'https://github.com/acme/app.git',
    'https://user@github.com/acme/app',
    'git@github.com:acme/app.git',
    'ssh://git@github.com/acme/app.git',
    'ssh://git@ssh.github.com:443/acme/app.git',
    'git@work:acme/app.git',
  ])('포크가 아니면 ORIGIN_OK다: %s', (url) => {
    expect(check(url, 'false READ')).toBe('ORIGIN_OK');
    expect(asked()).toBe('github.com/acme/app');
  });

  it('포크면 내가 관리하는 포크일 때만 ORIGIN_OK다', () => {
    const url = 'https://github.com/someone/app.git';
    expect(check(url, 'true ADMIN')).toBe('ORIGIN_OK');
    for (const answer of ['true READ', 'true WRITE', 'true null', '']) {
      expect(check(url, answer)).toBe('');
    }
  });

  it.each([
    ['GitHub이 아닌 원격', 'https://gitlab.example.com/acme/app.git'],
    ['별칭이 아닌 다른 SSH 호스트', 'git@example.com:acme/app.git'],
    ['github.com으로 끝나는 다른 호스트', 'https://notgithub.com/acme/app.git'],
    ['호스트가 github.com인 HTTP 주소', 'http://github.com/acme/app.git'],
    ['로컬 경로', '/srv/github.com/acme/app.git'],
    ['명령이 든 주소', 'https://github.com/acme/$(touch pwned).git'],
    ['없는 원격', null],
  ])('%s이면 아무것도 내지 않는다', (_, url) => {
    expect(check(url, 'false READ')).toBe('');
    expect(existsSync(join(root, 'pwned'))).toBe(false);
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

  it('재현 테스트가 남아 있어도 워크트리와 임시 폴더를 함께 지운다', () => {
    const tmp = mkdtempSync(join(root, 'cleanup-'));
    const path = create(tmp).split('\n')[0]!;
    writeFileSync(join(path, 'repro.test.ts'), 'x');
    sh(block('worktree remove').replaceAll('<echo한 절대 경로>', path), tmp);
    expect(readdirSync(tmp)).toEqual([]);
    expect(sh('git worktree list --porcelain', tmp)).not.toContain(path);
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
