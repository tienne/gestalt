import { afterEach, describe, expect, it } from 'vitest';
import { checkDeterminismAt } from '#code-graph/structure/determinism.js';
import type { Extractor } from '#code-graph/structure/extractor.js';
import { stableId } from '#code-graph/structure/stable-id.js';
import {
  cleanupTempRepos,
  commitAll,
  initGitRepo,
  makeTempRepo,
} from '../../helpers/structure-repo.js';

afterEach(cleanupTempRepos);

function extractor(id: string, attributes: () => Record<string, unknown>): Extractor {
  return {
    id,
    family: 'generic',
    riskTier: 'read-only',
    description: id,
    sources: ['*.txt'],
    version: 1,
    extract: ({ files }) => ({
      items: files.map((f) => ({
        id: stableId('file', f),
        kind: 'file',
        name: f,
        attributes: attributes() as never,
      })),
      relations: [],
    }),
  };
}

describe('checkDeterminismAt', () => {
  it('같은 출력을 내는 추출기는 통과한다', async () => {
    const root = makeTempRepo({ 'a.txt': 'A', 'b.txt': 'B' });
    const result = await checkDeterminismAt(root, {
      extractors: [extractor('stable', () => ({ n: 1 }))],
    });
    expect(result.ok).toBe(true);
    expect(result.results[0]).toMatchObject({ extractor: 'stable', ok: true });
    expect(result.results[0]!.bytes).toBeGreaterThan(0);
    expect(result.report.ran[0]!.id).toBe('stable');
  });

  it('실행마다 다른 값을 내는 추출기는 어긋난 자리와 함께 실패한다', async () => {
    const root = makeTempRepo({ 'a.txt': 'A' });
    let n = 0;
    const result = await checkDeterminismAt(root, {
      extractors: [extractor('flaky', () => ({ run: ++n }))],
    });
    expect(result.ok).toBe(false);
    const diff = result.results[0]!.firstDifference!;
    expect(diff.first).toContain('"run": 1');
    expect(diff.second).toContain('"run": 2');
  });

  it('커밋 시점에서도 돈다', async () => {
    const root = makeTempRepo({ 'a.txt': 'A' });
    initGitRepo(root);
    const sha = commitAll(root, 'second');
    const result = await checkDeterminismAt(root, {
      ref: sha,
      extractors: [extractor('stable', () => ({}))],
    });
    expect(result.point).toBe(sha);
    expect(result.ok).toBe(true);
  });

  it('오류가 난 추출기는 실패로 본다', async () => {
    const root = makeTempRepo({ 'a.txt': 'A' });
    const broken: Extractor = {
      ...extractor('broken', () => ({})),
      extract: () => {
        throw new Error('깨짐');
      },
    };
    const result = await checkDeterminismAt(root, { extractors: [broken] });
    expect(result.ok).toBe(false);
    expect(result.results[0]!.error).toBe('깨짐');
  });
});
