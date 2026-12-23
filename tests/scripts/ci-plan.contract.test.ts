import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { macosReasons, versionReader } from '../../scripts/ci-plan.js';

const root = resolve('.gestalt-test', `ci-plan-${randomUUID()}`);
const git = (...args: string[]) =>
  execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args]);
const write = (name: string, body: string) => writeFileSync(join(root, name), body);
const NATIVE = "import sharp from 'sharp';\n";
const PLAIN = 'export const a = 1;\n';

beforeAll(() => {
  mkdirSync(root, { recursive: true });
  git('init', '-q');
  write('edited.ts', NATIVE);
  write('deleted.ts', NATIVE);
  write('plain.ts', PLAIN);
  git('add', '.');
  git('commit', '-qm', 'base');
  write('edited.ts', PLAIN);
  rmSync(join(root, 'deleted.ts'));
  write('plain.ts', `${PLAIN}export const b = 2;\n`);
  write('added.ts', NATIVE);
  write('added-plain.ts', PLAIN);
  git('add', '-A');
  git('commit', '-qm', 'head');
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('versionReader', () => {
  const read = () => versionReader({ base: 'HEAD^1', head: 'HEAD' }, root);

  it('고친 파일은 두 내용을, 새 파일과 지운 파일은 있는 쪽만 읽는다', () => {
    expect(read()('edited.ts')).toEqual([NATIVE, PLAIN]);
    expect(read()('added.ts')).toEqual([NATIVE]);
    expect(read()('deleted.ts')).toEqual([NATIVE]);
  });

  it('네이티브 import를 더하거나 고치거나 지운 파일만 macOS 까닭이 된다', () => {
    const files = ['added-plain.ts', 'added.ts', 'deleted.ts', 'edited.ts', 'plain.ts'];
    const reasons = macosReasons(files, read());
    expect(reasons.map((reason) => reason.split(': ')[1])).toEqual([
      'added.ts',
      'deleted.ts',
      'edited.ts',
    ]);
  });
});
