import { Window } from 'happy-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { judgeLayers } from '#viewer/architecture/layer-evidence.js';
import { matchStack } from '#viewer/architecture/stack-match.js';
import {
  applyTourDescriptions,
  sketchScenario,
  treemapFiles,
  TOUR_SCHEMA_VERSION,
  type TourData,
  type TourStop,
} from '#viewer/architecture/tour.js';
import { projectTour, tourSideOf, TOUR_SIDE_AUDIENCE } from '#viewer/architecture/tour-audience.js';
import { TOUR_CLIENT_SCRIPT } from '#viewer/architecture/tour-client.js';
import { renderTourHtml } from '#viewer/architecture/tour-renderer.js';
import { buildStructureSketch } from '#viewer/architecture/tour-sketch.js';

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

/** 화면 파일 둘, 서버와 로직 파일 넷인 가게 예제. 개발자 순서와 기획자 순서가 다르게 나오도록 섞었다 */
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
      { file: 'api/server.ts', specifier: 'express' },
    ],
  });
  const files = [
    { path: 'web/App.tsx', lines: 100, fanIn: 1 },
    { path: 'web/pages/Cart.tsx', lines: 140, fanIn: 1 },
    { path: 'api/server.ts', lines: 80, fanIn: 0, entry: true },
    { path: 'api/routes/order.ts', lines: 90, fanIn: 2 },
    { path: 'core/order.ts', lines: 200, fanIn: 6 },
    { path: 'core/pay.ts', lines: 320, fanIn: 3 },
  ];
  const sketch = buildStructureSketch({ files, layers, stack });
  const base: TourData = {
    schemaVersion: TOUR_SCHEMA_VERSION,
    repoName: 'shop',
    generatedAt: '2026-12-09T00:00:00.000Z',
    entrySource: 'name',
    counts: { codeFiles: 6, testFiles: 0, reachable: 6 },
    layers,
    sketch,
    tools: stack.map((m) => ({ toolId: m.entry.id, evidence: m.evidence })),
    hotSpots: { sentences: [], items: [] },
    stops: [
      stop('api/server.ts', 'entry'),
      stop('web/App.tsx', 'entry'),
      stop('core/order.ts', 'hub'),
      stop('api/routes/order.ts', 'step'),
      stop('web/pages/Cart.tsx', 'step'),
      stop('core/pay.ts', 'risk'),
    ],
    scenarios: [sketchScenario(sketch)],
    treemap: treemapFiles(files, layers),
  };
  return applyTourDescriptions(base, {
    stops: { 'web/pages/Cart.tsx': '장바구니 화면을 그린다.' },
    scenarios: [
      {
        id: 'checkout',
        title: '장바구니에서 결제까지',
        steps: [
          { from: 'you', to: 'layer:ui', label: '주문 버튼을 누른다' },
          { from: 'layer:ui', to: 'layer:server', label: '주문 요청을 보낸다' },
        ],
      },
    ],
  }).data;
}

const paths = (data: TourData, order: readonly number[]): string[] =>
  order.map((i) => data.stops[i]!.path);

