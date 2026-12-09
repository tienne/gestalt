import { describe, expect, it } from 'vitest';
import { judgeLayers } from '#viewer/architecture/layer-evidence.js';
import { matchStack, type StackSignals } from '#viewer/architecture/stack-match.js';
import {
  applyTourDescriptions,
  markChangedStops,
  sketchScenario,
  TOUR_SCHEMA_VERSION,
  TOUR_SECTIONS,
  type TourData,
  type TourStop,
} from '#viewer/architecture/tour.js';
import {
  areaOf,
  buildStructureSketch,
  type TourFileFact,
} from '#viewer/architecture/tour-sketch.js';

const appSignals: StackSignals = {
  npm: [
    { name: 'react', source: 'package.json' },
    { name: 'express', source: 'package.json' },
    { name: 'pg', source: 'package.json' },
    { name: 'stripe', source: 'package.json' },
    { name: 'vitest', source: 'package.json', dev: true },
  ],
};

const appFiles: TourFileFact[] = [
  { path: 'web/App.tsx', lines: 120, fanIn: 1 },
  { path: 'web/Cart.tsx', lines: 80, fanIn: 1 },
  { path: 'api/server.ts', lines: 90, fanIn: 0, entry: true },
  { path: 'core/order.ts', lines: 200, fanIn: 4 },
  { path: 'core/price.ts', lines: 60, fanIn: 3 },
];

function appSketch() {
  const stack = matchStack(appSignals);
  const layers = judgeLayers({
    stack,
    imports: [
      { file: 'web/App.tsx', specifier: 'react' },
      { file: 'api/server.ts', specifier: 'express' },
    ],
  });
  return { layers, sketch: buildStructureSketch({ files: appFiles, layers, stack }) };
}

function stop(path: string, role: TourStop['role'] = 'hub'): TourStop {
  return {
    path,
    role,
    hotSpotKinds: role === 'hub' ? ['hub'] : [],
    fanIn: 5,
    fanOut: 1,
    code: '',
    codeTruncated: false,
    facts: [],
  };
}

function tourData(): TourData {
  const { layers, sketch } = appSketch();
  return {
    schemaVersion: TOUR_SCHEMA_VERSION,
    repoName: 'shop',
    baseCommit: 'abc1234',
    generatedAt: '2026-12-09T00:00:00.000Z',
    entrySource: 'name',
    counts: { codeFiles: 5, testFiles: 0, reachable: 5 },
    layers,
    sketch,
    tools: [],
    hotSpots: { sentences: [], items: [] },
    stops: [stop('api/server.ts', 'entry'), stop('core/order.ts'), stop('core/price.ts')],
    scenarios: [sketchScenario(sketch)],
    treemap: [],
  };
}

describe('투어 섹션', () => {
  it('개요, 구조, 도구, hot spot, 파일 순서다', () => {
    expect(TOUR_SECTIONS.map((s) => s.id)).toEqual([
      'overview',
      'structure',
      'tools',
      'hotspots',
      'files',
    ]);
  });
});

describe('구조 그림', () => {
  it('앱은 사용자, 레이어, 외부 도구 순으로 그린다', () => {
    const { sketch } = appSketch();
    expect(sketch.shape).toBe('app');
    expect(sketch.nodes.map((n) => n.id)).toEqual([
      'you',
      'layer:ui',
      'layer:server',
      'layer:logic',
      'tool:postgres',
      'tool:stripe',
    ]);
    expect(sketch.edges.slice(0, 3)).toEqual([
      { from: 'you', to: 'layer:ui' },
      { from: 'layer:ui', to: 'layer:server' },
      { from: 'layer:server', to: 'layer:logic' },
    ]);
    // 외부 도구는 서버 상자에 잇는다
    expect(sketch.edges.filter((e) => e.to.startsWith('tool:'))).toEqual([
      { from: 'layer:server', to: 'tool:postgres' },
      { from: 'layer:server', to: 'tool:stripe' },
    ]);
  });

  it('레이어 상자에는 import 증거를 낸 파일만 싣고 나머지는 logic 상자로 간다', () => {
    const { sketch } = appSketch();
    const files = Object.fromEntries(sketch.nodes.map((n) => [n.id, n.files]));
    expect(files['layer:ui']).toEqual(['web/App.tsx']);
    expect(files['layer:server']).toEqual(['api/server.ts']);
    expect(files['layer:logic']).toContain('core/order.ts');
    expect(files['layer:logic']).not.toContain('web/App.tsx');
  });

  it('dev 의존성만 있는 도구는 외부 도구로 그리지 않는다', () => {
    const { sketch } = appSketch();
    expect(sketch.nodes.some((n) => n.id === 'tool:vitest')).toBe(false);
  });

  it('라이브러리는 큰 폴더 위주로 그린다', () => {
    const files: TourFileFact[] = [
      { path: 'src/parser/lex.ts', lines: 400, fanIn: 2 },
      { path: 'src/parser/parse.ts', lines: 600, fanIn: 3 },
      { path: 'src/emit/js.ts', lines: 300, fanIn: 1 },
      { path: 'src/emit/map.ts', lines: 100, fanIn: 1 },
      { path: 'src/index.ts', lines: 20, fanIn: 0, entry: true },
      { path: 'docs/a.ts', lines: 999, fanIn: 0 },
    ];
    const layers = judgeLayers({ stack: [] });
    const sketch = buildStructureSketch({ files, layers });
    expect(sketch.shape).toBe('folders');
    expect(sketch.nodes.map((n) => n.id)).toEqual(['you', 'area:src/parser', 'area:src/emit']);
    expect(sketch.nodes[0]!.displayName).toBe('개발자');
    expect(sketch.nodes[1]!.does).toBe('파일 2개, 1,000줄');
    expect(sketch.edges).toEqual([
      { from: 'you', to: 'area:src/parser' },
      { from: 'you', to: 'area:src/emit' },
    ]);
  });

  it('폴더가 하나뿐이면 주요 파일로 그린다', () => {
    const files: TourFileFact[] = [
      { path: 'lib/app.py', lines: 300, fanIn: 2 },
      { path: 'lib/sansio/app.py', lines: 200, fanIn: 1 },
      { path: 'lib/utils.py', lines: 500, fanIn: 1 },
    ];
    const sketch = buildStructureSketch({ files, layers: judgeLayers({ stack: [] }) });
    expect(sketch.shape).toBe('files');
    const names = sketch.nodes.slice(1).map((n) => n.displayName);
    expect(names).toContain('App');
    expect(names).toContain('Sansio app');
  });

  it('입력 순서가 달라도 같은 그림이다', () => {
    const { layers } = appSketch();
    const stack = matchStack(appSignals);
    const a = buildStructureSketch({ files: appFiles, layers, stack });
    const b = buildStructureSketch({ files: [...appFiles].reverse(), layers, stack });
    expect(b).toEqual(a);
  });

  it('부분은 묶음 폴더 아래에서 두 단계까지 본다', () => {
    expect(areaOf('packages/core/src/a.ts')).toBe('packages/core');
    expect(areaOf('src/cli/a.ts')).toBe('src/cli');
    expect(areaOf('web/a.ts')).toBe('web');
    expect(areaOf('a.ts')).toBe('.');
  });
});

