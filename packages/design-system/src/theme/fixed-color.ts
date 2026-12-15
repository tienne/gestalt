import { contrastRatio, mixColor } from './color.js';
import { round2 } from '../visual/round.js';

/**
 * 테마와 상관없이 바탕이 정해진 자리의 색. 해석기를 거치지 않고 :root에 그대로 깐다.
 *
 * paper는 어느 테마에서도 흰 바탕인 자리다(폴라로이드 인화지, PDF 페이지, 원본 캡처, 구조도 아이콘 타일, 브랜드 로고 칩).
 * 테마 역할을 쓰면 다크에서 밝은 글자가 흰 바탕에 올라 오히려 대비가 깨진다.
 * media는 영상 위 자리라 영상 바탕이 늘 검정이다.
 */
export const PAPER_TOKENS = {
  '--gestalt-color-paper': '#ffffff',
  '--gestalt-color-paper-text': '#3f4753',
  '--gestalt-color-paper-text-muted': '#57534e',
  '--gestalt-color-paper-border': '#cdd2d9',
  '--gestalt-color-paper-accent': '#1f7a7a',
} as const;

export const MEDIA_TOKENS = {
  '--gestalt-color-media-bg': '#000000',
  '--gestalt-color-media-text': '#ffffff',
  '--gestalt-color-media-scrim': 'rgba(0,0,0,.6)',
} as const;

// 반투명 막은 영상 프레임 위에 놓인다. 가장 밝은 프레임(흰색) 위에 합성한 색으로 글자 대비를 본다
const SCRIM_OVER_WHITE = mixColor('#000000', '#FFFFFF', 0.4);

export interface FixedContrastCheck {
  fg: string;
  on: string;
  ratio: number;
  min: number;
}

/** 고정 바탕 위 글자는 4.5:1을 넘어야 한다 */
export function checkFixedColorContrast(): FixedContrastCheck[] {
  const p = PAPER_TOKENS;
  const m = MEDIA_TOKENS;
  const pairs: [string, string, string, string][] = [
    ['paper-text', p['--gestalt-color-paper-text'], 'paper', p['--gestalt-color-paper']],
    [
      'paper-text-muted',
      p['--gestalt-color-paper-text-muted'],
      'paper',
      p['--gestalt-color-paper'],
    ],
    ['paper-accent', p['--gestalt-color-paper-accent'], 'paper', p['--gestalt-color-paper']],
    ['media-text', m['--gestalt-color-media-text'], 'media-bg', m['--gestalt-color-media-bg']],
    ['media-text', m['--gestalt-color-media-text'], 'media-scrim(흰 프레임 위)', SCRIM_OVER_WHITE],
  ];
  return pairs.map(([fg, fgColor, on, bgColor]) => ({
    fg,
    on,
    ratio: round2(contrastRatio(fgColor, bgColor)),
    min: 4.5,
  }));
}
