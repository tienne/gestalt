import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { devNull } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { execRunner, type CommandRunner } from '#conductor/conductor/launcher.js';
import {
  readPostDeployChecks,
  resolveDefaultBranchCommit,
} from '#conductor/conductor/post-deploy-config.js';
import { cleanupStateDirs, tempStateDir } from './fixtures.js';

afterEach(() => {
  vi.restoreAllMocks();
  cleanupStateDirs();
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf-8' }).trim();

function initRepo(): string {
  const root = resolve(tempStateDir(), 'repo');
  mkdirSync(root, { recursive: true });
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'test');
  git(root, 'config', 'commit.gpgsign', 'false');
  // 사용자 전역 gitignore에 gestalt.json이 있으면 커밋에서 빠진다
  git(root, 'config', 'core.excludesFile', devNull);
  return root;
}

const writeConfig = (root: string, text: string) => writeFileSync(join(root, 'gestalt.json'), text);

function commitAll(root: string, message = 'commit'): string {
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '--allow-empty', '-m', message);
  return git(root, 'rev-parse', 'HEAD');
}

function commitConfig(root: string, config: unknown): string {
  writeConfig(root, typeof config === 'string' ? config : JSON.stringify(config));
  return commitAll(root);
}

// git을 여러 번 띄우므로 부하가 걸린 머신에서는 기본 5초를 넘긴다
describe('readPostDeployChecks', { timeout: 30_000 }, () => {
  it('고정 커밋에서만 읽고 못 읽은 이유를 구분', async () => {
    const root = initRepo();
    const read = (commit: string, env: 'dev' | 'stage' | 'prod' = 'stage') =>
      readPostDeployChecks(execRunner, root, commit, env);

    const noFile = commitAll(root);
    const noBlock = commitConfig(root, { trustedCommands: ['make verify'] });
    const invalid = commitConfig(root, {
      postDeployChecks: { timeoutSec: 121, environments: { stage: { command: './secret.sh' } } },
    });
    const good = commitConfig(root, {
      postDeployChecks: {
        intervalSec: 120,
        environments: { stage: { command: './health.sh stage', failureThreshold: 3 } },
      },
    });

    // 작업 트리의 명령이 돌면 리뷰를 거치지 않은 명령이 돈다
    writeConfig(
      root,
      JSON.stringify({ postDeployChecks: { environments: { stage: { command: './evil.sh' } } } }),
    );
    expect(await read(good)).toEqual({
      ok: true,
      check: {
        command: './health.sh stage',
        durationSec: 1800,
        intervalSec: 120,
        failureThreshold: 3,
        timeoutSec: 60,
      },
    });
    rmSync(join(root, 'gestalt.json'));
    expect(await read(good)).toMatchObject({ ok: true, check: { command: './health.sh stage' } });

    expect(await read(noFile)).toEqual({ ok: false, reason: 'no-config-file' });
    expect(await read(noBlock)).toEqual({ ok: false, reason: 'no-checks' });
    expect(await read(good, 'prod')).toEqual({ ok: false, reason: 'no-environment' });
    expect(await read('0'.repeat(40))).toEqual({ ok: false, reason: 'commit-unreadable' });
    const bad = await read(invalid);
    expect(bad).toEqual({
      ok: false,
      reason: 'invalid',
      detail: expect.stringContaining('postDeployChecks.timeoutSec') as string,
    });
    expect(JSON.stringify(bad)).not.toContain('secret.sh');
  });

  it('커밋은 있는데 파일 내용을 못 꺼내면 형식 오류가 아니라 커밋을 못 읽은 것으로 본다', async () => {
    const root = initRepo();
    const commit = commitConfig(root, { postDeployChecks: {} });
    const runner: CommandRunner = (cmd, args, opts) =>
      args.includes('show')
        ? Promise.resolve({ code: 1, stdout: '', stderr: '' })
        : execRunner(cmd, args, opts);
    expect(await readPostDeployChecks(runner, root, commit, 'stage')).toEqual({
      ok: false,
      reason: 'commit-unreadable',
    });
  });

  it('gestalt.json이 JSON 객체가 아니면 내용 없이 형식 오류로 돌려준다', async () => {
    const root = initRepo();
    for (const text of ['{"token": secret', '[]']) {
      const r = await readPostDeployChecks(execRunner, root, commitConfig(root, text), 'dev');
      expect(r, text).toMatchObject({ ok: false, reason: 'invalid' });
      expect(JSON.stringify(r)).not.toContain('secret');
    }
  });
});

