import { describe, expect, it } from 'vitest';
import { buildUiDoc } from '#viewer/digest/ui-doc/artifact.js';
import { compileUiDoc } from '#viewer/digest/ui-doc/compile.js';
import { uiDocGuide } from '#viewer/digest/ui-doc/guide.js';
import { runUiDoc } from '#viewer/digest/ui-doc/run.js';
import { SourceValues } from '#viewer/digest/ui-doc/source-values.js';
import { uiStaticHtml, uiTree } from '#viewer/digest/ui-doc/tree-js.js';
import { lensSource, lensTranscript } from '../lens/fixture.js';
import { GOOD_DOC } from './ui-doc-fixture.js';

const values = new SourceValues(lensTranscript(), lensSource());
const errors = (doc: string) =>
  compileUiDoc(doc, values).diagnostics.filter((d) => d.severity === 'error');
const codes = (doc: string) => errors(doc).map((d) => d.code);
async function html(doc: string): Promise<string> {
  const ran = await runUiDoc(compileUiDoc(doc, values).code);
  return uiStaticHtml(uiTree.uiRender(uiTree.uiCheckTree(ran.first!)!, 0), []);
}

describe('compileUiDoc', () => {
  it('마크다운과 JSX, {@body}를 섞은 문서를 오류 없이 옮긴다', async () => {
    const built = await buildUiDoc(GOOD_DOC, values);
    expect(built.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(built.artifact!.assumptions.map((a) => a.value)).toEqual([50, 150]);
    expect(built.artifact!.sources.map((s) => s.address)).toEqual([
      'table-4.r2.c1',
      'table-4.r3.c1',
    ]);
  });

  it.each([
    ['모르는 컴포넌트', '첫 줄\n\n<Sliderr label="a" />', 'unknown_component', 3],
    ['HTML 태그', '<div>글</div>', 'unknown_component', 1],
    ['모르는 prop', '<Box>\n  <Text color="red">글</Text>\n</Box>', 'unknown_prop', 2],
    [
      '없는 표',
      '{@body const a = src("t99.r1.c1")}\n\n<Stat label="값" value={a} />',
      'unknown_source',
      1,
    ],
    ['없는 칸', '글\n\n<Stat label="값" value={src("table-4.r99.c1")} />', 'unknown_source', 3],
    ['식으로 만든 주소', '<Stat label="값" value={src("table-4.r" + 1)} />', 'dynamic_src', 1],
    ['이유 없는 가정', '<Stat label="값" value={assume(7)} />', 'bad_assume', 1],
    ['네트워크 이름', '{@body const a = fetch}\n\n<Text>{a}</Text>', 'unknown_identifier', 1],
    ['생성자 접근', '<Text>{"".constructor}</Text>', 'forbidden_access', 1],
    [
      '조건 안의 훅',
      '{@body const f = () => useState(1)}\n\n<Text>{f()}</Text>',
      'hook_position',
      1,
    ],
  ])('%s은 줄 번호가 있는 오류로 돌려준다', (_, doc, code, line) => {
    const got = errors(doc);
    expect(got.map((d) => d.code)).toContain(code);
    expect(got.find((d) => d.code === code)!.line).toBe(line);
  });

  it('비슷한 이름과 숫자가 있는 자리를 진단에 같이 적는다', () => {
    expect(errors('<Slidr label="a" />')[0]!.message).toContain('Slider');
    const value = values.lookup('table-4.r2.c1');
    expect(value.ok).toBe(true);
    const n = value.ok ? value.value : 0;
    expect(errors(`<Stat label="값" value={src("p0", ${n})} />`)[0]!.message).toContain(
      'src("table-4.r2.c1")',
    );
  });

  it('덜 끝난 태그는 닫아 주고 그린다', async () => {
    const doc = '<Box gap={2}>\n  <Text>열린 글\n  <Callout title="제목">안쪽';
    expect(codes(doc)).toEqual([]);
    expect(
      compileUiDoc(doc, values).diagnostics.filter((d) => d.code === 'unclosed_tag'),
    ).not.toHaveLength(0);
    expect(await html(doc)).toContain('안쪽');
  });

  it('문법 오류가 난 요소만 빼고 나머지는 남긴다', async () => {
    const doc = '<Text>앞</Text>\n\n<Text>{1 +* 2}</Text>\n\n<Text>뒤</Text>';
    expect(errors(doc).map((d) => [d.code, d.line])).toContainEqual(['syntax_error', 3]);
    const out = await html(doc);
    expect(out).toContain('앞');
    expect(out).toContain('뒤');
    expect(out).toContain('ud-error');
  });

  it('원문에 없는 숫자를 표시 없이 쓰면 걸리고 가정이나 원문 숫자는 통과한다', () => {
    expect(codes('이 방법은 987654배 빠르다.')).toEqual(['number_not_in_source']);
    expect(codes('<Stat label="값" value={987654} />')).toEqual(['bare_number']);
    expect(
      codes(
        '{@body const [n, setN] = useState(3)}\n{@body const m = n * 987654}\n\n<Text>{m}</Text>',
      ),
    ).toEqual(['bare_number']);
    expect(codes('<Stat label="값" value={assume(987654, "예시로 고른 값")} />')).toEqual([]);
    expect(codes('<Stat label="값" value={src("table-4.r2.c1")} />')).toEqual([]);
  });

  it('퍼센트 막대의 끝인 100만 그냥 적어도 된다', () => {
    const meter = (max: number, value = '1') =>
      codes(`<Meter label="비율" value={${value}} max={${max}} unit="%" />`);
    expect(meter(100)).toEqual([]);
    expect(meter(987654)).toEqual(['bare_number']);
    expect(meter(100, '100')).toEqual(['bare_number']);
  });

  it('원문 숫자와 가정값, 계산값을 다른 표시로 그린다', async () => {
    const out = await html(`{@body const a = src("table-4.r2.c1")}
{@body const b = assume(7, "예시")}

<Box>
  <Stat label="원문" value={a} />
  <Stat label="가정" value={b} />
  <Stat label="둘을 곱한 값" value={a * b} />
</Box>`);
    expect(out).toContain('ud-from-s">원문 숫자');
    expect(out).toContain('ud-from-a">가정값');
    expect(out).toMatch(/ud-from-ac?s?">계산값, 가정 포함/);
  });
});

describe('srcRows의 줄 범위', () => {
  const rows = (cols: string, range = '') =>
    errors(`{@body const r = srcRows("table-4", ${cols}${range})}\n\n<Text>{r.length}</Text>`).map(
      (d) => d.message,
    );

  it.each([
    ['열을 안 적음', '{}', ''],
    // 막지 못하면 이만큼 도는 데서 끝나고 오류 없이 지나간다
    ['열을 안 적고 끝 줄이 표보다 큼', '{}', ', 0, 5000'],
    ['끝 줄이 표보다 큼', '{ a: "c0" }', ', 1, 5000'],
    ['음수', '{ a: "c0" }', ', -1, 2'],
    ['정수가 아닌 첫 줄', '{ a: "c0" }', ', 0.5, 2'],
    ['정수가 아닌 끝 줄', '{ a: "c0" }', ', 1, 2.5'],
    ['순서가 뒤집힘', '{ a: "c0" }', ', 2, 1'],
  ])('한 줄도 읽지 않고 무엇을 고칠지 알린다: %s', (_, cols, range) => {
    expect(rows(cols, range)).toEqual([expect.stringMatching(/열을 하나 이상|0부터 \d+까지 정수/)]);
  });

  it('머리줄부터 마지막 줄까지는 읽는다', () => {
    const last = values.rowCount('table-4')! - 1;
    expect(rows('{ a: "c0" }', `, 0, ${last}`)).toEqual([]);
  });
});

describe('runUiDoc', () => {
  const run = async (doc: string) =>
    (await runUiDoc(compileUiDoc(doc, values).code)).diagnostics.map((d) => d.code);

  it.each([
    ['가정값으로 거른 개수', '{@body const v = rows.filter((r) => r.score > cut).length}'],
    [
      '걸러 센 값의 최댓값',
      '{@body const v = Math.max(...[rows.filter((r) => r.score > cut).length])}',
    ],
    ['조건으로 고른 숫자', '{@body const v = rows[0].score > cut ? 1 : 0}'],
    ['가정값으로 찾은 순번', '{@body const v = rows.findIndex((r) => r.score > cut)}'],
    [
      '반복문에서 센 값',
      '{@body const count = () => { let n = 0; for (const r of rows) { if (r.score > cut) { n++ } } return n }}\n{@body const v = count()}',
    ],
    [
      '조건문이 돌려준 숫자',
      '{@body const pick = (x) => { if (x > cut) { return 1 } return 0 }}\n{@body const v = pick(rows[0].score)}',
    ],
  ])('%s에도 가정 표시가 남는다', async (_, body) => {
    const doc = `{@body const rows = srcRows("table-4", { score: "c1" })}
{@body const cut = assume(0.3, "예시로 고른 기준")}
${body}

<Stat label="값" value={v} />`;
    expect(errors(doc)).toEqual([]);
    expect(await html(doc)).toMatch(/ud-from ud-from-acs?"/);
  });

  it('거르지 않은 표의 줄 수에는 가정 표시가 없다', async () => {
    const doc = `{@body const rows = srcRows("table-4", { score: "c1" })}

<Stat label="줄 수" value={rows.length} />`;
    expect(await html(doc)).toContain('ud-from ud-from-c"');
  });

  it('그리다가 난 오류와 조작하다 난 오류를 줄 번호와 함께 찾는다', async () => {
    const broken = await runUiDoc(
      compileUiDoc('글\n\n<Text>{undefined.length}</Text>\n\n<Text>옆</Text>', values).code,
    );
    expect(broken.diagnostics.map((d) => [d.code, d.line])).toContainEqual(['runtime_error', 3]);
    expect(broken.first).toContain('옆');
    expect(
      await run(
        '{@body const [n, setN] = useState(null)}\n\n<Button onClick={() => setN(n.length)}>눌러 보기</Button>',
      ),
    ).toContain('event_error');
  });

  it('눌러도 화면이 안 바뀌는 컨트롤을 찾는다', async () => {
    expect(
      await run(
        '{@body const [n, setN] = useState(1)}\n\n<Slider label="값" min={1} max={9} value={n} onChange={() => {}} />',
      ),
    ).toContain('dead_control');
  });

  it('처음 값으로 되돌리는 버튼은 다른 조작을 옮긴 뒤에 본다', async () => {
    const doc = (onClick: string) =>
      `{@body const [n, setN] = useState(1)}\n\n<Slider label="값" min={1} max={9} value={n} onChange={setN} />\n\n<Button onClick={() => ${onClick}}>처음으로</Button>`;
    expect(await run(doc('setN(1)'))).toEqual([]);
    expect(await run(doc('{}'))).toContain('dead_control');
  });

  /** 변수에 담아 컴파일 때는 꼴을 알 수 없게 한다 */
  const given = (value: string, element: string) =>
    buildUiDoc(`{@body const v = [${value}][0]}\n\n${element}`, values);

  it.each([
    ['빠진 필수 값', '{}', '<Stat label="값" value={v.none} />', 'Stat.value'],
    ['빠진 필수 글', '{}', '<Stat label={v.none} value="가" />', 'Stat.label'],
    ['숫자 자리의 글자', '"셋"', '<Meter label="값" value={v} max={100} />', 'Meter.value'],
    ['목록에 없는 이름', '"huge"', '<Text size={v}>글</Text>', 'Text.size'],
    [
      '참거짓 자리의 숫자',
      '1',
      '<Text>글</Text><Details summary="더" open={v}>글</Details>',
      'Details.open',
    ],
    ['글 자리의 객체', '{}', '<Callout title={v}>글</Callout>', 'Callout.title'],
    ['글 자리의 참거짓', 'false', '<Callout title={v}>글</Callout>', 'Callout.title'],
    ['함수 자리의 글자', '"x"', '<Button onClick={v}>누르기</Button>', 'Button.onClick'],
    ['값 하나 자리의 객체', '{ a: 1 }', '<Stat label="값" value={v} />', 'Stat.value'],
    ['배열이 아닌 목록', '"가"', '<List items={v} />', 'List.items'],
    ['목록 안의 객체', '[{ a: 1 }]', '<List items={v} />', 'List.items'],
    ['제목이 없는 단계', '[{ body: "가" }]', '<Steps items={v} />', 'Steps.items'],
    [
      '객체가 아닌 표의 줄',
      '["가", "나"]',
      '<Table columns={[{ key: "a", label: "가" }]} rows={v} />',
      'Table.rows',
    ],
    [
      '키가 없는 열',
      '[{ label: "가" }]',
      '<Table columns={v} rows={[{ a: "나" }]} />',
      'Table.columns',
    ],
    [
      '값이 없는 선택지',
      '[{ label: "가" }]',
      '<Choice label="고르기" options={v} value="가" onChange={() => {}} />',
      'Choice.options',
    ],
  ])('저장하지 않고 줄 번호와 함께 알린다: %s', async (_, value, element, where) => {
    const { artifact, diagnostics } = await given(value, element);
    expect(diagnostics.filter((d) => d.code === 'bad_prop')).toEqual([
      expect.objectContaining({
        severity: 'error',
        line: 3,
        message: expect.stringContaining(where),
      }),
    ]);
    expect(artifact).toBeNull();
  });

  it('바깥 요소가 잘못돼도 안쪽의 잘못된 값까지 같이 알린다', async () => {
    const { diagnostics } = await given(
      '{}',
      '<Details summary={v.none}>\n<Stat label="값" value={v.none} />\n</Details>',
    );
    expect(diagnostics.map((d) => [d.code, d.line])).toEqual([
      ['bad_prop', 3],
      ['bad_prop', 4],
    ]);
  });

  it('조작한 뒤에야 잘못되는 값도 찾는다', async () => {
    const doc = `{@body const [n, setN] = useState(0)}
{@body const names = ["하나", "둘"]}

<Slider label="차례" min={0} max={2} value={n} onChange={setN} />

<Stat label={names[n]} value="값" />`;
    const { artifact, diagnostics } = await buildUiDoc(doc, values);
    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: 'bad_prop',
        line: 6,
        message: expect.stringContaining('Slider'),
      }),
    ]);
    expect(artifact).toBeNull();
  });

  it('숫자로 계산되지 않은 값은 한 번만 알린다', async () => {
    const { diagnostics } = await given('Number("가")', '<Meter label="값" value={v} max={100} />');
    expect(diagnostics.map((d) => d.code)).toEqual(['bad_value']);
  });

  it('비워 둔 선택 값과 비었다고 적은 값은 그대로 받는다', async () => {
    const { artifact, diagnostics } = await given(
      'null',
      '<Stat label="값" value={v} note={v} tone={undefined} />',
    );
    expect(diagnostics).toEqual([]);
    expect(artifact).not.toBeNull();
  });

  it.each([
    ['글자 배열', '["표", "그림"]'],
    [
      '{value, label} 배열',
      '[{ value: "표", label: "표로" }, { value: "그림", label: "그림으로" }]',
    ],
  ])('Choice의 선택지가 %s이면 고른 글자를 핸들러에 넘긴다', async (_, options) => {
    const doc = `{@body const [mode, setMode] = useState("표")}

<Choice label="보기" options={${options}} value={mode} onChange={(v) => setMode(v.trim())} />

<Text>{mode}</Text>`;
    expect(await run(doc)).toEqual([]);
  });

  it('숫자로 적은 선택지도 브라우저처럼 글자로 넘긴다', async () => {
    const doc = `{@body const [mode, setMode] = useState("1")}

<Choice label="보기" options={[1, 2].map((n) => ({ value: n, label: n + "번" }))} value={mode} onChange={(v) => setMode(v.trim())} />

<Text>{mode}</Text>`;
    expect(await run(doc)).toEqual([]);
  });

  it('끝나지 않는 반복을 끊는다', async () => {
    const got = await runUiDoc('const __render = () => { while (true) {} }; return __render;');
    expect(got.first).toBeNull();
    expect(got.diagnostics[0]!.message).toContain('초 안에 끝나지 않았다');
  });
});

