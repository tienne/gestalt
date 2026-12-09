import { describe, expect, it } from 'vitest';
import { warmPaperThemeCss } from '#design-system/theme/warm-paper.js';
import { cspHash } from '#viewer/architecture/csp.js';
import { judgeLayers } from '#viewer/architecture/layer-evidence.js';
import { maskDeepSecrets } from '#viewer/architecture/secret-mask.js';
import { matchStack } from '#viewer/architecture/stack-match.js';
import {
  markChangedStops,
  sketchScenario,
  treemapFiles,
  TOUR_SCHEMA_VERSION,
  TOUR_SECTIONS,
  type TourData,
  type TourStop,
} from '#viewer/architecture/tour.js';
import { TOUR_CLIENT_SCRIPT, TOUR_VIEW_LEVEL_PREFIX } from '#viewer/architecture/tour-client.js';
import { renderTourHtml, renderTourWalkHtml } from '#viewer/architecture/tour-renderer.js';
import { buildStructureSketch } from '#viewer/architecture/tour-sketch.js';
import { FAKE_PASSWORD, FAKE_TOKEN } from './fake-secrets.js';

const RING_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" class="blast-ring" role="img" viewBox="0 0 300 340" data-direct="2" data-two-hop="1" data-farther="0"><title>링</title></svg>';

function stop(path: string, extra: Partial<TourStop> = {}): TourStop {
  return {
    path,
    role: 'hub',
    hotSpotKinds: ['hub'],
    fanIn: 6,
    fanOut: 2,
    hops: 1,
    lines: 120,
    code: `export function ${path.replace(/\W/g, '_')}() {}`,
    codeTruncated: false,
    facts: ['6개 파일이 이 파일을 쓴다'],
    ring: {
      changedCount: 1,
      impactedCount: 3,
      totalCount: 20,
      ratio: 0.15,
      directCount: 2,
      twoHopCount: 1,
      fartherCount: 0,
      depthExhausted: false,
      svg: RING_SVG,
    },
    ...extra,
  };
}

function tourData(): TourData {
  const stack = matchStack({
    npm: [
      { name: 'react', source: 'package.json' },
      { name: 'express', source: 'package.json' },
      { name: 'pg', source: 'package.json' },
    ],
  });
  const layers = judgeLayers({
    stack,
    imports: [
      { file: 'web/App.tsx', specifier: 'react' },
      { file: 'api/server.ts', specifier: 'express' },
    ],
  });
  const files = [
    { path: 'web/App.tsx', lines: 100, fanIn: 1 },
    { path: 'api/server.ts', lines: 80, fanIn: 0, entry: true },
    { path: 'core/order.ts', lines: 200, fanIn: 6 },
  ];
  const sketch = buildStructureSketch({ files, layers, stack });
  return {
    schemaVersion: TOUR_SCHEMA_VERSION,
    repoName: 'shop',
    baseCommit: 'abcdef0123456789',
    generatedAt: '2026-12-09T00:00:00.000Z',
    entrySource: 'name',
    counts: { codeFiles: 3, testFiles: 1, reachable: 3 },
    layers,
    sketch,
    tools: stack.map((m) => ({ toolId: m.entry.id, evidence: m.evidence })),
    hotSpots: {
      sentences: ['core/order.ts를 6개 파일이 쓴다'],
      items: [{ kind: 'hub', files: ['core/order.ts'], value: 6, sentence: '6개 파일이 쓴다' }],
    },
    stops: [stop('api/server.ts', { role: 'entry', hotSpotKinds: [] }), stop('core/order.ts')],
    scenarios: [sketchScenario(sketch)],
    treemap: treemapFiles(files, layers),
  };
}

/** 개발자 쪽 파일 목록. 기획자 쪽 목록이 같은 파일을 한 번 더 그리므로 개수는 여기서 센다 */
function developerFiles(html: string): string {
  const start = html.indexOf('<div class="tour-order" data-side-only="developer">');
  return html.slice(
    start,
    html.indexOf('<div class="tour-order" data-side-only="planner">', start),
  );
}

