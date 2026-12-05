import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  UI_ORIENTATIONS,
  UI_PARTS,
  UI_SCOPE_RULES,
  UI_SCOPES,
  UI_STATES,
  UI_TONES,
  UI_TONE_SCOPES,
  UI_VARIANTS,
  UI_VARIANT_SCOPES,
  uiAttrs,
} from '#design-system/ui/contract.js';
import { disclosureHtml, toggleGroupHtml } from '#design-system/ui/html.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const DOC = readFileSync(join(REPO, 'docs/design-system.md'), 'utf8');

/** `## 제목` 아래 표의 본문 줄을 칸 배열로 돌려준다. 머리 줄과 구분 줄은 뺀다 */
function tableRows(heading: string): string[][] {
  const start = DOC.indexOf(`\n## ${heading}\n`);
  if (start < 0) throw new Error(`문서에 절이 없다: ${heading}`);
  const rest = DOC.slice(start + heading.length + 5);
  const end = rest.indexOf('\n## ');
  const body = end < 0 ? rest : rest.slice(0, end);
  const lines = body.split('\n').filter((l) => l.startsWith('|'));
  return lines.slice(2).map((l) =>
    l
      .slice(1, -1)
      .split('|')
      .map((c) => c.trim()),
  );
}
const ticks = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
const words = (cell: string) =>
  cell === '없음'
    ? []
    : cell
        .split(',')
        .map((w) => w.trim())
        .filter(Boolean);

interface Contract {
  scopes: Map<string, { parts: Set<string>; states: Set<string> }>;
  parts: Set<string>;
  states: Set<string>;
  orientations: Set<string>;
  tones: Set<string>;
  toneScopes: Set<string>;
  variants: Set<string>;
  variantScopes: Set<string>;
}

function readContract(): Contract {
  const scopes = new Map(
    tableRows('data-scope').map((r) => [
      ticks(r[0]!)[0]!,
      { parts: new Set(words(r[3]!)), states: new Set(words(r[4]!)) },
    ]),
  );
  const extra = (name: string) => tableRows('보조 속성').find((r) => ticks(r[0]!)[0] === name)!;
  const orientation = tableRows('조건부 속성').find((r) => ticks(r[0]!)[0] === 'data-orientation')!;
  return {
    scopes,
    parts: new Set(tableRows('data-part').map((r) => ticks(r[0]!)[0]!)),
    states: new Set(tableRows('data-state').map((r) => ticks(r[0]!)[0]!)),
    orientations: new Set(ticks(orientation[1]!)),
    tones: new Set(ticks(extra('data-tone')[1]!)),
    toneScopes: new Set(words(extra('data-tone')[2]!)),
    variants: new Set(ticks(extra('data-variant')[1]!)),
    variantScopes: new Set(words(extra('data-variant')[2]!)),
  };
}
const C = readContract();

const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const dynamic = (v: string) => v.includes('${') || v.includes("'+") || v.includes('" +');

/** data-scope가 붙은 태그마다 약속 표에 없는 값을 찾는다. 템플릿 변수로 채운 값은 건너뛴다 */
function contractProblems(html: string, where = ''): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(TAG)) {
    const tag = m[0];
    const scope = m[1]!;
    if (dynamic(scope)) continue;
    const rule = C.scopes.get(scope);
    if (!rule) {
      out.push(`${where}data-scope="${scope}"가 표에 없다: ${tag}`);
      continue;
    }
    const part = attr(tag, 'data-part');
    if (part === undefined) out.push(`${where}data-part가 없다: ${tag}`);
    else if (!dynamic(part) && !rule.parts.has(part))
      out.push(`${where}${scope}에 없는 data-part="${part}": ${tag}`);
    const state = attr(tag, 'data-state');
    if (state !== undefined && !dynamic(state) && !rule.states.has(state))
      out.push(`${where}${scope}에 없는 data-state="${state}": ${tag}`);
    const orientation = attr(tag, 'data-orientation');
    if (orientation !== undefined && !dynamic(orientation) && !C.orientations.has(orientation))
      out.push(`${where}표에 없는 data-orientation="${orientation}": ${tag}`);
    const tone = attr(tag, 'data-tone');
    if (tone !== undefined && !dynamic(tone) && (!C.tones.has(tone) || !C.toneScopes.has(scope)))
      out.push(`${where}${scope}에 쓸 수 없는 data-tone="${tone}": ${tag}`);
    const variant = attr(tag, 'data-variant');
    if (
      variant !== undefined &&
      !dynamic(variant) &&
      (!C.variants.has(variant) || !C.variantScopes.has(scope))
    )
      out.push(`${where}${scope}에 쓸 수 없는 data-variant="${variant}": ${tag}`);
    const disabled = attr(tag, 'data-disabled');
    if (disabled !== undefined && disabled !== '')
      out.push(`${where}data-disabled는 빈 값이어야 한다: ${tag}`);
  }
  return out;
}

