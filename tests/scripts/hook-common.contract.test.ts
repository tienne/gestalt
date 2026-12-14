import { afterEach, describe, expect, it } from 'vitest';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const HOOK_COMMON = join(ROOT, 'scripts/lib/hook-common.sh');
const RESOLVE_BIN = join(ROOT, 'scripts/lib/resolve-bin.sh');

function bash(script: string, args: string[] = [], env: NodeJS.ProcessEnv = process.env) {
  return spawnSync('bash', ['-c', script, '_', ...args], { encoding: 'utf8', env });
}

describe('hook-common.sh', () => {
  let dir = '';
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const hookSwitch = (value: string) =>
    bash(`. "$1"; hook_switch "$2" hooks "$3"; echo "$? $HOOK_FORCED"`, [
      HOOK_COMMON,
      value,
      dir,
    ]).stdout.trim();

  it('hook_switch는 환경변수 값을 공백과 대소문자 없이 읽는다', () => {
    dir = mkdtempSync(join(tmpdir(), 'hook-common-'));
    for (const value of ['0', 'false', ' FALSE ', 'False']) expect(hookSwitch(value)).toBe('1 0');
    for (const value of ['1', 'true', ' TRUE\t', 'True']) expect(hookSwitch(value)).toBe('0 1');
  });

  it('hook_switch는 그 밖의 값이면 gestalt.json에 키가 있는지만 본다', () => {
    dir = mkdtempSync(join(tmpdir(), 'hook-common-'));
    // 파일이 없으면 grep이 2를 돌려준다. 부르는 쪽은 0인지만 본다
    expect(hookSwitch('')).toMatch(/^[1-9] 0$/);
    expect(hookSwitch('yes')).toMatch(/^[1-9] 0$/);
    writeFileSync(join(dir, 'gestalt.json'), '{"other": {}}');
    expect(hookSwitch('')).toBe('1 0');
    writeFileSync(join(dir, 'gestalt.json'), '{"hooks": {}}');
    expect(hookSwitch('')).toBe('0 0');
    expect(hookSwitch('yes')).toBe('0 0');
  });

  it('hook_read_input은 stdin을 INPUT에 담는다', () => {
    const result = spawnSync(
      'bash',
      ['-c', '. "$1"; hook_read_input && printf %s "$INPUT"', '_', HOOK_COMMON],
      {
        input: '{"a":1}\n{"b":2}',
        encoding: 'utf8',
      },
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('{"a":1}\n{"b":2}');
  });

  const sessionId = (id: string) =>
    bash(`. "$1"; hook_session_id "$2"; echo "$? $SID"`, [
      HOOK_COMMON,
      `{"session_id": "${id}"}`,
    ]).stdout.trim();

  it('hook_session_id는 세션 id 꼴만 받는다', () => {
    const max = `a${'b'.repeat(127)}`;
    expect(sessionId('abc-123_X')).toBe('0 abc-123_X');
    expect(sessionId(max)).toBe(`0 ${max}`);
    expect(sessionId(`${max}c`)).toBe('1');
    expect(sessionId('../x')).toBe('1');
    expect(sessionId('-abc')).toBe('1');
    expect(sessionId('')).toBe('1');
  });
});

describe('resolve-bin.sh', () => {
  let dir = '';
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('resolve_bin은 / 에서 npx를 돌리고 마지막 줄만 출력한다', () => {
    dir = mkdtempSync(join(tmpdir(), 'resolve-bin-'));
    const npx = join(dir, 'npx');
    writeFileSync(npx, '#!/bin/sh\necho "npm notice"\necho "at:$(pwd) $*"\n');
    chmodSync(npx, 0o755);
    const result = bash(`. "$1"; resolve_bin pkg@1.0.0 gestalt --offline`, [RESOLVE_BIN], {
      ...process.env,
      PATH: `${dir}:${process.env['PATH'] ?? ''}`,
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('at:/ -y --offline --package pkg@1.0.0 -c command -v gestalt\n');
  });
});
