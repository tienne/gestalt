import { describe, it, expect } from 'vitest';
import { generateVisualizationHtml } from '#code-graph/graph-viz/html-generator.js';
import { NodeKind, EdgeKind } from '#code-graph/code-graph/types.js';
import type { CodeGraphNode, CodeGraphEdge } from '#code-graph/code-graph/types.js';

function makeNode(overrides: Partial<CodeGraphNode> = {}): CodeGraphNode {
  return {
    id: 'file:src/index.ts',
    kind: NodeKind.File,
    name: 'index.ts',
    filePath: 'src/index.ts',
    isTest: false,
    updatedAt: Date.now(),
    ...overrides,
  };
}

function makeEdge(
  sourceId: string,
  targetId: string,
  kind: CodeGraphEdge['kind'] = EdgeKind.IMPORTS_FROM,
): CodeGraphEdge {
  return { kind, sourceId, targetId, updatedAt: Date.now() };
}

describe('generateVisualizationHtml()', () => {
  it('유효한 HTML 문자열을 반환한다', () => {
    const html = generateVisualizationHtml([], []);
    expect(typeof html).toBe('string');
    expect(html.trimStart()).toMatch(/^<!doctype html>/i);
    expect(html).toContain('<html');
    expect(html).toContain('</html>');
  });

  it('D3.js v7 CDN 스크립트 태그를 포함한다', () => {
    const html = generateVisualizationHtml([], []);
    expect(html).toContain('https://d3js.org/d3.v7.min.js');
  });

  it('노드 데이터를 JSON으로 임베드한다', () => {
    const node = makeNode({ id: 'file:src/app.ts', name: 'app.ts', filePath: 'src/app.ts' });
    const html = generateVisualizationHtml([node], []);
    expect(html).toContain('file:src/app.ts');
    expect(html).toContain('app.ts');
  });

  it('엣지 데이터를 JSON으로 임베드한다', () => {
    const src = makeNode({ id: 'file:src/a.ts' });
    const tgt = makeNode({ id: 'file:src/b.ts' });
    const edge = makeEdge('file:src/a.ts', 'file:src/b.ts', EdgeKind.CALLS);
    const html = generateVisualizationHtml([src, tgt], [edge]);
    expect(html).toContain('file:src/a.ts');
    expect(html).toContain('file:src/b.ts');
    expect(html).toContain(EdgeKind.CALLS);
  });

  it('배경은 공용 테마의 역할 변수를 읽는다', () => {
    const html = generateVisualizationHtml([], []);
    expect(html).toContain('background: var(--bg);');
    expect(html).toContain('--gestalt-color-background');
  });

  it('/api/graph fetch 코드를 포함하지 않는다 (데이터가 임베드되므로)', () => {
    const html = generateVisualizationHtml([], []);
    // 데이터는 JSON.stringify로 직접 임베드 — fetch 호출 불필요
    expect(html).not.toContain("fetch('/api/graph')");
  });

  it('빈 노드/엣지 배열로도 에러 없이 완전한 HTML을 반환한다', () => {
    expect(() => generateVisualizationHtml([], [])).not.toThrow();
    const html = generateVisualizationHtml([], []);
    expect(html.trimStart()).toMatch(/^<!doctype html>/i);
  });

  it('노드 kind마다 다른 계열 역할을 쓴다', () => {
    const html = generateVisualizationHtml([], []);
    expect(html).toContain('.k-file     { --k: var(--gestalt-color-series-2); }');
    expect(html).toContain('.k-function { --k: var(--gestalt-color-series-3); }');
    expect(html).toContain('.k-class    { --k: var(--gestalt-color-series-5); }');
    expect(html).toContain('.k-type     { --k: var(--gestalt-color-series-4); }');
  });

  it('노드 이름에 HTML 특수문자가 있어도 에러 없이 생성된다', () => {
    const node = makeNode({
      id: 'file:src/evil.ts',
      name: '<script>alert(1)</script>',
      filePath: 'src/evil.ts',
    });
    // 에러 없이 HTML이 생성되어야 함
    expect(() => generateVisualizationHtml([node], [])).not.toThrow();
    const html = generateVisualizationHtml([node], []);
    // 노드 데이터가 임베드되어야 함
    expect(html).toContain('file:src/evil.ts');
  });

  it('모션 줄이기에서는 전환을 끄고 배치를 미리 계산해 바로 그린다', () => {
    const html = generateVisualizationHtml([makeNode()], []);
    expect(html).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{ transition: none !important; \}/,
    );
    expect(html).toContain("matchMedia('(prefers-reduced-motion: reduce)').matches");
    expect(html).toMatch(/if \(REDUCE\) \{\s*simulation\.stop\(\)\.tick\(300\);\s*draw\(\);/);
    expect(html).not.toMatch(/\.duration\(\d+\)/);
  });

  it('doc에 </script>가 있어도 인라인 스크립트가 끊기지 않고 값은 그대로 읽힌다', () => {
    const doc = '파일 설명 </script><script>alert(1)</script>\u2028끝';
    const node = makeNode({ doc });
    const html = generateVisualizationHtml([node], []);

    // 데이터 뒤 첫 </script>까지 가야 엣지와 상수 선언이 나온다. doc에서 끊겼으면 그 앞에서 닫힌다
    const body = html.slice(html.indexOf('const RAW_NODES'));
    expect(body.slice(0, body.indexOf('</script>'))).toContain('const EDGE_KIND_CALL');

    const literal = /const RAW_NODES = (.*);\n/.exec(html)![1]!;
    expect(literal).not.toContain('\u2028');
    const parsed = JSON.parse(literal) as CodeGraphNode[];
    expect(parsed[0]!.doc).toBe(doc);
  });
});
