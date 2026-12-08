import { Window } from 'happy-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { categoryVar } from '#design-system/theme/category.js';
import { cspHash } from '#viewer/architecture/csp.js';
import { judgeLayers } from '#viewer/architecture/layer-evidence.js';
import { EVIDENCED_LAYERS } from '#viewer/architecture/stack-catalog.js';
import { matchStack } from '#viewer/architecture/stack-match.js';
import {
  sketchScenario,
  treemapFiles,
  TOUR_SCHEMA_VERSION,
  type TourData,
  type TourStop,
  type TourTreemapFile,
} from '#viewer/architecture/tour.js';
import { TOUR_CLIENT_SCRIPT } from '#viewer/architecture/tour-client.js';
import { renderTourHtml } from '#viewer/architecture/tour-renderer.js';
import { buildStructureSketch } from '#viewer/architecture/tour-sketch.js';
import {
  renderTourTreemap,
  TREEMAP_CSS,
  TREEMAP_LAYER_CATEGORY,
  TREEMAP_TILE_LIMIT,
} from '#viewer/architecture/treemap-renderer.js';

function stop(path: string, role: TourStop['role']): TourStop {
  return {
    path,
    role,
    hotSpotKinds: [],
    fanIn: 1,
    fanOut: 1,
    hops: role === 'entry' ? 0 : 1,
    lines: 50,
    code: 'export {}',
    codeTruncated: false,
    facts: [],
  };
}

/** 화면 파일 셋, 서버 파일 하나, 레이어 없는 파일 셋. 투어 파일은 넷이다 */
function tourData(): TourData {
  const stack = matchStack({
    npm: [
      { name: 'react', source: 'package.json' },
      { name: 'express', source: 'package.json' },
    ],
  });
  const layers = judgeLayers({
    stack,
    imports: [
      { file: 'web/App.tsx', specifier: 'react' },
      { file: 'web/pages/Cart.tsx', specifier: 'react' },
      { file: 'web/pages/Menu.tsx', specifier: 'react' },
      { file: 'api/server.ts', specifier: 'express' },
    ],
  });
  const files = [
    { path: 'web/App.tsx', lines: 100, fanIn: 1 },
    { path: 'web/pages/Cart.tsx', lines: 140, fanIn: 1 },
    { path: 'web/pages/Menu.tsx', lines: 60, fanIn: 1 },
    { path: 'api/server.ts', lines: 80, fanIn: 0, entry: true },
    { path: 'api/routes/order.ts', lines: 90, fanIn: 2 },
    { path: 'core/order.ts', lines: 200, fanIn: 6 },
    { path: 'core/pay.ts', lines: 320, fanIn: 3 },
  ];
  const sketch = buildStructureSketch({ files, layers, stack });
  return {
    schemaVersion: TOUR_SCHEMA_VERSION,
    repoName: 'shop',
    generatedAt: '2026-12-09T00:00:00.000Z',
    entrySource: 'name',
    counts: { codeFiles: files.length, testFiles: 0, reachable: files.length },
    layers,
    sketch,
    tools: stack.map((m) => ({ toolId: m.entry.id, evidence: m.evidence })),
    hotSpots: { sentences: [], items: [] },
    stops: [
      stop('api/server.ts', 'entry'),
      stop('web/App.tsx', 'entry'),
      stop('core/order.ts', 'hub'),
      stop('web/pages/Cart.tsx', 'step'),
    ],
    scenarios: [sketchScenario(sketch)],
    treemap: treemapFiles(files, layers),
  };
}

const windows: Window[] = [];
afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
});

