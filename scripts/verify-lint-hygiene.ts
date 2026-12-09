#!/usr/bin/env tsx
/**
 * 위생 lint 규칙(no-nested-ternary, 숫자 상수, 상태 머신)의 위반 개수를 파일과 규칙별로 세어
 * scripts/lint-hygiene-allowlist.json과 대조한다.
 *
 * 규칙은 eslint.config.js에 warn으로 걸려 있고 pnpm lint는 --quiet로 그걸 건너뛴다. 막는 자리는 여기 하나다.
 * 규칙 목록은 eslint.config.js의 HYGIENE_RULES를 읽고 그 규칙이 설정에서 꺼져 있으면 실패한다.
 * eslint-disable 주석은 끄고 돌려서 주석으로 개수를 줄이지 못한다.
 * 개수 대조는 scripts/lib/allowlist-ratchet.ts의 틀을 쓴다. 늘어도 줄어도 실패하고
 * 목록 합계는 origin/main보다 늘 수 없다.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import {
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

export const ALLOWLIST_PATH = 'scripts/lint-hygiene-allowlist.json';
export const BASELINE_REF = 'origin/main';
export const LINT_PATTERNS = ['src/**/*.ts', 'packages/*/src/**/*.ts'];
/** 규칙이 설정에 걸려 있는지 볼 대표 파일. 두 범위에서 하나씩 고른다 */
export const PROBE_FILES = ['src/cli/index.ts', 'packages/core/src/core/config.ts'];

export const RATCHET_SPEC: RatchetSpec = {
  keyField: 'rule',
  keyLabel: '규칙',
  subject: (rule) => `${rule} 위반이`,
  unlisted: (file, rule, count) =>
    `${file}: 허용 목록에 없는 ${rule} 위반 ${count}개. 코드를 고친다 (pnpm exec eslint --rule '{"${rule}":"error"}' ${file})`,
};

async function loadHygieneRules(root: string): Promise<string[]> {
  const config = (await import(join(root, 'eslint.config.js'))) as { HYGIENE_RULES?: unknown };
  const rules = config.HYGIENE_RULES;
  if (!Array.isArray(rules) || rules.length === 0 || !rules.every((r) => typeof r === 'string')) {
    throw new Error('eslint.config.js가 HYGIENE_RULES(규칙 이름 배열)를 내보내지 않는다');
  }
  return rules as string[];
}

/** 위생 규칙이 제품 코드 범위에서 꺼져 있으면 문제로 돌려준다 */
export async function findDisabledRuleProblems(
  eslint: ESLint,
  rules: string[],
  probes: string[] = PROBE_FILES,
): Promise<string[]> {
  const problems: string[] = [];
  for (const probe of probes) {
    const config = (await eslint.calculateConfigForFile(probe)) as
      | { rules?: Record<string, unknown> }
      | undefined;
    for (const rule of rules) {
      const setting = config?.rules?.[rule];
      const severity = Array.isArray(setting) ? setting[0] : setting;
      if (severity === undefined || severity === 0 || severity === 'off') {
        problems.push(
          `${probe}: eslint.config.js에서 ${rule}이 꺼져 있다. 위생 규칙은 끄지 않는다`,
        );
      }
    }
  }
  return problems;
}

/** 규칙별 위반을 파일 단위로 센다. 파싱 오류도 문제로 돌려준다 */
export function countResults(
  root: string,
  results: ESLint.LintResult[],
  rules: string[],
): { found: FoundCounts; fatal: string[] } {
  const found: FoundCounts = new Map();
  const fatal: string[] = [];
  for (const result of results) {
    const file = relative(root, result.filePath).split(sep).join('/');
    for (const message of result.messages) {
      if (message.fatal || message.ruleId === null) {
        fatal.push(`${file}:${message.line}: ${message.message}`);
      } else if (rules.includes(message.ruleId)) {
        addFound(found, file, message.ruleId);
      }
    }
  }
  return { found, fatal };
}

export function findProblems(found: FoundCounts, list: unknown): string[] {
  return findRatchetProblems(RATCHET_SPEC, found, list);
}

export function readAllowlist(root: string = ROOT): unknown {
  return JSON.parse(readFileSync(join(root, ALLOWLIST_PATH), 'utf8')) as unknown;
}

/** 위생 규칙만 돌려 파일과 규칙별 개수를 센다 */
export async function lintHygiene(
  root: string = ROOT,
): Promise<{ found: FoundCounts; problems: string[] }> {
  const rules = await loadHygieneRules(root);
  const eslint = new ESLint({
    cwd: root,
    allowInlineConfig: false,
    ruleFilter: ({ ruleId }) => rules.includes(ruleId),
  });
  const problems = await findDisabledRuleProblems(eslint, rules);
  const { found, fatal } = countResults(root, await eslint.lintFiles(LINT_PATTERNS), rules);
  return { found, problems: [...problems, ...fatal] };
}

export async function run(
  root: string = ROOT,
  baselineRef: string = BASELINE_REF,
): Promise<number> {
  const list = readAllowlist(root);
  const { found, problems } = await lintHygiene(root);
  problems.push(...findProblems(found, list));
  const total = sumCounts(RATCHET_SPEC, list);
  try {
    const base = readBaselineList(root, baselineRef, ALLOWLIST_PATH, '허용 목록 기준');
    if (base !== undefined) {
      problems.push(
        ...findTotalIncreaseProblems(
          '위생 lint 허용',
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
    process.stderr.write(`verify:lint-hygiene 실패 ${problems.length}건\n`);
    for (const problem of problems) process.stderr.write(`  - ${problem}\n`);
    return 1;
  }
  process.stdout.write(`verify:lint-hygiene 통과: 허용 ${total}개\n`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  process.exit(await run());
}