describe('설명 없는 투어 데이터', () => {
  it('설명이 없어도 구조 그림을 따라가는 시나리오가 있다', () => {
    const data = tourData();
    expect(data.overview).toBeUndefined();
    expect(data.stops.every((s) => s.description === undefined)).toBe(true);
    const sc = data.scenarios[0]!;
    expect(sc.source).toBe('sketch');
    expect(sc.steps.map((s) => [s.from, s.to])).toEqual(
      data.sketch.edges.map((e) => [e.from, e.to]),
    );
    expect(sc.steps[0]!.label).toBe('사용자 → 보이는 화면');
  });
});

describe('설명 붙이기', () => {
  it('아는 파일과 상자에만 설명을 붙이고 모르는 것은 경고로 돌려준다', () => {
    const { data, warnings } = applyTourDescriptions(tourData(), {
      overview: '  주문을 받는 가게 앱  ',
      stops: { 'core/order.ts': '주문을 만든다', 'nope.ts': '없는 파일' },
      sketch: { 'layer:server': '요청을 받는다', 'layer:nope': 'x' },
    });
    expect(data.overview).toBe('주문을 받는 가게 앱');
    expect(data.stops.find((s) => s.path === 'core/order.ts')!.description).toBe('주문을 만든다');
    expect(data.stops.map((s) => s.path)).toEqual(tourData().stops.map((s) => s.path));
    expect(data.sketch.nodes.find((n) => n.id === 'layer:server')!.description).toBe(
      '요청을 받는다',
    );
    expect(warnings.map((w) => w.code).filter((c) => !c.startsWith('COPY_'))).toEqual([
      'UNKNOWN_STOP',
      'UNKNOWN_SKETCH_NODE',
    ]);
  });

  it('세션 시나리오는 구조 그림 상자만 가리키는 단계를 남기고 기본 시나리오 뒤에 붙인다', () => {
    const { data, warnings } = applyTourDescriptions(tourData(), {
      scenarios: [
        {
          id: 'checkout',
          title: '결제',
          steps: [
            { from: 'you', to: 'layer:ui', label: '장바구니를 연다' },
            { from: 'layer:server', to: 'tool:stripe', label: '결제를 요청한다' },
            { from: 'layer:server', to: 'tool:nope', label: '없는 상자' },
          ],
        },
        { title: '빈 시나리오', steps: [{ from: 'x', to: 'y', label: 'z' }] },
      ],
    });
    expect(data.scenarios.map((s) => [s.id, s.source])).toEqual([
      ['structure', 'sketch'],
      ['checkout', 'session'],
    ]);
    expect(data.scenarios[1]!.steps).toHaveLength(2);
    expect(warnings.map((w) => w.code).filter((c) => !c.startsWith('COPY_'))).toEqual([
      'BAD_SCENARIO_STEP',
      'BAD_SCENARIO_STEP',
      'EMPTY_SCENARIO',
    ]);
  });

  it('세션 시나리오 id가 기본 시나리오와 겹치면 다른 id를 준다', () => {
    const { data } = applyTourDescriptions(tourData(), {
      scenarios: [
        { id: 'structure', title: '겹침', steps: [{ from: 'you', to: 'layer:ui', label: '연다' }] },
      ],
    });
    expect(new Set(data.scenarios.map((s) => s.id)).size).toBe(2);
  });
});

describe('바뀜 표시', () => {
  it('기준 커밋 뒤 바뀐 파일에만 표시를 붙인다', () => {
    const data = markChangedStops(tourData(), ['core/order.ts', 'README.md']);
    expect(data.stops.map((s) => [s.path, s.changed])).toEqual([
      ['api/server.ts', false],
      ['core/order.ts', true],
      ['core/price.ts', false],
    ]);
  });

  it('바뀐 파일 경로 앞의 ./는 doc-stale처럼 떼고 본다', () => {
    const data = markChangedStops(tourData(), ['./core/price.ts']);
    expect(data.stops.find((s) => s.path === 'core/price.ts')!.changed).toBe(true);
  });
});
