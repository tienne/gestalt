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
import { checkoutPrHead } from '#local-pr/local-pr/git.js';
import { codeBlockContainingIn, loadSkillBody } from '../../helpers/skill-section.js';

const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8');
const review = loadSkillBody('plugin/skills/review/SKILL.md', read);
const HEADING = '### 3.8단계: 실행 증거 (critical, high 이슈만)';
const CHECKOUT = '### 1.1단계: 로컬 PR 코드를 실물로 떼어내기 (`prTarget: "local"`일 때만)';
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

describe('실행 증거 단계의 저장소 확인 명령', { timeout: 60_000 }, () => {
  const ACME = 'git@github.com:acme/app.git';
  const FORK = 'git@github.com:someone/app.git';
  let root: string;
  let clone: string;
  let author: string;
  let stubbed: NodeJS.ProcessEnv;

  const run = (cwd: string, command: string, ...args: string[]): string =>
    execFileSync(command, args, { cwd, env: stubbed, encoding: 'utf8', stdio: 'pipe' }).trim();
  const git = (cwd: string, ...args: string[]): string => run(cwd, 'git', ...args);
  const commit = (cwd: string, name: string, message = name): string => {
    writeFileSync(join(cwd, name), name);
    git(cwd, 'add', name);
    git(cwd, 'commit', '-qm', message);
    return git(cwd, 'rev-parse', 'HEAD');
  };
  // 저장소마다 gh가 낼 답. null이면 조회 실패다
  const answer = (repo: string, value: string | null): void => {
    const file = join(root, 'answers', repo.replace('/', '_'));
    if (value === null) rmSync(file, { force: true });
    else writeFileSync(file, `${value}\n`);
  };
  const asked = (): string => readFileSync(join(root, 'asked'), 'utf8').trim();
  // 문서에 적힌 명령을 그대로 꺼내 자리 표시만 채워 돌린다
  const runLoop = (headSha: string, cwd = clone, target?: string): string => {
    const script = block('gh repo view').replaceAll('<headSha>', headSha);
    if (target === undefined) return run(cwd, 'sh', '-c', script);
    // github은 문서대로 원격 목록 자리에 baseRemote 하나만 넣는다
    expect(script).toContain('for remote in $(git remote); do');
    return run(cwd, 'sh', '-c', script.replace('$(git remote)', `'${target}'`));
  };
  const check = (rev: string, target?: string): string =>
    runLoop(git(clone, 'rev-parse', rev), clone, target);
  const branchFrom = (name: string, start: string): void => {
    git(clone, 'checkout', '-q', '--no-track', '-b', name, start);
  };

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'evidence-origin-'));
    clone = join(root, 'clone');
    author = join(root, 'author');
    for (const dir of ['bin', 'answers', 'server/acme', 'server/someone', 'author'])
      mkdirSync(join(root, dir), { recursive: true });
    stubbed = { ...env, PATH: `${join(root, 'bin')}:${process.env.PATH}` };
    const stub = (name: string, body: string): void =>
      writeFileSync(join(root, 'bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    stub(
      'gh',
      `[ "$1 $2" = "api user" ] && { [ -z "$GH_LOGGED_OUT" ] && echo me && exit; echo '{"message":"Bad credentials"}'; exit 1; }\necho "$3" >> '${root}/asked'\ncat "${root}/answers/$(echo "\${3#github.com/}" | tr / _)"`,
    );
    // -G는 별칭을 풀고 그 밖에는 github.com 접속을 로컬 bare 저장소로 돌린다
    stub(
      'ssh',
      [
        'if [ "$1" = -G ]; then',
        '  case "$2" in work) echo "hostname github.com" ;; *) echo "hostname $2" ;; esac',
        '  exit',
        'fi',
        'for command; do :; done',
        `cd '${root}/server' && eval "$command"`,
      ].join('\n'),
    );
    answer('acme/app', 'false WRITE');
    answer('someone/app', 'true READ');

    git(root, 'init', '-q', '--bare', '-b', 'main', 'server/acme/app.git');
    git(root, 'init', '-q', '--bare', '-b', 'main', 'server/someone/app.git');
    git(author, 'init', '-q', '-b', 'main');
    git(author, 'remote', 'add', 'origin', ACME);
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
    git(author, 'push', '-q', FORK, 'HEAD:refs/heads/feat');
    git(author, 'checkout', '-q', '-b', 'fork-still', 'main');
    commit(author, 'fork-still.txt');
    git(author, 'push', '-q', 'origin', 'HEAD:refs/pull/8/head');

    git(root, 'clone', '-q', ACME, clone);
    const prRefs = '+refs/pull/*/head:refs/remotes/origin/pr/*';
    git(clone, 'config', '--add', 'remote.origin.fetch', prRefs);
    git(clone, 'fetch', '-q', 'origin');
    // 받아 둔 뒤 포크 작성자가 커밋을 더 올려 PR ref가 옮겨 간 상태
    git(author, 'checkout', '-q', 'fork');
    commit(author, 'fork-more.txt');
    git(author, 'push', '-q', 'origin', 'HEAD:refs/pull/7/head');
  }, 60_000);

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('쓰기 권한이 있는 저장소의 브랜치에 있는 커밋은 누가 썼든 SAME_REPO다', () => {
    for (const access of ['false WRITE', 'false MAINTAIN', 'false ADMIN']) {
      answer('acme/app', access);
      expect(check('origin/feat/same')).toBe('SAME_REPO');
    }
    answer('acme/app', 'false WRITE');
    expect(check('origin/feat/same~1')).toBe('SAME_REPO');
    expect(check('origin/feat/same~1', 'origin')).toBe('SAME_REPO');
    // baseRemote는 원격 이름 대신 URL일 수도 있다
    expect(check('origin/feat/same~1', ACME)).toBe('SAME_REPO');
  });

  it('쓰기 권한이 없거나 포크이거나 확인하지 못하면 등록된 원격이어도 SAME_REPO가 아니다', () => {
    const expected: [string | null, string][] = [
      ['false READ', 'NO_WRITE acme/app me'],
      ['false TRIAGE', 'NO_WRITE acme/app me'],
      ['false null', 'NO_WRITE acme/app me'],
      ['false ', 'NO_WRITE acme/app me'],
      ['true READ', 'FORK acme/app'],
      ['true ADMIN', 'FORK acme/app'],
      ['null null', 'CHECK_FAILED acme/app me'],
      ['', 'CHECK_FAILED acme/app me'],
      [null, 'CHECK_FAILED acme/app me'],
    ];
    for (const [value, output] of expected) {
      answer('acme/app', value);
      expect(check('origin/feat/same')).toBe(output);
      expect(check('origin/feat/same', ACME)).toBe(output);
    }
    answer('acme/app', 'false WRITE');
  });

  it('계정을 조회하지 못하면 오류 본문을 계정 이름으로 내지 않는다', () => {
    stubbed.GH_LOGGED_OUT = '1';
    answer('acme/app', null);
    expect(check('origin/feat/same')).toBe('CHECK_FAILED acme/app');
    answer('acme/app', 'false READ');
    expect(check('origin/feat/same')).toBe('NO_WRITE acme/app');
    delete stubbed.GH_LOGGED_OUT;
    answer('acme/app', 'false WRITE');
  });

  it('쓰기 권한이 없는 저장소에서는 브랜치를 받지 않는다', () => {
    git(author, 'checkout', '-q', '-b', 'unread', 'main');
    const headSha = commit(author, 'unread.txt');
    git(author, 'push', '-q', 'origin', 'unread');
    answer('acme/app', 'false READ');
    expect(runLoop(headSha)).toBe('NO_WRITE acme/app me');
    expect(() => git(clone, 'cat-file', '-e', headSha)).toThrow();
    // 권한이 있으면 마지막 fetch 뒤에 올라온 커밋도 받아서 확인한다
    answer('acme/app', 'false WRITE');
    expect(runLoop(headSha)).toBe('SAME_REPO');
  });

  it('원격이 여럿이면 커밋이 실제로 올라간 저장소로 판정한다', () => {
    git(clone, 'remote', 'add', 'a-fork', FORK);
    git(clone, 'fetch', '-q', 'a-fork');
    expect(check('a-fork/feat').split('\n')).toEqual(['FORK someone/app', 'NOT_PUSHED acme/app']);
    expect(check('origin/feat/same').split('\n')).toEqual(['FORK someone/app', 'SAME_REPO']);
    // 포크가 아닌 새 저장소에 올린 코드도 쓰기 권한이 없으면 막힌다
    answer('someone/app', 'false READ');
    expect(check('a-fork/feat').split('\n')).toEqual([
      'NO_WRITE someone/app me',
      'NOT_PUSHED acme/app',
    ]);
    expect(check('a-fork/feat', 'a-fork')).toBe('NO_WRITE someone/app me');

    git(clone, 'remote', 'rename', 'origin', 'upstream');
    expect(check('upstream/feat/same')).toContain('SAME_REPO');
    git(clone, 'remote', 'rename', 'upstream', 'origin');
    git(clone, 'remote', 'remove', 'a-fork');
    answer('someone/app', 'true READ');
  });

  it('여기서 직접 쓴 커밋도 원격 브랜치에 올리기 전에는 SAME_REPO가 아니다', () => {
    branchFrom('mine', 'origin/main');
    commit(clone, 'mine.txt');
    expect(check('mine')).toBe('NOT_PUSHED acme/app');

    git(clone, 'merge', '-q', '--no-edit', 'origin/feat/same');
    expect(check('mine')).toBe('NOT_PUSHED acme/app');

    git(clone, 'push', '-q', 'origin', 'mine');
    expect(check('mine')).toBe('SAME_REPO');
    expect(check('mine~1')).toBe('SAME_REPO');
  });

  it('PR ref로 받아 둔 포크 커밋은 SAME_REPO가 아니다', () => {
    // 원격 PR ref가 지금도 가리키는 커밋이어야 refs/heads 제한을 검사한다
    const still = git(clone, 'rev-parse', 'origin/pr/8');
    expect(git(clone, 'ls-remote', 'origin', 'refs/pull/8/head')).toContain(still);
    expect(check('origin/pr/8')).toBe('NOT_PUSHED acme/app');
    // 받아 둔 뒤 원격에서 옮겨 간 커밋
    const moved = git(clone, 'rev-parse', 'origin/pr/7');
    expect(git(clone, 'ls-remote', 'origin')).not.toContain(moved);
    expect(check('origin/pr/7')).toBe('NOT_PUSHED acme/app');
  });

  it('포크 커밋을 어떤 방법으로 들여와도 SAME_REPO가 아니다', () => {
    const start = (name: string): void => branchFrom(name, 'origin/main');
    start('ff');
    git(clone, 'merge', '-q', '--ff-only', 'origin/pr/7');
    expect(check('ff')).toBe('NOT_PUSHED acme/app');

    commit(clone, 'on-fork.txt');
    expect(check('ff')).toBe('NOT_PUSHED acme/app');

    start('picked');
    git(clone, 'cherry-pick', '-n', 'origin/pr/7');
    git(clone, 'commit', '-qm', '직접 쓴 것처럼 고친 메시지');
    expect(check('picked')).toBe('NOT_PUSHED acme/app');

    start('squashed');
    git(clone, 'merge', '-q', '--squash', 'origin/pr/7');
    git(clone, 'commit', '-qm', '직접 쓴 것처럼 고친 메시지');
    expect(check('squashed')).toBe('NOT_PUSHED acme/app');
  });

  it('원격 브랜치가 앞서갔어도 먼저 받아서 SAME_REPO다', () => {
    const stale = join(root, 'stale');
    git(root, 'clone', '-q', ACME, stale);
    git(author, 'checkout', '-q', '-b', 'ahead', 'main');
    const headSha = commit(author, 'ahead-1.txt');
    git(author, 'push', '-q', 'origin', 'ahead');
    git(stale, 'fetch', '-q', 'origin');
    commit(author, 'ahead-2.txt');
    git(author, 'push', '-q', 'origin', 'ahead');
    expect(runLoop(headSha, stale)).toBe('SAME_REPO');
  });

  it('조회가 실패하거나 값이 비면 SAME_REPO를 내지 않는다', () => {
    expect(check('origin/feat/same', 'no-such-remote')).toBe('');
    expect(check('origin/feat/same', '')).toBe('');
    expect(runLoop('0'.repeat(40))).toBe('NOT_PUSHED acme/app');
    answer('acme/gone', 'false WRITE');
    expect(check('origin/feat/same', 'git@github.com:acme/gone.git')).toBe('NOT_PUSHED acme/gone');
    const empty = join(root, 'no-remote');
    mkdirSync(empty);
    git(empty, 'init', '-q');
    expect(runLoop('0'.repeat(40), empty)).toBe('');
  });

  // 권한이 없다는 답을 주면 원격에 접속하기 전에 끝난다
  it.each([
    'https://github.com/acme/read.git',
    'https://user@github.com/acme/read',
    'git@github.com:acme/read.git',
    'ssh://git@github.com/acme/read.git',
    'ssh://git@ssh.github.com:443/acme/read.git',
    'git@work:acme/read.git',
  ])('원격 주소에서 저장소를 찾아 권한을 묻는다: %s', (url) => {
    answer('acme/read', 'false READ');
    rmSync(join(root, 'asked'), { force: true });
    expect(check('origin/main', url)).toBe('NO_WRITE acme/read me');
    expect(asked()).toBe('github.com/acme/read');
  });

  it.each([
    ['GitHub이 아닌 원격', 'https://gitlab.example.com/acme/app.git'],
    ['별칭이 아닌 다른 SSH 호스트', 'git@example.com:acme/app.git'],
    ['github.com으로 끝나는 다른 호스트', 'https://notgithub.com/acme/app.git'],
    ['호스트가 github.com인 HTTP 주소', 'http://github.com/acme/app.git'],
    ['로컬 경로', '/srv/github.com/acme/app.git'],
    ['명령이 든 주소', 'https://github.com/acme/$(touch pwned).git'],
  ])('%s이면 아무것도 내지 않는다', (_, url) => {
    rmSync(join(root, 'asked'), { force: true });
    git(clone, 'remote', 'add', 'odd', url);
    expect(check('origin/main', 'odd')).toBe('');
    git(clone, 'remote', 'remove', 'odd');
    expect(existsSync(join(root, 'asked'))).toBe(false);
    expect(existsSync(join(clone, 'pwned'))).toBe(false);
  });

  it('GitHub PR 조회는 PR이 열린 저장소에 묻고 head 커밋을 함께 낸다', () => {
    const script = block('gh pr view')
      .replaceAll('<번호>', '7')
      .replaceAll('<owner>', 'acme')
      .replaceAll('<repo>', 'app');
    const bin = join(root, 'pr-bin');
    mkdirSync(bin);
    // 정해 둔 JSON에 문서가 넘긴 --jq 필터를 그대로 적용한다
    writeFileSync(
      join(bin, 'gh'),
      [
        '#!/bin/sh',
        '[ "$1 $2 $3 $5" = "pr view 7 github.com/acme/app" ] || exit 1',
        'while [ "$#" -gt 1 ]; do [ "$1" = --jq ] && filter="$2"; shift; done',
        'printf %s "$PR_JSON" | jq -r "$filter"',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    const query = (isCrossRepository: boolean): string =>
      execFileSync('sh', ['-c', script], {
        env: {
          ...env,
          PATH: `${bin}:${process.env.PATH}`,
          PR_JSON: JSON.stringify({ isCrossRepository, headRefOid: 'a'.repeat(40) }),
        },
        encoding: 'utf8',
      }).trim();
    expect(query(false)).toBe(`false ${'a'.repeat(40)}`);
    expect(query(true)).toBe(`true ${'a'.repeat(40)}`);
  });
});

