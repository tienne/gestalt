import { describe, it, expect, vi } from 'vitest';

// 네이티브 바인딩을 못 읽는 환경을 흉내 낸다
vi.mock('@huggingface/transformers', () => {
  throw new Error('바인딩 없음');
});

import { EmbeddingService } from '#core/llm/embedding.js';
import { LocalEmbeddingProvider } from '#core/llm/local-embedding.js';

describe('임베딩 라이브러리를 못 읽는 환경', () => {
  it('클래스를 import하고 만드는 데는 문제가 없고 임베딩할 때 실패한다', async () => {
    const service = new EmbeddingService();
    const provider = new LocalEmbeddingProvider();

    await expect(service.embed('a')).rejects.toThrow();
    await expect(provider.embed(['a'])).rejects.toThrow();
  });
});
