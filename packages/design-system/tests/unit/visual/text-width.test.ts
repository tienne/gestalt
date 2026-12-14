import { describe, expect, it } from 'vitest';
import {
  glyphWidth,
  isCodePointWide,
  sumGlyphWidths,
  type GlyphWidths,
} from '#design-system/visual/text-width.js';

const FULL: GlyphWidths = {
  isWide: isCodePointWide,
  wide: 1,
  space: 0.3,
  upperOrDigit: 0.62,
  narrow: 0.55,
};

describe('glyphWidth', () => {
  it('넓은 글자, 띄어쓰기, 대문자와 숫자, 나머지 순으로 고른다', () => {
    expect(glyphWidth('가', FULL)).toBe(1);
    expect(glyphWidth(' ', FULL)).toBe(0.3);
    expect(glyphWidth('A', FULL)).toBe(0.62);
    expect(glyphWidth('7', FULL)).toBe(0.62);
    expect(glyphWidth('a', FULL)).toBe(0.55);
  });

  it('space와 upperOrDigit을 안 주면 narrow로 친다', () => {
    const w: GlyphWidths = { isWide: isCodePointWide, wide: 2, narrow: 1 };
    expect(glyphWidth(' ', w)).toBe(1);
    expect(glyphWidth('A', w)).toBe(1);
  });

  it('space와 upperOrDigit이 0이어도 그 값을 쓴다', () => {
    const w: GlyphWidths = {
      isWide: isCodePointWide,
      wide: 1,
      narrow: 0.5,
      space: 0,
      upperOrDigit: 0,
    };
    expect(glyphWidth(' ', w)).toBe(0);
    expect(glyphWidth('A', w)).toBe(0);
  });

  it('isWide가 참이면 띄어쓰기와 대문자보다 먼저 wide를 고른다', () => {
    const w: GlyphWidths = { ...FULL, isWide: () => true };
    expect(glyphWidth(' ', w)).toBe(1);
    expect(glyphWidth('A', w)).toBe(1);
  });
});

describe('sumGlyphWidths', () => {
  it('코드 포인트 단위로 더한다', () => {
    const w: GlyphWidths = { isWide: isCodePointWide, wide: 12, narrow: 7.2 };
    expect(sumGlyphWidths('한a😀', w)).toBe(12 + 7.2 + 12);
    expect(sumGlyphWidths('', w)).toBe(0);
  });
});

describe('isCodePointWide', () => {
  it('U+2E80부터 넓게 본다', () => {
    expect(isCodePointWide('⹿')).toBe(false);
    expect(isCodePointWide('⺀')).toBe(true);
    expect(isCodePointWide('한')).toBe(true);
  });
});
