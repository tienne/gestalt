import { describe, expect, it } from 'vitest';
import { r2 } from '#design-system/visual/iso-scene/geometry.js';
import { round2 } from '#design-system/visual/round.js';

describe('round2', () => {
  it('소수 둘째 자리에서 반올림한다', () => {
    expect(round2(1.234)).toBe(1.23);
    expect(round2(1.235)).toBe(Math.round(1.235 * 100) / 100);
    expect(round2(-2.006)).toBe(-2.01);
    expect(round2(3)).toBe(3);
  });

  it('아이소 장면의 r2는 같은 함수다', () => {
    expect(r2).toBe(round2);
  });
});
