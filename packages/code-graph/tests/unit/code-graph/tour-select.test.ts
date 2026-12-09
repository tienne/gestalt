import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CodeGraphEngine } from '#code-graph/code-graph/engine.js';
import { computeHotSpots, type HotSpotReport } from '#code-graph/code-graph/hot-spots.js';
import {
  TOUR_ENTRY_LIMIT,
  TOUR_MAX_FILES,
  TOUR_MIN_FILES,
  selectTourFiles,
  type TourFileRole,
} from '#code-graph/code-graph/tour-select.js';
import {
  EdgeKind,
  NodeKind,
  type CodeGraphEdge,
  type CodeGraphNode,
} from '#code-graph/code-graph/types.js';

const ROOT = '/repo';
const abs = (rel: string): string => `${ROOT}/${rel}`;

function fileNode(rel: string, isTest = false): CodeGraphNode {
  const filePath = abs(rel);
  return { id: `file:${filePath}`, kind: NodeKind.File, name: rel, filePath, isTest, updatedAt: 0 };
}

function imports(from: string, to: string): CodeGraphEdge {
  return {
    kind: EdgeKind.IMPORTS_FROM,
    sourceId: `file:${abs(from)}`,
    targetId: `file:${abs(to)}`,
    updatedAt: 0,
  };
}

interface Graph {
  nodes: CodeGraphNode[];
  edges: CodeGraphEdge[];
  lines: Map<string, number>;
}

/**
 * 진입점 src/index.ts가 기능 폴더 넷을 부르고 기능 파일들이 허브 둘을 쓰는 앱 그래프.
 * 순환 하나, 큰 파일 하나, 테스트 하나가 있고 진입점에서 안 닿는 허브도 하나 있다
 */
function appGraph(): Graph {
  const nodes: CodeGraphNode[] = [];
  const edges: CodeGraphEdge[] = [];
  const add = (rel: string, isTest = false): void => void nodes.push(fileNode(rel, isTest));
  add('src/index.ts');
  add('src/core/store.ts');
  add('src/core/format.ts');
  add('src/cycle/a.ts');
  add('src/cycle/b.ts');
  add('src/big/report.ts');
  add('tools/orphan-hub.ts');
  add('tests/store.test.ts', true);
  for (let i = 0; i < 6; i++) {
    add(`src/features/f${i}.ts`);
    edges.push(imports('src/index.ts', `src/features/f${i}.ts`));
    edges.push(imports(`src/features/f${i}.ts`, 'src/core/store.ts'));
    if (i < 5) edges.push(imports(`src/features/f${i}.ts`, 'src/core/format.ts'));
  }
  edges.push(imports('src/index.ts', 'src/cycle/a.ts'));
  edges.push(imports('src/cycle/a.ts', 'src/cycle/b.ts'));
  edges.push(imports('src/cycle/b.ts', 'src/cycle/a.ts'));
  edges.push(imports('src/features/f0.ts', 'src/big/report.ts'));
  edges.push(imports('tests/store.test.ts', 'src/core/store.ts'));
  // 진입점에서 안 닿는 스크립트 다섯이 부르는 허브
  for (let i = 0; i < 5; i++) {
    add(`tools/s${i}.ts`);
    edges.push(imports(`tools/s${i}.ts`, 'tools/orphan-hub.ts'));
  }
  const lines = new Map([[abs('src/big/report.ts'), 1200]]);
  return { nodes, edges, lines };
}

function hotSpotsOf(g: Graph): HotSpotReport {
  return computeHotSpots(g.nodes, g.edges, {
    repoRoot: ROOT,
    lineCount: (f) => g.lines.get(f) ?? 10,
  });
}

function select(g: Graph, entryFiles?: string[]): ReturnType<typeof selectTourFiles> {
  return selectTourFiles(g.nodes, g.edges, hotSpotsOf(g), {
    repoRoot: ROOT,
    ...(entryFiles ? { entryFiles } : {}),
  });
}

