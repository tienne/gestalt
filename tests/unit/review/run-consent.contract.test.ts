import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../../helpers/cli.js';

const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
};
const LOCAL = ['--local-pr', '3fa9c2e1'];
const OTHER_LOCAL = ['--local-pr', '0b1c2d3e'];
const GITHUB = ['--github', 'acme/app#7'];
const BRANCH = ['--branch', 'feat/x'];

describe('gestalt run-consent', { timeout: 60_000 }, () => {
  let root: string;
  let repo: string;
  let base: string;

  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();
  const commit = (name: string, cwd = repo): string => {
    writeFileSync(join(cwd, name), name);
    git(cwd, 'add', name);
    git(cwd, 'commit', '-qm', name);
    return git(cwd, 'rev-parse', 'HEAD');
  };
  const cli = (args: string[], cwd = repo) => runCli(['run-consent', ...args], { cwd });
  const say = async (args: string[], cwd = repo): Promise<string> => {
    const { status, stdout, stderr } = await cli(args, cwd);
    expect(status, stderr).toBe(0);
    return stdout.trimEnd();
  };
  const check = (target: string[], head: string, cwd = repo) =>
    say(['check', ...target, '--head', head], cwd);
  const save = (target: string[], answer: string, head: string) =>
    say(['save', ...target, '--answer', answer, '--head', head]);
  const extend = (target: string[], from: string, to: string) =>
    say(['extend', ...target, '--from', from, '--to', to]);
  const link = (other: string[], head: string, local = LOCAL) =>
    say(['link', ...local, ...other, '--head', head]);
  const store = () => join(repo, '.git', 'gestalt-run-consent');
  const answerFiles = () => readdirSync(store()).filter((name) => name.endsWith('.json'));
  const breakAll = (content: string) => {
    for (const name of answerFiles()) writeFileSync(join(store(), name), content);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'run-consent-'));
    repo = join(root, 'repo');
    mkdirSync(repo);
    git(repo, 'init', '-qb', 'main');
    base = commit('base');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  describe('답의 범위', () => {
    it('답이 없으면 none이고 저장소에 아무것도 남기지 않는다', async () => {
      expect(await check(LOCAL, base)).toBe('none');
      expect(readdirSync(join(repo, '.git'))).not.toContain('gestalt-run-consent');
    });

    it('yes는 답한 커밋과 그 조상에만 쓴다', async () => {
      const answered = commit('answered');
      expect(await save(LOCAL, 'yes', answered)).toBe('yes');
      expect(await check(LOCAL, answered)).toBe('yes');
      expect(await check(LOCAL, base)).toBe('yes');
      const later = commit('later');
      const { stdout, stderr } = await cli(['check', ...LOCAL, '--head', later]);
      expect(stdout.trimEnd()).toBe('out-of-scope');
      expect(stderr).toContain(answered.slice(0, 9));
    });

    it('갈라진 커밋이나 레포에 없는 커밋은 실행하지 않는다', async () => {
      const answered = commit('answered');
      await save(LOCAL, 'yes', answered);
      git(repo, 'checkout', '-qb', 'side', base);
      expect(await check(LOCAL, commit('side'))).toBe('out-of-scope');
      expect(await check(LOCAL, 'd'.repeat(40))).toBe('out-of-scope');
    });

    it('다른 PR에는 쓰지 않는다', async () => {
      await save(LOCAL, 'yes', base);
      expect(await check(OTHER_LOCAL, base)).toBe('none');
      expect(await check(GITHUB, base)).toBe('none');
      expect(await check(BRANCH, base)).toBe('none');
      await save(GITHUB, 'yes', base);
      expect(await check(['--github', 'acme/app#8'], base)).toBe('none');
      expect(await check(['--github', 'someone/app#7'], base)).toBe('none');
    });

    it('같은 레포의 다른 워크트리도 같은 답을 본다', async () => {
      await save(LOCAL, 'yes', base);
      const other = join(root, 'other');
      git(repo, 'worktree', 'add', '-q', '--detach', other);
      expect(await check(LOCAL, base, other)).toBe('yes');
    });

    it('답은 git이 추적하지 않는 자리에 남는다', async () => {
      await save(LOCAL, 'yes', base);
      expect(git(repo, 'status', '--porcelain', '--ignored')).toBe('');
      expect(answerFiles()).toHaveLength(1);
    });
  });

  describe('extend', () => {
    it('이 워크트리에서 직접 만든 커밋까지 늘린다', async () => {
      await save(LOCAL, 'yes', base);
      commit('fix-1');
      const fixed = commit('fix-2');
      expect(await extend(LOCAL, base, fixed)).toBe('yes');
      expect(await check(LOCAL, fixed)).toBe('yes');
    });

    it('고치기 전 커밋이 답한 범위 밖이면 늘리지 않는다', async () => {
      await save(LOCAL, 'yes', base);
      const theirs = commit('theirs');
      const fixed = commit('fix');
      expect(await extend(LOCAL, theirs, fixed)).toBe('out-of-scope');
      expect(await check(LOCAL, fixed)).toBe('out-of-scope');
    });

    const cloneWithCommit = (): string => {
      const theirs = join(root, 'theirs');
      git(root, 'clone', '-q', repo, theirs);
      const sha = commit('theirs', theirs);
      git(repo, 'fetch', '-q', theirs, 'HEAD');
      return sha;
    };

    it.each([
      ['fast-forward', ['merge', '-q', '--ff-only']],
      ['merge', ['merge', '-q', '--no-ff', '-m', 'merge']],
      ['cherry-pick', ['cherry-pick']],
    ])('%s로 들어온 커밋이 끼면 늘리지 않는다', async (_name, command) => {
      await save(LOCAL, 'yes', base);
      git(repo, ...command, cloneWithCommit());
      const fixed = commit('fix');
      expect(await extend(LOCAL, base, fixed)).toBe('out-of-scope');
    });

    it('reflog가 없으면 늘리지 않는다', async () => {
      git(repo, 'config', 'core.logAllRefUpdates', 'false');
      rmSync(join(repo, '.git', 'logs'), { recursive: true, force: true });
      await save(LOCAL, 'yes', base);
      const fixed = commit('fix');
      const { stdout } = await cli(['extend', ...LOCAL, '--from', base, '--to', fixed]);
      expect(stdout.trimEnd()).not.toBe('yes');
      expect(await check(LOCAL, fixed)).toBe('out-of-scope');
    });

    it('답이 없거나 no면 yes를 만들지 않는다', async () => {
      const fixed = commit('fix');
      expect(await extend(LOCAL, base, fixed)).toBe('none');
      await save(LOCAL, 'no', base);
      expect(await extend(LOCAL, base, fixed)).toBe('no');
      expect(await check(LOCAL, fixed)).toBe('no');
    });
  });

  describe('no와 읽지 못하는 파일', () => {
    it('no는 모든 커밋에 걸리고 yes로 덮이지 않는다', async () => {
      await save(LOCAL, 'no', base);
      expect(await check(LOCAL, commit('later'))).toBe('no');
      expect(await save(LOCAL, 'yes', base)).toBe('no');
      expect(await check(LOCAL, base)).toBe('no');
    });

    it('yes 뒤에 받은 no가 이긴다', async () => {
      await save(LOCAL, 'yes', base);
      expect(await save(LOCAL, 'no', base)).toBe('no');
      expect(await check(LOCAL, base)).toBe('no');
    });

    it('reset하면 그 PR의 답만 지운다', async () => {
      await save(LOCAL, 'no', base);
      await save(OTHER_LOCAL, 'no', base);
      expect(await say(['reset', ...LOCAL])).toBe('none');
      expect(await check(LOCAL, base)).toBe('none');
      expect(await check(OTHER_LOCAL, base)).toBe('no');
    });

    it.each([
      ['빈 파일', ''],
      ['JSON이 아닌 글', 'yes'],
      ['모르는 답', '{"version":1,"target":"local:3fa9c2e1","answer":"maybe"}'],
      ['커밋이 빠진 yes', '{"version":1,"target":"local:3fa9c2e1","answer":"yes","decidedAt":"t"}'],
    ])('%s이면 답이 없는 것으로 본다', async (_name, content) => {
      await save(LOCAL, 'yes', base);
      breakAll(content);
      expect(await check(LOCAL, base)).toBe('none');
      expect(await extend(LOCAL, base, base)).toBe('none');
    });

    it('다른 PR의 답 파일을 옮겨 놓아도 쓰지 않는다', async () => {
      await save(OTHER_LOCAL, 'yes', base);
      const content = readFileSync(join(store(), answerFiles()[0]!), 'utf8');
      await save(LOCAL, 'yes', base);
      breakAll(content);
      expect(await check(LOCAL, base)).toBe('none');
    });
  });

  describe('link', () => {
    it('브랜치에 받아 둔 답을 로컬 PR로 옮기고 브랜치에서는 지운다', async () => {
      await save(BRANCH, 'yes', base);
      expect(await link(BRANCH, base)).toBe('yes');
      expect(await check(LOCAL, base)).toBe('yes');
      expect(await check(BRANCH, base)).toBe('none');
      expect(await link(BRANCH, base, OTHER_LOCAL)).toBe('none');
    });

    it('이어진 GitHub PR과 로컬 PR이 같은 답을 본다', async () => {
      await save(LOCAL, 'yes', base);
      expect(await link(GITHUB, base)).toBe('yes');
      expect(await check(GITHUB, base)).toBe('yes');
      const fixed = commit('fix');
      await extend(GITHUB, base, fixed);
      expect(await check(LOCAL, fixed)).toBe('yes');
      await save(GITHUB, 'no', fixed);
      expect(await check(LOCAL, fixed)).toBe('no');
    });

    it.each([
      ['로컬 PR', LOCAL, GITHUB],
      ['GitHub PR', GITHUB, LOCAL],
    ])('%s 쪽만 no여도 합친 답은 no다', async (_name, no, yes) => {
      await save(no, 'no', base);
      await save(yes, 'yes', base);
      expect(await link(GITHUB, base)).toBe('no');
      expect(await check(LOCAL, base)).toBe('no');
      expect(await check(GITHUB, base)).toBe('no');
    });

    it('못 읽는 답이 있으면 다른 쪽 yes를 옮기지 않는다', async () => {
      await save(LOCAL, 'no', base);
      breakAll('{');
      await save(BRANCH, 'yes', base);
      expect(await link(BRANCH, base)).toBe('none');
      expect(await check(LOCAL, base)).toBe('none');
    });
  });

  describe('인자', () => {
    it.each([
      ['대상 없음', ['check', '--head', 'a'.repeat(40)]],
      ['대상 둘', ['check', ...LOCAL, ...BRANCH, '--head', 'a'.repeat(40)]],
      ['id 형식', ['check', '--local-pr', '../x', '--head', 'a'.repeat(40)]],
      ['PR 형식', ['check', '--github', '7', '--head', 'a'.repeat(40)]],
      ['빈 브랜치', ['check', '--branch', '', '--head', 'a'.repeat(40)]],
      ['줄인 커밋', ['check', ...LOCAL, '--head', 'abc1234']],
      ['모르는 답', ['save', ...LOCAL, '--answer', 'Yes', '--head', 'a'.repeat(40)]],
      ['없는 커밋', ['save', ...LOCAL, '--answer', 'yes', '--head', 'd'.repeat(40)]],
      ['로컬 PR끼리 잇기', ['link', ...LOCAL, '--head', 'a'.repeat(40)]],
    ])('%s이면 stdout을 비우고 실패한다', async (_name, args) => {
      const { status, stdout, stderr } = await cli(args);
      expect(status).toBe(1);
      expect(stdout).toBe('');
      expect(stderr).not.toBe('');
    });

    it('git 레포가 아니면 stdout을 비우고 실패한다', async () => {
      const { status, stdout } = await cli(['check', ...LOCAL, '--head', base], root);
      expect(status).toBe(1);
      expect(stdout).toBe('');
    });
  });
});