describe('projectTour', () => {
  it('개발자 쪽은 진입점, 허브, 거쳐 가는 파일, 위험한 곳 순서를 그대로 둔다', () => {
    const data = tourData();
    const dev = projectTour(data, 'developer');
    expect(dev.order).toEqual(data.stops.map((_, i) => i));
    expect(dev.groups.map((g) => g.kind)).toEqual(['entry', 'hub', 'step', 'risk']);
    expect(dev.emphasizedSide).toBe('technical');
  });

  it('기획자 쪽은 화면, 기능, 담당 폴더 순서로 묶는다', () => {
    const data = tourData();
    const planner = projectTour(data, 'planner');
    expect(planner.groups.map((g) => g.id)).toEqual([
      'screens',
      'features',
      'folder:api',
      'folder:core',
    ]);
    const [screens, features, api, core] = planner.groups;
    expect(paths(data, screens!.stops)).toEqual(['web/App.tsx', 'web/pages/Cart.tsx']);
    expect(screens!.nodes).toEqual(['layer:ui']);
    // 세션 시나리오가 실제 기능 흐름이라 구조 따라가기보다 앞이다
    expect(features!.scenarios).toEqual(['checkout', 'structure']);
    expect(features!.nodes).toEqual(['layer:server', 'layer:logic']);
    expect(paths(data, api!.stops)).toEqual(['api/server.ts', 'api/routes/order.ts']);
    expect(paths(data, core!.stops)).toEqual(['core/order.ts', 'core/pay.ts']);
    expect(planner.emphasizedSide).toBe('plain');
  });

  it('어느 쪽이든 투어 파일을 한 번씩만 보이고 투어 데이터는 건드리지 않는다', () => {
    const data = tourData();
    const before = structuredClone(data);
    for (const side of ['developer', 'planner'] as const) {
      const { order } = projectTour(data, side);
      expect([...order].sort((a, b) => a - b)).toEqual(data.stops.map((_, i) => i));
    }
    expect(data).toEqual(before);
  });

  it('화면 레이어 증거가 없으면 화면 묶음은 비고 파일은 담당 폴더로 간다', () => {
    const data = tourData();
    const noUi: TourData = {
      ...data,
      layers: { layers: [], evidence: { ui: [], server: [] } },
      sketch: { ...data.sketch, nodes: data.sketch.nodes.filter((n) => n.layer !== 'ui') },
    };
    const planner = projectTour(noUi, 'planner');
    expect(planner.groups[0]!.stops).toEqual([]);
    expect(planner.order).toHaveLength(data.stops.length);
    expect(planner.groups.map((g) => g.id)).toContain('folder:web');
  });

  it('reader로 처음 쪽을 고른다. 없으면 개발자 쪽이고 nontech는 기획자 쪽이다', () => {
    expect(tourSideOf(undefined)).toBe('developer');
    expect(tourSideOf('peer')).toBe('developer');
    expect(tourSideOf('junior')).toBe('developer');
    expect(tourSideOf('nontech')).toBe('planner');
    expect(tourSideOf('manager')).toBe('planner');
    expect(TOUR_SIDE_AUDIENCE.planner).toBe('nontech');
  });
});

/** 토글 단추가 바꾸는 속성만 지운 HTML. 두 쪽이 같은 본문을 싣고 있는지 비교할 때 쓴다 */
const withoutSide = (html: string): string =>
  html
    .replace(/ data-reader="[a-z]+" data-tour-side="[a-z]+"/, '')
    .replace(/aria-pressed="(?:true|false)"/g, '');

function view(html: string, side: 'developer' | 'planner'): string {
  const start = html.indexOf(`<div class="tour-order" data-side-only="${side}">`);
  const end =
    side === 'developer'
      ? html.indexOf('<div class="tour-order" data-side-only="planner">', start)
      : html.indexOf('</section>', start);
  return html.slice(start, end);
}

