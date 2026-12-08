import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CodeGraphEngine } from '#code-graph/code-graph/engine.js';
import {
  HUB_LIMIT,
  HUB_MIN_FAN_IN,
  computeHotSpots,
  readHotSpots,
} from '#code-graph/code-graph/hot-spots.js';
import {
  EdgeKind,
  NodeKind,
  type CodeGraphEdge,
  type CodeGraphNode,
} from '#code-graph/code-graph/types.js';

const ROOT = '/repo';

function fileNode(rel: string, isTest = false): CodeGraphNode {
  const filePath = `${ROOT}/${rel}`;
  return { id: `file:${filePath}`, kind: NodeKind.File, name: rel, filePath, isTest, updatedAt: 0 };
}

function imports(from: string, to: string, typeOnly = false): CodeGraphEdge {
  return {
    kind: EdgeKind.IMPORTS_FROM,
    sourceId: `file:${ROOT}/${from}`,
    targetId: `file:${ROOT}/${to}`,
    updatedAt: 0,
    ...(typeOnly ? { typeOnly: true } : {}),
  };
}

/** hub.ts를 users/0..fanIn-1이 import하는 그래프. extra만큼 아무 데도 안 이어진 파일을 더한다 */
function hubGraph(fanIn: number, extra = 0): { nodes: CodeGraphNode[]; edges: CodeGraphEdge[] } {
  const nodes = [fileNode('src/hub.ts')];
  const edges: CodeGraphEdge[] = [];
  for (let i = 0; i < fanIn; i++) {
    nodes.push(fileNode(`src/users/u${i}.ts`));
    edges.push(imports(`src/users/u${i}.ts`, 'src/hub.ts'));
  }
  for (let i = 0; i < extra; i++) nodes.push(fileNode(`src/extra/e${i}.ts`));
  return { nodes, edges };
}

const noLines = (): number | undefined => undefined;

describe('허브', () => {
  it(`fan-in ${HUB_MIN_FAN_IN} 이상이면 허브이고 그 아래는 아니다`, () => {
    const at = hubGraph(HUB_MIN_FAN_IN);
    const below = hubGraph(HUB_MIN_FAN_IN - 1);

    expect(computeHotSpots(at.nodes, at.edges, { lineCount: noLines }).hubs).toHaveLength(1);
    expect(computeHotSpots(below.nodes, below.edges, { lineCount: noLines }).hubs).toHaveLength(0);
  });

  it('파일 수만 늘려도 허브 목록이 그대로다', () => {
    const small = hubGraph(6);
    const large = hubGraph(6, 5_000);

    const smallHubs = computeHotSpots(small.nodes, small.edges, { lineCount: noLines }).hubs;
    const largeHubs = computeHotSpots(large.nodes, large.edges, { lineCount: noLines }).hubs;

    expect(largeHubs).not.toHaveLength(0);
    expect(largeHubs).toEqual(smallHubs);
  });

  it(`상위 ${HUB_LIMIT}개까지만 고르고 fan-in이 같으면 경로순이다`, () => {
    const nodes: CodeGraphNode[] = [];
    const edges: CodeGraphEdge[] = [];
    for (let h = 0; h < HUB_LIMIT + 3; h++) {
      nodes.push(fileNode(`src/h${String(h).padStart(2, '0')}.ts`));
      for (let u = 0; u < HUB_MIN_FAN_IN; u++) {
        const user = `src/u${h}-${u}.ts`;
        nodes.push(fileNode(user));
        edges.push(imports(user, `src/h${String(h).padStart(2, '0')}.ts`));
      }
    }

    const hubs = computeHotSpots(nodes, edges, { lineCount: noLines }).hubs;

    expect(hubs).toHaveLength(HUB_LIMIT);
    expect(hubs[0]!.filePath).toBe(`${ROOT}/src/h00.ts`);
    expect(hubs[HUB_LIMIT - 1]!.filePath).toBe(`${ROOT}/src/h09.ts`);
  });

  it('테스트 파일이 import한 것은 fan-in에 안 센다', () => {
    const g = hubGraph(HUB_MIN_FAN_IN - 1);
    g.nodes.push(fileNode('tests/hub.test.ts', true));
    g.edges.push(imports('tests/hub.test.ts', 'src/hub.ts'));

    expect(computeHotSpots(g.nodes, g.edges, { lineCount: noLines }).hubs).toHaveLength(0);
  });
});

describe('큰 파일', () => {
  it('줄 수 하한 이상인 코드 파일만 긴 순으로 고르고 테스트 파일은 뺀다', () => {
    const nodes = [
      fileNode('src/a.ts'),
      fileNode('src/b.ts'),
      fileNode('src/c.ts'),
      fileNode('tests/big.test.ts', true),
    ];
    const lines: Record<string, number> = {
      [`${ROOT}/src/a.ts`]: 900,
      [`${ROOT}/src/b.ts`]: 1_200,
      [`${ROOT}/src/c.ts`]: 799,
      [`${ROOT}/tests/big.test.ts`]: 5_000,
    };

    const report = computeHotSpots(nodes, [], {
      repoRoot: ROOT,
      lineCount: (f) => lines[f],
    });

    expect(report.largeFiles.map((h) => [h.filePath, h.value])).toEqual([
      [`${ROOT}/src/b.ts`, 1_200],
      [`${ROOT}/src/a.ts`, 900],
    ]);
    expect(report.largeFiles[0]!.sentence).toBe('src/b.ts: 한 파일이 1200줄이다.');
  });
});

