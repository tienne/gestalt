/**
 * 폰트를 재지 않고 글자마다 정한 폭을 더해 글 폭을 어림한다. 서버 결과가 환경 글꼴에 안 흔들리게 하려는 것이다.
 * 글꼴과 쓰임이 화면마다 달라 넓은 글자 범위와 계수는 호출처가 넘긴다
 */
export interface GlyphWidths {
  /** 한글, 한자, 전각처럼 넓게 치는 글자인지 */
  isWide: (ch: string) => boolean;
  wide: number;
  narrow: number;
  /** 띄어쓰기. 없으면 narrow */
  space?: number;
  /** 라틴 대문자와 숫자. 없으면 narrow */
  upperOrDigit?: number;
}

const UPPER_OR_DIGIT = /[A-Z0-9]/;

export function glyphWidth(ch: string, w: GlyphWidths): number {
  if (w.isWide(ch)) return w.wide;
  if (w.space !== undefined && ch === ' ') return w.space;
  if (w.upperOrDigit !== undefined && UPPER_OR_DIGIT.test(ch)) return w.upperOrDigit;
  return w.narrow;
}

/** 글자 폭을 앞에서부터 더한 값. 단위는 넘긴 계수의 단위다 */
export function sumGlyphWidths(text: string, w: GlyphWidths): number {
  let total = 0;
  for (const ch of text) total += glyphWidth(ch, w);
  return total;
}

/** CJK 부수 보충 블록의 첫 코드 포인트. 한글과 한자, 전각이 모두 이 위에 있다 */
const CJK_RADICALS_SUPPLEMENT_START = 0x2e80;

/** CJK 부수 보충 블록 이상을 넓은 글자로 친다 */
export const isCodePointWide = (ch: string): boolean =>
  (ch.codePointAt(0) ?? 0) >= CJK_RADICALS_SUPPLEMENT_START;
