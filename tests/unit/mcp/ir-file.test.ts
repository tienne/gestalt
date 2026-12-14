import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readIrJson } from '../../../src/mcp/tools/ir-file.js';
import { handleOnboardingPassthrough } from '../../../src/mcp/tools/onboarding-passthrough.js';
import type { OnboardingToolInput } from '../../../src/mcp/schemas.js';

let dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});
function tempDir(prefix: string): string {
  const d = resolve('.gestalt-test', `${prefix}-${randomUUID()}`);
  mkdirSync(d, { recursive: true });
  dirs.push(d);
  return d;
}

describe('readIrJson', () => {
  it('상대 경로를 repoRoot 기준으로 풀어 JSON을 돌려준다', () => {
    const root = tempDir('ir-file');
    writeFileSync(join(root, 'ir.json'), '{"a":1}');
    expect(readIrJson('ir.json', { repoRoot: root })).toEqual({
      ok: true,
      raw: { a: 1 },
      absPath: join(root, 'ir.json'),
    });
  });

  it('없는 파일과 폴더는 not-found다', () => {
    const root = tempDir('ir-file');
    mkdirSync(join(root, 'dir.json'));
    for (const p of ['none.json', 'dir.json']) {
      const r = readIrJson(p, { repoRoot: root });
      expect(r).toMatchObject({ ok: false, reason: 'not-found', absPath: join(root, p) });
    }
  });

  it('maxBytes를 넘으면 too-large고 상한이 없으면 읽는다', () => {
    const root = tempDir('ir-file');
    writeFileSync(join(root, 'big.json'), `${' '.repeat(10)}{}`);
    expect(readIrJson('big.json', { repoRoot: root, maxBytes: 11 })).toMatchObject({
      ok: false,
      reason: 'too-large',
    });
    expect(readIrJson('big.json', { repoRoot: root, maxBytes: 12 }).ok).toBe(true);
    expect(readIrJson('big.json', { repoRoot: root }).ok).toBe(true);
  });

  it.skipIf(process.getuid?.() === 0)('읽기 권한이 없으면 unreadable이다', () => {
    const root = tempDir('ir-file');
    const path = join(root, 'locked.json');
    writeFileSync(path, '{}');
    chmodSync(path, 0o000);
    const r = readIrJson('locked.json', { repoRoot: root });
    chmodSync(path, 0o644);
    expect(r).toMatchObject({ ok: false, reason: 'unreadable' });
    expect(!r.ok && r.cause).toBeInstanceOf(Error);
  });

  it('JSON이 아니면 not-json이고 파서 메시지를 detail에 싣는다', () => {
    const root = tempDir('ir-file');
    writeFileSync(join(root, 'bad.json'), 'nope');
    const r = readIrJson('bad.json', { repoRoot: root });
    expect(r).toMatchObject({ ok: false, reason: 'not-json' });
    expect(!r.ok && r.cause).toBeInstanceOf(SyntaxError);
    expect(!r.ok && r.detail).toBe(!r.ok && (r.cause as Error).message);
  });

  it('requireInsideRoot를 켜면 밖 경로는 파일을 보기 전에 outside다', () => {
    const root = tempDir('ir-file');
    const out = tempDir('ir-file-out');
    writeFileSync(join(out, 'ir.json'), '{}');
    for (const p of [join(out, 'ir.json'), `../${out.split('/').pop()}/ir.json`, '../none.json']) {
      expect(readIrJson(p, { repoRoot: root, requireInsideRoot: true })).toMatchObject({
        ok: false,
        reason: 'outside',
      });
    }
  });

  it('requireInsideRoot를 끄면 밖 경로도 읽는다', () => {
    const root = tempDir('ir-file');
    const out = tempDir('ir-file-out');
    writeFileSync(join(out, 'ir.json'), '{"b":2}');
    for (const p of [join(out, 'ir.json'), `../${out.split('/').pop()}/ir.json`]) {
      expect(readIrJson(p, { repoRoot: root })).toMatchObject({ ok: true, raw: { b: 2 } });
    }
  });

  it('안에 있는 심링크가 밖을 가리키면 requireInsideRoot일 때만 막는다', () => {
    const root = tempDir('ir-file');
    const out = tempDir('ir-file-out');
    writeFileSync(join(out, 'ir.json'), '{}');
    symlinkSync(join(out, 'ir.json'), join(root, 'link.json'));
    expect(readIrJson('link.json', { repoRoot: root, requireInsideRoot: true })).toMatchObject({
      ok: false,
      reason: 'outside',
    });
    expect(readIrJson('link.json', { repoRoot: root }).ok).toBe(true);
  });

  it('밖 검사는 크기 검사보다 먼저다', () => {
    const root = tempDir('ir-file');
    const out = tempDir('ir-file-out');
    writeFileSync(join(out, 'big.json'), ' '.repeat(100));
    symlinkSync(join(out, 'big.json'), join(root, 'link.json'));
    expect(
      readIrJson('link.json', { repoRoot: root, requireInsideRoot: true, maxBytes: 10 }),
    ).toMatchObject({ ok: false, reason: 'outside' });
  });
});

// reason → code와 문구 표가 계약 그대로 나오는지 onboarding 도구 단위에서 본다
describe('ges_onboarding IR 읽기 실패 문구', () => {
  type Json = Record<string, any>;
  const repo = (): string => {
    const root = tempDir('ir-onboarding');
    mkdirSync(join(root, '.gestalt'), { recursive: true });
    return root;
  };
  const validate = (root: string, irPath: string): Json =>
    handleOnboardingPassthrough(
      { action: 'validate', irPath, repoRoot: root } as OnboardingToolInput,
      root,
    ) as Json;

  it('폴더면 넘긴 경로를 적어 IR_NOT_FOUND다', () => {
    const root = repo();
    mkdirSync(join(root, 'dir.json'));
    expect(validate(root, 'dir.json').errors).toEqual([
      { code: 'IR_NOT_FOUND', message: 'onboarding.json이 없다: dir.json' },
    ]);
  });

  it('5MB를 넘으면 IR_TOO_LARGE다', () => {
    const root = repo();
    writeFileSync(join(root, 'big.json'), ' '.repeat(5 * 1024 * 1024 + 1));
    expect(validate(root, 'big.json').errors).toEqual([
      { code: 'IR_TOO_LARGE', message: 'onboarding.json이 5MB를 넘는다' },
    ]);
  });

  it('JSON이 아니면 파서 메시지 없이 IR_NOT_JSON이다', () => {
    const root = repo();
    writeFileSync(join(root, 'bad.json'), 'nope');
    expect(validate(root, 'bad.json').errors).toEqual([
      { code: 'IR_NOT_JSON', message: 'onboarding.json이 JSON 형식이 아니다' },
    ]);
  });

  it.skipIf(process.getuid?.() === 0)('읽기 권한이 없으면 IR_UNREADABLE이다', () => {
    const root = repo();
    const file = join(root, 'locked.json');
    writeFileSync(file, '{}');
    chmodSync(file, 0o000);
    try {
      expect(validate(root, 'locked.json').errors).toEqual([
        { code: 'IR_UNREADABLE', message: 'onboarding.json을 읽지 못했다: locked.json' },
      ]);
    } finally {
      chmodSync(file, 0o644);
    }
  });
});
