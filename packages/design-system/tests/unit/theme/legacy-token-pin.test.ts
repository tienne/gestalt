/**
 * 색 이외 토큰을 새 값으로 옮긴 뒤 옛 이름이 다시 생기지 않는지, 색과 간격은 그대로인지 고정한다.
 * 색 카탈로그는 스냅숏으로 고정한다. 스냅숏을 갱신하면 색이 바뀐 것이라 diff에 그대로 드러난다.
 */
import { describe, expect, it } from 'vitest';
import { defaultThemeCss, shadowCssVars } from '#design-system/theme/css.js';
import { COLOR_CATALOG } from '#design-system/theme/color.js';
import * as motionModule from '#design-system/theme/motion.js';
import { MOTIONS, MOTION_TOKENS } from '#design-system/theme/motion.js';
import { digestThemeCss } from '#design-system/theme/theme-color.js';
import * as tokenModule from '#design-system/theme/tokens.js';
import {
  DESIGN_TOKENS,
  FONT_ROLE_TOKENS,
  FONT_TOKENS,
  GAP_TOKENS,
  RADIUS_ROLE_TOKENS,
  RING_TOKENS,
  SHADOW_TONE_TOKENS,
  SPACE_STEPS,
  TYPE_TOKENS,
  WEIGHT_STEP_TOKENS,
} from '#design-system/theme/tokens.js';
import {
  WARM_PAPER_ACCENT,
  WARM_PAPER_BACKGROUNDS,
  WARM_PAPER_ROLE_COLORS,
} from '#design-system/theme/warm-paper.js';

// 지운 옛 이름. --gestalt-radius-card는 20px 카드 이름으로 다시 쓰여서 여기 없다
const REMOVED_NAMES = [
  '--gestalt-radius-sm',
  '--gestalt-radius-md',
  '--gestalt-radius-lg',
  '--gestalt-radius-full',
  '--gestalt-radius-control',
  '--gestalt-radius-badge',
  '--gestalt-radius-tile',
  '--gestalt-font-size-11',
  '--gestalt-font-size-12',
  '--gestalt-font-size-13',
  '--gestalt-font-size-14',
  '--gestalt-font-size-16',
  '--gestalt-font-size-20',
  '--gestalt-font-size-24',
  '--gestalt-font-size-28',
  '--gestalt-font-size-40',
  '--gestalt-text-caption',
  '--gestalt-text-body',
  '--gestalt-text-title',
  '--gestalt-text-headline',
  '--gestalt-text-display',
  '--gestalt-weight-medium',
  '--gestalt-weight-strong',
  '--gestalt-tracking-display',
  '--gestalt-tracking-title',
  '--gestalt-tracking-body',
  '--gestalt-shadow-overlay',
  '--gestalt-shadow-edge',
  '--gestalt-shadow-active',
  '--gestalt-popover-shadow',
  '--gestalt-motion-fast',
  '--gestalt-motion-base',
  '--gestalt-motion-slow',
  '--gestalt-ease-enter',
  '--gestalt-ease-move',
];

const REMOVED_EXPORTS = [
  'RADIUS_STEPS',
  'RADIUS_TOKENS',
  'FONT_SIZE_STEPS',
  'TEXT_TOKENS',
  'FONT_WEIGHT_TOKENS',
  'TRACKING_TOKENS',
  'trackingFor',
  'SHADOW_TOKENS',
];