const rel = (f: string): string => f.slice(ROOT.length + 1);

describe('투어 파일 고르기', () => {
  it(`${TOUR_MIN_FILES}개 이상 ${TOUR_MAX_FILES}개 이하를 고른다`, () => {
    const s = select(appGraph());
    expect(s.files.length).toBeGreaterThanOrEqual(TOUR_MIN_FILES);
    expect(s.files.length).toBeLessThanOrEqual(TOUR_MAX_FILES);
    expect(new Set(s.files.map((f) => f.filePath)).size).toBe(s.files.length);
  });

  it('같은 그래프면 고른 파일과 순서가 매번 같고 노드와 엣지 순서를 섞어도 같다', () => {
    const g = appGraph();
    const first = select(g);
    expect(select(g)).toEqual(first);
    const shuffled: Graph = {
      nodes: [...g.nodes].reverse(),
      edges: [...g.edges].reverse(),
      lines: g.lines,
    };
    expect(select(shuffled)).toEqual(first);
  });

  it('진입점, 허브, 위험한 곳 순서로 늘어놓는다', () => {
    const s = select(appGraph());
    const order: Record<TourFileRole, number> = { entry: 0, hub: 1, step: 2, risk: 3 };
    const ranks = s.files.map((f) => order[f.role]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(s.files[0]).toMatchObject({ filePath: abs('src/index.ts'), role: 'entry', hops: 0 });
    expect(s.entrySource).toBe('name');
  });

  it('허브와 위험한 곳 판정은 hot spot 결과와 같다', () => {
    const g = appGraph();
    const spots = hotSpotsOf(g);
    const s = select(g);
    const hubSet = new Set(spots.hubs.map((h) => h.filePath));
    const riskSet = new Set(
      [...spots.largeFiles, ...spots.cycles, ...spots.untested].flatMap((h) => h.files),
    );
    for (const f of s.files) {
      if (f.role === 'hub') expect(hubSet.has(f.filePath)).toBe(true);
      if (f.role === 'risk') expect(riskSet.has(f.filePath)).toBe(true);
      const kinds = [
        ...(hubSet.has(f.filePath) ? ['hub'] : []),
        ...(spots.largeFiles.some((h) => h.files.includes(f.filePath)) ? ['large'] : []),
        ...(spots.cycles.some((h) => h.files.includes(f.filePath)) ? ['cycle'] : []),
        ...(spots.untested.some((h) => h.files.includes(f.filePath)) ? ['untested'] : []),
      ];
      expect(f.hotSpotKinds).toEqual(kinds);
    }
    expect(s.files.filter((f) => f.role === 'hub').map((f) => rel(f.filePath))).toEqual([
      'src/core/store.ts',
      'src/core/format.ts',
      'tools/orphan-hub.ts',
    ]);
    expect(s.files.filter((f) => f.role === 'risk').map((f) => rel(f.filePath))).toContain(
      'src/big/report.ts',
    );
  });

  it('진입점에서 닿는 허브를 닿지 않는 허브보다 먼저 싣는다', () => {
    const s = select(appGraph());
    const hubs = s.files.filter((f) => f.role === 'hub');
    expect(hubs.at(-1)?.filePath).toBe(abs('tools/orphan-hub.ts'));
    expect(hubs.at(-1)?.hops).toBeUndefined();
    expect(hubs[0]?.hops).toBe(2);
  });

  it('부르는 쪽이 준 진입점을 이름 규칙보다 먼저 쓰고 그래프에 없는 경로는 버린다', () => {
    const s = select(appGraph(), [abs('tools/s0.ts'), abs('nope.ts')]);
    expect(s.entrySource).toBe('given');
    expect(s.entries).toEqual([abs('tools/s0.ts')]);
  });

  it('이름 규칙에 안 걸리면 import하는 파일이 없는 파일 중 많이 닿는 것을 진입점으로 본다', () => {
    const g = appGraph();
    const renamed: Graph = {
      nodes: g.nodes.map((n) =>
        n.filePath === abs('src/index.ts') ? { ...n, filePath: abs('src/boot.ts') } : n,
      ),
      edges: g.edges.map((e) =>
        e.sourceId === `file:${abs('src/index.ts')}`
          ? { ...e, sourceId: `file:${abs('src/boot.ts')}` }
          : e,
      ),
      lines: g.lines,
    };
    const s = select(renamed);
    expect(s.entrySource).toBe('no-importer');
    expect(s.entries[0]).toBe(abs('src/boot.ts'));
    expect(s.entries.length).toBeLessThanOrEqual(TOUR_ENTRY_LIMIT);
  });

  it('허브와 위험한 곳이 모자라면 진입점에서 닿는 파일로 하한을 채운다', () => {
    const nodes = ['src/index.ts', ...Array.from({ length: 9 }, (_, i) => `src/m${i}.ts`)].map(
      (f) => fileNode(f),
    );
    const edges = Array.from({ length: 9 }, (_, i) => imports('src/index.ts', `src/m${i}.ts`));
    const spots = computeHotSpots(nodes, edges, { lineCount: () => 1 });
    const s = selectTourFiles(nodes, edges, spots, { repoRoot: ROOT });
    expect(s.files).toHaveLength(TOUR_MIN_FILES);
    expect(s.files.slice(1).every((f) => f.role === 'step' && f.hops === 1)).toBe(true);
  });

  it(`코드 파일이 ${TOUR_MIN_FILES}개보다 적으면 있는 만큼만 싣는다`, () => {
    const nodes = ['src/index.ts', 'src/a.ts', 'src/b.ts'].map((f) => fileNode(f));
    const edges = [imports('src/index.ts', 'src/a.ts')];
    const s = selectTourFiles(nodes, edges, computeHotSpots(nodes, edges, { lineCount: () => 1 }), {
      repoRoot: ROOT,
    });
    expect(s.files.map((f) => rel(f.filePath))).toEqual(['src/index.ts', 'src/a.ts', 'src/b.ts']);
  });
});

describe('CodeGraphEngine.tourFiles', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('빌드한 그래프에서 고른 파일과 hot spot을 같은 노드와 엣지로 낸다', () => {
    const root = resolve(process.cwd(), '.gestalt-test', `tour-select-${randomUUID()}`);
    roots.push(root);
    const write = (relPath: string, content: string): void => {
      mkdirSync(dirname(join(root, relPath)), { recursive: true });
      writeFileSync(join(root, relPath), content);
    };
    write('src/index.ts', Array.from({ length: 6 }, (_, i) => `import './f${i}.js';\n`).join(''));
    for (let i = 0; i < 6; i++) {
      write(`src/f${i}.ts`, `import { x } from './hub.js';\nexport const y${i} = x;\n`);
    }
    write('src/hub.ts', 'export const x = 1;\n');
    const engine = new CodeGraphEngine();
    engine.build(root, { mode: 'full' });

    const { selection, hotSpots } = engine.tourFiles(root);

    expect(hotSpots).toEqual(engine.hotSpots(root));
    expect(selection.files[0]).toMatchObject({
      filePath: join(root, 'src/index.ts'),
      role: 'entry',
    });
    expect(selection.files[1]).toMatchObject({ filePath: join(root, 'src/hub.ts'), role: 'hub' });
    expect(selection.files).toHaveLength(TOUR_MIN_FILES);
    expect(selection.codeFiles).toHaveLength(8);
    expect(selection.codeFiles.find((f) => f.filePath === join(root, 'src/hub.ts'))).toEqual({
      filePath: join(root, 'src/hub.ts'),
      fanIn: 6,
    });
    expect(engine.tourFiles(root)).toEqual({ selection, hotSpots });
  });
});