describe('Scene', () => {
  const scene = (inside: string) => `<Scene label="그림">\n${inside}\n</Scene>`;
  const found = async (doc: string) =>
    (await buildUiDoc(doc, values)).diagnostics.filter((d) => d.severity === 'error');

  it('좌표에 적은 숫자는 출처를 묻지 않고 그림으로 그린다', async () => {
    const doc = scene(
      '<Dot x={40} y={40} tone="success" />\n<Block x={100} y={20} w={120} h={60} label="큐" />\n<Line x1={50} y1={40} x2={98} y2={40} arrow />\n<Label x={400} y={40}>설명</Label>',
    );
    expect(await found(doc)).toEqual([]);
    const out = await html(doc);
    expect(out).toContain('translate(40 40)');
    expect(out).toContain('<polygon');
    expect(out).toContain('설명');
  });

  it.each([
    ['그림 밖으로 나간 점', scene('<Dot x={638} y={40} />'), 'scene_bounds', 2],
    [
      '겹친 글자',
      scene('<Label x={100} y={40}>앞 글자</Label>\n<Label x={110} y={44}>뒤 글자</Label>'),
      'scene_overlap',
      3,
    ],
    [
      '상자보다 긴 글',
      scene('<Block x={10} y={10} w={40} h={40} label="상자보다 긴 이름" />'),
      'scene_overlap',
      2,
    ],
    [
      '상자 테두리에 걸친 글자',
      scene('<Block x={100} y={10} w={80} h={60} />\n<Label x={100} y={40}>걸친 글자</Label>'),
      'scene_overlap',
      3,
    ],
    ['Scene 밖의 점', '<Box>\n<Dot x={10} y={10} />\n</Box>', 'scene_misuse', 2],
    ['Scene 안의 다른 컴포넌트', scene('<Text>글</Text>'), 'scene_misuse', 2],
  ])('%s은 줄 번호가 있는 오류로 돌려준다', async (_, doc, code, line) => {
    expect(await found(doc)).toEqual([expect.objectContaining({ code, line })]);
  });

  it('누른 뒤에야 겹치는 글자도 찾는다', async () => {
    const doc = `{@body const [on, setOn] = useState(false)}

${scene('<Label x={100} y={40}>앞 글자</Label>\n<Label x={on ? 110 : 400} y={40}>뒤 글자</Label>')}

<Button onClick={() => setOn(true)}>옮기기</Button>`;
    expect((await found(doc)).map((d) => d.code)).toEqual(['scene_overlap']);
  });
});