describe('옛 토큰 이름', () => {
  it('지운 이름은 DESIGN_TOKENS와 MOTION_TOKENS에 없다', () => {
    for (const name of REMOVED_NAMES) {
      expect(DESIGN_TOKENS[name], name).toBeUndefined();
      expect(name in MOTION_TOKENS, name).toBe(false);
    }
  });

  it('테마 CSS 어디에도 지운 이름이 선언되지 않는다', () => {
    const css = defaultThemeCss() + digestThemeCss();
    for (const name of REMOVED_NAMES) expect(css, name).not.toContain(`${name}:`);
  });

  it('옛 토큰 묶음 export가 없다', () => {
    for (const name of REMOVED_EXPORTS) expect(name in tokenModule, name).toBe(false);
    expect('MOTION_STEP_TOKENS' in motionModule).toBe(true);
  });

  it('글꼴 세 개는 남는다', () => {
    expect(FONT_TOKENS).toEqual({
      '--gestalt-font-sans':
        '-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Pretendard",system-ui,sans-serif',
      '--gestalt-font-mono': 'ui-monospace,SFMono-Regular,Menlo,monospace',
      '--gestalt-font-serif':
        '"New York",ui-serif,"Iowan Old Style","Apple Garamond",Georgia,"AppleMyungjo","Nanum Myeongjo","Noto Serif KR","Noto Serif CJK KR","Noto Serif",serif',
    });
  });

  it('단계 밖 모션 값은 stagger, activity, ambient, flash, linear이고 MotionId 여덟 개는 새 값을 가리킨다', () => {
    expect(MOTION_TOKENS).toMatchObject({
      '--gestalt-motion-stagger': '80ms',
      '--gestalt-motion-activity': '1200ms',
      '--gestalt-motion-ambient': '3200ms',
      '--gestalt-motion-flash': '1500ms',
      '--gestalt-ease-linear': 'linear',
    });
    expect(MOTIONS.map((m) => [m.id, m.timing])).toEqual([
      [
        'motion-enter',
        {
          duration: '--gestalt-duration-fade-up',
          easing: '--gestalt-ease-base',
          stagger: '--gestalt-motion-stagger',
        },
      ],
      [
        'motion-reveal',
        { duration: '--gestalt-duration-view-in', easing: '--gestalt-ease-view-in' },
      ],
      ['motion-emphasis', { duration: '--gestalt-duration-color', easing: '--gestalt-ease-color' }],
      ['motion-data', { duration: '--gestalt-duration-fade-up', easing: '--gestalt-ease-base' }],
      ['motion-navigate', { duration: '--gestalt-duration-base', easing: '--gestalt-ease-base' }],
      ['motion-live', { duration: '--gestalt-duration-fade-up', easing: '--gestalt-ease-base' }],
      [
        'motion-activity',
        { duration: '--gestalt-motion-activity', easing: '--gestalt-ease-linear' },
      ],
      ['motion-ambient', { duration: '--gestalt-motion-ambient', easing: '--gestalt-ease-linear' }],
    ]);
    for (const m of MOTIONS) {
      expect(m.timing.duration in MOTION_TOKENS, m.id).toBe(true);
      expect(m.timing.easing in MOTION_TOKENS, m.id).toBe(true);
    }
  });
});

describe('색과 간격 고정', () => {
  it('간격 단계와 GAP_TOKENS는 그대로다', () => {
    expect(SPACE_STEPS).toEqual({
      '--gestalt-space-half': 2,
      '--gestalt-space-1': 4,
      '--gestalt-space-2': 8,
      '--gestalt-space-3': 12,
      '--gestalt-space-4': 16,
      '--gestalt-space-6': 24,
      '--gestalt-space-8': 32,
    });
    expect(GAP_TOKENS).toEqual({
      '--gestalt-gap-inline': 'var(--gestalt-space-2)',
      '--gestalt-gap-stack': 'var(--gestalt-space-3)',
      '--gestalt-gap-section': 'var(--gestalt-space-6)',
    });
  });

  it('배경 프리셋, 강조색, 사다리 기준, 상태색, 계열색, 기본 테마는 그대로다', () => {
    expect(COLOR_CATALOG.backgrounds).toHaveLength(6);
    expect(COLOR_CATALOG.accents).toHaveLength(34);
    expect(COLOR_CATALOG).toMatchSnapshot();
  });

  it('종이 톤 색은 그대로다', () => {
    expect({ WARM_PAPER_BACKGROUNDS, WARM_PAPER_ACCENT, WARM_PAPER_ROLE_COLORS }).toMatchSnapshot();
  });
});

