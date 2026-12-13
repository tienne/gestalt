import { lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:crypto')>()),
  randomUUID: () => 'fixed-uuid',
}));

const { writeJsonAtomic } = await import('#core/core/json-file.js');

describe('writeJsonAtomic 임시 파일', () => {
  const dir = join('.gestalt-test', `json-tmp-link-${process.pid}-${Date.now()}`);
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('임시 파일 자리에 미리 만든 링크가 있으면 따라가지 않고 실패한다', () => {
    mkdirSync(dir, { recursive: true });
    const victim = join(dir, 'victim.txt');
    writeFileSync(victim, 'original');
    const target = join(dir, 'policy.json');
    symlinkSync('victim.txt', `${target}.${process.pid}.fixed-uuid.tmp`);

    expect(() => writeJsonAtomic(target, { a: 1 })).toThrow(/EEXIST/);
    expect(readFileSync(victim, 'utf8')).toBe('original');
    expect(lstatSync(`${target}.${process.pid}.fixed-uuid.tmp`).isSymbolicLink()).toBe(true);
  });

  it('임시 파일 자리에 이미 일반 파일이 있으면 덮지 않고 실패한다', () => {
    mkdirSync(dir, { recursive: true });
    const target = join(dir, 'policy.json');
    const tmp = `${target}.${process.pid}.fixed-uuid.tmp`;
    writeFileSync(tmp, 'squat');
    writeFileSync(target, '{"a":0}');

    expect(() => writeJsonAtomic(target, { a: 1 })).toThrow(/EEXIST/);
    expect(readFileSync(tmp, 'utf8')).toBe('squat');
    expect(readFileSync(target, 'utf8')).toBe('{"a":0}');
  });

  it('hiddenTmp면 임시 파일 이름이 점으로 시작한다', () => {
    mkdirSync(dir, { recursive: true });
    const target = join(dir, 'policy.json');
    writeFileSync(`${dir}/.policy.json.${process.pid}.fixed-uuid.tmp`, 'squat');

    expect(() => writeJsonAtomic(target, { a: 1 }, { hiddenTmp: true })).toThrow(/EEXIST/);
    writeJsonAtomic(target, { a: 1 });
    expect(readFileSync(target, 'utf8')).toBe('{\n  "a": 1\n}');
  });
});
