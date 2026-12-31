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

// Intel 맥에는 네이티브 엔진이 없다. 그 플랫폼의 기준은 아래 wasm 테스트가 본다
describe.skipIf(pickEmbeddingEngine(process) === 'wasm')('네이티브 임베딩 호환', () => {
  it(
    '옛 라이브러리로 뽑아 둔 기준 벡터와 코사인 유사도가 0.999 이상이다',
    async () => {
      const service = new EmbeddingService();
      const provider = new LocalEmbeddingProvider();
      for (const { text, single } of sentences) {
        const fromService = await service.embed(text);
        const [fromProvider] = await provider.embed([text]);

        expect(fromService).toHaveLength(dimensions);
        expect(fromProvider).toHaveLength(dimensions);
        expect(cosine(fromService, single)).toBeGreaterThanOrEqual(0.999);
        expect(cosine(fromProvider!, single)).toBeGreaterThanOrEqual(0.999);
      }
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
        expect(cosine(fromService[i]!, batch)).toBeGreaterThanOrEqual(0.995);
        expect(cosine(fromProvider[i]!, batch)).toBeGreaterThanOrEqual(0.995);
      });
    },
    MODEL_DOWNLOAD_TIMEOUT,
  );

  it(
    '모델이 받는 길이를 넘는 글은 wasm도 네이티브와 같은 자리에서 자른다',
    async () => {
      // 앞뒤 내용이 달라야 자르는 자리가 어긋났을 때 벡터도 달라진다
      const long = `${'the cat sat on the mat. '.repeat(40)}${'database index migration. '.repeat(400)}`;
      const native = await createEmbedder(process)([long, 'short'], 2);
      const wasm = await createEmbedder(INTEL_MAC)([long, 'short'], 2);

      expect(cosine(wasm[0]!, native[0]!)).toBeGreaterThanOrEqual(0.99);
      expect(cosine(wasm[1]!, native[1]!)).toBeGreaterThanOrEqual(0.99);
    },
    MODEL_DOWNLOAD_TIMEOUT,
  );
});

describe('Intel 맥에서 쓰는 wasm 임베딩 호환', () => {
  it(
    '한 문장씩 넣어도 배열로 넣어도 기준 벡터와 코사인 유사도가 0.99 이상이다',
    async () => {
      const result = await measureSimilarity(createEmbedder(INTEL_MAC));

      expect(MIN_SIMILARITY.wasm).toEqual({ single: 0.99, batch: 0.99 });
      expect(result.single).toBeGreaterThanOrEqual(0.99);
      expect(result.batch).toBeGreaterThanOrEqual(0.99);
      expect(new Set(result.dimensions)).toEqual(new Set([dimensions]));
    },
    MODEL_DOWNLOAD_TIMEOUT,
  );
});
