import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { devNull } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { execRunner, type CommandRunner } from '#conductor/conductor/launcher.js';
import {
  readPostDeployChecks,
  resolveDefaultBranchCommit,
} from '#conductor/conductor/post-deploy-config.js';
import { cleanupStateDirs, tempStateDir } from './fixtures.js';

afterEach(cleanupStateDirs);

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
  function clonedRepo() {
    const origin = initRepo();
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

  it('origin을 못 받으면 한 번만 시도하고 받아 둔 커밋을 돌려준다', async () => {
    const { origin, clone, before } = clonedRepo();
    rmSync(origin, { recursive: true });
    const fetches: (number | undefined)[] = [];
    const runner: CommandRunner = (cmd, args, opts) => {
      if (args.includes('fetch')) fetches.push(opts?.timeoutMs);
      return execRunner(cmd, args, opts);
    };
    expect(await resolveDefaultBranchCommit(runner, clone)).toBe(before);
    expect(fetches).toEqual([15_000]);
  });

  it('origin/HEAD가 없으면 main과 master 순으로 찾고 둘 다 없으면 undefined다', async () => {
    const { clone, after } = clonedRepo();
    git(clone, 'symbolic-ref', '--delete', 'refs/remotes/origin/HEAD');
    expect(await resolveDefaultBranchCommit(execRunner, clone)).toBe(after);

    const alone = initRepo();
    commitAll(alone);
    expect(await resolveDefaultBranchCommit(execRunner, alone)).toBeUndefined();
  });
});
