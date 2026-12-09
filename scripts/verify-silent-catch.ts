#!/usr/bin/env tsx
/**
 * packages/conductor에서 오류를 아무 흔적 없이 삼키는 catch를 세어 허용 목록과 대조한다.
 *
 * 조용히 삼키는 catch로 보는 것:
 *   - 아무것도 안 하는 값을 돌려주는 .catch 콜백: `.catch(() => undefined)`, `null`, `{}`, `({})`, `void 0`,
 *     `.catch(function () {})`
 *   - 빈 catch 블록: `catch (e) {}`, `catch {}`
 * 블록 안에 이유를 적은 주석이 있으면 왜 넘기는지 남긴 것이라 세지 않는다.
 * 문자열 안에 든 브라우저 스크립트(conductor-web/html.ts)도 같은 코드라 AST가 아니라 글자로 훑는다.
 *
 * 개수 대조는 scripts/lib/allowlist-ratchet.ts의 틀을 쓴다. 늘어도 줄어도 실패하고
 * 목록 합계는 origin/main보다 늘 수 없다. 항목마다 reason에 이유를 적는다.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FILE_KEY,
  type FoundCounts,
  type RatchetSpec,
  addFound,
  findRatchetProblems,
  findTotalIncreaseProblems,
  readBaselineList,
  sumCounts,
} from './lib/allowlist-ratchet.js';

const __filename = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(__filename), '..');

export const ALLOWLIST_PATH = 'scripts/silent-catch-allowlist.json';
export const SCAN_DIR = 'packages/conductor/src';
export const BASELINE_REF = 'origin/main';

const PARAM = String.raw`[A-Za-z_$][\w$]*\s*(?::\s*[\w$]+\s*)?`;
const NOOP_VALUE = String.raw`(?:undefined|null|void\s+0|\{\s*\}|\(\s*\{\s*\}\s*\))`;
const NOOP_ARROW = new RegExp(
  String.raw`\.catch\(\s*(?:async\s+)?(?:\(\s*(?:${PARAM})?\)|[A-Za-z_$][\w$]*)\s*=>\s*${NOOP_VALUE}\s*,?\s*\)`,
  'g',
);
const NOOP_FUNCTION = new RegExp(
  String.raw`\.catch\(\s*function\s*[\w$]*\s*\(\s*(?:${PARAM})?\)\s*\{\s*\}\s*,?\s*\)`,
  'g',
);
// .catch(...)는 위 두 식이 센다. 앞에 점이나 이름 글자가 붙으면 catch 절이 아니다
const EMPTY_BLOCK = new RegExp(String.raw`(?<![.\w$])catch\s*(?:\(\s*${PARAM}\))?\s*\{\s*\}`, 'g');

export const RATCHET_SPEC: RatchetSpec = {
  subject: () => '조용히 삼키는 catch가',
  unlisted: (file, _key, count) =>
    `${file}: 허용 목록에 없는 조용히 삼키는 catch ${count}개. 오류를 로그로 남기거나 위로 던지고, 정말 넘겨야 하면 이유를 주석으로 적는다`,
};

/** 소스 문자열에서 조용히 삼키는 catch 개수를 센다 */
export function countSilentCatches(text: string): number {
  let count = 0;
  for (const re of [NOOP_ARROW, NOOP_FUNCTION, EMPTY_BLOCK]) count += [...text.matchAll(re)].length;
  return count;
}

/** 검사 범위 파일을 레포 기준 상대 경로(슬래시 구분)로 모은다 */
export function collectFiles(root: string = ROOT): string[] {
  const base = join(root, SCAN_DIR);
  let entries;
  try {
    entries = readdirSync(base, { recursive: true, withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
}

export function scanFiles(files: string[], read: (file: string) => string): FoundCounts {
  const found: FoundCounts = new Map();
  for (const file of files) {
    const count = countSilentCatches(read(file));
    if (count > 0) addFound(found, file, FILE_KEY, count);
  }
  return found;
}

export function findProblems(found: FoundCounts, list: unknown): string[] {
  return findRatchetProblems(RATCHET_SPEC, found, list);
}

export function readAllowlist(root: string = ROOT): unknown {
  return JSON.parse(readFileSync(join(root, ALLOWLIST_PATH), 'utf8')) as unknown;
}

/** 검사를 돌려 종료 코드를 돌려준다. 테스트가 임시 레포로 부를 수 있게 root를 받는다 */
export function run(root: string = ROOT, baselineRef: string = BASELINE_REF): number {
  const list = readAllowlist(root);
  const found = scanFiles(collectFiles(root), (file) => readFileSync(join(root, file), 'utf8'));
  const problems = findProblems(found, list);
  const total = sumCounts(RATCHET_SPEC, list);
  try {
    const base = readBaselineList(root, baselineRef, ALLOWLIST_PATH, '허용 목록 기준');
    if (base !== undefined) {
      problems.push(
        ...findTotalIncreaseProblems(
          '조용히 삼키는 catch 허용',
          total,
          sumCounts(RATCHET_SPEC, base),
          baselineRef,
        ),
      );
    }
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }
  if (problems.length > 0) {
    process.stderr.write(`verify:silent-catch 실패 ${problems.length}건\n`);
    for (const problem of problems) process.stderr.write(`  - ${problem}\n`);
    return 1;
  }
  process.stdout.write(`verify:silent-catch 통과: ${SCAN_DIR} 허용 ${total}개\n`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  const rootArg = process.argv.indexOf('--root');
  process.exit(run(rootArg === -1 ? ROOT : resolve(process.argv[rootArg + 1] ?? ROOT)));
}
