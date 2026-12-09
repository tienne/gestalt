import { describe, expect, it } from 'vitest';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import {
  countResults,
  findDisabledRuleProblems,
  findProblems,
  readAllowlist,
} from '../../scripts/verify-lint-hygiene.js';
// @ts-expect-error 타입 선언이 없는 ESLint 설정(JS)이다
import { HYGIENE_RULES } from '../../eslint.config.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const RULES = HYGIENE_RULES as string[];
const FILE = 'src/cli/index.ts';

function result(messages: Partial<ESLint.LintResult['messages'][number]>[]): ESLint.LintResult {
  return { filePath: join(ROOT, FILE), messages } as ESLint.LintResult;
}

describe('eslint.config.js의 위생 규칙', () => {
  it('세 규칙을 내보낸다', () => {
    expect(RULES).toEqual([
      'no-nested-ternary',
      'gestalt-local/numeric-constants',
      'gestalt-local/state-machine',
    ]);
  });

  it('제품 코드 범위에 전부 걸려 있다', async () => {
    expect(await findDisabledRuleProblems(new ESLint({ cwd: ROOT }), RULES)).toEqual([]);
  });

  it('하나라도 끄면 실패다', async () => {
    const eslint = new ESLint({
      cwd: ROOT,
      overrideConfig: { rules: { 'no-nested-ternary': 'off' } },
    });
    const problems = await findDisabledRuleProblems(eslint, RULES, [FILE]);
    expect(problems).toEqual([expect.stringContaining('no-nested-ternary이 꺼져 있다')]);
  });

  it('eslint-disable 주석으로 개수를 줄이지 못한다', async () => {
    const eslint = new ESLint({
      cwd: ROOT,
      allowInlineConfig: false,
      ruleFilter: ({ ruleId }) => RULES.includes(ruleId),
    });
    const [lint] = await eslint.lintText(
      '// eslint-disable-next-line no-nested-ternary\nexport const a = x ? 1 : y ? 2 : 3;\n',
      { filePath: join(ROOT, FILE) },
    );
    expect(lint!.messages.map((m) => m.ruleId)).toEqual(['no-nested-ternary']);
  });
});

describe('countResults', () => {
  it('파일과 규칙별로 세고 다른 규칙은 뺀다', () => {
    const { found, fatal } = countResults(
      ROOT,
      [
        result([
          { ruleId: 'no-nested-ternary' },
          { ruleId: 'no-nested-ternary' },
          { ruleId: 'gestalt-local/state-machine' },
          { ruleId: 'no-unused-vars' },
        ]),
      ],
      RULES,
    );
    expect(fatal).toEqual([]);
    expect(found.get(FILE)).toEqual(
      new Map([
        ['no-nested-ternary', 2],
        ['gestalt-local/state-machine', 1],
      ]),
    );
  });

  it('파싱 오류는 문제로 돌려준다', () => {
    const { fatal } = countResults(
      ROOT,
      [result([{ ruleId: null, fatal: true, line: 3, message: 'Parsing error' }])],
      RULES,
    );
    expect(fatal).toEqual([`${FILE}:3: Parsing error`]);
  });
});

describe('허용 목록', () => {
  const list = readAllowlist(ROOT) as { file: string; rule: string; count: number }[];

  it('모양이 맞고 항목마다 이유가 있다', () => {
    const found = new Map<string, Map<string, number>>();
    for (const e of list) found.set(e.file, (found.get(e.file) ?? new Map()).set(e.rule, e.count));
    expect(findProblems(found, list)).toEqual([]);
  });

  it('위반이 하나 늘면 실패다', () => {
    const [first] = list;
    const found = new Map<string, Map<string, number>>();
    for (const e of list) found.set(e.file, (found.get(e.file) ?? new Map()).set(e.rule, e.count));
    found.get(first!.file)!.set(first!.rule, first!.count + 1);
    expect(findProblems(found, list)).toEqual([
      expect.stringContaining(`${first!.rule} 위반이 ${first!.count + 1}개로`),
    ]);
  });
});
