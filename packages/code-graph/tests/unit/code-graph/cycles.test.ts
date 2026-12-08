import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CodeGraphEngine } from '#code-graph/code-graph/engine.js';
import { CodeGraphStore } from '#code-graph/code-graph/storage.js';
import { compareImportCycles, findImportCycles } from '#code-graph/code-graph/cycles.js';
import { EdgeKind, type CodeGraphEdge } from '#code-graph/code-graph/types.js';

const roots: string[] = [];

function makeRepo(files: Record<string, string>): string {
  const root = resolve(process.cwd(), '.gestalt-test', `cycles-${randomUUID()}`);
  roots.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return root;
}

function buildEdges(root: string): CodeGraphEdge[] {
  new CodeGraphEngine().build(root, { mode: 'full' });
  const store = new CodeGraphStore(join(root, '.gestalt', 'code-graph.db'));
  try {
    return store.getAllEdges();
  } finally {
    store.close();
  }
}

function edge(from: string, to: string, typeOnly?: boolean): CodeGraphEdge {
  return {
    kind: EdgeKind.IMPORTS_FROM,
    sourceId: `file:${from}`,
    targetId: `file:${to}`,
    updatedAt: 0,
    ...(typeOnly ? { typeOnly: true } : {}),
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('순환 import 판정 (빌드한 그래프)', () => {
  it('import type으로만 닫히는 고리는 0건이다', () => {
    const root = makeRepo({
      'src/a.ts': "import type { B } from './b.js';\nexport interface A { b?: B }\n",
      'src/b.ts': "import { type A } from './a.js';\nexport interface B { a?: A }\n",
    });
    const report = compareImportCycles(buildEdges(root));

    expect(report.cycles).toHaveLength(0);
    expect(report.cyclesIncludingTypeOnly).toHaveLength(1);
  });

  it('값 import로 닫히는 고리는 1건이다', () => {
    const root = makeRepo({
      'src/a.ts': "import { b } from './b.js';\nexport const a = () => b;\n",
      'src/b.ts': "import { a } from './a.js';\nexport const b = () => a;\n",
    });
    const report = compareImportCycles(buildEdges(root));

    expect(report.cycles).toEqual([{ files: [join(root, 'src/a.ts'), join(root, 'src/b.ts')] }]);
    expect(report.cyclesIncludingTypeOnly).toHaveLength(1);
  });

  it('한쪽만 import type이면 값 엣지만으로는 고리가 안 닫혀 0건이다', () => {
    const root = makeRepo({
      'src/a.ts': "import { b } from './b.js';\nexport const a = () => b;\nexport type T = 1;\n",
      'src/b.ts': "import type { T } from './a.js';\nexport const b = (t: T) => t;\n",
    });
    const report = compareImportCycles(buildEdges(root));

    expect(report.cycles).toHaveLength(0);
    expect(report.cyclesIncludingTypeOnly).toHaveLength(1);
  });
});

describe('findImportCycles', () => {
  it('타입 전용을 뺀 건수가 포함한 건수보다 작다', () => {
    const edges = [
      edge('/r/a.ts', '/r/b.ts'),
      edge('/r/b.ts', '/r/a.ts'),
      edge('/r/c.ts', '/r/d.ts'),
      edge('/r/d.ts', '/r/c.ts', true),
      edge('/r/e.ts', '/r/f.ts', true),
      edge('/r/f.ts', '/r/e.ts', true),
    ];
    const valueOnly = findImportCycles(edges);
    const withTypes = findImportCycles(edges, { includeTypeOnly: true });

    expect(valueOnly).toHaveLength(1);
    expect(withTypes).toHaveLength(3);
    expect(valueOnly.length).toBeLessThan(withTypes.length);
  });

  it('셋 이상이 도는 고리를 한 묶음으로 세고 고리 밖 파일은 넣지 않는다', () => {
    const edges = [
      edge('/r/a.ts', '/r/b.ts'),
      edge('/r/b.ts', '/r/c.ts'),
      edge('/r/c.ts', '/r/a.ts'),
      edge('/r/x.ts', '/r/a.ts'),
    ];

    expect(findImportCycles(edges)).toEqual([{ files: ['/r/a.ts', '/r/b.ts', '/r/c.ts'] }]);
  });

  it('입력 순서가 달라도 결과 순서가 같다', () => {
    const edges = [
      edge('/r/m.ts', '/r/n.ts'),
      edge('/r/n.ts', '/r/m.ts'),
      edge('/r/b.ts', '/r/a.ts'),
      edge('/r/a.ts', '/r/b.ts'),
    ];
    const forward = findImportCycles(edges);
    const backward = findImportCycles([...edges].reverse());

    expect(forward).toEqual(backward);
    expect(forward.map((c) => c.files[0])).toEqual(['/r/a.ts', '/r/m.ts']);
  });

  it('자기 자신을 import하는 파일은 고리 하나로 센다', () => {
    expect(findImportCycles([edge('/r/a.ts', '/r/a.ts')])).toEqual([{ files: ['/r/a.ts'] }]);
  });

  it('고리 안 파일이 자기 자신도 import하면 큰 고리 하나로만 센다', () => {
    const cycles = findImportCycles([
      edge('/r/a.ts', '/r/b.ts'),
      edge('/r/b.ts', '/r/a.ts'),
      edge('/r/a.ts', '/r/a.ts'),
    ]);

    expect(cycles).toEqual([{ files: ['/r/a.ts', '/r/b.ts'] }]);
  });

  it('IMPORTS_FROM이 아니거나 파일 노드가 아닌 엣지는 보지 않는다', () => {
    const edges: CodeGraphEdge[] = [
      { kind: EdgeKind.CALLS, sourceId: 'file:/r/a.ts', targetId: 'file:/r/b.ts', updatedAt: 0 },
      edge('/r/b.ts', '/r/a.ts'),
      {
        kind: EdgeKind.IMPORTS_FROM,
        sourceId: 'function:/r/b.ts:f',
        targetId: 'file:/r/b.ts',
        updatedAt: 0,
      },
    ];

    expect(findImportCycles(edges)).toEqual([]);
  });

  it('긴 사슬에서도 호출 스택이 넘치지 않는다', () => {
    const n = 20_000;
    const edges = Array.from({ length: n }, (_, i) => edge(`/r/${i}.ts`, `/r/${(i + 1) % n}.ts`));

    const cycles = findImportCycles(edges);

    expect(cycles).toHaveLength(1);
    expect(cycles[0]!.files).toHaveLength(n);
  });
});