describe('resolveDefaultBranchCommit', { timeout: 30_000 }, () => {
  /** origin과 그것을 클론한 레포. 클론한 뒤 origin에 커밋이 하나 더 있다 */
  function clonedRepo(branch = 'main') {
    const origin = initRepo();
    git(origin, 'symbolic-ref', 'HEAD', `refs/heads/${branch}`);
    const before = commitAll(origin, 'first');
    const clone = resolve(tempStateDir(), 'clone');
    git(origin, 'clone', '-q', origin, clone);
    git(clone, 'config', 'user.email', 'test@example.com');
    git(clone, 'config', 'user.name', 'test');
    git(clone, 'config', 'commit.gpgsign', 'false');
    const after = commitAll(origin, 'second');
    return { origin, clone, before, after };
  }

  it('origin을 받아 새 커밋을 돌려주고 푸시하지 않은 로컬 커밋은 안 본다', async () => {
    const { clone, after } = clonedRepo();
    const local = commitAll(clone, 'local only');
    const got = await resolveDefaultBranchCommit(execRunner, clone);
    expect(got).toBe(after);
    expect(got).not.toBe(local);
  });

  const dropOriginHead = (clone: string) =>
    git(clone, 'symbolic-ref', '--delete', 'refs/remotes/origin/HEAD');

  it('origin을 못 받으면 한 번만 시도하고 받아 둔 커밋을 돌려준다', async () => {
    const stderr = vi.spyOn(console, 'error').mockReturnValue(undefined);
    const { origin, clone, before } = clonedRepo();
    rmSync(origin, { recursive: true });
    const fetches: Parameters<CommandRunner>[2][] = [];
    const runner: CommandRunner = (cmd, args, opts) => {
      if (args.includes('fetch')) fetches.push(opts);
      return execRunner(cmd, args, opts);
    };
    expect(await resolveDefaultBranchCommit(runner, clone)).toBe(before);
    // env가 빠지면 암호 입력을 기다리느라 멈춘다
    expect(fetches).toEqual([
      expect.objectContaining({
        timeoutMs: 15_000,
        env: expect.objectContaining({ GIT_TERMINAL_PROMPT: '0' }) as unknown,
      }),
    ]);
    const logged = stderr.mock.calls.flat().join(' ');
    expect(logged).toContain('받아 둔 origin 커밋을 써요');
    expect(logged).not.toContain(origin);
  });

  it('받아 둔 기본 브랜치 ref가 없으면 origin에서 새로 받아 찾는다', async () => {
    const { clone, after } = clonedRepo();
    dropOriginHead(clone);
    git(clone, 'update-ref', '-d', 'refs/remotes/origin/main');
    expect(await resolveDefaultBranchCommit(execRunner, clone)).toBe(after);
  });

  it('origin/HEAD가 없고 main도 없으면 master에서 찾는다', async () => {
    const { clone, after } = clonedRepo('master');
    dropOriginHead(clone);
    expect(await resolveDefaultBranchCommit(execRunner, clone)).toBe(after);
  });

  it('origin/HEAD가 없으면 main과 master 순으로 찾고 둘 다 없으면 undefined다', async () => {
    const { origin, clone, after } = clonedRepo();
    git(origin, 'checkout', '-q', '-b', 'master');
    commitAll(origin, 'on master');
    git(clone, 'fetch', '-q', 'origin');
    dropOriginHead(clone);
    expect(await resolveDefaultBranchCommit(execRunner, clone)).toBe(after);

    const alone = initRepo();
    commitAll(alone);
    expect(await resolveDefaultBranchCommit(execRunner, alone)).toBeUndefined();
  });
});