describe('리뷰한 커밋이 PR에 등록된 커밋인지 보는 명령', { timeout: 60_000 }, () => {
  it('고친 커밋을 PR에 올리기 전에는 REVIEWED_HEAD가 안 나온다', () => {
    const root = mkdtempSync(join(tmpdir(), 'evidence-reviewed-'));
    const repo = join(root, 'repo');
    const git = (...args: string[]): string =>
      execFileSync('git', ['-C', repo, ...args], { env, encoding: 'utf8', stdio: 'pipe' }).trim();
    const registered = (): string =>
      git('ls-remote', join(root, 'server.git'), 'refs/heads/feat').split('\t')[0]!;
    const check = (headSha: string, revision = 'HEAD'): string =>
      execFileSync(
        'sh',
        [
          '-c',
          `${block('REVIEWED_HEAD')
            .replaceAll('<리뷰한 리비전>', revision)
            .replaceAll('<headSha>', headSha)}\n:`,
        ],
        { cwd: repo, env, encoding: 'utf8', stdio: 'pipe' },
      ).trim();
    try {
      execFileSync('git', ['init', '-q', '--bare', join(root, 'server.git')], { env });
      execFileSync('git', ['init', '-q', '-b', 'feat', repo], { env });
      // 커밋이 없어 HEAD를 못 푸는데 headSha까지 비어도 같다고 보지 않는다
      expect(check('')).toBe('');
      git('commit', '-q', '--allow-empty', '-m', '고치기 전');
      git('push', '-q', join(root, 'server.git'), 'feat');
      expect(check(registered())).toBe('REVIEWED_HEAD');

      git('commit', '-q', '--allow-empty', '-m', '고친 뒤');
      expect(git('status', '--porcelain')).toBe('');
      expect(check(registered())).toBe('');
      expect(check(registered(), 'feat')).toBe('');
      expect(check(registered(), 'feat~1')).toBe('REVIEWED_HEAD');
      expect(check('')).toBe('');
      expect(check(registered(), 'no-such-branch')).toBe('');

      git('push', '-q', join(root, 'server.git'), 'feat');
      expect(check(registered())).toBe('REVIEWED_HEAD');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('1.1단계의 체크아웃 확인 명령', { timeout: 60_000 }, () => {
  it('확인한 커밋이고 변경이 없을 때만 CHECKOUT_OK다', () => {
    const path = mkdtempSync(join(tmpdir(), 'evidence-checkout-'));
    const git = (...args: string[]): string =>
      execFileSync('git', ['-C', path, ...args], { env, encoding: 'utf8' }).trim();
    const check = (headSha: string, at = path): string =>
      execFileSync(
        'sh',
        [
          '-c',
          `${codeBlockContainingIn(review, CHECKOUT, 'CHECKOUT_OK')
            .replaceAll('<path>', at)
            .replaceAll('<headSha>', headSha)}\n:`,
        ],
        { env, encoding: 'utf8', stdio: 'pipe' },
      ).trim();
    try {
      git('init', '-q');
      expect(check('')).toBe('');
      git('commit', '-q', '--allow-empty', '-m', 'old');
      const old = git('rev-parse', 'HEAD');
      git('commit', '-q', '--allow-empty', '-m', 'new');
      const head = git('rev-parse', 'HEAD');
      expect(check(head)).toBe('CHECKOUT_OK');
      expect(check(old)).toBe('');
      expect(check('')).toBe('');
      for (const sha of [head, '']) expect(check(sha, join(path, 'missing'))).toBe('');
      writeFileSync(join(path, 'left.txt'), 'x');
      expect(check(head)).toBe('');
      // 인덱스가 깨지면 git status가 아무것도 못 찍고 죽는다. 남은 변경이 없는 것으로 보면 안 된다
      writeFileSync(join(path, '.git/index'), 'broken');
      expect(git('rev-parse', 'HEAD')).toBe(head);
      expect(check(head)).toBe('');
    } finally {
      rmSync(path, { recursive: true, force: true });
    }
  });
});

describe('1.1단계 확인 명령에 넣는 headSha', { timeout: 60_000 }, () => {
  it('전에 떼어 둔 워크트리가 PR의 headSha와 다른 커밋이면 막힌다', () => {
    const repo = mkdtempSync(join(tmpdir(), 'evidence-stale-'));
    const git = (...args: string[]): string =>
      execFileSync('git', ['-C', repo, ...args], { env, encoding: 'utf8', stdio: 'pipe' }).trim();
    const check = (path: string, headSha: string): string =>
      execFileSync(
        'sh',
        [
          '-c',
          `${codeBlockContainingIn(review, CHECKOUT, 'CHECKOUT_OK')
            .replaceAll('<path>', path)
            .replaceAll('<headSha>', headSha)}\n:`,
        ],
        { env, encoding: 'utf8', stdio: 'pipe' },
      ).trim();
    try {
      git('init', '-q');
      git('commit', '-q', '--allow-empty', '-m', 'old');
      const old = git('rev-parse', 'HEAD');
      const first = checkoutPrHead(repo, 'abcd1234', old);
      expect(check(first.path, old)).toBe('CHECKOUT_OK');
      git('commit', '-q', '--allow-empty', '-m', 'new');
      const head = git('rev-parse', 'HEAD');

      const again = checkoutPrHead(repo, 'abcd1234', head);
      // 응답의 headSha는 PR의 커밋이 아니라 남아 있던 워크트리의 HEAD다
      expect(again).toEqual({ path: first.path, created: false, headSha: old });
      expect(check(again.path, head)).toBe('');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe('실행 증거 단계의 임시 워크트리 명령', { timeout: 60_000 }, () => {
  let root: string;
  let repo: string;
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
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const create = (tmp: string, sha = sh('git rev-parse HEAD', root)): string =>
    sh(block('worktree add').replaceAll('<headSha>', sha), tmp);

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

  it('로컬에 없는 커밋이면 실패를 알리고 임시 폴더를 남기지 않는다', () => {
    const tmp = mkdtempSync(join(root, 'tmp-'));
    expect(create(tmp, '0'.repeat(40))).toContain('EVIDENCE_WORKTREE_FAILED');
    expect(readdirSync(tmp)).toEqual([]);
  });

  it('임시 폴더를 못 만들면 멈추고 레포 안에 아무것도 만들지 않는다', () => {
    expect(create(join(root, 'missing'))).toBe('EVIDENCE_WORKTREE_FAILED');
    expect(existsSync(join(repo, 'head'))).toBe(false);
  });
});
