import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computeBlastRadius, summarizeBlastRing } from '#code-graph/code-graph/blast-radius.js';
import { CodeGraphStore } from '#code-graph/code-graph/storage.js';
import {
  EdgeKind,
  NodeKind,
  type BlastRadiusResult,
  type CodeGraphNode,
} from '#code-graph/code-graph/types.js';
import { RING_DOT_LIMITS, renderBlastRingSvg } from '#code-graph/graph-viz/blast-ring.js';

const ROOT = '/repo';

function fileNode(rel: string): CodeGraphNode {
  const filePath = `${ROOT}/${rel}`;
  return {
    id: `file:${filePath}`,
    kind: NodeKind.File,
    name: rel,
    filePath,
    isTest: false,
    updatedAt: 0,
  };
}

let store: CodeGraphStore;
let dbPath: string;

function link(from: string, to: string): void {
  store.upsertEdge({
    kind: EdgeKind.IMPORTS_FROM,
    sourceId: `file:${ROOT}/${from}`,
    targetId: `file:${ROOT}/${to}`,
    updatedAt: 0,
  });
}

beforeEach(() => {
  dbPath = `.gestalt-test/blast-ring-${randomUUID()}.db`;
  store = new CodeGraphStore(dbPath);
});

afterEach(() => {
  store.close();
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(`${dbPath}${suffix}`)) rmSync(`${dbPath}${suffix}`);
  }
});

/**
 * core.ts ← a.ts, b.ts ← c.ts ← far.ts, 그리고 아무 데도 안 이어진 lone.ts.
 * core.ts를 바꾸면 a, b가 직접 사용처, c가 두 단계 건너 파일, far가 세 단계 이상 건너 파일이다
 */
function seedGraph(): void {
  for (const rel of [
    'src/core.ts',
    'src/a.ts',
    'src/b.ts',
    'src/c.ts',
    'src/far.ts',
    'src/lone.ts',
  ]) {
    store.upsertNode(fileNode(rel));
  }
  link('src/a.ts', 'src/core.ts');
  link('src/b.ts', 'src/core.ts');
  link('src/c.ts', 'src/a.ts');
  link('src/c.ts', 'src/b.ts');
  link('src/far.ts', 'src/c.ts');
}

function hopFiles(result: BlastRadiusResult, hop: number): string[] {
  const files = new Set(
    result.impactedNodes.filter((n) => n.hopDistance === hop).map((n) => n.filePath),
  );
  return [...files].sort();
}

describe('summarizeBlastRing', () => {
  it('네 값이 blast-radius 결과와 같다', () => {
    seedGraph();
    const result = computeBlastRadius(store, [`${ROOT}/src/core.ts`], 2);
    const total = store.countFiles();

    const ring = summarizeBlastRing(result, total);

    expect(total).toBe(store.getStats(dbPath).totalFiles);
    expect(ring.impactedCount).toBe(result.impactedFiles.length);
    expect(ring.totalCount).toBe(6);
    expect(ring.ratio).toBe(result.impactedFiles.length / 6);
    expect(ring.directFiles).toEqual(hopFiles(result, 1));
    expect(ring.twoHopFiles).toEqual(hopFiles(result, 2));
    expect(ring.directFiles).toEqual([`${ROOT}/src/a.ts`, `${ROOT}/src/b.ts`]);
    expect(ring.twoHopFiles).toEqual([`${ROOT}/src/c.ts`]);
    expect(ring.changedCount + ring.directFiles.length + ring.twoHopFiles.length).toBe(
      ring.impactedCount,
    );
    expect(ring.depthExhausted).toBe(result.depthExhausted);
    expect(ring.depthExhausted).toBe(true);
  });

  it('같은 바뀐 파일을 두 번 줘도 바뀐 파일과 링 세 개의 파일 수를 더하면 영향 파일 수와 같다', () => {
    seedGraph();
    const core = `${ROOT}/src/core.ts`;
    const result = computeBlastRadius(store, [core, core], 2);

    const ring = summarizeBlastRing(result, 6);

    expect(ring.changedCount).toBe(1);
    expect(
      ring.changedCount +
        ring.directFiles.length +
        ring.twoHopFiles.length +
        ring.fartherFiles.length,
    ).toBe(ring.impactedCount);
  });

  it('maxDepth를 늘리면 세 단계 이상 건너 파일을 따로 센다', () => {
    seedGraph();
    const result = computeBlastRadius(store, [`${ROOT}/src/core.ts`], 4);

    const ring = summarizeBlastRing(result, 6);

    expect(ring.fartherFiles).toEqual([`${ROOT}/src/far.ts`]);
    expect(ring.depthExhausted).toBe(false);
    expect(
      ring.changedCount +
        ring.directFiles.length +
        ring.twoHopFiles.length +
        ring.fartherFiles.length,
    ).toBe(ring.impactedCount);
  });

  it('전체 파일이 0이면 비율은 0이다', () => {
    const result = computeBlastRadius(store, [`${ROOT}/src/none.ts`], 2);

    expect(summarizeBlastRing(result, 0).ratio).toBe(0);
  });
});