describe('투어 HTML의 audience 토글', () => {
  it('두 쪽 순서를 같은 데이터에서 미리 그려 싣고 reader는 처음 쪽만 바꾼다', () => {
    const data = tourData();
    const dev = renderTourHtml(data, { reader: 'peer' });
    const planner = renderTourHtml(data, { reader: 'nontech' });
    expect(dev).toContain('<html lang="ko" data-reader="peer" data-tour-side="developer">');
    expect(planner).toContain('<html lang="ko" data-reader="nontech" data-tour-side="planner">');
    expect(withoutSide(dev)).toBe(withoutSide(planner));
  });

  it('reader가 없으면 개발자 쪽으로 열린다', () => {
    expect(renderTourHtml(tourData())).toContain(
      '<html lang="ko" data-reader="peer" data-tour-side="developer">',
    );
  });

  it('개발자 쪽 목록은 투어 데이터 순서 그대로다', () => {
    const data = tourData();
    const dev = view(renderTourHtml(data), 'developer');
    const shown = [...dev.matchAll(/data-stop="(\d+)"/g)].map((m) => Number(m[1]));
    expect(shown).toEqual(data.stops.map((_, i) => i));
  });

  it('기획자 쪽 목록은 화면, 기능, 담당 폴더 순서이고 하는 일을 경로보다 앞에 둔다', () => {
    const data = tourData();
    const planner = view(renderTourHtml(data), 'planner');
    const heads = [...planner.matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1]);
    expect(heads).toEqual(['화면', '기능', '담당 폴더']);
    const shown = [...planner.matchAll(/data-stop="(\d+)"/g)].map(
      (m) => data.stops[Number(m[1])]!.path,
    );
    expect(shown).toEqual([
      'web/App.tsx',
      'web/pages/Cart.tsx',
      'api/server.ts',
      'api/routes/order.ts',
      'core/order.ts',
      'core/pay.ts',
    ]);
    expect(planner).toMatch(/<span class="p-does">장바구니 화면을 그린다\.<\/span><button/);
    expect(planner).toContain('장바구니에서 결제까지');
  });

  it('구조 그림 상자는 기획자 쪽에서 쉬운 이름을, 개발자 쪽에서 기술 용어를 크게 보인다', () => {
    const html = renderTourHtml(tourData());
    const box = html.slice(
      html.indexOf('<g class="sk-node k-layer" data-node="layer:ui">'),
      html.indexOf('</g></g>', html.indexOf('data-node="layer:ui"')),
    );
    expect(box).toMatch(
      /<g class="sk-names" data-side-only="planner"><text class="sk-name"[^>]*>보이는 화면</,
    );
    expect(box).toMatch(
      /<g class="sk-names" data-side-only="developer"><text class="sk-name"[^>]*>front end</,
    );
  });

  it('지금 쪽이 아닌 보기는 CSS가 숨긴다', () => {
    const html = renderTourHtml(tourData());
    expect(html).toContain(
      'html[data-tour-side="developer"] [data-side-only="planner"], html[data-tour-side="planner"] [data-side-only="developer"] { display: none; }',
    );
  });
});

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
  // 인라인 스크립트는 빼고 넣은 뒤 투어 스크립트만 돌린다
  window.document.write(html.replace(/<script>[\s\S]*?<\/script>/g, ''));
  window.eval(TOUR_CLIENT_SCRIPT);
  return window;
}

describe('토글 스크립트', () => {
  it('단추를 누르면 data-tour-side와 data-reader, aria-pressed가 바뀐다', () => {
    const window = page(renderTourHtml(tourData(), { reader: 'junior' }));
    const root = window.document.documentElement;
    const pick = (side: string) =>
      window.document.querySelector<HTMLElement>(`[data-side-pick="${side}"]`)!;
    expect(root.getAttribute('data-tour-side')).toBe('developer');

    pick('planner').click();
    expect(root.getAttribute('data-tour-side')).toBe('planner');
    expect(root.getAttribute('data-reader')).toBe('nontech');
    expect(pick('planner').getAttribute('aria-pressed')).toBe('true');
    expect(pick('developer').getAttribute('aria-pressed')).toBe('false');

    // 처음 받은 reader로 돌아온다
    pick('developer').click();
    expect(root.getAttribute('data-tour-side')).toBe('developer');
    expect(root.getAttribute('data-reader')).toBe('junior');
  });

  it('토글을 바꿔도 파일 서랍은 같은 투어 파일을 연다', () => {
    const window = page(renderTourHtml(tourData()));
    window.document.querySelector<HTMLElement>('[data-side-pick="planner"]')!.click();
    const cart = window.document.querySelector<HTMLElement>(
      '[data-side-only="planner"] [data-stop="4"]',
    )!;
    cart.click();
    const detail = window.document.querySelector<HTMLElement>('[data-stop-detail="4"]')!;
    expect(detail.hidden).toBe(false);
    expect(detail.textContent).toContain('web/pages/Cart.tsx');
  });
});
