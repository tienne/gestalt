import { pipeline } from '@huggingface/transformers';
import { EMBEDDING_MODEL_ID, type EmbedChunk } from './embedding-model.js';
import { MODEL_REVISION } from './embedding-model-files.js';

export async function loadNativeEmbedder(): Promise<EmbedChunk> {
  // 저장된 임베딩은 옛 라이브러리로 만든 것이라 같은 문장이 같은 벡터로 나와야 검색이 된다.
  // dtype을 빼면 양자화하지 않은 fp32 모델을 받는다. 그래프 최적화를 기본값(all)으로 두면 유사도가 0.996까지 떨어진다
  const extractor = await pipeline('feature-extraction', EMBEDDING_MODEL_ID, {
    revision: MODEL_REVISION,
    dtype: 'q8',
    session_options: { graphOptimizationLevel: 'basic' },
  });
  return async (texts) => {
    const output = await extractor(texts, { pooling: 'mean', normalize: true });
    const flat = output.data as Float32Array;
    const dim = flat.length / texts.length;
    return texts.map((_, i) => Array.from(flat.slice(i * dim, (i + 1) * dim)));
  };
}