describe('순환 import', () => {
  it('값 import 고리만 hot spot으로 내고 import type까지 센 값을 함께 싣는다', () => {
    const nodes = ['a', 'b', 'c', 'd'].map((n) => fileNode(`src/${n}.ts`));
    const edges = [
      imports('src/a.ts', 'src/b.ts'),
      imports('src/b.ts', 'src/a.ts'),
      imports('src/c.ts', 'src/d.ts', true),
      imports('src/d.ts', 'src/c.ts'),
    ];

    const report = computeHotSpots(nodes, edges, { repoRoot: ROOT, lineCount: noLines });

    expect(report.counts.cycles).toBe(1);
    expect(report.counts.cyclesIncludingTypeOnly).toBe(2);
    expect(report.cycles[0]!.sentence).toBe(
      'src/a.ts, src/b.ts: 파일 2개가 값 import로 서로 이어져 고리를 이룬다.',
    );
    expect(report.sentences[2]).toBe(
      '순환 import 1개: 값 import로 닫히는 고리만 셌다. import type까지 넣으면 2개다.',
    );
  });
});

describe('테스트 없음', () => {
  it('테스트가 직접 import하지 않는 파일을 fan-in 많은 순으로 고른다', () => {
    const nodes = [
      fileNode('src/a.ts'),
      fileNode('src/b.ts'),
      fileNode('src/c.ts'),
      fileNode('src/main.ts'),
      fileNode('tests/a.test.ts', true),
    ];
    const edges = [
      imports('src/main.ts', 'src/a.ts'),
      imports('src/main.ts', 'src/b.ts'),
      imports('src/a.ts', 'src/b.ts'),
      imports('tests/a.test.ts', 'src/a.ts'),
    ];

    const report = computeHotSpots(nodes, edges, { repoRoot: ROOT, lineCount: noLines });

    expect(report.untested.map((h) => h.filePath)).toEqual([`${ROOT}/src/b.ts`]);
    expect(report.counts.untestedFiles).toBe(3);
    expect(report.sentences[3]).toBe(
      '테스트 없음: 코드 파일 4개 중 3개는 그 파일을 직접 import하는 테스트 파일이 없다.',
    );
  });

  it('테스트 파일이 하나도 없으면 목록 대신 그 사실을 말한다', () => {
    const g = hubGraph(3);

    const report = computeHotSpots(g.nodes, g.edges, { lineCount: noLines });

    expect(report.untested).toEqual([]);
    expect(report.sentences[3]).toBe('테스트 없음: 그래프에 테스트 파일이 하나도 없다.');
  });
});

describe('결정성', () => {
  it('같은 그래프를 두 번 돌리면 문장이 글자 하나까지 같고 입력 순서와도 무관하다', () => {
    const g = hubGraph(7, 30);
    g.nodes.push(fileNode('src/x.ts'), fileNode('src/y.ts'), fileNode('tests/t.test.ts', true));
    g.edges.push(
      imports('src/x.ts', 'src/y.ts'),
      imports('src/y.ts', 'src/x.ts'),
      imports('tests/t.test.ts', 'src/x.ts'),
    );
    const lineCount = (f: string): number => (f.endsWith('hub.ts') ? 1_000 : 10);

    const first = computeHotSpots(g.nodes, g.edges, { repoRoot: ROOT, lineCount });
    const second = computeHotSpots(g.nodes, g.edges, { repoRoot: ROOT, lineCount });
    const reversed = computeHotSpots([...g.nodes].reverse(), [...g.edges].reverse(), {
      repoRoot: ROOT,
      lineCount,
    });

    expect(second).toEqual(first);
    expect(reversed).toEqual(first);
    expect(first.sentences).toHaveLength(4);
    expect(first.hubs[0]!.sentence).toBe(
      'src/hub.ts: 테스트가 아닌 파일 7개가 이 파일을 import한다.',
    );
  });
});

describe('readHotSpots', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('DB가 없으면 undefined다', () => {
    expect(readHotSpots(resolve(process.cwd(), '.gestalt-test', `none-${randomUUID()}`))).toBe(
      undefined,
    );
  });

  it('빌드한 그래프에서 허브와 줄 수를 읽어 상대 경로로 적는다', () => {
    const root = resolve(process.cwd(), '.gestalt-test', `hot-spots-${randomUUID()}`);
    roots.push(root);
    const write = (rel: string, content: string): void => {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), content);
    };
    write('src/hub.ts', `${'export const x = 1;\n'.repeat(850)}`);
    for (let i = 0; i < HUB_MIN_FAN_IN; i++) {
      write(`src/u${i}.ts`, `import { x } from './hub.js';\nexport const y${i} = x;\n`);
    }
    new CodeGraphEngine().build(root, { mode: 'full' });

    const report = readHotSpots(root)!;

    expect(report.hubs.map((h) => h.filePath)).toEqual([join(root, 'src/hub.ts')]);
    expect(report.largeFiles.map((h) => h.value)).toEqual([850]);
    expect(report.hubs[0]!.sentence.startsWith('src/hub.ts: ')).toBe(true);
  });
});
