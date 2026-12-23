import { errorMessage } from '#core/core/errors.js';
import type { Formula, FormulaState } from './formulas.js';
import { openSandbox } from './run.js';
import { programExpression, UI_RUNTIME_JS } from './runtime-js.js';
import type { SourceValues } from './source-values.js';

/** 원문에 적힌 값과 이만큼까지 다르면 반올림이나 근사식 때문으로 보고 기록만 남긴다 */
const CLOSE_RATIO = 0.02;
const PERCENT = 100;
const DIGITS = 6;

export type ExampleValue = number | string | boolean;

/** 원문에 입력과 결과가 같이 나오는 예 하나 */
export interface FormulaExample {
  /** 바꿔 넣을 상태나 원문 값, 가정값 */
  set?: Record<string, ExampleValue>;
  /** 식이 함수일 때 넘길 인자 */
  args?: ExampleValue[];
  /** 결과가 배열이나 객체면 볼 자리. "0.calls"처럼 적는다 */
  pick?: string;
  /** 원문에 적힌 결과. 소수 자릿수를 살려야 해서 글자로 받는다 */
  expect: string;
  cite: string;
}

export interface ExampleResult {
  /** match: 적힌 자리까지 같다, close: 2% 안이다, off: 어긋난다, skipped: 돌려 볼 수 없는 예다 */
  status: 'match' | 'close' | 'off' | 'skipped';
  text: string;
  got?: number;
}

export interface ProbeTarget {
  probe: string;
  formulas: Formula[];
  states: FormulaState[];
}

const near = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * Number.EPSILON * PERCENT;

/** 적힌 자릿수의 반올림 폭. "1.25"면 0.005 */
function halfUnit(text: string): number {
  const decimals = /\.(\d+)$/.exec(text)?.[1]!.length ?? 0;
  return 0.5 * 10 ** -decimals;
}

export function compareNumbers(got: number, expect: string): 'match' | 'close' | 'off' {
  const want = Number(expect);
  const gap = Math.abs(got - want);
  if (gap <= halfUnit(expect) + Math.abs(want) * Number.EPSILON * PERCENT) return 'match';
  return gap <= Math.abs(want) * CLOSE_RATIO ? 'close' : 'off';
}

const describeInputs = (x: FormulaExample): string =>
  [
    ...Object.entries(x.set ?? {}).map(([k, v]) => `${k}=${v}`),
    ...(x.args ? [`인자 ${x.args.join(', ')}`] : []),
    ...(x.pick ? [`${x.pick} 자리`] : []),
  ].join(', ') || '처음 값';

/** 바꿀 수 있는 이름. 상태와, src나 assume로 바로 정한 값이다 */
function inputNames(t: ProbeTarget): Set<string> {
  const names = new Set(t.states.map((s) => s.name));
  for (const f of t.formulas) {
    for (const i of f.inputs)
      if ((i.from === 'src' || i.from === 'assume') && i.name) names.add(i.name);
  }
  return names;
}

/** 돌려 볼 수 없는 예면 이유를 낸다. 판정한 쪽이 지어낸 숫자로 맞았다고 하지 못하게 막는다 */
function refusal(t: ProbeTarget, f: Formula, x: FormulaExample, values: SourceValues): string {
  if (!f.runs) return '값을 따로 돌려 볼 수 없는 식이다';
  if ((f.runs === 'function') !== Boolean(x.args)) {
    return f.runs === 'function' ? '함수인데 인자가 없다' : '함수가 아닌데 인자를 적었다';
  }
  if (!/^-?\d+(\.\d+)?$/.test(x.expect)) return `결과 "${x.expect}"이(가) 숫자가 아니다`;
  if (!values.numbersAt(x.cite)?.includes(Math.abs(Number(x.expect)))) {
    return `${x.cite}에 ${x.expect}이(가) 없다`;
  }
  const names = inputNames(t);
  const unknown = Object.keys(x.set ?? {}).find((k) => !names.has(k));
  if (unknown) return `${unknown}은(는) 바꿀 수 있는 값이 아니다`;
  const starts = new Set(t.states.map((s) => s.start));
  const invented = [...Object.values(x.set ?? {}), ...(x.args ?? [])].find(
    (v) =>
      typeof v === 'number' &&
      v !== 0 &&
      v !== 1 &&
      !starts.has(String(v)) &&
      ![v, v * PERCENT, v / PERCENT].some((n) => values.has(Number(n.toPrecision(DIGITS)))),
  );
  return invented === undefined ? '' : `입력 ${invented}이(가) 원문에 없다`;
}

const RUN = `
var __given = GIVEN, __made;
function __in(name, start) { return Object.prototype.hasOwnProperty.call(__given, name) ? __given[name] : start; }
var __ui = createUiRuntime(function () {
  var render = PROGRAM.apply(null, arguments);
  return function () { __made = render(); return null; };
});
var __painted = JSON.parse(__ui.paint());
if (__painted.errors.length) throw new Error(__painted.errors[0].message);
var __got = __made[ID]();
if (ARGS) __got = __got.apply(null, ARGS);
PATH.forEach(function (k) { __got = __got === null || __got === undefined ? undefined : __got[k]; });
JSON.stringify({ number: typeof __got === 'number' && isFinite(__got) ? __got : null, type: typeof __got });
`;

async function evaluateFormula(probe: string, id: string, x: FormulaExample): Promise<number> {
  const box = await openSandbox();
  try {
    const parts: Record<string, string> = {
      GIVEN: JSON.stringify(x.set ?? {}),
      PROGRAM: programExpression(probe),
      ID: JSON.stringify(id),
      ARGS: JSON.stringify(x.args ?? null),
      PATH: JSON.stringify(x.pick ? x.pick.split('.') : []),
    };
    const script = RUN.replace(/\b(GIVEN|PROGRAM|ID|ARGS|PATH)\b/g, (k) => parts[k]!);
    const raw = box.run(`${UI_RUNTIME_JS}\n${script}`);
    const got = JSON.parse(raw) as { number: number | null; type: string };
    if (got.number === null) throw new Error(`결과가 숫자가 아니다(${got.type})`);
    return got.number;
  } finally {
    box.close();
  }
}

/** 원문의 예로 식을 돌려 결과를 맞춰 본다 */
export async function runExample(
  target: ProbeTarget,
  formula: Formula,
  example: FormulaExample,
  values: SourceValues,
): Promise<ExampleResult> {
  const written = example.expect.trim().replace(/(?<=\d),(?=\d{3})/g, '');
  const percent = /\s*%$/.test(written);
  const x = { ...example, expect: written.replace(/\s*%$/, '') };
  const why = refusal(target, formula, x, values);
  if (why) return { status: 'skipped', text: why };
  try {
    const got = await evaluateFormula(target.probe, formula.id, x);
    const status = compareNumbers(got, x.expect);
    if (percent && status === 'off' && compareNumbers(got * PERCENT, x.expect) !== 'off') {
      return {
        status: 'skipped',
        text: `식은 비율이고 원문 ${x.cite}은(는) 백분율이라 단위가 다르다`,
      };
    }
    const shown = near(got, Math.round(got)) ? Math.round(got) : Number(got.toPrecision(DIGITS));
    const text = `${describeInputs(x)}일 때 이 식은 ${shown}이고 원문 ${x.cite}에는 ${x.expect}(으)로 나온다`;
    return { status, got: shown, text };
  } catch (e) {
    return { status: 'skipped', text: `돌려 보지 못했다: ${errorMessage(e)}` };
  }
}
