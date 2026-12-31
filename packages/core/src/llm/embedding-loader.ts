import type { FeatureExtractionPipeline } from '@huggingface/transformers';
import { log } from '../core/log.js';

export const EMBEDDING_MODEL_ID = 'Xenova/all-MiniLM-L6-v2';
export const EMBEDDING_DIMENSIONS = 384;

let extractorPromise: Promise<FeatureExtractionPipeline> | null = null;

async function loadExtractor(): Promise<FeatureExtractionPipeline> {
  log(`embedding: loading model ${EMBEDDING_MODEL_ID}...`);
  // 이 패키지는 import하는 순간 네이티브 바인딩을 읽는다. 정적으로 import하면 바인딩을 못 읽는
  // 환경에서 임베딩을 안 쓰는 MCP 서버까지 안 뜬다
  const { pipeline } = await import('@huggingface/transformers');
  // Node의 기본값은 fp32다. 저장된 임베딩은 양자화 모델로 만들어서 다른 모델로 찾으면 유사도가 어긋난다
  const extractor = await pipeline('feature-extraction', EMBEDDING_MODEL_ID, { dtype: 'q8' });
  log('embedding: model loaded');
  return extractor;
}

// 로딩 중인 Promise를 들고 있어야 첫 로딩이 끝나기 전에 들어온 호출이 모델을 또 받지 않는다
function getExtractor(): Promise<FeatureExtractionPipeline> {
  extractorPromise ??= loadExtractor().catch((e: unknown) => {
    extractorPromise = null;
    throw e;
  });
  return extractorPromise;
}

export async function embedTexts(texts: string[], batchSize: number): Promise<number[][]> {
  if (texts.length === 0) return [];
  const extractor = await getExtractor();
  const results: number[][] = [];
  for (let i = 0; i < texts.length; i += batchSize) {
    const chunk = texts.slice(i, i + batchSize);
    const output = await extractor(chunk, { pooling: 'mean', normalize: true });
    const flat = output.data as Float32Array;
    const dim = flat.length / chunk.length;
    for (let j = 0; j < chunk.length; j++) {
      results.push(Array.from(flat.slice(j * dim, (j + 1) * dim)));
    }
  }
  return results;
}
