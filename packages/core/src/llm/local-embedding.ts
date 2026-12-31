import { pipeline, FeatureExtractionPipeline, Tensor } from '@huggingface/transformers';
import type { EmbeddingProvider } from './embedding-provider.js';

export class LocalEmbeddingProvider implements EmbeddingProvider {
  readonly type = 'local' as const;
  readonly modelId = 'Xenova/all-MiniLM-L6-v2';
  readonly dimensions = 384;

  private extractorPromise: Promise<FeatureExtractionPipeline> | null = null;

  // 로딩 중인 Promise를 들고 있어야 첫 로딩이 끝나기 전에 들어온 호출이 모델을 또 받지 않는다
  private getExtractor(): Promise<FeatureExtractionPipeline> {
    if (!this.extractorPromise) {
      this.extractorPromise = pipeline('feature-extraction', this.modelId, { dtype: 'q8' }).catch((e: unknown) => {
        this.extractorPromise = null;
        throw e;
      });
    }
    return this.extractorPromise;
  }

  async embed(texts: string[], batchSize = 32): Promise<number[][]> {
    if (texts.length === 0) return [];
    const extractor = await this.getExtractor();
    const results: number[][] = [];
    for (let i = 0; i < texts.length; i += batchSize) {
      const chunk = texts.slice(i, i + batchSize);
      const output = (await extractor(chunk, { pooling: 'mean', normalize: true })) as Tensor;
      const flat = output.data as Float32Array;
      const dim = flat.length / chunk.length;
      for (let j = 0; j < chunk.length; j++) {
        results.push(Array.from(flat.slice(j * dim, (j + 1) * dim)));
      }
    }
    return results;
  }
}