describe('uiCheckTree', () => {
  const tree = (nodes: unknown[]) => JSON.stringify({ tree: nodes, errors: [] });
  const draw = (nodes: unknown[]) =>
    uiStaticHtml(uiTree.uiRender(uiTree.uiCheckTree(tree(nodes))!, 0), []);

  it('모르는 태그는 그리지 않고 HTML은 글자로만 보인다', () => {
    const out = draw([
      { k: '1', c: 'script', p: { src: '/x.js' }, ch: [{ k: 't', t: 'x()' }] },
      { k: '2', c: 'constructor', p: {}, ch: [] },
      { k: '3', c: 'Text', p: { onclick: 'x()' }, ch: [{ k: 't', t: '<img src=x>' }] },
    ]);
    expect(out).not.toMatch(/<script|<img|onclick/);
    expect(out.match(/ud-error/g)).toHaveLength(2);
    expect(out).toContain('&lt;img src=x&gt;');
  });

  it('모르는 출처 이름은 버려서 class에 들어가지 않는다', () => {
    const out = draw([{ k: '1', c: 'Text', p: {}, ch: [{ k: 't', t: 5, o: 's" onclick="x()' }] }]);
    expect(out).not.toContain('onclick');
  });

  it('필수 값이 잘못된 요소만 못 그렸다고 알리고 옆은 그린다', () => {
    const out = draw([
      { k: '1', c: 'Stat', p: { label: '값', value: { a: 1 } }, ch: [] },
      { k: '2', c: 'Meter', p: { label: '막대', max: 9 }, ch: [] },
      { k: '3', c: 'Callout', p: { title: false, tone: 'pink' }, ch: [{ k: 't', t: '옆 글' }] },
    ]);
    expect(out.match(/ud-error/g)).toHaveLength(2);
    expect(out).toMatch(/Stat\.value.*Meter\.value/);
    expect(out).toContain('ud-callout-neutral');
    expect(out).toContain('옆 글');
    expect(out).not.toContain('false');
  });

  it('계산이 안 된 값은 빈 표시로 그린다', () => {
    const out = draw([{ k: '1', c: 'Stat', p: { label: '값', value: null }, ch: [] }]);
    expect(out).toContain('–');
    expect(out).not.toContain('ud-error');
  });

  it('그림 안에서 못 그린 도형은 그림 아래에 알린다', () => {
    const dot = (k: string, x: unknown) => ({ k, c: 'Dot', p: { x, y: 9 }, ch: [] });
    const out = draw([
      { k: '1', c: 'Scene', p: { label: '점' }, ch: [dot('a', 9), dot('b', null)] },
    ]);
    expect(out.match(/<circle/g)).toHaveLength(1);
    expect(out).toMatch(/<\/svg><span class="ud-error".*Dot\.x/);
  });

  it('너무 크거나 깊은 트리는 거절한다', () => {
    let deep: unknown = { k: 't', t: '끝' };
    for (let i = 0; i < 60; i++) deep = { k: 'b', c: 'Box', p: {}, ch: [deep] };
    expect(() => uiTree.uiCheckTree(tree([deep]))).toThrow('깊다');
    const many = Array.from({ length: 2_000 }, (_, i) => ({ k: String(i), t: 'a' }));
    expect(() => uiTree.uiCheckTree(tree(many))).toThrow('많다');
    expect(() => uiTree.uiCheckTree('x'.repeat(200_001))).toThrow('크거나');
  });
});

it('작성 지침의 예제가 문법 오류 없이 읽힌다', () => {
  const sample = /```mdx\n([\s\S]*?)```/.exec(uiDocGuide())![1]!;
  // 예제의 표 주소는 이 글에 없으니 그 오류만 남아야 한다
  expect(new Set(codes(sample))).toEqual(new Set(['unknown_source']));
});
