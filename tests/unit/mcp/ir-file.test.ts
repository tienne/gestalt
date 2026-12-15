import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readIrJson } from '../../../src/mcp/tools/ir-file.js';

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
