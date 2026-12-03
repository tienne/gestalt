#!/usr/bin/env tsx
/**
 * design-system 밖 소스에 직접 적힌 색 값을 찾아 허용 목록과 대조한다.
 *
 * 예외는 scripts/design-tokens-allowlist.json 한 파일에서만 받는다. 코드 안 주석으로
 * 끄는 방법을 두면 검사 범위를 그 주석이 정하게 되므로 두지 않는다.
 * 목록이 코드보다 커진 채로 남지 않도록 개수가 줄었는데 목록을 안 고쳐도 실패한다.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(__filename), '..');

export const ALLOWLIST_PATH = 'scripts/design-tokens-allowlist.json';
export const REASONS = ['brand', 'external-dom', 'pending'] as const;
export type AllowReason = (typeof REASONS)[number];

export interface AllowEntry {
  file: string;
  value: string;
  count: number;
  reason: AllowReason;
}

/** 파일 하나에서 찾은 값별 개수 */
export type FoundColors = Map<string, Map<string, number>>;

const EXCLUDED_DIR = 'packages/design-system/src/';

// 3, 4자리는 href="#abc" 같은 앵커와 헷갈려서 CSS 값 자리 뒤에서만 잡는다. href 값은 앵커 자리라 뺀다. fill="#fff" 같은 SVG 속성 값은 색이라 남긴다
const HEX_LONG = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6})(?![0-9a-zA-Z_-])/g;
const HEX_SHORT =
  /(?<=[:\s'"`(,])(?<!\bhref=['"]?)#(?:[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])/g;
// 괄호 안이 숫자로 시작할 때만 색으로 본다. figma-script.ts의 rgb(h) 같은 함수 호출은 빠진다
const COLOR_FN = /\b(?:rgba?|hsla?)\(\s*[\d.][^()]*\)/g;

/** 소스 문자열에서 색 값을 나온 순서대로 돌려준다 */
export function scanSource(text: string): string[] {
  const values: { index: number; value: string }[] = [];
  for (const re of [HEX_LONG, HEX_SHORT, COLOR_FN]) {
    for (const m of text.matchAll(re)) {
      values.push({ index: m.index, value: m[0] });
    }
  }
  return values.sort((a, b) => a.index - b.index).map((v) => v.value);
}

/** 검사 범위 파일을 레포 기준 상대 경로(슬래시 구분)로 모은다 */
export function collectFiles(root: string = ROOT): string[] {
  const files: string[] = [];
  const bases = [join(root, 'src')];
  for (const entry of readdirSync(join(root, 'packages'), { withFileTypes: true })) {
    if (entry.isDirectory()) bases.push(join(root, 'packages', entry.name, 'src'));
  }
  for (const base of bases) {
    let entries;
    try {
      entries = readdirSync(base, { recursive: true, withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
      const rel = relative(root, join(entry.parentPath, entry.name)).split(sep).join('/');
      if (rel.startsWith(EXCLUDED_DIR)) continue;
      files.push(rel);
    }
  }
  return files.sort();
}

export function scanFiles(files: string[], read: (file: string) => string): FoundColors {
  const found: FoundColors = new Map();
  for (const file of files) {
    const values = scanSource(read(file));
    if (values.length === 0) continue;
    const counts = new Map<string, number>();
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    found.set(file, counts);
  }
  return found;
}

/** 목록 자체의 모양을 본다. 와일드카드, 모르는 reason, 중복, 0 이하 count를 막는다 */
export function findAllowlistShapeProblems(entries: AllowEntry[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [i, entry] of entries.entries()) {
    const where = `허용 목록 ${i}번 항목(${entry.file} ${entry.value})`;
    if (/[*?[\]{}]/.test(entry.file) || /[*?]/.test(entry.value)) {
      problems.push(`${where}: 와일드카드는 받지 않는다. 파일과 값을 정확히 적는다`);
    }
    if (!(REASONS as readonly string[]).includes(entry.reason)) {
      problems.push(
        `${where}: reason은 ${REASONS.join(', ')} 중 하나다 (받은 값: ${String(entry.reason)})`,
      );
    }
    if (!Number.isInteger(entry.count) || entry.count < 1) {
      problems.push(`${where}: count는 1 이상의 정수다`);
    }
    const key = `${entry.file}\u0000${entry.value}`;
    if (seen.has(key)) problems.push(`${where}: 같은 파일과 값의 항목이 두 번 있다`);
    seen.add(key);
  }
  return problems;
}

/** 찾은 값과 목록을 양방향으로 대조한다 */
export function findAllowlistProblems(found: FoundColors, entries: AllowEntry[]): string[] {
  const problems = findAllowlistShapeProblems(entries);
  const allowed = new Map<string, AllowEntry>();
  for (const entry of entries) allowed.set(`${entry.file}\u0000${entry.value}`, entry);

  for (const [file, counts] of found) {
    for (const [value, count] of counts) {
      const entry = allowed.get(`${file}\u0000${value}`);
      if (!entry) {
        problems.push(`${file}: 허용 목록에 없는 색 ${value} ${count}개. 토큰으로 바꾼다`);
      } else if (count > entry.count) {
        problems.push(`${file}: ${value}가 ${count}개로 허용 목록(${entry.count}개)보다 많다`);
      }
    }
  }
  for (const entry of entries) {
    const count = found.get(entry.file)?.get(entry.value) ?? 0;
    if (count < entry.count) {
      problems.push(
        `${entry.file}: ${entry.value}가 ${count}개로 줄었다. 허용 목록 count(${entry.count})를 ${count === 0 ? '지운다' : `${count}로 고친다`}`,
      );
    }
  }
  return problems;
}

export function sumByReason(entries: AllowEntry[]): Record<AllowReason, number> {
  const sums: Record<AllowReason, number> = { brand: 0, 'external-dom': 0, pending: 0 };
  for (const entry of entries) {
    if (entry.reason in sums) sums[entry.reason] += entry.count;
  }
  return sums;
}

export function readAllowlist(root: string = ROOT): AllowEntry[] {
  return JSON.parse(readFileSync(join(root, ALLOWLIST_PATH), 'utf8')) as AllowEntry[];
}

/** 검사를 돌려 종료 코드를 돌려준다. 테스트가 임시 레포로 부를 수 있게 root를 받는다 */
export function run(root: string = ROOT): number {
  const entries = readAllowlist(root);
  const found = scanFiles(collectFiles(root), (file) => readFileSync(join(root, file), 'utf8'));
  const problems = findAllowlistProblems(found, entries);
  const sums = sumByReason(entries);
  const total = sums.brand + sums['external-dom'] + sums.pending;
  if (problems.length > 0) {
    process.stderr.write(`verify:design-tokens 실패 ${problems.length}건\n`);
    for (const problem of problems) process.stderr.write(`  - ${problem}\n`);
    return 1;
  }
  process.stdout.write(
    `verify:design-tokens 통과: 허용 ${total}개 (brand ${sums.brand}, external-dom ${sums['external-dom']}, pending ${sums.pending})\n`,
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  const rootArg = process.argv.indexOf('--root');
  process.exit(run(rootArg === -1 ? ROOT : resolve(process.argv[rootArg + 1] ?? ROOT)));
}
