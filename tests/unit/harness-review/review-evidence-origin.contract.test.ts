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
const shared = read('plugin/skills/_shared/execution-evidence.md');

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
    runDoc('git rev-list -n 1 --stdin', { headSha: git(clone, 'rev-parse', rev), baseRemote });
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

  it('여기서 직접 쓴 커밋도 원격 브랜치에 올리기 전에는 SAME_REPO가 아니다', () => {
    branchFrom('mine', 'origin/main');
    commit(clone, 'mine.txt');
    expect(origin('mine')).toBe('');

    git(clone, 'merge', '-q', '--no-edit', 'origin/feat/same');
    expect(origin('mine')).toBe('');

    git(clone, 'push', '-q', 'origin', 'mine');
    expect(origin('mine')).toBe('SAME_REPO');
    expect(origin('mine~1')).toBe('SAME_REPO');
  });

  it('PR ref로 받아 둔 포크 커밋은 SAME_REPO가 아니다', () => {
    // 원격 PR ref가 지금도 가리키는 커밋이어야 refs/heads 제한을 검사한다
    const still = git(clone, 'rev-parse', 'origin/pr/8');
    expect(git(clone, 'ls-remote', 'origin', 'refs/pull/8/head')).toContain(still);
    expect(origin('origin/pr/8')).toBe('');
    // 받아 둔 뒤 원격에서 옮겨 간 커밋
    const moved = git(clone, 'rev-parse', 'origin/pr/7');
    expect(git(clone, 'ls-remote', 'origin')).not.toContain(moved);
    expect(origin('origin/pr/7')).toBe('');
  });

  it('포크 커밋을 어떤 방법으로 들여와도 SAME_REPO가 아니다', () => {
    const start = (name: string): void => branchFrom(name, 'origin/main');
    start('ff');
    git(clone, 'merge', '-q', '--ff-only', 'origin/pr/7');
    expect(origin('ff')).toBe('');

    commit(clone, 'on-fork.txt');
    expect(origin('ff')).toBe('');

    start('picked');
    git(clone, 'cherry-pick', '-n', 'origin/pr/7');
    git(clone, 'commit', '-qm', '직접 쓴 것처럼 고친 메시지');
    expect(origin('picked')).toBe('');

    start('squashed');
    git(clone, 'merge', '-q', '--squash', 'origin/pr/7');
    git(clone, 'commit', '-qm', '직접 쓴 것처럼 고친 메시지');
    expect(origin('squashed')).toBe('');
  });

  it('원격 브랜치가 앞서갔어도 문서대로 먼저 받으면 SAME_REPO다', () => {
    const stale = join(root, 'stale');
    const mate = join(root, 'mate');
    git(root, 'clone', '-q', base, stale);
    git(root, 'clone', '-q', base, mate);
    const headSha = git(stale, 'rev-parse', 'origin/feat/same');
    git(mate, 'checkout', '-q', 'feat/same');
    commit(mate, 'more.txt');
    git(mate, 'push', '-q', 'origin', 'feat/same');
    // mine 브랜치가 feat/same의 커밋을 함께 가져 앞서간 상태가 가려지지 않게 지운다
    git(mate, 'push', '-q', 'origin', '--delete', 'mine');

    const check = (baseRemote: string): string =>
      runDoc('git rev-list -n 1 --stdin', { headSha, baseRemote }, stale);
    expect(check('origin')).toBe('');
    // baseRemote는 원격 이름 대신 URL일 수도 있다
    runDoc('git fetch -q --stdin', { baseRemote: base }, stale);
    expect(check(base)).toBe('SAME_REPO');
    expect(check('origin')).toBe('SAME_REPO');
  });

  it('조회가 실패하거나 값이 비면 아무것도 내지 않는다', () => {
    expect(origin('origin/feat/same', 'no-such-remote')).toBe('');
    expect(origin('origin/feat/same', '')).toBe('');
    expect(
      runDoc('git rev-list -n 1 --stdin', { headSha: '0'.repeat(40), baseRemote: 'origin' }),
    ).toBe('');
  });
});