async function walkHtml(data: TourData): Promise<string> {
  const r = await renderTourWalkHtml(data);
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.html;
}

describe('투어 HTML', () => {
  it('섹션을 개요, 구조, 도구, hot spot, 파일 순서로 그린다', () => {
    const html = renderTourHtml(tourData());
    const at = TOUR_SECTIONS.map((s) => html.indexOf(`<section id="${s.id}"`));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('외부 자원을 부르지 않고 CSP로 바깥 연결을 닫는다', async () => {
    const data = tourData();
    const html = renderTourHtml(data, { walkHtml: await walkHtml(data) });
    expect(html).not.toMatch(/\s(?:src|href)="(?:https?:)?\/\//);
    expect(html).not.toMatch(/url\(\s*['"]?https?:/);
    expect(html).not.toContain('@import');
    expect(html).toMatch(/<meta http-equiv="Content-Security-Policy" content="default-src 'none';/);
    expect(html).toContain("connect-src 'none'");
  });

  it('설명이 하나도 없어도 구조 그림과 파일 목록이 나온다', () => {
    const html = renderTourHtml(tourData());
    expect(html).toContain('<div class="sketch" role="list" aria-label="구조 그림">');
    expect(html).toContain('data-node="layer:ui"');
    expect(html).toContain('AI가 쓴 개요는 아직 없어요');
    expect(developerFiles(html).match(/<li class="stop /g)).toHaveLength(2);
  });

  it('기준 커밋을 보이고 바뀐 파일에만 바뀜 표시를 붙인다', () => {
    const html = renderTourHtml(markChangedStops(tourData(), ['core/order.ts']));
    expect(html).toContain('기준 커밋 <code>abcdef0</code>');
    const files = developerFiles(html);
    expect(files.match(/class="badge changed"/g)).toHaveLength(1);
    expect(files).toMatch(/core\/order\.ts<\/button><span class="badge changed">/);
  });

  it('git 기록이 없으면 기준 커밋이 없다고 적고 바뀜 안내를 뺀다', () => {
    const { baseCommit: _, ...rest } = tourData();
    const html = renderTourHtml(rest);
    expect(html).toContain('기준 커밋을 적지 못했어요');
    expect(html).not.toContain('class="changed-note"');
  });

  it('서랍에 코드, 하는 일, 고치면 닿는 곳을 싣고 링 값은 투어 데이터 그대로다', () => {
    const data = tourData();
    const html = renderTourHtml(data);
    const detail = html.slice(
      html.indexOf('data-stop-detail="1"'),
      html.indexOf('</article>', html.indexOf('data-stop-detail="1"')),
    );
    expect(detail).toContain('<h3>하는 일</h3>');
    expect(detail).toContain('<h3>고치면 닿는 곳</h3>');
    expect(detail).toContain('<h3>코드</h3>');
    expect(detail).toContain(RING_SVG);
    const ring = data.stops[1]!.ring!;
    expect(detail).toContain(
      `data-direct="${ring.directCount}" data-two-hop="${ring.twoHopCount}" data-farther="${ring.fartherCount}" data-impacted="${ring.impactedCount}"`,
    );
    expect(html).toContain('data-stop="1" aria-expanded="false" aria-controls="tour-drawer"');
  });

  it('스크립트나 이벤트 속성이 섞인 링 SVG는 그리지 않는다', () => {
    const data = tourData();
    data.stops[1]!.ring!.svg = '<svg onload="alert(1)"></svg>';
    expect(renderTourHtml(data)).not.toContain('onload');
  });

  it('파일 경로와 설명 글자는 이스케이프한다', () => {
    const data = tourData();
    data.stops[0]!.path = 'web/<img src=x>.ts';
    data.stops[0]!.description = '<script>x()</script>';
    const html = renderTourHtml(data);
    expect(html).not.toContain('<img src=x>');
    expect(html).not.toContain('<script>x()</script>');
  });

  it('같은 입력이면 같은 바이트다', async () => {
    const data = tourData();
    const walk = await walkHtml(data);
    expect(renderTourHtml(data, { walkHtml: walk })).toBe(renderTourHtml(data, { walkHtml: walk }));
  });

  it('reader가 peer면 구조 그림 상자에서 기술 용어를 크게 보인다', () => {
    const html = renderTourHtml(tourData(), { reader: 'peer' });
    expect(html).toContain('<html lang="ko" data-reader="peer" data-tour-side="developer">');
    expect(html).toMatch(
      /data-node="layer:ui">[\s\S]*?<div class="sk-names" data-side-only="developer"><h3 class="sk-name">front end</,
    );
  });
});

describe('시나리오 따라가기', () => {
  it('walk HTML이 없으면 시나리오 버튼을 그리지 않는다', () => {
    expect(renderTourHtml(tourData())).not.toContain('data-scenario=');
  });

  it('따라가기 화면은 시나리오를 누르기 전까지 숨어 있다', async () => {
    const data = tourData();
    const html = renderTourHtml(data, { walkHtml: await walkHtml(data) });
    expect(html).toContain('<div id="walk-wrap" class="walk-wrap" hidden>');
    // .walk-wrap의 display: grid가 hidden 속성을 덮지 않게 한다
    expect(html).toContain('.walk-wrap[hidden] { display: none; }');
  });

  it('시나리오 버튼과 아키텍처 드릴다운 HTML을 담은 iframe을 그린다', async () => {
    const data = tourData();
    const walk = await walkHtml(data);
    const html = renderTourHtml(data, { walkHtml: walk });
    expect(html).toContain('data-scenario="structure"');
    expect(html).toContain('<iframe id="walk-frame"');
    // iframe 안 문서는 html-client가 그리는 순서도 띠와 walk 단추, 시나리오 레벨을 갖고 있다
    expect(walk).toContain('id="seq-bar"');
    expect(walk).toContain('data-seq-mode="walk"');
    expect(walk).toContain(`${TOUR_VIEW_LEVEL_PREFIX}structure`);
    expect(TOUR_CLIENT_SCRIPT).toContain('#seq-bar [data-seq-mode="walk"]');
  });

  it('srcdoc 문서가 물려받는 바깥 CSP에 안쪽 스크립트와 스타일 해시를 적는다', async () => {
    const data = tourData();
    const walk = await walkHtml(data);
    const html = renderTourHtml(data, { walkHtml: walk });
    const csp = /content="(default-src[^"]*)"/.exec(html)![1]!;
    const inner = [...walk.matchAll(/<(script|style)>([\s\S]*?)<\/\1>/g)];
    expect(inner.length).toBeGreaterThan(0);
    for (const m of inner) expect(csp).toContain(cspHash(m[2]!));
  });

  it('세션 시나리오도 순서도 투영이 되어 따라갈 수 있다', async () => {
    const data = tourData();
    data.scenarios.push({
      id: 'checkout',
      title: '결제',
      source: 'session',
      steps: [
        { from: 'you', to: 'layer:ui', label: '결제를 누른다' },
        { from: 'layer:ui', to: 'layer:server', label: '주문을 보낸다' },
      ],
    });
    const walk = await walkHtml(data);
    expect(walk).toContain(`${TOUR_VIEW_LEVEL_PREFIX}checkout`);
  });
});

describe('비밀값', () => {
  it('maskDeepSecrets를 거친 투어 데이터로 그리면 시크릿 픽스처 글자가 HTML에 남지 않는다', async () => {
    const data = tourData();
    data.stops[1]!.code = `const token = "${FAKE_TOKEN}";\nconst db = "postgres://app:${FAKE_PASSWORD}@db.local/shop";`;
    data.stops[1]!.description = `토큰 ${FAKE_TOKEN}을 읽는다`;
    data.overview = `접속 주소 postgres://app:${FAKE_PASSWORD}@db.local/shop`;
    data.scenarios[0]!.steps[0]!.label = `키 ${FAKE_TOKEN}`;
    const { value, hits } = maskDeepSecrets(data);
    expect(hits.map((h) => h.field)).toEqual(
      expect.arrayContaining(['stops[1].code', 'stops[1].description', 'overview']),
    );
    const html = renderTourHtml(value, { walkHtml: await walkHtml(value) });
    expect(html).not.toContain(FAKE_TOKEN);
    expect(html).not.toContain(FAKE_PASSWORD);
  });

  it('가릴 게 없으면 입력을 그대로 돌려준다', () => {
    const data = tourData();
    const r = maskDeepSecrets(data);
    expect(r.value).toBe(data);
    expect(r.hits).toEqual([]);
  });
});

describe('투어 화면 모양', () => {
  it('종이 톤 테마를 토큰 CSS 뒤에 싣고 저장된 테마를 덮어쓰는 부트 스크립트는 싣지 않는다', () => {
    const html = renderTourHtml(tourData());
    const style = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    const warm = warmPaperThemeCss();
    expect(style).toContain(warm);
    expect(style.indexOf(warm)).toBeGreaterThan(style.indexOf('--gestalt-color-surface-0:'));
    expect(style).toContain('@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){');
    expect([...html.matchAll(/<script>/g)]).toHaveLength(1);
  });

  it('왼쪽 사이드바와 가운데 알약 탭을 그리고 첫 탭이 켜져 있다', () => {
    const html = renderTourHtml(tourData());
    expect(html).toContain('<aside class="tour-side" aria-label="투어 정보">');
    const tabs = html.slice(
      html.indexOf('<nav class="tour-tabs"'),
      html.indexOf('</nav>', html.indexOf('<nav class="tour-tabs"')),
    );
    expect([...tabs.matchAll(/data-tab="(\w+)"/g)].map((m) => m[1])).toEqual(
      TOUR_SECTIONS.map((s) => s.id),
    );
    expect(tabs).toContain('<a href="#overview" data-tab="overview" aria-current="true">');
    expect(TOUR_CLIENT_SCRIPT).toContain('IntersectionObserver');
  });

  it('첫 화면은 머리표, 세리프 제목의 강조 단어, 숫자 카드와 역할 도넛이다', () => {
    const html = renderTourHtml({ ...tourData(), overview: '가게 주문 앱이다.' });
    expect(html).toContain('<p class="eyebrow">화면과 서버가 있는 앱 온보딩 투어</p>');
    expect(html).toContain('<h1 class="display"><em>shop</em> 둘러보기</h1>');
    expect(html).toContain('<p class="lede">가게 주문 앱이다.</p>');
    expect(html).toMatch(/<p class="eyebrow">코드 줄<\/p><p class="stat-value">380<\/p>/);
    const donut = html.slice(
      html.indexOf('<svg class="donut"'),
      html.indexOf('</svg>', html.indexOf('<svg class="donut"')),
    );
    expect([...donut.matchAll(/class="dn-seg (tr-\w+)"/g)].map((m) => m[1])).toEqual([
      'tr-screen',
      'tr-door',
      'tr-brain',
    ]);
  });

  it('섹션 머리는 머리표와 세리프 제목이고 제목 안 한 단어만 강조한다', () => {
    const html = renderTourHtml(tourData());
    for (const s of TOUR_SECTIONS.filter((x) => x.id !== 'overview')) {
      const sec = html.slice(html.indexOf(`<section id="${s.id}"`));
      expect(sec).toMatch(
        new RegExp(
          `^<section[^>]*><header class="sec-head"><p class="eyebrow">${s.title}</p><h2 class="headline">[^<]*<em>[^<]+</em>[^<]*</h2>`,
        ),
      );
    }
  });

  it('구조 카드는 역할 색 클래스와 아이콘, 기술 이름 칩을 달고 열 사이에 화살표가 있다', () => {
    const html = renderTourHtml(tourData());
    expect(html).toMatch(/<article class="sk-card k-layer tr-screen" data-node="layer:ui">/);
    expect(html).toMatch(/<article class="sk-card k-person" data-node="[^"]+">/);
    expect(html).toMatch(/data-node="layer:ui">[\s\S]*?<span class="tech-chip">front end<\/span>/);
    expect(html).toContain('<span class="sk-join" aria-hidden="true">');
    expect(html).not.toContain('class="walk-cta"');
  });

  it('walk HTML이 있으면 구조 머리에 첫 시나리오로 가는 따라가 보기 단추가 있다', async () => {
    const data = tourData();
    const html = renderTourHtml(data, { walkHtml: await walkHtml(data) });
    expect(html).toContain(
      `<button type="button" class="walk-cta" data-scenario="${data.scenarios[0]!.id}" aria-pressed="false">따라가 보기`,
    );
  });

  it('구조 섹션 끝에 자주 나오는 용어 칩이 있다', () => {
    const html = renderTourHtml(tourData());
    const structure = html.slice(
      html.indexOf('<section id="structure"'),
      html.indexOf('<section id="tools"'),
    );
    expect(structure).toContain(
      '<p class="eyebrow">자주 나오는 용어</p><ul class="term-chips" aria-label="만나게 될 용어">',
    );
    expect(structure).toContain('<span class="term">front end</span>');
  });

  it('hot spot 줄은 줄 수 막대와 종류 표시, 파일 칩을 단다', () => {
    const html = renderTourHtml(tourData());
    const hs = html.slice(
      html.indexOf('<section id="hotspots"'),
      html.indexOf('<section id="files"'),
    );
    expect(hs).toContain(
      '<ul class="hs-counts"><li class="hs-tag k-hub">많이 쓰이는 파일 1</li></ul>',
    );
    expect(hs).toMatch(
      /<li class="hs-item k-hub"><span class="hs-meter"><svg class="hs-bar"[\s\S]*?<rect class="hs-fill" width="100"/,
    );
    expect(hs).toContain('<span class="hs-lines">200줄</span>');
    expect(hs).toContain('class="file-link file-chip" data-stop="1"');
    expect(hs).toContain('<span class="hs-tag k-hub">많이 쓰이는 파일</span></li>');
  });

  it('hot spot 줄 문장은 종류와 값으로 해요체로 쓰고 코드 그래프 원문은 접어 둔다', () => {
    const data = tourData();
    data.hotSpots.items = [
      { kind: 'hub', files: ['core/order.ts'], value: 6, sentence: '' },
      { kind: 'large', files: ['core/order.ts'], value: 1200, sentence: '' },
      { kind: 'cycle', files: ['core/order.ts'], value: 1, sentence: '' },
      { kind: 'cycle', files: ['core/order.ts', 'api/server.ts'], value: 2, sentence: '' },
      { kind: 'untested', files: ['core/order.ts'], value: 3, sentence: '' },
    ];
    const html = renderTourHtml(data);
    const lines = [...html.matchAll(/<p class="hs-sentence">([^<]*)<\/p>/g)].map((m) => m[1]);
    expect(lines).toEqual([
      '테스트를 빼고도 파일 6개가 이 파일을 가져다 써요',
      '한 파일이 1,200줄이에요',
      '이 파일이 자기 자신을 가져다 써요',
      '파일 2개가 서로를 가져다 써요',
      '파일 3개가 가져다 쓰는데 이 파일만 확인하는 테스트는 아직 없어요',
    ]);
    expect(html).toContain(
      '<details class="hs-raw"><summary>코드 그래프가 남긴 판정 원문 보기</summary><ul class="hs-sentences"><li>core/order.ts를 6개 파일이 쓴다</li>',
    );
  });

  it('투어 CSS는 색을 토큰 변수로만 쓴다', () => {
    const html = renderTourHtml(tourData());
    const style = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    const own = style.slice(style.indexOf(':root { --tour-tabs-h'));
    expect(own).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(own).not.toMatch(/\b(?:rgb|hsl)a?\(/);
  });
});
