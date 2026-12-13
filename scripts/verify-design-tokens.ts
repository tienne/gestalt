#!/usr/bin/env tsx
/**
 * design-system 밖 소스에 직접 적힌 색 값을 찾아 허용 목록과 대조한다.
 *
 * 예외는 scripts/design-tokens-allowlist.json 한 파일에서만 받는다. 개수 대조는
 * scripts/lib/allowlist-ratchet.ts의 틀을 쓴다(늘어도 줄어도 실패).
 * pending 합계는 기준 ref(PR CI면 그 PR의 base, 아니면 origin/main)의 목록과 비교한다. 같은 PR 안의 숫자와
 * 비교하면 그 숫자를 함께 올리는 것으로 검사를 넘길 수 있어서다. main에 push한 빌드에서는 origin/main이 HEAD와
 * 같아 자기 자신과 비교하므로 pending 증가는 PR 단계에서만 막힌다.
 */
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BASELINE_REF,
  type FoundCounts,
  type RatchetEntry,
  type RatchetSpec,
  findRatchetProblems,
  findRatchetShapeProblems,
  baselineRef,
  readBaselineList,
  readEntries,
} from './lib/allowlist-ratchet.js';
import { isDirectRun } from './lib/cli-entry.js';

const __filename = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(__filename), '..');

export const ALLOWLIST_PATH = 'scripts/design-tokens-allowlist.json';
export { BASELINE_REF };
export const REASONS = ['brand', 'external-dom', 'pending'] as const;
export type AllowReason = (typeof REASONS)[number];

/** 파일별로 받을 수 있는 값과 최대 개수. 값은 소문자 hex로 적는다 */
type FixedValues = Readonly<Record<string, Readonly<Record<string, number>>>>;

/**
 * brand로 받을 수 있는 파일과 값, 최대 개수. pending과 달리 기준 브랜치와 합계를 비교하지 않으므로
 * 브랜드가 아닌 색을 brand로 달아 넘기지 못하게 값까지 여기서 묶는다.
 * 새 브랜드 색을 더하면 이 상수가 diff에 같이 드러난다
 */
export const BRAND_VALUES: FixedValues = {
  'packages/viewer/src/architecture/html-theme.ts': {
    // 기술 로고 색(android, documentdb, dynamodb, elasticsearch, ios, mariadb, mongodb, mysql, postgresql, redis)의 라이트, 다크
    '#3ddc84': 2,
    '#c925d1': 1,
    '#e06ae6': 1,
    '#4053d6': 1,
    '#7b8af0': 1,
    '#005571': 1,
    '#00bfb3': 1,
    '#000000': 1,
    '#ffffff': 1,
    '#003545': 1,
    '#5fa8bd': 1,
    '#47a248': 1,
    '#5fbf60': 1,
    '#4479a1': 1,
    '#6b9bd1': 1,
    '#4169e1': 1,
    '#7b98ee': 1,
    '#ff4438': 1,
    '#ff6b61': 1,
    // 클라우드 그룹 테두리(AWS region, vpc, private, public과 GCP, Azure vnet, subnet)
    '#00a4a6': 2,
    '#8c4fff': 1,
    '#7aa116': 1,
    '#4285f4': 1,
    '#0078d4': 1,
    '#a4cbfb': 2,
  },
};

/** external-dom으로 받을 수 있는 파일과 값, 최대 개수. 남의 페이지 DOM에 넣는 그림이라 우리 토큰을 못 읽는다 */
export const EXTERNAL_DOM_VALUES: FixedValues = {
  'packages/viewer/src/research/pii-dom.ts': {
    '#111827': 1,
    '#9ca3af': 2,
    '#e5e7eb': 1,
    '#fff': 1,
  },
};

const FIXED_VALUES: Record<Exclude<AllowReason, 'pending'>, FixedValues> = {
  brand: BRAND_VALUES,
  'external-dom': EXTERNAL_DOM_VALUES,
};

export interface AllowEntry {
  file: string;
  value: string;
  count: number;
  reason: AllowReason;
}

/** 파일 하나에서 찾은 값별 개수 */
export type FoundColors = FoundCounts;

const EXCLUDED_DIR = 'packages/design-system/src/';

