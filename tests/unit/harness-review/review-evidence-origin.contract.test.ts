import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeBlockContainingIn, loadSkillBody } from '../../helpers/skill-section.js';

const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8');
const review = loadSkillBody('plugin/skills/review/SKILL.md', read);
const HEADING = '### 3.8단계: 실행 증거 (critical, high 이슈만)';
const block = (needle: string): string => codeBlockContainingIn(review, HEADING, needle);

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
  const commit = (cwd: string, name: string): string => {
    writeFileSync(join(cwd, name), name);
    git(cwd, 'add', name);
    git(cwd, 'commit', '-qm', name);
    return git(cwd, 'rev-parse', 'HEAD');
  };
  // 문서에 적힌 명령을 그대로 꺼내 자리 표시만 채워 돌린다
  const runDoc = (needle: string, values: Record<string, string>): string => {
    const script = Object.entries(values).reduce(
      (text, [key, value]) => text.replaceAll(`<${key}>`, value),
      block(needle),
    );
    return run(clone, 'sh', '-c', `${script}\ntrue`);
  };
  const sameRepo = (headSha: string, baseRemote = 'origin'): string =>
    runDoc('git ls-remote --heads', { headSha, baseRemote });
  const forkMark = (headRef: string, baseRemote = 'origin'): string =>
    runDoc('refs/pull/*/head', {
      headRef,
      baseRemote,
      headSha: git(clone, 'rev-parse', headRef),
      baseSha: git(clone, 'rev-parse', 'origin/main'),
    });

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
    commit(author, 'fork.txt');
    git(author, 'push', '-q', 'origin', 'HEAD:refs/pull/7/head');

    git(root, 'clone', '-q', base, clone);
    git(
      clone,
      'config',
      '--add',
      'remote.origin.fetch',
      '+refs/pull/*/head:refs/remotes/origin/pr/*',
    );
    git(clone, 'fetch', '-q', 'origin');
    git(clone, 'branch', '-q', '--no-track', 'pr7', 'origin/pr/7');
    git(clone, 'checkout', '-q', '-b', 'pulled', 'origin/main');
    git(clone, 'pull', '-q', '--ff-only', 'origin', 'pull/7/head');
    git(clone, 'checkout', '-q', '--no-track', '-b', 'mine', 'origin/main');
    commit(clone, 'mine.txt');
  }, 60_000);

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('base 저장소의 브랜치에 있는 커밋만 SAME_REPO다', () => {
    const middle = git(clone, 'rev-parse', 'origin/feat/same~1');
    expect(sameRepo(git(clone, 'rev-parse', 'origin/feat/same'))).toBe('SAME_REPO');
    expect(sameRepo(middle)).toBe('SAME_REPO');
    expect(sameRepo(middle, base)).toBe('SAME_REPO');
  });

  it('포크 커밋은 추적 ref나 upstream이 있어도 SAME_REPO가 아니다', () => {
    expect(git(clone, 'branch', '-r', '--contains', 'pr7')).toContain('origin/pr/7');
    expect(sameRepo(git(clone, 'rev-parse', 'pr7'))).toBe('');

    expect(git(clone, 'config', 'branch.pulled.merge')).toBe('refs/heads/main');
    expect(sameRepo(git(clone, 'rev-parse', 'pulled'))).toBe('');
  });

  it('푸시하지 않은 커밋과 조회 실패도 SAME_REPO가 아니다', () => {
    expect(sameRepo(git(clone, 'rev-parse', 'mine'))).toBe('');
    expect(sameRepo(git(clone, 'rev-parse', 'origin/feat/same'), 'no-such-remote')).toBe('');
  });

  it('로컬 PR은 포크 PR의 커밋이 들어 있거나 조회가 실패할 때만 포크 표시가 나온다', () => {
    git(clone, 'branch', '-q', 'same', 'origin/feat/same');
    expect(forkMark('mine')).not.toContain('FORK_');
    expect(forkMark('same')).not.toContain('FORK_');

    const forkSha = git(clone, 'rev-parse', 'pr7');
    expect(forkMark('pr7')).toContain(`FORK_COMMIT ${forkSha}`);
    git(clone, 'checkout', '-q', '--no-track', '-b', 'on-fork', 'pr7');
    commit(clone, 'on-fork.txt');
    expect(forkMark('on-fork')).toContain(`FORK_COMMIT ${forkSha}`);

    expect(forkMark('mine', 'no-such-remote')).toContain('FORK_CHECK_FAILED');
  });
});
