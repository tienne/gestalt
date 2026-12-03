import { describe, expect, it } from 'vitest';
import { defaultThemeCss } from '#design-system/theme/css.js';
import {
  checkFixedColorContrast,
  MEDIA_TOKENS,
  PAPER_TOKENS,
} from '#design-system/theme/fixed-color.js';
import { MOTION_TOKENS } from '#design-system/theme/motion.js';
import { digestThemeCss } from '#design-system/theme/theme-color.js';

describe('paper, media 고정색', () => {
  it('제안서의 토큰 여덟 개가 있다', () => {
    expect(Object.keys(PAPER_TOKENS)).toEqual([
      '--gestalt-color-paper',
      '--gestalt-color-paper-text',
      '--gestalt-color-paper-text-muted',
      '--gestalt-color-paper-border',
      '--gestalt-color-paper-accent',
    ]);
    expect(Object.keys(MEDIA_TOKENS)).toEqual([
      '--gestalt-color-media-bg',
      '--gestalt-color-media-text',
      '--gestalt-color-media-scrim',
    ]);
  });

  it('고정 바탕 위 글자가 4.5:1을 넘는다', () => {
    for (const c of checkFixedColorContrast())
      expect(c.ratio, `${c.fg} on ${c.on}`).toBeGreaterThanOrEqual(c.min);
  });

  it('두 테마 CSS의 :root에 같이 깔린다', () => {
    const tokens = { ...PAPER_TOKENS, ...MEDIA_TOKENS };
    for (const css of [defaultThemeCss(), digestThemeCss()])
      for (const [name, value] of Object.entries(tokens)) expect(css).toContain(`${name}:${value}`);
  });

  it('digestThemeCss도 모션 토큰을 깐다', () => {
    for (const [name, value] of Object.entries(MOTION_TOKENS))
      expect(digestThemeCss()).toContain(`${name}:${value}`);
  });
});
