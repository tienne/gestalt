import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { conductorBrowseCommand } from '../../../src/cli/commands/conductor-results.js';
import { cleanupStateDirs } from '../../../packages/conductor/tests/unit/conductor/fixtures.js';
import {
  cleanupOutsideDirs,
  outsideDir,
  seed,
} from '../../../packages/conductor/tests/unit/conductor/results-fixtures.js';

// 실제 파일시스템에서는 임시 파일을 연 뒤의 쓰기만 골라 실패시킬 수 없어서 fd로 쓰는 호출만 가로챈다.
// 경로로 쓰는 호출(픽스처)은 원본 그대로 둔다
const fsState = vi.hoisted(() => ({ failFdWrite: false }));
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  const writeFileSync = ((target: unknown, ...rest: unknown[]) => {
    if (fsState.failFdWrite && typeof target === 'number') {
      real.writeSync(target, '<!doctype html>');
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    }
    return (real.writeFileSync as (...a: unknown[]) => void)(target, ...rest);
  }) as typeof real.writeFileSync;
  return { ...real, default: { ...real, writeFileSync }, writeFileSync };
});

const uuidState = vi.hoisted(() => ({ fixed: undefined as string | undefined }));
vi.mock('node:crypto', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:crypto')>();
  const randomUUID = (() => uuidState.fixed ?? real.randomUUID()) as typeof real.randomUUID;
  return { ...real, default: { ...real, randomUUID }, randomUUID };
});

let err: string[] = [];

beforeEach(() => {
  err = [];
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation((v: unknown) => void err.push(String(v)));
  vi.spyOn(process, 'exit').mockImplementation(((code: number) => {
    throw new Error(`exit ${code}`);
  }) as never);
});

afterEach(() => {
  fsState.failFdWrite = false;
  uuidState.fixed = undefined;
  vi.restoreAllMocks();
  cleanupStateDirs();
  cleanupOutsideDirs();
});

function fixture() {
  return seed([{ order: { id: 'ord-aaaaaaaa', status: 'done', title: '끝난 주문' } }]);
}

describe('browse --out 쓰기 실패', () => {
  it('임시 파일에 쓰다 실패하면 임시 파일은 지우고 원래 있던 출력 파일은 그대로 둔다', async () => {
    const { dir } = fixture();
    const parent = outsideDir();
    const file = join(parent, 'browse.html');
    writeFileSync(file, '옛 내용');
    fsState.failFdWrite = true;
    await expect(conductorBrowseCommand({ stateDir: dir, out: file })).rejects.toThrow('exit 1');
    expect(err.at(-1)).toContain('결과 파일을 못 뽑았어요');
    expect(err.at(-1)).toContain('ENOSPC');
    expect(readFileSync(file, 'utf8')).toBe('옛 내용');
    expect(readdirSync(parent)).toEqual(['browse.html']);
  });

  it('임시 파일 이름이 이미 있으면 남의 파일이라 지우지 않고 exit 1', async () => {
    const { dir } = fixture();
    const parent = outsideDir();
    const file = join(parent, 'browse.html');
    uuidState.fixed = '00000000-0000-4000-8000-000000000000';
    const taken = `${file}.${process.pid}.${uuidState.fixed}.tmp`;
    writeFileSync(taken, '먼저 있던 파일');
    await expect(conductorBrowseCommand({ stateDir: dir, out: file })).rejects.toThrow('exit 1');
    expect(err.at(-1)).toContain('EEXIST');
    expect(readFileSync(taken, 'utf8')).toBe('먼저 있던 파일');
    expect(existsSync(file)).toBe(false);
  });
});
