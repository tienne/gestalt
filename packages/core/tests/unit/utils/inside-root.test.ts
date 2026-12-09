import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { isInsideRoot } from '#core/utils/inside-root.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function layout() {
  const base = resolve(tmpdir(), `inside-root-${randomUUID()}`);
  dirs.push(base);
  const root = join(base, 'repo');
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src/a.ts'), '');
  writeFileSync(join(base, 'outside.txt'), '');
  return { base, root };
}

describe('isInsideRoot', () => {
  it('레포 안 파일과 루트 자신은 안으로 본다', () => {
    const { root } = layout();
    expect(isInsideRoot(root, join(root, 'src/a.ts'))).toBe(true);
    expect(isInsideRoot(root, root)).toBe(true);
  });

  it('레포 밖 파일과 밖을 가리키는 심링크, 없는 경로는 밖으로 본다', () => {
    const { base, root } = layout();
    symlinkSync(join(base, 'outside.txt'), join(root, 'package.json'));
    expect(isInsideRoot(root, join(base, 'outside.txt'))).toBe(false);
    expect(isInsideRoot(root, join(root, 'package.json'))).toBe(false);
    expect(isInsideRoot(root, join(root, 'nope.ts'))).toBe(false);
  });

  it('root가 심링크여도 풀어서 비교한다', () => {
    const { base, root } = layout();
    const link = join(base, 'repo-link');
    symlinkSync(root, link);
    expect(isInsideRoot(link, join(root, 'src/a.ts'))).toBe(true);
    expect(isInsideRoot(root, join(link, 'src/a.ts'))).toBe(true);
  });

  it('..으로 시작하는 이름의 레포 안 경로는 안으로 본다', () => {
    const { root } = layout();
    mkdirSync(join(root, '..foo'));
    writeFileSync(join(root, '..foo/a.ts'), '');
    writeFileSync(join(root, '..data'), '');
    expect(isInsideRoot(root, join(root, '..foo/a.ts'))).toBe(true);
    expect(isInsideRoot(root, join(root, '..data'))).toBe(true);
  });
});
