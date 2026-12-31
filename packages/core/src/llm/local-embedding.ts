import { embedTexts } from './embedding-loader.js';
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL_ID } from './embedding-model.js';
import type { EmbeddingProvider } from './embedding-provider.js';

export class LocalEmbeddingProvider implements EmbeddingProvider {
  readonly type = 'local' as const;
  readonly modelId = EMBEDDING_MODEL_ID;
  readonly dimensions = EMBEDDING_DIMENSIONS;

  async embed(texts: string[], batchSize = 32): Promise<number[][]> {
    return embedTexts(texts, batchSize);
  }
}
