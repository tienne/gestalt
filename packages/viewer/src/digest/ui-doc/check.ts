import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { UiDiagnostic } from './compile.js';
import type { Formula } from './formulas.js';
import { runExample, type ExampleResult, type ProbeTarget } from './probe.js';
import type { SourceValues } from './source-values.js';

export const hashText = (text: string): string => createHash('sha256').update(text).digest('hex');

/** 오류에는 줄 번호가 같이 나가서 긴 식은 앞부분만 보여도 찾는다 */
const MAX_SAID = 900;

const exampleValue = z.union([z.number(), z.string(), z.boolean()]);

const verdictSchema = z.enum(['ok', 'wrong', 'unsure']);

/** 판정한 에이전트가 쓰는 파일. 근거와 예는 아래에서 원문과 다시 대조한다 */
const verdictFileSchema = z.object({
  doc: z.string(),
  source: z.string(),
  items: z.array(
    z.object({
      id: z.string(),
      verdict: verdictSchema,
      cites: z.array(z.string()).default([]),
      reason: z.string().trim().min(1),
      examples: z
        .array(
          z.object({
            set: z.record(z.string(), exampleValue).optional(),
            args: z.array(exampleValue).optional(),
            pick: z.string().optional(),
            expect: z.union([z.string(), z.number()]).transform(String),
            cite: z.string(),
          }),
        )
        .default([]),
    }),
  ),
});

export const formulaCheckSchema = z.object({
  /** 판정할 때의 원문. 원문이 바뀌면 이 판정은 쓰지 않는다 */
  source: z.string(),
  items: z.array(
    z.object({
      id: z.string(),
      verdict: verdictSchema,
      cites: z.array(z.string()),
      reason: z.string(),
      examples: z.array(
        z.object({
          status: z.enum(['match', 'close', 'off', 'skipped']),
          text: z.string(),
          got: z.number().optional(),
        }),
      ),
    }),
  ),
});

export type FormulaCheck = z.infer<typeof formulaCheckSchema>;

export interface CheckResult {
  check: FormulaCheck;
  /** 틀렸다고 나온 식. 하나라도 있으면 붙이지 않는다 */
  diagnostics: UiDiagnostic[];
}

function parseVerdicts(raw: string, docHash: string, values: SourceValues, formulas: Formula[]) {
  const refuse = (why: string): never => {
    throw new Error(`판정 파일을 쓸 수 없어요: ${why}`);
  };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return refuse('JSON이 아니에요');
  }
  const parsed = verdictFileSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    return refuse(`${issue.path.join('.') || '전체'} 칸이 틀렸어요 (${issue.message})`);
  }
  const { doc, source, items } = parsed.data;
  if (doc !== docHash) refuse('다른 문서를 보고 낸 판정이에요. 이 문서로 다시 판정해 주세요');
  if (source !== values.hash()) refuse('판정한 뒤에 원문이 바뀌었어요. 다시 판정해 주세요');
  const ids = items.map((x) => x.id);
  const twice = ids.find((id, i) => ids.indexOf(id) !== i);
  if (twice) refuse(`${twice}이(가) 두 번 나와요`);
  const missing = formulas.filter((f) => !ids.includes(f.id)).map((f) => f.id);
  if (missing.length) refuse(`판정이 빠진 식이 있어요: ${missing.join(', ')}`);
  const extra = ids.filter((id) => !formulas.some((f) => f.id === id));
  if (extra.length) refuse(`목록에 없는 식이에요: ${extra.join(', ')}`);
  for (const x of items) {
    if (x.verdict !== 'unsure' && !x.cites.length) refuse(`${x.id}에 근거 자리가 없어요`);
    const bad = x.cites.find((c) => !values.exists(c));
    if (bad) refuse(`${x.id}의 근거 ${bad}이(가) 원문에 없어요`);
  }
  return items;
}

/** 판정 파일을 검증하고 원문의 예를 직접 돌려 본다. 판정이 맞음이어도 예와 어긋나면 틀린 식으로 돌려준다 */
export async function checkFormulas(
  raw: string,
  docHash: string,
  target: ProbeTarget,
  values: SourceValues,
): Promise<CheckResult> {
  const byId = new Map(target.formulas.map((f) => [f.id, f]));
  const verdicts = parseVerdicts(raw, docHash, values, target.formulas);
  const diagnostics: UiDiagnostic[] = [];
  const items: FormulaCheck['items'] = [];
  for (const x of verdicts) {
    const f = byId.get(x.id)!;
    const examples: ExampleResult[] = [];
    for (const e of x.examples) examples.push(await runExample(target, f, e, values));
    const said = f.text.length > MAX_SAID ? `${f.text.slice(0, MAX_SAID)}…` : f.text;
    const add = (code: string, why: string) =>
      diagnostics.push({
        code,
        severity: 'error',
        line: f.line,
        column: f.column,
        message: `[${f.label}] ${said}: ${why}`,
      });
    if (x.verdict === 'wrong') add('formula_wrong', `${x.reason} (근거 ${x.cites.join(', ')})`);
    examples.filter((r) => r.status === 'off').forEach((r) => add('formula_mismatch', r.text));
    items.push({ id: x.id, verdict: x.verdict, cites: x.cites, reason: x.reason, examples });
  }
  return { check: { source: values.hash(), items }, diagnostics };
}
