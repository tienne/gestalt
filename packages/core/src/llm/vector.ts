/**
 * 두 벡터의 코사인 유사도. 길이가 다르거나 빈 벡터면 비교할 수 없는 것으로 보고 0을 돌려준다.
 * 크기가 0인 벡터가 끼어도 0이다.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const ai = a[i]!;
    const bi = b[i]!;
    dot += ai * bi;
    normA += ai * ai;
    normB += bi * bi;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * 두 벡터의 코사인 유사도. 길이가 다르면 짧은 쪽 길이까지만 비교한다.
 * 크기가 0인 벡터가 끼거나 비교할 칸이 없으면 0이다.
 */
export function cosineSimilarityTruncated(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const ai = a[i] ?? 0;
    const bi = b[i] ?? 0;
    dot += ai * bi;
    normA += ai * ai;
    normB += bi * bi;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
