export const EMBEDDING_MODEL_ID = 'Xenova/all-MiniLM-L6-v2';
export const EMBEDDING_DIMENSIONS = 384;

/** 텍스트 한 묶음을 한 번에 추론해 정규화한 벡터를 텍스트 순서대로 돌려준다 */
export type EmbedChunk = (texts: string[]) => Promise<number[][]>;