// CSS는 # 앞에서 토큰을 끊는다. 그래서 테두리 모양 키워드(solid#ff0000, GROOVE#ff0000)나
// 길이 단위(1px#ff0000)에 바로 붙은 hex도 색으로 읽힌다. 키워드는 대소문자를 안 가린다
const GLUED_HEX_PREFIX = String.raw`(?<=(?<![\w-])(?:solid|dashed|dotted|double|groove|ridge|inset|outset|hidden|none)|\d(?:px|em|rem|%|pt|vh|vw|ch|ex))`;
// 6, 8자리 앞에 글자나 &가 붙으면 URL 프래그먼트(a.html#abcdef)나 숫자 엔티티(&#128640;)라 뺀다. 위 키워드와 단위 뒤는 예외다
const HEX_LONG = new RegExp(
  String.raw`(?:(?<![&\w])|${GLUED_HEX_PREFIX})#(?:[0-9a-f]{8}|[0-9a-f]{6})(?![0-9a-z_-])`,
  'gi',
);
// 3, 4자리는 href="#abc" 같은 앵커와 헷갈려서 CSS 값 자리 뒤에서만 잡는다. href 값은 앵커 자리라 뺀다. fill="#fff" 같은 SVG 속성 값은 색이라 남긴다
const HEX_SHORT = new RegExp(
  String.raw`(?:(?<=[:\s'"${'`'}(,])|${GLUED_HEX_PREFIX})(?<!\bhref=['"]?)#(?:[0-9a-f]{4}|[0-9a-f]{3})(?![0-9a-z_-])`,
  'gi',
);
// CSS 함수 이름은 대소문자를 안 가리므로 RGB(도 잡는다. oklch, lab, color()는 지금 코드에 없어 범위 밖이다
const COLOR_FN_START = /\b(?:rgba?|hsla?)\(/gi;
// 첫 인자가 숫자, CSS 수학 함수, var(), env(), 상대 색 문법(from)일 때만 색으로 본다. figma-script.ts의 rgb(h) 같은 함수 호출은 빠진다
const COLOR_FN_FIRST_ARG = /^\s*(?:[-+]?[\d.]|(?:calc|var|min|max|clamp|env)\(|from\b)/i;
// 닫는 괄호를 못 찾은 호출을 끝까지 훑지 않게 길이를 묶는다
const COLOR_FN_MAX_LENGTH = 512;

/** 색 함수를 여는 괄호부터 짝이 맞는 닫는 괄호까지 읽는다. 괄호가 몇 겹 안겨도 받는다 */
function scanColorFunctions(text: string): { index: number; value: string }[] {
  const found: { index: number; value: string }[] = [];
  let consumedTo = 0;
  for (const m of text.matchAll(COLOR_FN_START)) {
    // rgb(from rgb(0 0 0) r g b)의 안쪽 호출은 바깥 값에 들어 있으니 따로 세지 않는다
    if (m.index < consumedTo) continue;
    const open = m.index + m[0].length;
    if (!COLOR_FN_FIRST_ARG.test(text.slice(open, open + 64))) continue;
    const limit = Math.min(text.length, m.index + COLOR_FN_MAX_LENGTH);
    let depth = 1;
    let i = open;
    for (; i < limit && depth > 0; i++) {
      if (text[i] === '(') depth++;
      else if (text[i] === ')') depth--;
    }
    if (depth !== 0) continue;
    found.push({ index: m.index, value: text.slice(m.index, i) });
    consumedTo = i;
  }
  return found;
}

/** 비교 키. hex는 대소문자가 같은 색이라 소문자로 맞춘다. 돌려주는 값과 메시지는 원래 표기를 쓴다 */
function colorKey(value: string): string {
  return value.startsWith('#') ? value.toLowerCase() : value;
}

/** 소스 문자열에서 색 값을 나온 순서대로 돌려준다 */
export function scanSource(text: string): string[] {
  const values: { index: number; value: string }[] = [];
  for (const re of [HEX_LONG, HEX_SHORT]) {
    for (const m of text.matchAll(re)) {
      values.push({ index: m.index, value: m[0] });
    }
  }
  values.push(...scanColorFunctions(text));
  return values.sort((a, b) => a.index - b.index).map((v) => v.value);
}

/** 검사 범위 파일을 레포 기준 상대 경로(슬래시 구분)로 모은다 */
export function collectFiles(root: string = ROOT): string[] {
  const files: string[] = [];
  // 심링크로 레포 밖을 가리키는 파일과 디렉토리는 범위에 넣지 않는다
  const realRoot = realpathSync(root);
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
      if (!entry.name.endsWith('.ts')) continue;
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      const full = join(entry.parentPath, entry.name);
      let real: string;
      try {
        real = realpathSync(full);
      } catch {
        continue;
      }
      if (!real.startsWith(realRoot + sep)) continue;
      const rel = relative(root, full).split(sep).join('/');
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
    for (const value of values) {
      const key = colorKey(value);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    found.set(file, counts);
  }
  return found;
}

/** brand와 external-dom 항목이 상수에 적힌 파일과 값, 최대 개수 안에 드는지 본다 */
function findFixedValueProblems(entry: AllowEntry, where: string): string[] {
  const reason = entry.reason as Exclude<AllowReason, 'pending'>;
  const constName = reason === 'brand' ? 'BRAND_VALUES' : 'EXTERNAL_DOM_VALUES';
  const byFile = FIXED_VALUES[reason];
  const values = Object.hasOwn(byFile, entry.file) ? byFile[entry.file] : undefined;
  if (!values) {
    const files = Object.keys(FIXED_VALUES[reason]).join(', ');
    return [
      `${where}: ${reason}는 ${files}에서만 받는다. 새 외부 연동이면 ${constName}에 파일과 값을 더한다`,
    ];
  }
  const key = colorKey(entry.value);
  const max = Object.hasOwn(values, key) ? values[key] : undefined;
  if (max === undefined) {
    return [
      `${where}: ${constName}에 없는 값이라 ${reason}로 받지 않는다. 브랜드 색이 아니면 토큰으로 바꾼다`,
    ];
  }
  if (entry.count > max) {
    return [`${where}: count ${entry.count}가 ${constName}의 최대 ${max}개보다 많다`];
  }
  return [];
}

function toAllowEntry(entry: RatchetEntry): AllowEntry {
  return { ...entry, value: entry.key, reason: entry.reason as AllowReason };
}

function reasonProblems(entry: RatchetEntry, where: string): string[] {
  if (!(REASONS as readonly string[]).includes(entry.reason)) {
    return [
      `${where}: reason은 ${REASONS.join(', ')} 중 하나다 (받은 값: ${String(entry.reason)})`,
    ];
  }
  return entry.reason === 'pending' ? [] : findFixedValueProblems(toAllowEntry(entry), where);
}

export const RATCHET_SPEC: RatchetSpec = {
  keyField: 'value',
  keyLabel: '값',
  keyWildcard: /[*?]/,
  normalizeKey: colorKey,
  checkReason: reasonProblems,
  subject: (value) => `${value}가`,
  unlisted: (file, value, count) =>
    `${file}: 허용 목록에 없는 색 ${value} ${count}개. 토큰으로 바꾼다`,
};

/** 목록 자체의 모양을 본다. 칸의 타입, 와일드카드, 모르는 reason, 중복, 0 이하 count를 막는다 */
export function findAllowlistShapeProblems(entries: unknown): string[] {
  return findRatchetShapeProblems(RATCHET_SPEC, entries);
}

/** 찾은 값과 목록을 양방향으로 대조한다 */
export function findAllowlistProblems(found: FoundColors, list: unknown): string[] {
  return findRatchetProblems(RATCHET_SPEC, found, list);
}

export function sumByReason(entries: unknown): Record<AllowReason, number> {
  const sums: Record<AllowReason, number> = { brand: 0, 'external-dom': 0, pending: 0 };
  for (const entry of readEntries(RATCHET_SPEC, entries)) {
    if (entry.reason in sums) sums[entry.reason as AllowReason] += entry.count;
  }
  return sums;
}

/** 모양은 findAllowlistShapeProblems가 본다. 여기서는 JSON으로 읽기만 한다 */
export function readAllowlist(root: string = ROOT): unknown {
  return JSON.parse(readFileSync(join(root, ALLOWLIST_PATH), 'utf8')) as unknown;
}

/**
 * 기준 ref의 허용 목록에서 pending 합계를 읽는다. ref에 목록 파일이 없으면 0이다.
 * ref가 없으면 그 브랜치만 받아 오고 그래도 못 읽으면 0으로 넘기지 않고 예외를 던진다.
 */
export function readPendingBaseline(root: string = ROOT, ref: string = BASELINE_REF): number {
  const list = readBaselineList(root, ref, ALLOWLIST_PATH, 'pending 기준');
  return list === undefined ? 0 : sumByReason(list).pending;
}

export function findPendingProblems(
  entries: unknown,
  baseline: number,
  ref: string = BASELINE_REF,
): string[] {
  const pending = sumByReason(entries).pending;
  if (pending <= baseline) return [];
  return [
    `pending 합계가 ${pending}개로 ${ref} 기준(${baseline}개)보다 많다. 새 색은 토큰으로 바꾼다`,
  ];
}

/** 검사를 돌려 종료 코드를 돌려준다. 테스트가 임시 레포로 부를 수 있게 root를 받는다 */
export function run(root: string = ROOT, ref: string = BASELINE_REF): number {
  const entries = readAllowlist(root);
  const found = scanFiles(collectFiles(root), (file) => readFileSync(join(root, file), 'utf8'));
  const problems = findAllowlistProblems(found, entries);
  try {
    problems.push(...findPendingProblems(entries, readPendingBaseline(root, ref), ref));
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }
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

if (isDirectRun(import.meta.url)) {
  const rootArg = process.argv.indexOf('--root');
  process.exit(
    run(rootArg === -1 ? ROOT : resolve(process.argv[rootArg + 1] ?? ROOT), baselineRef()),
  );
}
