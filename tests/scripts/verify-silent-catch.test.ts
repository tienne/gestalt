import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALLOWLIST_PATH,
  collectFiles,
  countSilentCatches,
  findProblems,
  readAllowlist,
  run,
  scanFiles,
} from '../../scripts/verify-silent-catch.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const LAUNCHER = 'packages/conductor/src/conductor/launcher.ts';
const SWALLOW = '.catch(() => undefined)';

function readRepo(file: string): string {
  return readFileSync(join(ROOT, file), 'utf8');
}

describe('countSilentCatches', () => {
  it('아무것도 안 하는 .catch 콜백을 센다', () => {
    for (const src of [
      'p.catch(() => undefined);',
      'p.catch(() => null);',
      'p.catch(() => {});',
      'p.catch(() => ({}));',
      'p.catch(() => void 0);',
      'p.catch((_e) => undefined);',
      'p.catch((e: unknown) => undefined);',
      'p.catch(_ => null);',
      'p.catch(async () => undefined);',
      'p.catch(function () {});',
      'p.catch(\n  () => undefined,\n);',
    ]) {
      expect(countSilentCatches(src), src).toBe(1);
    }
  });

  it('빈 catch 블록을 센다. 문자열에 든 브라우저 스크립트도 센다', () => {
    expect(countSilentCatches('try { a(); } catch (e) {}')).toBe(1);
    expect(countSilentCatches('try { a(); } catch {\n}')).toBe(1);
    expect(countSilentCatches('const js = `try { a(); } catch (e) {}`;')).toBe(1);
  });

  it('오류를 다루거나 이유를 남긴 catch는 세지 않는다', () => {
    for (const src of [
      'p.catch((e) => log(e));',
      'p.catch(() => fallback);',
      'p.catch(() => { log(); });',
      'try { a(); } catch {\n  // 이미 없으면 됐다\n}',
      'try { a(); } catch (e) { throw e; }',
    ]) {
      expect(countSilentCatches(src), src).toBe(0);
    }
  });
});

describe('레포의 packages/conductor', () => {
  const files = collectFiles(ROOT);
  const list = readAllowlist(ROOT);

  it('지금 코드는 허용 목록과 맞는다', () => {
    expect(findProblems(scanFiles(files, readRepo), list)).toEqual([]);
  });

  it('하나 더하면 실패다', () => {
    const read = (file: string) =>
      file === LAUNCHER ? `${readRepo(file)}\nvoid p${SWALLOW};\n` : readRepo(file);
    expect(findProblems(scanFiles(files, read), list)).toEqual([
      expect.stringContaining(`${LAUNCHER}: 조용히 삼키는 catch가 10개로 허용 목록(9개)보다 많다`),
    ]);
  });

  it('허용 목록에 없는 파일에 하나 더해도 실패다', () => {
    const file = 'packages/conductor/src/conductor/engine.ts';
    const read = (f: string) => (f === file ? `${readRepo(f)}\nvoid p${SWALLOW};\n` : readRepo(f));
    expect(findProblems(scanFiles(files, read), list)).toEqual([
      expect.stringContaining(`${file}: 허용 목록에 없는 조용히 삼키는 catch 1개`),
    ]);
  });

  it('하나 빼면 실패다', () => {
    const read = (file: string) =>
      file === LAUNCHER ? readRepo(file).replace(SWALLOW, '.catch((e) => log(e))') : readRepo(file);
    expect(findProblems(scanFiles(files, read), list)).toEqual([
      expect.stringContaining(`${LAUNCHER}: 조용히 삼키는 catch가 8개로 줄었다`),
    ]);
  });
});

describe('run의 기준 합계 비교', () => {
  let root = '';
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  const git = (args: string[]) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const allow = (count: number) =>
    write(
      ALLOWLIST_PATH,
      JSON.stringify([{ file: 'packages/conductor/src/a.ts', count, reason: 'x' }]),
    );

  function setup() {
    root = mkdtempSync(join(tmpdir(), 'silent-catch-'));
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.email', 't@example.com']);
    git(['config', 'user.name', 't']);
    write('packages/conductor/src/a.ts', `p${SWALLOW};\n`);
    allow(1);
    git(['add', '.']);
    git(['commit', '-q', '-m', 'base']);
    git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  }

  it('목록과 코드를 함께 늘려도 기준 ref보다 합계가 많으면 실패다', () => {
    setup();
    expect(run(root)).toBe(0);
    write('packages/conductor/src/a.ts', `p${SWALLOW};\nq${SWALLOW};\n`);
    allow(2);
    expect(run(root)).toBe(1);
  });
});
