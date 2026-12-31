import { describe, it, expect } from 'vitest';
import { EmbeddingService } from '#core/llm/embedding.js';
import { LocalEmbeddingProvider } from '#core/llm/local-embedding.js';
import { createEmbedder, pickEmbeddingEngine } from '#core/llm/embedding-loader.js';
import {
  cosine,
  INTEL_MAC,
  measureSimilarity,
  MIN_SIMILARITY,
  readBaseline,
} from '../../scripts/check-embedding.js';

// 캐시가 빈 러너에서는 첫 테스트가 모델 23MB를 받는다
const MODEL_DOWNLOAD_TIMEOUT = 120_000;

const { sentences, dimensions } = readBaseline();
const texts = sentences.map((s) => s.text);

// 이 값을 낮추면 색인해 둔 벡터와 어긋나는 변경이 테스트를 통과한다
it('유사도 기준은 네이티브 0.995, wasm 0.99다', () => {
  expect(MIN_SIMILARITY).toEqual({
    native: { single: 0.995, batch: 0.995 },
    wasm: { single: 0.99, batch: 0.99 },
  });
});

// Intel 맥에는 네이티브 엔진이 없다. 그 플랫폼의 기준은 아래 wasm 테스트가 본다
describe.skipIf(pickEmbeddingEngine(process) === 'wasm')('네이티브 임베딩 호환', () => {
  it(
    '옛 라이브러리로 뽑아 둔 기준 벡터와 코사인 유사도가 0.995 이상이다',
    async () => {
      const service = new EmbeddingService();
      const provider = new LocalEmbeddingProvider();
      const similarities: { service: number; provider: number }[] = [];
      for (const { text, single } of sentences) {
        const fromService = await service.embed(text);
        const [fromProvider] = await provider.embed([text]);

        expect(fromService).toHaveLength(dimensions);
        expect(fromProvider).toHaveLength(dimensions);
        similarities.push({
          service: cosine(fromService, single),
          provider: cosine(fromProvider!, single),
        });
      }

      const lowest = Math.min(...similarities.flatMap((s) => [s.service, s.provider]));
      expect(lowest, `문장별 유사도 ${JSON.stringify(similarities)}`).toBeGreaterThanOrEqual(
        MIN_SIMILARITY.native.single,
      );
    },
    MODEL_DOWNLOAD_TIMEOUT,
  );

  it(
    '배열로 한꺼번에 임베딩하면 기준 벡터와 코사인 유사도가 0.995 이상이다',
    async () => {
      const fromService = await new EmbeddingService().embedBatch(texts);
      const fromProvider = await new LocalEmbeddingProvider().embed(texts);

      sentences.forEach(({ batch }, i) => {
        expect(fromService[i]).toHaveLength(dimensions);
        expect(cosine(fromService[i]!, batch)).toBeGreaterThanOrEqual(MIN_SIMILARITY.native.batch);
        expect(cosine(fromProvider[i]!, batch)).toBeGreaterThanOrEqual(MIN_SIMILARITY.native.batch);
      });
    },
    MODEL_DOWNLOAD_TIMEOUT,
  );

  it(
    '모델이 받는 길이를 넘는 글도 wasm과 네이티브의 벡터가 0.99 이상 비슷하다',
    async () => {
      // 토큰을 몇 개까지 넣는지는 embedding-wasm.test.ts가 본다
      const long = `${'the cat sat on the mat. '.repeat(40)}${'database index migration. '.repeat(400)}`;
      const native = await createEmbedder(process)([long, 'short'], 2);
      const wasm = await createEmbedder(INTEL_MAC)([long, 'short'], 2);

      expect(cosine(wasm[0]!, native[0]!)).toBeGreaterThanOrEqual(MIN_SIMILARITY.wasm.batch);
      expect(cosine(wasm[1]!, native[1]!)).toBeGreaterThanOrEqual(MIN_SIMILARITY.wasm.batch);
    },
    MODEL_DOWNLOAD_TIMEOUT,
  );
});

describe('Intel 맥에서 쓰는 wasm 임베딩 호환', () => {
  it(
    '한 문장씩 넣어도 배열로 넣어도 기준 벡터와 코사인 유사도가 0.99 이상이다',
    async () => {
      const result = await measureSimilarity(createEmbedder(INTEL_MAC));

      expect(result.single).toBeGreaterThanOrEqual(MIN_SIMILARITY.wasm.single);
      expect(result.batch).toBeGreaterThanOrEqual(MIN_SIMILARITY.wasm.batch);
      expect(new Set(result.dimensions)).toEqual(new Set([dimensions]));
    },
    MODEL_DOWNLOAD_TIMEOUT,
  );
});