/** 스크립트 문자열과 uiAttrs 호출처럼 태그 밖에서 찍는 값 */
function callProblems(text: string, where: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/uiAttrs\(\s*'([^']+)'\s*,\s*'([^']+)'/g)) {
    const rule = C.scopes.get(m[1]!);
    if (!rule) out.push(`${where}uiAttrs의 scope가 표에 없다: ${m[0]}`);
    else if (!rule.parts.has(m[2]!)) out.push(`${where}uiAttrs의 part가 ${m[1]}에 없다: ${m[0]}`);
  }
  const setters: [string, Set<string>][] = [
    ['data-scope', new Set(C.scopes.keys())],
    ['data-part', C.parts],
    ['data-state', C.states],
  ];
  for (const [name, allowed] of setters) {
    const re = new RegExp(`setAttribute\\(\\s*['"]${name}['"]\\s*,\\s*['"]([^'"]+)['"]`, 'g');
    for (const m of text.matchAll(re))
      if (!allowed.has(m[1]!)) out.push(`${where}표에 없는 ${name}="${m[1]}": ${m[0]}`);
  }
  return out;
}

const TAG = /<[a-zA-Z][^<>]*\sdata-scope="([^"]*)"[^<>]*>/g;
const CHECKED = [
  'data-scope',
  'data-part',
  'data-state',
  'data-orientation',
  'data-tone',
  'data-variant',
];

/** contractProblems가 템플릿 변수라서 건너뛴 값 */
function skippedValues(text: string): string[] {
  return [...text.matchAll(TAG)].flatMap((m) =>
    CHECKED.flatMap((name) => {
      const v = attr(m[0], name);
      return v !== undefined && dynamic(v) ? [`${name}=${v}`] : [];
    }),
  );
}

/**
 * 태그 정규식이 못 잡은 data-scope="를 찾는다. 속성값 안에 >가 든 태그는 정규식에서 빠져 검사 없이 지나가므로,
 * 태그 밖의 출현은 선택자([data-scope=...])일 때만 허용한다
 */
