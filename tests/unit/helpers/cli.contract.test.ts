import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runCli, runCliProcess } from '../../helpers/cli.js';

const dirs: string[] = [];

function gitRepo(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gestalt-cli-helper-')));
  execFileSync('git', ['init', '-q', dir]);
  dirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/**
 * 테스트 파일 여럿이 CLI 계약을 이 헬퍼로 본다. 헬퍼가 종료 코드나 출력을 잘못 옮기면
 * 그 파일들이 한꺼번에 엉뚱하게 통과하므로 헬퍼 자체를 고정한다.
 */
describe('runCli (같은 프로세스)', () => {
  it('성공하면 stdout과 종료 코드 0을 돌려준다', async () => {
    const r = await runCli(['review-loop', 'parse', 'https://github.com/o/r/pull/42']);
    expect(r).toEqual({ status: 0, stdout: '42\n', stderr: '' });
  });

  it('process.exit(1)을 가로채 종료 코드로 돌려주고 원래 함수를 되돌린다', async () => {
    const exit = process.exit;
    const r = await runCli(['review-loop', 'parse', '18abc']);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr.trim()).not.toBe('');
    expect(process.exit).toBe(exit);
  });

  it('process.exitCode로 끝내는 명령도 그 코드를 돌려주고 워커의 exitCode는 남기지 않는다', async () => {
    const r = await runCli(['memory-merge', 'base', join(tmpdir(), randomUUID()), 'theirs']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('memory.json merge failed');
    expect(process.exitCode).toBeUndefined();
  });

  it('commander가 직접 내는 인자 에러와 도움말도 옮긴다', async () => {
    const bad = await runCli(['review-loop', 'parse', '42', '--nope']);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("unknown option '--nope'");

    const help = await runCli(['review-loop', 'parse', '--help']);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('Usage: gestalt review-loop parse');
  });

  it('cwd와 env를 그 호출에만 적용하고 끝나면 되돌린다', async () => {
    const here = gitRepo();
    const other = gitRepo();
    const cwd = process.cwd();
    const key = 'GIT_DIR';
    const prev = process.env[key];

    const inHere = await runCli(['review-loop', 'dir'], { cwd: here });
    expect(inHere.stdout.trim()).toBe(join(here, '.git', 'gestalt-review-loop'));

    const viaEnv = await runCli(['review-loop', 'dir'], {
      cwd: here,
      env: { [key]: join(other, '.git') },
    });
    expect(viaEnv.stdout.trim()).toBe(join(other, '.git', 'gestalt-review-loop'));

    expect(process.cwd()).toBe(cwd);
    expect(process.env[key]).toBe(prev);
  });

  it('옵션 값이 틀려 멈춘 명령도 stdout을 비운 채로 돌려준다', async () => {
    const r = await runCli(['review-loop', 'resolve', '--pr', 'https://evil.example.com/x/pull/7']);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
  });
});

describe('runCliProcess (하위 프로세스)', { timeout: 60_000 }, () => {
  it('node --import tsx로 띄워 종료 코드와 stdout, stderr를 돌려준다', async () => {
    const ok = await runCliProcess(['review-loop', 'parse', 'https://github.com/o/r/pull/42']);
    expect(ok).toMatchObject({ status: 0, stdout: '42\n' });

    const bad = await runCliProcess(['review-loop', 'parse', '18abc']);
    expect(bad.status).toBe(1);
    expect(bad.stdout).toBe('');
    expect(bad.stderr.trim()).not.toBe('');
  });

  it('node_modules가 없는 디렉토리에서 띄워도 tsx를 찾는다', async () => {
    const here = gitRepo();
    const r = await runCliProcess(['review-loop', 'dir'], { cwd: here });
    expect(r.stderr).toBe('');
    expect(r.stdout.trim()).toBe(join(here, '.git', 'gestalt-review-loop'));
  });
});
