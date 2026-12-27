import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { delimiter, join, resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  gitErrorLine,
  gitErrorText,
  isGitTimeout,
  runGit,
  spawnGit,
  tryGit,
} from '#core/utils/git.js';

let repo: string;

beforeAll(() => {
  repo = resolve('.gestalt-test', `git-${randomUUID()}`);
  mkdirSync(repo, { recursive: true });
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo, env });
  writeFileSync(join(repo, '한글.txt'), 'a\n');
  execFileSync('git', ['add', '.'], { cwd: repo, env });
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'init'],
    { cwd: repo, env },
  );
});

afterAll(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe('runGit', () => {
  it('cwd에서 돌려 stdout을 문자열로 돌려준다', () => {
    expect(runGit(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()).toBe('main');
  });

  it('config를 하위 명령 앞에 -c로 붙인다', () => {
    const quoted = runGit(repo, ['-c', 'core.quotepath=true', 'ls-files']).trim();
    expect(quoted).not.toBe('한글.txt');
    const plain = runGit(repo, ['ls-files'], { config: { 'core.quotepath': 'false' } }).trim();
    expect(plain).toBe('한글.txt');
  });

  it('cwd 없이 -C로 자리를 줄 수 있다', () => {
    expect(runGit(undefined, ['-C', repo, 'rev-parse', '--abbrev-ref', 'HEAD']).trim()).toBe(
      'main',
    );
  });

  it('encoding buffer면 Buffer로 돌려준다', () => {
    const out = runGit(repo, ['show', 'HEAD:한글.txt'], { encoding: 'buffer' });
    expect(Buffer.isBuffer(out)).toBe(true);
    expect(out.toString('utf-8')).toBe('a\n');
  });

  it('input을 stdin으로 넘긴다', () => {
    const out = runGit(repo, ['hash-object', '--stdin'], { input: 'a\n' }).trim();
    expect(out).toBe(runGit(repo, ['rev-parse', 'HEAD:한글.txt']).trim());
  });

  it('실패하면 던지고 에러에 stderr가 실린다', () => {
    let caught: unknown;
    try {
      runGit(repo, ['rev-parse', '--verify', 'nope^{commit}']);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeDefined();
    expect(gitErrorText(caught)).toMatch(/fatal:/);
  });

  it('stdout을 받지 않는 stdio면 null 대신 빈 문자열이나 빈 Buffer를 돌려준다', () => {
    expect(runGit(repo, ['rev-parse', 'HEAD'], { stdio: 'ignore' })).toBe('');
    const buf = runGit(repo, ['rev-parse', 'HEAD'], { stdio: 'ignore', encoding: 'buffer' });
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.length).toBe(0);
  });

  it('maxBuffer를 넘는 출력은 잘린 채 돌려주지 않고 던진다', () => {
    expect(() => runGit(repo, ['ls-files'], { maxBuffer: 1 })).toThrow();
  });
});

describe('tryGit', () => {
  it('실패하면 null이다', () => {
    expect(tryGit(repo, ['rev-parse', '--verify', 'nope^{commit}'])).toBeNull();
    expect(tryGit(repo, ['rev-parse', 'HEAD'])).toMatch(/^[0-9a-f]{40}\n$/);
  });
});

describe('spawnGit', () => {
  it('0이 아닌 코드로 끝나도 던지지 않고 코드와 출력을 돌려준다', () => {
    const r = spawnGit(repo, ['rev-parse', '--verify', 'nope^{commit}']);
    expect(r.status).not.toBe(0);
    expect(r.error).toBeUndefined();
    const ok = spawnGit(repo, ['ls-files'], { config: { 'core.quotepath': 'false' } });
    expect(ok).toMatchObject({ status: 0, stdout: '한글.txt\n' });
  });

  it('git을 못 띄운 자리면 error를 싣고 출력은 비어 있다', () => {
    const r = spawnGit(join(repo, 'missing'), ['status']);
    expect(r.error).toBeDefined();
    expect(r).toMatchObject({ status: null, stdout: '', stderr: '' });
    const buf = spawnGit(join(repo, 'missing'), ['status'], { encoding: 'buffer' });
    expect(Buffer.isBuffer(buf.stdout) && Buffer.isBuffer(buf.stderr)).toBe(true);
    expect(buf.stdout.length + buf.stderr.length).toBe(0);
  });

  it('출력을 받지 않는 stdio면 코드는 그대로고 출력은 빈 문자열이다', () => {
    const r = spawnGit(repo, ['rev-parse', 'HEAD'], { stdio: 'ignore' });
    expect(r).toEqual({ status: 0, stdout: '', stderr: '' });
  });
});

describe('gitErrorLine', () => {
  it('fatal이나 error 줄을 고르고 없으면 마지막 줄이다', () => {
    const err = { stderr: 'hint: a\nfatal: 원인\nhint: b\n' };
    expect(gitErrorLine(err)).toBe('fatal: 원인');
    expect(gitErrorLine({ stderr: 'one\ntwo' })).toBe('two');
    expect(gitErrorLine(new Error('boom'))).toBe('boom');
  });
});

describe('runGit의 deadline', () => {
  let started: string;
  // vi.stubEnv 대신 env로 넘긴다. 같은 워커의 앞 파일이 process.env를 일반 객체로 바꿔 두면
  // 일부 Node(24.23 이상의 24.x 등)에서는 거기서 고친 PATH가 자식에게 안 가서 진짜 git이 돈다
  let env: NodeJS.ProcessEnv;

  // SIGTERM을 무시하는 git이라 기본 시그널로는 안 끊긴다
  beforeEach(() => {
    const bin = join(repo, `bin-${randomUUID()}`);
    started = join(bin, 'started');
    mkdirSync(bin);
    writeFileSync(join(bin, 'git'), `#!/bin/sh\ntrap '' TERM\n: > "${started}"\nexec sleep 15\n`);
    chmodSync(join(bin, 'git'), 0o755);
    env = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}` };
  });

  function errorOf(run: () => unknown): unknown {
    try {
      run();
    } catch (e) {
      return e;
    }
    throw new Error('던지지 않았다');
  }

  it('SIGTERM을 무시하는 git도 그 시각에 끊고 timeout이 더 짧으면 그 값으로 끊는다', () => {
    const start = Date.now();
    const byDeadline = errorOf(() => runGit(repo, ['status'], { deadline: start + 300, env }));
    const byTimeout = errorOf(() =>
      runGit(repo, ['status'], { deadline: start + 60_000, timeout: 300, env }),
    );
    expect(isGitTimeout(byDeadline)).toBe(true);
    expect(isGitTimeout(byTimeout)).toBe(true);
    expect(Date.now() - start).toBeLessThan(10_000);
  });

  it('이미 지났으면 git을 띄우지 않고 시간 초과로 실패한다', () => {
    const deadline = Date.now() - 1;
    const error = errorOf(() => runGit(repo, ['status'], { deadline, env }));
    expect(isGitTimeout(error)).toBe(true);
    expect((error as Error).message).toBe('git을 부를 시간이 안 남았어요');
    expect(tryGit(repo, ['status'], { deadline, env })).toBeNull();
    expect(existsSync(started)).toBe(false);
  });
});
