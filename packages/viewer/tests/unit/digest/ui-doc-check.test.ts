import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compileUiDoc } from '#viewer/digest/ui-doc/compile.js';
import type { Formula } from '#viewer/digest/ui-doc/formulas.js';
import { runExample } from '#viewer/digest/ui-doc/probe.js';
import { SourceValues } from '#viewer/digest/ui-doc/source-values.js';
import { applyUiDoc, uiFormulaSheet, type FormulaSheet } from '#viewer/lens/ui.js';
import { LENS_SLUG, lensSource, lensTranscript } from '../lens/fixture.js';
import { GOOD_DOC, lensRoot, verdictOf } from './ui-doc-fixture.js';

const values = new SourceValues(lensTranscript(), lensSource());
const compile = (doc: string) => {
  const out = compileUiDoc(doc, values);
  expect(out.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return out;
};
const named = (list: Formula[], name: string) => list.find((f) => f.name === name)!;

describe('식 목록', () => {
  it('화면에 나가는 계산을 식과 입력, 출처, 보이는 자리와 함께 뽑는다', () => {
    const f = named(compile(GOOD_DOC).formulas, 'guess');
    expect(f.text).toBe('low + (high - low) * (n - from) / span');
    expect(f.line).toBe(8);
    expect(f.inputs).toEqual(
      expect.arrayContaining([
        { from: 'src', name: 'low', address: 'table-4.r2.c1', value: 0.2862 },
        { from: 'assume', name: 'span', value: 150 },
        { from: 'state', name: 'n' },
      ]),
    );
    expect(f.shown[0]!.text).toContain('그 사이 어림값');
  });

  it('결과를 가르는 조건은 이름을 안 붙였어도 뽑고 계산이 없는 문서는 비어 있다', () => {
    const doc = `{@body const [on, setOn] = useState(false)}
{@body const low = src("table-4.r2.c1")}
{@body const high = src("table-4.r3.c1")}

<Switch label="CSP" checked={on} onChange={setOn} />

<Text>{high > low ? "오른다" : "떨어진다"}</Text>`;
    const conditions = compile(doc).formulas.filter((f) => f.kind === 'condition');
    expect(conditions.map((f) => f.text)).toContain('high > low');
    expect(compile('<Text>글만 있다.</Text>').formulas).toEqual([]);
  });

  it('바꿀 수 있는 범위는 값을 보여 주는 막대가 아니라 조작에서 읽는다', () => {
    const doc = `{@body const [n, setN] = useState(1)}
{@body const cap = assume(4, "막대의 끝이다")}

<Meter label="지금 값" value={n} max={cap} />

<Slider label="값" min={0} max={3} value={n} onChange={setN} />`;
    const { control } = compile(doc).states.find((s) => s.name === 'n')!;
    expect(control).toContain('max={3}');
    expect(control).not.toContain('cap');
  });
});

describe('배치처럼 보여도 답을 말하는 자리', () => {
  const head = `{@body const [n, setN] = useState(1)}
{@body const low = src("table-4.r2.c1")}
{@body const high = src("table-4.r3.c1")}
`;
  const slider = '<Slider label="값" min={0} max={9} value={n} onChange={setN} />';
  const list = (body: string) => compile(`${head}\n${slider}\n\n${body}`).formulas;

  it('지금 단계를 정하는 계산과 조건을 단계 이름과 함께 뽑는다', () => {
    const steps = 'items={["재기", "고르기", "알리기"]}';
    const value = list(`<Steps ${steps} active={Math.min(n, high - low)} />`);
    expect(value.map((f) => f.text)).toEqual(['Math.min(n, high - low)']);
    expect(value[0]!.shown[0]!.text).toContain('알리기');

    const [condition] = list(`<Steps ${steps} active={high > low ? 2 : 0} />`);
    expect(condition).toMatchObject({ kind: 'condition', text: 'high > low' });
    expect(condition!.shown[0]!.text).toMatch(/active.*참이면 2 \/ 거짓이면 0.*알리기/);
  });

  it('표에서 강조할 줄을 고르는 식을 그 줄들과 함께 뽑는다', () => {
    const doc = `${head}{@body const rows = [{ name: "작은 쪽", v: low }, { name: "큰 쪽", v: high }]}
{@body const best = rows.findIndex((r) => r.v === Math.min(low, high))}

${slider}

<Table columns={[{ key: "name", label: "설정" }, { key: "v", label: "점수" }]} rows={rows} highlight={best} />`;
    const f = named(compile(doc).formulas, 'best');
    expect(f.text).toContain('Math.min(low, high)');
    expect(f.shown[0]!.text).toMatch(/highlight.*큰 쪽/);
  });

  it('조작 범위는 계산일 때만 뽑고 간격과 자릿수, 정해진 번호는 뺀다', () => {
    const doc = (max: string) =>
      `${head}\n<Slider label="값" min={0} max={${max}} step={high - low} digits={low > high ? 1 : 0} value={n} onChange={setN} />

<Steps items={["재기", "고르기"]} active={1} />`;
    expect(compile(doc('high * 100')).formulas.map((f) => f.text)).toEqual(['high * 100']);
    expect(compile(doc('9')).formulas).toEqual([]);
  });

  it('범위에 쓰인 식도 이름표는 값을 보여 주는 자리에서 빌린다', () => {
    const doc = `${head}{@body const twice = (x) => x + x}
{@body const top = twice(high)}

<Slider label="값" min={0} max={top} value={n} onChange={setN} />

<Stat label="두 배" value={twice(low)} />`;
    const { formulas } = compile(doc);
    expect(named(formulas, 'twice').label).toBe('두 배');
    expect(named(formulas, 'top').label).toBe('값');
  });
});

describe('긴 식', () => {
  const branches = Array.from({ length: 60 }, (_, i) => `n === ${i} ? low + high * ${i % 2}`);
  const long = `${branches.join(' : ')} : low - high`;

  it('뒷부분을 자르지 않고 끝까지 싣는다', () => {
    const doc = `{@body const [n, setN] = useState(1)}
{@body const low = src("table-4.r2.c1")}
{@body const high = src("table-4.r3.c1")}
{@body const out = ${long}}

<Slider label="값" min={0} max={9} value={n} onChange={setN} />

<Stat label="결과" value={out} />

<Stat label="두 배" value={(${long}) / 2} />

<Button onClick={() => setN(${long})}>바꾸기</Button>

<Scene label="점">
  <Dot x={${long}} y={10} />
</Scene>

<Box>{[${long}].map((v, i) => <Stat key={i} label="풀어 쓴 값" value={v / 2} />)}</Box>`;
    const { formulas } = compile(doc);
    expect(long.length).toBeGreaterThan(900);
    const of = (kind: Formula['kind']) => formulas.filter((f) => f.kind === kind);
    expect(named(formulas, 'out').text).toBe(long);
    expect(of('update')[0]!.text).toContain('low - high');
    expect(of('figure')[0]!.text).toContain('low - high');
    expect(formulas.find((f) => f.text.endsWith(') / 2'))).toBeDefined();
    expect(formulas.find((f) => f.text === 'v / 2')!.locals!.join()).toContain('low - high');
  });
});

describe('원문의 예로 돌려 보기', () => {
  const { formulas, states, probe } = compile(GOOD_DOC);
  const run = (n: number, expected: string, cite = 'table-4.r3.c1') =>
    runExample(
      { formulas, states, probe },
      named(formulas, 'guess'),
      { set: { n }, expect: expected, cite },
      values,
    );

  it('적힌 자리까지 같으면 맞고 크게 다르면 어긋난다', async () => {
    expect((await run(200, '0.3410')).status).toBe('match');
    expect((await run(50, '0.2862', 'table-4.r2.c1')).status).toBe('match');
    const off = await run(50, '0.3410');
    expect(off).toMatchObject({ status: 'off', got: 0.2862 });
    expect(off.text).toContain('n=50일 때 이 식은 0.2862');
  });

  it('2% 안으로 다르면 기록만 남긴다', async () => {
    const doc =
      '{@body const a = src("table-4.r3.c1")}\n{@body const b = a * 1.01}\n\n<Stat label="값" value={b} />';
    // 계수에 출처가 없어 오류가 나지만 식은 돌려 볼 수 있다
    const out = compileUiDoc(doc, values);
    const got = await runExample(
      out,
      named(out.formulas, 'b'),
      { expect: '0.3410', cite: 'table-4.r3.c1' },
      values,
    );
    expect(got.status).toBe('close');
  });

  it('원문에 없는 결과나 지어낸 입력으로는 맞았다고 하지 않는다', async () => {
    expect(await run(200, '0.9')).toMatchObject({ status: 'skipped' });
    expect(await run(137, '0.3410')).toMatchObject({
      status: 'skipped',
      text: expect.stringContaining('137') as string,
    });
  });

  it('백분율로 적힌 결과도 받고 비율인 식과는 단위가 다르다고 알린다', async () => {
    const transcript = lensTranscript();
    transcript.segments[0]!.text = 'It keeps 50% of 200 nodes.';
    const own = new SourceValues(transcript, lensSource());
    const ask = async (body: string) => {
      const out = compileUiDoc(
        `{@body const all = src("p0", 200)}\n{@body const kept = assume(100, "절반이다")}\n{@body const r = ${body}}\n\n<Stat label="비율" value={r} />`,
        own,
      );
      return runExample(out, named(out.formulas, 'r'), { expect: '50%', cite: 'p0' }, own);
    };
    expect((await ask('kept / all * 100')).status).toBe('match');
    expect(await ask('kept / all')).toMatchObject({
      status: 'skipped',
      text: expect.stringContaining('단위') as string,
    });
    expect((await ask('all / kept')).status).toBe('off');
  });
});

describe('판정 붙이기', () => {
  let r: ReturnType<typeof lensRoot>;
  let sheet: FormulaSheet;
  beforeEach(async () => {
    r = lensRoot();
    const out = await uiFormulaSheet(r.root, LENS_SLUG, { section: 's1-1', doc: GOOD_DOC });
    sheet = out.sheet!;
  });
  afterEach(() => r.clean());
  const apply = (check?: string, doc = GOOD_DOC) =>
    applyUiDoc(r.root, LENS_SLUG, { section: 's1-1', doc, check });
  const html = () => {
    r.render();
    return readFileSync(join(r.dir, 'digest.html'), 'utf8');
  };

  it('묶음에는 원문 문단과 주소가 붙은 표 칸을 싣고 가정 이유는 싣지 않는다', () => {
    expect(sheet.paragraphs.map((p) => p.at)).toContain('p1');
    const used = sheet.tables.find((t) => t.id === 'table-4')!;
    expect(used.rows![3]).toMatchObject({ 'table-4.r3.c1': '0.3410' });
    expect(sheet.tables.find((t) => t.id === 'table-6')!.rows).toBeUndefined();
    expect(JSON.stringify(sheet)).not.toContain('표에서 가장 작은 설정이 50개다');
  });

  it('모두 맞으면 경고 없이 붙고 판단 못 한 식은 접지 않고 보여 준다', async () => {
    expect((await apply(verdictOf(sheet))).saved).toBe(true);
    const passed = html();
    expect(passed).toContain('계산식 확인');
    expect(passed).not.toMatch(/원문에서 확인하지 못한 계산|아직 원문과 맞춰 보지 않은 계산/);

    const reason = '원문은 사이 값을 말하지 않는다';
    expect((await apply(verdictOf(sheet, { verdict: 'unsure', reason }))).saved).toBe(true);
    const unsure = html();
    const folded = unsure.indexOf('<details class="ud-facts"');
    expect(unsure.indexOf('원문에서 확인하지 못한 계산')).toBeGreaterThan(0);
    expect(unsure.indexOf('원문에서 확인하지 못한 계산')).toBeLessThan(folded);
    expect(unsure).toContain(reason);
  });

  it('이름표가 없는 식은 화면에서 변수 이름으로 부르지 않는다', async () => {
    const doc = GOOD_DOC.replace(/<Stat label="그 사이 어림값".*/, '<Text>{guess}</Text>');
    const out = await uiFormulaSheet(r.root, LENS_SLUG, { section: 's1-1', doc });
    const check = verdictOf(out.sheet!, { verdict: 'unsure', reason: '원문에 없다' });
    expect((await apply(check, doc)).saved).toBe(true);
    const page = html();
    expect(page).toContain('<b>화면의 계산</b> 원문에 없다');
    expect(page).not.toContain('<b>guess</b>');
  });

  it('판정 없이 붙이면 통과로 적지 않는다', async () => {
    expect(await apply()).toMatchObject({ saved: true, check: null });
    const out = html();
    expect(out).toContain('아직 원문과 맞춰 보지 않은 계산');
    expect(out).not.toContain('계산식 확인');
  });

  it('틀린 식이 있으면 이유를 줄 번호와 함께 돌려주고 저장하지 않는다', async () => {
    const got = await apply(verdictOf(sheet, { verdict: 'wrong', reason: '더할 것을 뺐다' }));
    expect(got).toMatchObject({ saved: false });
    expect(got.diagnostics[0]).toMatchObject({ code: 'formula_wrong', line: 8 });
    expect(got.diagnostics[0]!.message).toContain('더할 것을 뺐다');
  });

  it('맞음이라고 했어도 원문의 예와 값이 어긋나면 막는다', async () => {
    const examples = [{ set: { n: 50 }, expect: '0.3410', cite: 'table-4.r3.c1' }];
    const got = await apply(verdictOf(sheet, { examples }));
    expect(got.saved).toBe(false);
    expect(got.diagnostics.map((d) => d.code)).toContain('formula_mismatch');
  });

  it('문서나 원문이 바뀌면 옛 판정을 받지 않는다', async () => {
    const old = verdictOf(sheet);
    await expect(apply(old, `${GOOD_DOC}\n`)).rejects.toThrow('다른 문서를 보고 낸 판정');
    const transcript = lensTranscript();
    transcript.segments[0]!.text += ' changed';
    r.store.saveTranscript(transcript);
    await expect(apply(old)).rejects.toThrow('원문이 바뀌었어요');
  });

  it.each([
    ['빠진 식', { items: [] }, '판정이 빠진 식'],
    ['근거 없는 맞음', { cites: [] }, '근거 자리가 없어요'],
    ['원문에 없는 근거', { cites: ['p99'] }, 'p99'],
  ])('이런 판정 파일은 받지 않는다: %s', async (_, change, message) => {
    const file = JSON.parse(verdictOf(sheet)) as { items: object[] };
    const next =
      'items' in change
        ? { ...file, items: [] }
        : { ...file, items: file.items.map((x) => ({ ...x, ...change })) };
    await expect(apply(JSON.stringify(next))).rejects.toThrow(message);
  });
});

describe('가정을 적는 자리', () => {
  const codes = (doc: string) => compileUiDoc(doc, values).diagnostics.map((d) => d.code);
  it('접히거나 때에 따라 안 보이는 가정은 오류다', () => {
    const note = '<Assumption>원문에 없는 중간 단계를 이어 그렸다.</Assumption>';
    expect(codes(`<Text>글</Text>\n\n${note}`)).toEqual([]);
    expect(codes(`<Details summary="더 보기">\n${note}\n</Details>`)).toContain(
      'hidden_assumption',
    );
    expect(
      codes(
        `{@body const [on, setOn] = useState(false)}\n\n<Switch label="켜기" checked={on} onChange={setOn} />\n\n<Box>{on ? ${note} : null}</Box>`,
      ),
    ).toContain('hidden_assumption');
  });

  it('접힌 설명에만 적은 가정은 잡고 글쓴이가 세운 가정은 그냥 둔다', () => {
    const details = (text: string) =>
      `<Details summary="더 보기">\n<Text>${text}</Text>\n</Details>`;
    expect(codes(details('원문에는 없는 순서라 이어 그렸다.'))).toContain('hidden_assumption');
    expect(codes(details('저자는 두 값이 독립이라고 가정했다.'))).toEqual([]);
  });
});