describe('새 토큰 값', () => {
  it('서체 역할', () => {
    expect(FONT_ROLE_TOKENS).toEqual({
      '--gestalt-font-heading':
        '"Pretendard",-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo",system-ui,sans-serif',
      '--gestalt-font-rounded': `ui-rounded,"SF Pro Rounded",${FONT_TOKENS['--gestalt-font-sans']}`,
    });
  });

  it('굵기는 400, 600, 650, 750이다', () => {
    expect(WEIGHT_STEP_TOKENS).toEqual({
      '--gestalt-weight-regular': '400',
      '--gestalt-weight-semibold': '600',
      '--gestalt-weight-bold': '650',
      '--gestalt-weight-heavy': '750',
    });
  });

  it('글자 크기 단계와 자간', () => {
    expect(TYPE_TOKENS).toMatchObject({
      '--gestalt-type-caption-size': '11.5px',
      '--gestalt-type-body-size': '15px',
      '--gestalt-type-body-line': '1.45',
      '--gestalt-type-title-size': '20px',
      '--gestalt-type-title-line': '24px',
      '--gestalt-type-title-tracking': '-0.015em',
      '--gestalt-type-headline-size': '36px',
      '--gestalt-type-headline-line': '41px',
      '--gestalt-type-headline-tracking': '-0.017em',
      '--gestalt-type-display-size': '44px',
      '--gestalt-type-display-line': '47.5px',
      '--gestalt-type-display-tracking': '-0.023em',
      '--gestalt-type-eyebrow-size': '11px',
      '--gestalt-type-eyebrow-weight': 'var(--gestalt-weight-heavy)',
      '--gestalt-type-eyebrow-tracking': '0.118em',
      '--gestalt-type-eyebrow-case': 'uppercase',
    });
  });

  it('모서리 역할', () => {
    expect(RADIUS_ROLE_TOKENS).toEqual({
      '--gestalt-radius-tab': '8px',
      '--gestalt-radius-input': '10px',
      '--gestalt-radius-panel': '12px',
      '--gestalt-radius-dialog': '12px',
      '--gestalt-radius-prompt-card': '14px',
      '--gestalt-radius-card': '20px',
      '--gestalt-radius-map': '22px',
      '--gestalt-radius-pill': '999px',
    });
  });

  it('링은 1px 선 색 box-shadow다', () => {
    expect(RING_TOKENS['--gestalt-ring']).toBe(
      '0 0 0 var(--gestalt-hairline) var(--gestalt-color-line-subtle)',
    );
  });

  it('그림자는 어두운 테마와 밝은 테마가 같은 이름과 같은 겹 수를 갖는다', () => {
    // 괄호 밖 쉼표로만 겹을 나눈다. color-mix(in srgb,var(…) 9%,transparent) 안 쉼표는 겹이 아니다
    const layers = (value: string) => {
      let depth = 0;
      let n = 1;
      for (const ch of value) {
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
        else if (ch === ',' && depth === 0) n++;
      }
      return n;
    };
    expect(Object.keys(SHADOW_TONE_TOKENS.light)).toEqual(Object.keys(SHADOW_TONE_TOKENS.dark));
    for (const [name, dark] of Object.entries(SHADOW_TONE_TOKENS.dark)) {
      const light = SHADOW_TONE_TOKENS.light[name as keyof typeof SHADOW_TONE_TOKENS.light];
      expect(layers(light), name).toBe(layers(dark));
    }
  });

  it('밝은 그림자 불투명도는 검정 그림자의 0.3배, 흰 테두리는 그대로다', () => {
    const darkAlphas = (value: string) =>
      [...value.matchAll(/rgba\((\d+),\d+,\d+,([\d.]+)\)/g)].map((m) =>
        m[1] === '255' ? Math.round(Number(m[2]) * 100) : Math.round(Number(m[2]) * 30),
      );
    const lightPercents = (value: string) =>
      [...value.matchAll(/text-primary\) (\d+)%/g)].map((m) => Number(m[1]));
    for (const [name, dark] of Object.entries(SHADOW_TONE_TOKENS.dark)) {
      const light = SHADOW_TONE_TOKENS.light[name as keyof typeof SHADOW_TONE_TOKENS.light];
      expect(lightPercents(light), name).toEqual(darkAlphas(dark));
    }
  });

  it('그림자는 테마별 블록으로만 나가고 공통 DESIGN_TOKENS에는 안 실린다', () => {
    for (const name of Object.keys(SHADOW_TONE_TOKENS.dark)) {
      expect(DESIGN_TOKENS[name], name).toBeUndefined();
      expect(shadowCssVars('dark')).toContain(`${name}:`);
    }
    const css = digestThemeCss();
    expect(css).toContain(`;${shadowCssVars('light')}}`);
    expect(css).toContain(`:root[data-theme="dark"]{color-scheme:dark;${shadowCssVars('dark')}}`);
    expect(css.split(shadowCssVars('dark')).length - 1).toBe(2);
  });

  it('모션 단계', () => {
    expect(MOTION_TOKENS).toMatchObject({
      '--gestalt-duration-press': '120ms',
      '--gestalt-duration-color': '150ms',
      '--gestalt-ease-color': 'ease',
      '--gestalt-duration-base': '200ms',
      '--gestalt-ease-base': 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      '--gestalt-duration-pop': '450ms',
      '--gestalt-ease-pop': 'cubic-bezier(0.2, 1.3, 0.4, 1)',
      '--gestalt-duration-guide': '320ms',
      '--gestalt-ease-guide': 'cubic-bezier(0.2, 0.9, 0.25, 1)',
      '--gestalt-duration-fade-up': '400ms',
      '--gestalt-duration-view-in': '200ms',
      '--gestalt-ease-view-in': 'ease-out',
    });
  });
});