function page(html: string) {
  const window = new Window({
    url: 'file:///tour.html',
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  windows.push(window);
  window.document.write(html.replace(/<script>[\s\S]*?<\/script>/g, ''));
  window.eval(TOUR_CLIENT_SCRIPT);
  return window;
}

const tilesOf = (doc: Window['document']) => [...doc.querySelectorAll('svg.treemap .tm-tile')];

describe('트리맵 색', () => {
  it('같은 레이어 타일은 같은 레이어 클래스를 받고 타일에 인라인 색이 없다', () => {
    const window = page(renderTourHtml(tourData()));
    const cls = Object.fromEntries(
      tilesOf(window.document).map((t) => [
        t.getAttribute('data-path'),
        [...t.classList].find((c) => c.startsWith('l-')),
      ]),
    );
    expect(cls).toEqual({
      'web/App.tsx': 'l-ui',
      'web/pages/Cart.tsx': 'l-ui',
      'web/pages/Menu.tsx': 'l-ui',
      'api/server.ts': 'l-server',
      'api/routes/order.ts': 'l-none',
      'core/order.ts': 'l-none',
      'core/pay.ts': 'l-none',
    });
    const svg = window.document.querySelector('svg.treemap')!.outerHTML;
    expect(svg).not.toMatch(/\sfill="/);
    expect(svg).not.toMatch(/\sstyle="/);
  });

  it('레이어 색은 서로 다른 design-system 범주 토큰이고 hex나 rgb를 쓰지 않는다', () => {
    const ui = categoryVar(TREEMAP_LAYER_CATEGORY.ui, 'text');
    const server = categoryVar(TREEMAP_LAYER_CATEGORY.server, 'text');
    expect(ui).not.toBe(server);
    expect(TREEMAP_CSS).toMatch(new RegExp(`\\.l-ui \\{[^}]*var\\(${ui}\\)`));
    expect(TREEMAP_CSS).toMatch(new RegExp(`\\.l-server \\{[^}]*var\\(${server}\\)`));
    expect(TREEMAP_CSS).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(TREEMAP_CSS).not.toMatch(/\b(?:rgb|hsl)a?\(/);
  });

  it('레이어마다 색 규칙이 있다', () => {
    for (const layer of EVIDENCED_LAYERS) {
      expect(TREEMAP_CSS).toContain(`.l-${layer} { --tm-fill:`);
    }
  });

  it('범주색 변수가 투어 HTML의 테마 블록에 실려 있다', () => {
    const html = renderTourHtml(tourData());
    for (const layer of ['ui', 'server'] as const) {
      expect(html).toContain(`${categoryVar(TREEMAP_LAYER_CATEGORY[layer], 'text')}:`);
    }
  });
});

describe('트리맵 타일과 서랍', () => {
  it('투어 파일 타일만 정류장 순번을 data-stop으로 받고 누를 수 있다', () => {
    const data = tourData();
    const window = page(renderTourHtml(data));
    for (const t of tilesOf(window.document)) {
      const path = t.getAttribute('data-path')!;
      const i = data.stops.findIndex((s) => s.path === path);
      if (i === -1) {
        expect(t.hasAttribute('data-stop')).toBe(false);
        expect(t.hasAttribute('role')).toBe(false);
        expect(t.querySelector('title')!.textContent).toContain('서랍이 없다');
      } else {
        expect(t.getAttribute('data-stop')).toBe(String(i));
        expect(t.getAttribute('role')).toBe('button');
        expect(t.getAttribute('tabindex')).toBe('0');
      }
    }
  });

  it('타일을 누르면 서랍이 열리고 그 파일의 설명이 보인다', () => {
    const data = tourData();
    const window = page(renderTourHtml(data));
    const doc = window.document;
    const i = data.stops.findIndex((s) => s.path === 'core/order.ts');
    const tile = doc.querySelector('svg.treemap [data-path="core/order.ts"]')!;
    tile.querySelector('rect')!.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    expect(doc.getElementById('tour-drawer')!.hidden).toBe(false);
    expect(doc.querySelector<HTMLElement>(`[data-stop-detail="${i}"]`)!.hidden).toBe(false);
    expect(tile.getAttribute('aria-expanded')).toBe('true');
  });

  it('타일에서 Enter를 누르면 서랍이 열린다', () => {
    const data = tourData();
    const window = page(renderTourHtml(data));
    const doc = window.document;
    const i = data.stops.findIndex((s) => s.path === 'web/App.tsx');
    const tile = doc.querySelector('svg.treemap [data-path="web/App.tsx"]')!;
    tile.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(doc.getElementById('tour-drawer')!.hidden).toBe(false);
    expect(doc.querySelector<HTMLElement>(`[data-stop-detail="${i}"]`)!.hidden).toBe(false);
  });

  it('투어 파일이 아닌 타일은 눌러도 서랍이 열리지 않는다', () => {
    const window = page(renderTourHtml(tourData()));
    const doc = window.document;
    const tile = doc.querySelector('svg.treemap [data-path="core/pay.ts"]')!;
    tile.querySelector('rect')!.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    expect(doc.getElementById('tour-drawer')!.hidden).toBe(true);
  });
});

describe('투어 HTML 안의 트리맵', () => {
  it('파일 섹션 안, 쪽별 목록보다 앞에 하나만 그린다', () => {
    const html = renderTourHtml(tourData());
    expect(html.match(/<svg class="treemap"/g)).toHaveLength(1);
    const section = html.indexOf('data-section="files"');
    const map = html.indexOf('<svg class="treemap"');
    const order = html.indexOf('<div class="tour-order"', section);
    expect(section).toBeGreaterThan(-1);
    expect(map).toBeGreaterThan(section);
    expect(map).toBeLessThan(order);
    expect(html.indexOf('</section>', section)).toBeGreaterThan(map);
  });

  it('외부 자원 없이 그리고 스타일 본문 해시가 CSP에 있다', () => {
    const html = renderTourHtml(tourData());
    expect(html).not.toMatch(/\s(?:src|href)="https?:/);
    expect(html).not.toContain('@import');
    expect(html).not.toMatch(/url\(\s*['"]?https?:/);
    const csp = /content="(default-src[^"]*)"/.exec(html)![1]!;
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
    expect(style).toContain('.tm-tile');
    expect(csp).toContain(cspHash(style));
  });

  it('트리맵 파일이 없으면 SVG를 그리지 않는다', () => {
    const html = renderTourHtml({ ...tourData(), treemap: [] });
    expect(html).not.toContain('<svg class="treemap"');
  });

  it('보류한 화면(스킬 트리맵, 코드 도시, 알고리즘 경주, 질문창)의 흔적이 없다', () => {
    const html = renderTourHtml(tourData()) + TREEMAP_CSS;
    expect(html).not.toMatch(/skill-?treemap|code-?city|algorithm-?race|ndjson/i);
    expect(html).not.toMatch(/스킬 트리맵|코드 도시|알고리즘 경주|질문창/);
  });
});

describe('renderTourTreemap', () => {
  it('상한을 넘으면 투어 파일을 다 남기고 뺀 개수를 적는다', () => {
    const files: TourTreemapFile[] = Array.from({ length: TREEMAP_TILE_LIMIT + 20 }, (_, i) => ({
      path: `src/f${String(i).padStart(4, '0')}.ts`,
      lines: 1000 - i,
    }));
    const smallest = files.at(-1)!.path;
    const html = renderTourTreemap(files, [{ path: smallest }]);
    expect(html.match(/class="tm-tile /g)).toHaveLength(TREEMAP_TILE_LIMIT);
    expect(html).toContain(`data-path="${smallest}" data-stop="0"`);
    expect(html).toContain('파일 20개를 뺐다');
  });

  it('줄 수가 0인 파일은 그리지 않고 개수를 적는다', () => {
    const html = renderTourTreemap(
      [
        { path: 'a.ts', lines: 10 },
        { path: 'b.ts', lines: 0 },
      ],
      [],
    );
    expect(html).not.toContain('data-path="b.ts"');
    expect(html).toContain('줄 수가 0인 파일 1개');
  });

  it('파일 이름에 든 꺾쇠를 그대로 내보내지 않는다', () => {
    const html = renderTourTreemap([{ path: 'src/<img onerror=x>.ts', lines: 500 }], []);
    expect(html).not.toContain('<img');
  });
});