function strayScopes(text: string): string[] {
  const spans = [...text.matchAll(TAG)].map((m) => [m.index, m.index + m[0].length] as const);
  return [...text.matchAll(/data-scope="/g)]
    .filter((m) => !spans.some(([a, b]) => m.index >= a && m.index < b))
    .filter((m) => text[m.index - 1] !== '[')
    .map((m) =>
      text.slice(text.lastIndexOf('\n', m.index) + 1, text.indexOf('\n', m.index)).trim(),
    );
}

function sourceFiles(): string[] {
  const roots = ['design-system', 'viewer', 'local-pr', 'conductor'].map((p) =>
    join(REPO, 'packages', p, 'src'),
  );
  return roots.flatMap((root) =>
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile() && d.name.endsWith('.ts'))
      .map((d) => join(d.parentPath, d.name)),
  );
}

describe('약속 문서와 contract.ts', () => {
  it('data-scope와 scope별 part, state가 같다', () => {
    expect([...C.scopes.keys()]).toEqual([...UI_SCOPES]);
    for (const s of UI_SCOPES) {
      expect([...C.scopes.get(s)!.parts], s).toEqual([...UI_SCOPE_RULES[s].parts]);
      expect([...C.scopes.get(s)!.states], s).toEqual([...UI_SCOPE_RULES[s].states]);
    }
  });

  it('data-part와 data-state 값이 같다', () => {
    expect([...C.parts]).toEqual([...UI_PARTS]);
    expect([...C.states]).toEqual([...UI_STATES]);
  });

  it('조건부 속성과 보조 속성 값이 같다', () => {
    expect([...C.orientations]).toEqual([...UI_ORIENTATIONS]);
    expect([...C.tones]).toEqual([...UI_TONES]);
    expect([...C.toneScopes]).toEqual([...UI_TONE_SCOPES]);
    expect([...C.variants]).toEqual([...UI_VARIANTS]);
    expect([...C.variantScopes]).toEqual([...UI_VARIANT_SCOPES]);
  });

  it('scope별 part와 state 표의 값이 data-part, data-state 표 안에 있다', () => {
    for (const [scope, rule] of C.scopes) {
      for (const p of rule.parts) expect(C.parts.has(p), `${scope}.${p}`).toBe(true);
      for (const s of rule.states) expect(C.states.has(s), `${scope}.${s}`).toBe(true);
    }
  });
});

describe('대조 검사', () => {
  it('표에 없는 값을 찍으면 걸린다', () => {
    expect(contractProblems('<div data-scope="tabs" data-part="root">')).toHaveLength(1);
    expect(contractProblems('<div data-scope="dialog" data-part="root">')).toHaveLength(1);
    expect(
      contractProblems('<li data-scope="steps" data-part="item" data-state="open">'),
    ).toHaveLength(1);
    expect(
      contractProblems('<li data-scope="steps" data-part="item" data-tone="info">'),
    ).toHaveLength(1);
    expect(contractProblems('<p data-scope="empty">')).toHaveLength(1);
    expect(callProblems("x.setAttribute('data-state','busy')", '')).toHaveLength(1);
    expect(callProblems("uiAttrs('field', 'item')", '')).toHaveLength(1);
  });

  it('표에 있는 값만 찍으면 통과한다', () => {
    expect(
      contractProblems(
        `<li${uiAttrs('steps', 'item', { state: 'current', tone: 'warning', orientation: 'horizontal' })}>`,
      ),
    ).toEqual([]);
  });
});

describe('uiAttrs', () => {
  it('값이 없는 조건부 속성은 찍지 않는다', () => {
    const plain = uiAttrs('toggle-group', 'root');
    expect(plain).toBe(' data-scope="toggle-group" data-part="root"');
    expect(plain).not.toContain('data-disabled');
    expect(plain).not.toContain('data-orientation');
  });

  it('값이 있으면 data-disabled와 data-orientation을 찍는다', () => {
    const out = uiAttrs('button', 'root', { disabled: true });
    expect(out).toContain(' data-disabled=""');
    expect(uiAttrs('steps', 'root', { orientation: 'vertical' })).toContain(
      ' data-orientation="vertical"',
    );
  });
});

describe('빌더 출력', () => {
  it('toggleGroupHtml과 disclosureHtml이 표에 있는 값만 찍는다', () => {
    const html = [
      toggleGroupHtml('보기', [{ label: '요약', pressed: true }, { label: '원문' }]),
      toggleGroupHtml('방향', [{ label: '가로' }], { className: 'x' }),
      disclosureHtml('<b>더 보기</b>', '<p>본문</p>'),
      disclosureHtml('표 보기', '<p>표</p>', { quiet: true, open: true, id: 'd1' }),
    ].join('');
    expect(contractProblems(html)).toEqual([]);
    // 토글 묶음 둘(root 2, item 3)과 접기 둘(root 2, trigger 2)
    expect(html.match(/data-scope="toggle-group"/g)).toHaveLength(5);
    expect(html.match(/data-scope="disclosure"/g)).toHaveLength(4);
    expect(html.match(/data-part="item" data-state="(on|off)"/g)).toHaveLength(3);
  });
});

describe('화면 마크업 리터럴', () => {
  it('.ui-* 클래스는 CSS가 읽지 않고 다른 패키지 테스트가 표식으로 읽는 자리에만 남는다', () => {
    // graph-theme은 peer 패키지의 뷰어 테스트(viewer.test)가, 두 대화상자는 키보드 테스트(dialogs.test)가 클래스로 찾는다
    const kept = [
      'packages/design-system/src/theme/graph-theme.ts: ui-popover',
      'packages/viewer/src/digest/render-slides.ts: ui-dialog',
      'packages/viewer/src/digest/viewer-js.ts: ui-dialog',
    ];
    const found = sourceFiles().flatMap((f) =>
      [
        ...readFileSync(f, 'utf8').matchAll(
          /(?<![\w-])ui-(?:button|toggle-group|input|select|disclosure|popover|popover-panel|dialog|empty|steps|step|task-row|ago)(?![\w-])/g,
        ),
      ].map((m) => `${relative(REPO, f)}: ${m[0]}`),
    );
    expect(found.sort()).toEqual(kept);
  });

  it('design-system과 기능 그룹 소스에 적힌 data-scope 마크업이 표에 있는 값만 쓴다', () => {
    const problems = sourceFiles().flatMap((f) => {
      const text = readFileSync(f, 'utf8');
      const where = `${relative(REPO, f)}: `;
      return [...contractProblems(text, where), ...callProblems(text, where)];
    });
    expect(problems).toEqual([]);
  });

  it('템플릿 변수라 건너뛴 값은 허용 목록에 있는 것뿐이다', () => {
    // 늘었으면 그 값이 표 안의 값만 찍는지 확인하고 여기 더한다
    const allowed = [
      "packages/viewer/src/digest/render-html.ts: data-state=${easyOn ? 'on' : 'off'}",
    ];
    const skipped = sourceFiles().flatMap((f) =>
      skippedValues(readFileSync(f, 'utf8')).map((v) => `${relative(REPO, f)}: ${v}`),
    );
    expect(skipped).toEqual(allowed);
  });

  it('태그 밖의 data-scope는 선택자와 uiAttrs 본체에만 있다', () => {
    const stray = sourceFiles().flatMap((f) =>
      strayScopes(readFileSync(f, 'utf8')).map((v) => `${relative(REPO, f)}: ${v}`),
    );
    expect(stray).toEqual([
      'packages/design-system/src/ui/contract.ts: let out = ` data-scope="${scope}" data-part="${part}"`;',
    ]);
  });

  it('속성값에 >가 든 태그는 검사를 못 받아 태그 밖 출현으로 걸린다', () => {
    expect(strayScopes('<button title="a>b" data-scope="nope" data-part="root">')).toHaveLength(1);
  });
});