describe('실행 증거 단계의 포크 확인 명령', { timeout: 60_000 }, () => {
  let root: string;
  const sh = (script: string, answers: Record<string, string>): string =>
    execFileSync('sh', ['-c', `${script}\n:`], {
      cwd: root,
      env: { ...env, PATH: `${join(root, 'bin')}:${process.env.PATH}`, ...answers },
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();
  const check = (url: string | null, answer: string): string => {
    sh('git remote remove origin 2>/dev/null', {});
    if (url) execFileSync('git', ['remote', 'add', 'origin', url], { cwd: root, env });
    const script = block('git remote get-url').replaceAll('<baseRemote>', 'origin');
    return sh(script, { REPO_ANSWER: answer });
  };
  const HEAD_SHA = 'a'.repeat(40);
  const checkPr = (prAnswer: string, repoAnswer: string): string[] => {
    const script = block('gh pr view')
      .replaceAll('<번호>', '7')
      .replaceAll('<owner>', 'someone')
      .replaceAll('<repo>', 'app');
    return sh(script, { PR_ANSWER: prAnswer, REPO_ANSWER: repoAnswer }).split('\n');
  };
  const asked = (): string => readFileSync(join(root, 'asked'), 'utf8').trim();

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'evidence-fork-'));
    mkdirSync(join(root, 'bin'));
    execFileSync('git', ['init', '-q', root], { env });
    const stub = (name: string, body: string): void =>
      writeFileSync(join(root, 'bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    // 조회 대상을 남기고 정해 둔 답을 낸다. 답이 비면 조회 실패로 끝난다
    stub(
      'gh',
      [
        'case "$1" in pr) answer="$PR_ANSWER"; echo "$5" > asked-pr ;;',
        '*) answer="$REPO_ANSWER"; echo "$3" > asked ;; esac',
        '[ -n "$answer" ] || exit 1',
        'echo "$answer"',
      ].join('\n'),
    );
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

  it('남의 포크면 저장소 이름을 알리고 내가 관리하는 포크만 ORIGIN_OK다', () => {
    const url = 'https://github.com/someone/app.git';
    expect(check(url, 'true ADMIN')).toBe('ORIGIN_OK');
    for (const answer of ['true READ', 'true WRITE', 'true null'])
      expect(check(url, answer)).toBe('ORIGIN_FORK someone/app');
    expect(check(url, '')).toBe('');
  });

  it('GitHub PR도 PR이 열린 저장소가 남의 포크인지 본다', () => {
    const same = `false ${HEAD_SHA}`;
    expect(checkPr(same, 'false READ')).toEqual([same, 'ORIGIN_OK']);
    expect(checkPr(same, 'true ADMIN')).toEqual([same, 'ORIGIN_OK']);
    expect(checkPr(same, 'true WRITE')).toEqual([same, 'ORIGIN_FORK someone/app']);
    expect(checkPr(same, '')).toEqual([same]);
    expect(asked()).toBe('github.com/someone/app');
    expect(readFileSync(join(root, 'asked-pr'), 'utf8').trim()).toBe('github.com/someone/app');
    // PR 조회가 실패하면 첫 줄이 비어 조건에 맞지 않는다
    expect(checkPr('', 'false READ')).toEqual(['ORIGIN_OK']);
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

describe('실행해도 된다는 답을 남기는 명령', { timeout: 60_000 }, () => {
  let root: string;
  let repo: string;
  let linked: string;
  const sh = (script: string, cwd: string): string =>
    execFileSync('sh', ['-c', `${script}\n:`], {
      cwd,
      env,
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();
  const consent = (needle: string, id: string, cwd: string, answer = ''): string =>
    sh(
      codeBlockContainingIn(shared, '### 실행해도 된다는 답', needle)
        .replaceAll('<로컬 PR id>', id)
        .replaceAll('<답>', answer),
      cwd,
    );

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'evidence-consent-'));
    repo = join(root, 'repo');
    linked = join(root, 'linked');
    mkdirSync(repo);
    sh(`git init -q && git commit -q --allow-empty -m a && git worktree add -q '${linked}'`, repo);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('답은 그 로컬 PR에만 쓰이고 다른 워크트리에서도 읽힌다', () => {
    expect(consent('cat "$consent"', '0a1b2c3d', linked)).toBe('');
    consent('mkdir -p', '0a1b2c3d', linked, 'yes acme/app');
    expect(consent('cat "$consent"', '0a1b2c3d', linked)).toBe('yes acme/app');
    expect(consent('cat "$consent"', '0a1b2c3d', repo)).toBe('yes acme/app');
    expect(consent('cat "$consent"', '99999999', repo)).toBe('');
  });

  it('git이 추적하지 않는 자리라 PR에 든 같은 이름의 파일은 답이 되지 않는다', () => {
    consent('mkdir -p', '0a1b2c3d', linked, 'yes');
    expect(sh('git status --porcelain --untracked-files=all', linked)).toBe('');
    for (const cwd of [repo, linked]) {
      mkdirSync(join(cwd, 'gestalt-run-consent'), { recursive: true });
      writeFileSync(join(cwd, 'gestalt-run-consent/11111111'), 'yes');
      expect(consent('cat "$consent"', '11111111', cwd)).toBe('');
    }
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
