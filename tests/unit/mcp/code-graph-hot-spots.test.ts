/**
 * ges_code_graph의 hot_spots 액션과 blast_radius 응답의 링 값.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { handleCodeGraphPassthrough } from '../../../src/mcp/tools/code-graph-passthrough.js';
import { codeGraphEngine, HUB_MIN_FAN_IN } from '#code-graph/code-graph/index.js';
import type { HotSpotReport } from '#code-graph/code-graph/index.js';

const roots: string[] = [];

function makeRepo(files: Record<string, string>): string {
  const root = resolve(process.cwd(), '.gestalt-test', `mcp-hot-spots-${randomUUID()}`);
  roots.push(root);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}

/** hub.ts를 u0..u4가 import하고 u0을 top.ts가 import한다. a.ts와 b.ts는 값 import로 서로 잇는다 */
function hubRepo(): string {
  const files: Record<string, string> = {
    'src/hub.ts': 'export const x = 1;\n',
    'src/top.ts': "import { y0 } from './u0.js';\nexport const top = y0;\n",
    'src/a.ts': "import { b } from './b.js';\nexport const a = () => b;\n",
    'src/b.ts': "import { a } from './a.js';\nexport const b = () => a;\n",
  };
  for (let i = 0; i < HUB_MIN_FAN_IN; i++) {
    files[`src/u${i}.ts`] = `import { x } from './hub.js';\nexport const y${i} = x;\n`;
  }
  return makeRepo(files);
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('ges_code_graph hot_spots', () => {
  it('빌드한 그래프에서 네 가지 사실 문장과 판정 목록을 돌려준다', async () => {
    const root = hubRepo();
    codeGraphEngine.build(root, { mode: 'full' });

    const result = (await handleCodeGraphPassthrough({
      action: 'hot_spots',
      repoRoot: root,
    })) as HotSpotReport & { freshness: { status: string } };

    expect(result.hubs.map((h) => h.sentence)).toEqual([
      `src/hub.ts: 테스트가 아닌 파일 ${HUB_MIN_FAN_IN}개가 이 파일을 import한다.`,
    ]);
    expect(result.cycles.map((c) => c.sentence)).toEqual([
      'src/a.ts, src/b.ts: 파일 2개가 값 import로 서로 이어져 고리를 이룬다.',
    ]);
    expect(result.sentences).toHaveLength(4);
    expect(['fresh', 'refreshed']).toContain(result.freshness.status);
  });

  it('두 번 부르면 문장이 글자 하나까지 같다', async () => {
    const root = hubRepo();
    codeGraphEngine.build(root, { mode: 'full' });

    const first = (await handleCodeGraphPassthrough({
      action: 'hot_spots',
      repoRoot: root,
    })) as HotSpotReport;
    const second = (await handleCodeGraphPassthrough({
      action: 'hot_spots',
      repoRoot: root,
    })) as HotSpotReport;

    expect(second.sentences).toEqual(first.sentences);
  });

  it('그래프가 없으면 blast_radius처럼 no_graph 최신화와 빈 결과를 돌려준다', async () => {
    const root = makeRepo({ 'src/a.ts': 'export const a = 1;\n' });

    const hot = (await handleCodeGraphPassthrough({
      action: 'hot_spots',
      repoRoot: root,
    })) as HotSpotReport & { freshness: { status: string; reason?: string } };

    expect(hot).not.toHaveProperty('error');
    expect(hot.freshness).toEqual({ status: 'skipped', reason: 'no_graph', durationMs: 0 });
    expect(hot.hubs).toEqual([]);
    expect(hot.counts.codeFileCount).toBe(0);
  });
});

describe('ges_code_graph blast_radius 링 값', () => {
  it('네 값이 같은 응답의 blast-radius 결과와 같다', async () => {
    const root = hubRepo();
    codeGraphEngine.build(root, { mode: 'full' });

    const result = (await handleCodeGraphPassthrough({
      action: 'blast_radius',
      repoRoot: root,
      changedFiles: ['src/hub.ts'],
      maxDepth: 2,
    })) as {
      impactedFiles: string[];
      impactedNodes: { filePath: string; hopDistance: number }[];
      depthExhausted: boolean;
      ring: {
        changedCount: number;
        impactedCount: number;
        totalCount: number;
        ratio: number;
        directCount: number;
        twoHopCount: number;
        fartherCount: number;
        depthExhausted: boolean;
      };
    };
    const filesAt = (hop: number): number =>
      new Set(result.impactedNodes.filter((n) => n.hopDistance === hop).map((n) => n.filePath))
        .size;

    expect(result.ring.impactedCount).toBe(result.impactedFiles.length);
    expect(result.ring.totalCount).toBe(codeGraphEngine.stats(root).totalFiles);
    expect(result.ring.ratio).toBe(result.impactedFiles.length / result.ring.totalCount);
    expect(result.ring.directCount).toBe(filesAt(1));
    expect(result.ring.twoHopCount).toBe(filesAt(2));
    expect(result.ring.directCount).toBe(HUB_MIN_FAN_IN);
    expect(result.ring.twoHopCount).toBe(1);
    expect(result.ring.changedCount).toBe(1);
    expect(result.ring.fartherCount).toBe(0);
    expect(result.ring.depthExhausted).toBe(result.depthExhausted);
    const { changedCount, directCount, twoHopCount, fartherCount, impactedCount } = result.ring;
    expect(changedCount + directCount + twoHopCount + fartherCount).toBe(impactedCount);
  });
});
