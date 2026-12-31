import { embedTexts } from './embedding-loader.js';

/**
 * 로컬 임베딩 서비스. 엔진은 embedding-loader가 플랫폼에 따라 고른다.
 * 모델은 첫 호출 시 lazy 로딩된다.
 */
export class EmbeddingService {
  /**
   * 텍스트 하나를 임베딩 벡터로 변환한다.
   * embedBatch에 위임한다.
   */
  async embed(text: string): Promise<number[]> {
    const results = await this.embedBatch([text]);
    return results[0] ?? [];
  }

  /**
   * 텍스트 배열을 batchSize 단위로 청크 처리한다.
   * mean pooling + normalize 옵션을 사용해 384차원 number[][] 를 반환한다.
   */
  async embedBatch(texts: string[], batchSize = 32): Promise<number[][]> {
    return embedTexts(texts, batchSize);
  }
}
