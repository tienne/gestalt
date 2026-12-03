import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type AllowEntry,
  collectFiles,
  findAllowlistProblems,
  readAllowlist,
  run,
  scanFiles,
  scanSource,
  sumByReason,
} from '../../../scripts/verify-design-tokens.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

// pending은 PR마다 줄기만 한다. 줄였으면 이 숫자도 같이 내린다
const PENDING_BASELINE = 124;

const FILE = 'packages/viewer/src/a.ts';

function found(entries: [string, string, number][]) {
  const map = new Map<string, Map<string, number>>();
  for (const [file, value, count] of entries) {
    const counts = map.get(file) ?? new Map<string, number>();
    counts.set(value, count);
    map.set(file, counts);
  }
  return map;
}

function entry(value: string, count: number, reason: AllowEntry['reason'] = 'pending'): AllowEntry {
  return { file: FILE, value, count, reason };
}

describe('scanSource', () => {
  it('6, 8자리 hex와 rgb, rgba, hsl을 잡는다', () => {
    const src = `a { color: #12abEF; b: #12345678; c: rgb(1, 2, 3); d: rgba(0,0,0,.5); e: hsl(10 20% 30%); }`;
    expect(scanSource(src)).toEqual([
      '#12abEF',
      '#12345678',
      'rgb(1, 2, 3)',
      'rgba(0,0,0,.5)',
      'hsl(10 20% 30%)',
    ]);
  });

  it('href의 #abc 앵커는 잡지 않고 CSS 값 자리의 #fff는 잡는다', () => {
    expect(scanSource('<a href="#abc">')).toEqual([]);
    expect(scanSource('<a href=#abc>')).toEqual([]);
    expect(scanSource('a { color: #fff; }')).toEqual(['#fff']);
    expect(scanSource('a{color:#fff}')).toEqual(['#fff']);
    expect(scanSource("const c = '#fff';")).toEqual(['#fff']);
    expect(scanSource('background:#0009')).toEqual(['#0009']);
    expect(scanSource('<rect fill="#fff"/>')).toEqual(['#fff']);
  });

  it('괄호 안이 숫자로 시작하지 않는 rgb 호출은 색으로 보지 않는다', () => {
    expect(scanSource('const hex = rgb(h);')).toEqual([]);
  });

  it('hex 뒤에 글자가 이어지면 잡지 않는다', () => {
    expect(scanSource('#abcdefg #fffz')).toEqual([]);
  });
});

describe('findAllowlistProblems', () => {
  it('허용 목록에 없는 값은 실패다', () => {
    const problems = findAllowlistProblems(found([[FILE, '#123456', 1]]), []);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('허용 목록에 없는 색 #123456');
  });

  it('파일의 개수가 count보다 많으면 실패다', () => {
    const problems = findAllowlistProblems(found([[FILE, '#123456', 3]]), [entry('#123456', 2)]);
    expect(problems).toEqual([expect.stringContaining('3개로 허용 목록(2개)보다 많다')]);
  });

  it('코드에서 줄었거나 사라졌는데 목록을 안 고치면 실패다', () => {
    const fewer = findAllowlistProblems(found([[FILE, '#123456', 1]]), [entry('#123456', 2)]);
    expect(fewer).toEqual([expect.stringContaining('1로 고친다')]);
    const gone = findAllowlistProblems(found([]), [entry('#123456', 1)]);
    expect(gone).toEqual([expect.stringContaining('지운다')]);
  });

  it('와일드카드 항목은 실패다', () => {
    const problems = findAllowlistProblems(found([[FILE, '#123456', 1]]), [
      entry('#123456', 1),
      { file: 'packages/viewer/src/*.ts', value: '#654321', count: 1, reason: 'pending' },
      { file: FILE, value: '#*', count: 1, reason: 'pending' },
    ]);
    expect(problems.filter((p) => p.includes('와일드카드'))).toHaveLength(2);
  });

  it('brand, external-dom, pending 밖의 reason은 실패다', () => {
    const problems = findAllowlistProblems(found([[FILE, '#123456', 1]]), [
      { ...entry('#123456', 1), reason: 'legacy' as AllowEntry['reason'] },
    ]);
    expect(problems).toEqual([expect.stringContaining('reason은 brand, external-dom, pending')]);
  });

  it('맞으면 문제가 없다', () => {
    expect(findAllowlistProblems(found([[FILE, '#123456', 2]]), [entry('#123456', 2)])).toEqual([]);
  });
});

describe('run', () => {
  let dir = '';
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  function makeRepo(source: string, allowlist: AllowEntry[]): string {
    dir = mkdtempSync(join(tmpdir(), 'design-tokens-'));
    mkdirSync(join(dir, 'packages/viewer/src'), { recursive: true });
    mkdirSync(join(dir, 'packages/design-system/src'), { recursive: true });
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    writeFileSync(join(dir, FILE), source);
    writeFileSync(join(dir, 'packages/design-system/src/tokens.ts'), "export const C = '#abcdef';");
    writeFileSync(join(dir, 'scripts/design-tokens-allowlist.json'), JSON.stringify(allowlist));
    return dir;
  }

  it('목록 밖 색을 더하면 종료 코드 1로 끝난다', () => {
    const root = makeRepo("export const a = 'color: #123456';", []);
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', join(ROOT, 'scripts/verify-design-tokens.ts'), '--root', root],
      { encoding: 'utf8' },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('#123456');
  });

  it('design-system 안의 색은 검사하지 않는다', () => {
    const root = makeRepo("export const a = 'color: #123456';", [entry('#123456', 1)]);
    expect(collectFiles(root)).toEqual([FILE]);
    expect(run(root)).toBe(0);
  });
});

describe('레포 허용 목록', () => {
  const entries = readAllowlist(ROOT);

  it('지금 코드와 맞는다', () => {
    const found = scanFiles(collectFiles(ROOT), (file) => readFileSync(join(ROOT, file), 'utf8'));
    expect(findAllowlistProblems(found, entries)).toEqual([]);
  });

  it('pending 합계가 기준보다 커지지 않는다', () => {
    expect(sumByReason(entries).pending).toBeLessThanOrEqual(PENDING_BASELINE);
  });

  it('brand와 external-dom은 줄일 대상이 아니라 숫자가 고정이다', () => {
    const sums = sumByReason(entries);
    expect(sums.brand).toBe(28);
    expect(sums['external-dom']).toBe(5);
  });
});