describe('renderBlastRingSvg', () => {
  it('네 값을 글자와 data 속성으로 싣는다', () => {
    seedGraph();
    const result = computeBlastRadius(store, [`${ROOT}/src/core.ts`], 2);
    const ring = summarizeBlastRing(result, 6);

    const svg = renderBlastRingSvg(ring, { repoRoot: ROOT });

    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain(`data-impacted="${result.impactedFiles.length}"`);
    expect(svg).toContain(`data-ratio="${result.impactedFiles.length / 6}"`);
    expect(svg).toContain('data-direct="2"');
    expect(svg).toContain('data-two-hop="1"');
    expect(svg).toContain(`영향 파일 4개 이상 (전체 6개의 66.7%)`);
    expect(svg).toContain('직접 사용처 2개 이상');
    expect(svg).toContain('두 단계 건너 1개 이상');
    expect(svg).toContain('data-file="src/a.ts"');
    expect(svg.match(/class="blast-ring-dot"/g)).toHaveLength(3);
  });

  it('색은 디자인 토큰 변수로만 쓴다', () => {
    seedGraph();
    const ring = summarizeBlastRing(computeBlastRadius(store, [`${ROOT}/src/core.ts`], 2), 6);

    const svg = renderBlastRingSvg(ring);
    const paints = [...svg.matchAll(/(?:fill|stroke)="([^"]+)"/g)].map((m) => m[1]!);

    expect(paints.length).toBeGreaterThan(0);
    for (const paint of paints) {
      expect(paint === 'none' || /^var\(--gestalt-color-[a-z0-9-]+, [^)]+\)$/.test(paint)).toBe(
        true,
      );
    }
  });

  it('점은 링마다 상한까지만 찍고 숫자는 전부를 말한다', () => {
    const direct = Array.from({ length: 100 }, (_, i) => `${ROOT}/src/u${i}.ts`);
    const svg = renderBlastRingSvg({
      changedCount: 1,
      impactedCount: 101,
      totalCount: 200,
      ratio: 101 / 200,
      directFiles: direct,
      twoHopFiles: [],
      fartherFiles: [],
      depthExhausted: false,
    });

    expect(svg.match(/class="blast-ring-dot"/g)).toHaveLength(RING_DOT_LIMITS[0]);
    expect(svg).toContain('직접 사용처 100개<');
    expect(svg).toContain('영향 파일 101개 (전체 200개의 50.5%)');
  });

  it('화면 낭독기가 제목과 함께 라벨 숫자를 설명으로 읽는다', () => {
    const summary = {
      changedCount: 1,
      impactedCount: 5,
      totalCount: 10,
      ratio: 0.5,
      directFiles: ['/repo/src/a.ts', '/repo/src/b.ts'],
      twoHopFiles: ['/repo/src/c.ts'],
      fartherFiles: [],
      depthExhausted: true,
    };
    const svg = renderBlastRingSvg(summary, { title: 'src/x.ts를 고치면 닿는 파일' });

    const labelled = svg.match(/^<svg[^>]* aria-labelledby="([^"]+)"/)?.[1];
    const described = svg.match(/^<svg[^>]* aria-describedby="([^"]+)"/)?.[1];
    expect(labelled).toBeDefined();
    expect(described).toBeDefined();
    expect(svg).toContain(`<title id="${labelled!}">src/x.ts를 고치면 닿는 파일</title>`);
    const desc = svg.match(new RegExp(`<desc id="${described!}">([^<]*)</desc>`))?.[1];
    expect(desc).toBe(
      '영향 파일 5개 이상 (전체 10개의 50.0%). 직접 사용처 2개 이상. 두 단계 건너 1개 이상. 탐색 깊이에서 끊겨 실제보다 적게 셌다',
    );

    // 한 화면에 여럿 들어가도 id가 겹치지 않는다
    const other = renderBlastRingSvg(summary, { title: 'src/y.ts를 고치면 닿는 파일' });
    expect(other).not.toContain(`id="${labelled!}"`);
    expect(renderBlastRingSvg(summary, { idPrefix: 'stop-3' })).toContain(
      'aria-labelledby="stop-3-title" aria-describedby="stop-3-desc"',
    );
  });

  it('같은 요약이면 같은 문자열을 낸다', () => {
    seedGraph();
    const ring = summarizeBlastRing(computeBlastRadius(store, [`${ROOT}/src/core.ts`], 2), 6);

    expect(renderBlastRingSvg(ring)).toBe(renderBlastRingSvg(ring));
  });

  it('경로의 특수 문자를 이스케이프한다', () => {
    const svg = renderBlastRingSvg({
      changedCount: 1,
      impactedCount: 2,
      totalCount: 2,
      ratio: 1,
      directFiles: ['/repo/src/<a>&"b".ts'],
      twoHopFiles: [],
      fartherFiles: [],
      depthExhausted: false,
    });

    expect(svg).toContain('data-file="/repo/src/&lt;a&gt;&amp;&quot;b&quot;.ts"');
    expect(svg).not.toContain('<a>');
  });
});
