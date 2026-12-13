import { describe, expect, it } from 'vitest';
import { cosineSimilarity, cosineSimilarityTruncated } from '#core/llm/vector.js';

describe('cosineSimilarity', () => {
  it('같은 방향이면 1, 직교하면 0, 반대면 -1이다', () => {
    expect(cosineSimilarity([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
    expect(cosineSimilarity([1, 1], [-1, -1])).toBeCloseTo(-1);
  });

  it('길이가 다르면 겹치는 칸이 같아도 0이다', () => {
    expect(cosineSimilarity([1, 2], [1, 2, 3])).toBe(0);
  });

  it('빈 벡터나 크기가 0인 벡터면 0이다', () => {
    expect(cosineSimilarity([], [])).toBe(0);
    expect(cosineSimilarity([0, 0], [1, 2])).toBe(0);
  });
});

describe('cosineSimilarityTruncated', () => {
  it('길이가 다르면 짧은 쪽 길이까지만 비교한다', () => {
    // 앞 두 칸 [1, 2]끼리만 비교하므로 1이다
    expect(cosineSimilarityTruncated([1, 2], [1, 2, 3])).toBeCloseTo(1);
    expect(cosineSimilarityTruncated([1, 1, 50], [1, 0])).toBeCloseTo(0.7071, 4);
  });

  it('길이가 같으면 cosineSimilarity와 같은 값이다', () => {
    const a = [0.3, -1.2, 4];
    const b = [2, 0.5, -0.7];
    expect(cosineSimilarityTruncated(a, b)).toBeCloseTo(cosineSimilarity(a, b));
  });

  it('빈 벡터나 크기가 0인 벡터면 0이다', () => {
    expect(cosineSimilarityTruncated([], [1, 2])).toBe(0);
    expect(cosineSimilarityTruncated([0, 0], [1, 2])).toBe(0);
  });
});
