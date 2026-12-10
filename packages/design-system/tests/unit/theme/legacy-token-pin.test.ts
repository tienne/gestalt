/**
 * 색 이외 토큰을 새 값으로 바꾸는 동안 옛 토큰과 색, 간격이 그대로인지 고정한다.
 * 옛 이름은 PR6에서 지우므로 그때 이 파일의 옛 토큰 단언도 같이 걷어 낸다.
 * 색 카탈로그는 스냅숏으로 고정한다. 스냅숏을 갱신하면 색이 바뀐 것이라 diff에 그대로 드러난다.
 */
import { describe, expect, it } from 'vitest';
import { shadowCssVars, shadowThemeCss } from '#design-system/theme/css.js';
import { COLOR_CATALOG } from '#design-system/theme/color.js';
import { MOTIONS, MOTION_TOKENS } from '#design-system/theme/motion.js';
import {
  DESIGN_TOKENS,
  FONT_ROLE_TOKENS,
  FONT_SIZE_STEPS,
  FONT_TOKENS,
  FONT_WEIGHT_TOKENS,
  GAP_TOKENS,
  RADIUS_ROLE_TOKENS,
  RADIUS_STEPS,
  RADIUS_TOKENS,
  RING_TOKENS,
  SHADOW_TOKENS,
  SHADOW_TONE_TOKENS,
  SPACE_STEPS,
  TEXT_TOKENS,
  TRACKING_TOKENS,
  TYPE_TOKENS,
  WEIGHT_STEP_TOKENS,
} from '#design-system/theme/tokens.js';
import {
  WARM_PAPER_ACCENT,
  WARM_PAPER_BACKGROUNDS,
  WARM_PAPER_ROLE_COLORS,
} from '#design-system/theme/warm-paper.js';

const OLD_TOKENS = {
  RADIUS_STEPS: {
    '--gestalt-radius-sm': '4px',
    '--gestalt-radius-md': '6px',
    '--gestalt-radius-lg': '12px',
    '--gestalt-radius-full': '999px',
  },
  RADIUS_TOKENS: {
    '--gestalt-radius-control': 'var(--gestalt-radius-md)',
    '--gestalt-radius-card': 'var(--gestalt-radius-lg)',
    '--gestalt-radius-pill': 'var(--gestalt-radius-full)',
    '--gestalt-radius-badge': 'var(--gestalt-radius-sm)',
  },
  FONT_SIZE_STEPS: {
    '--gestalt-font-size-11': '11px',
    '--gestalt-font-size-12': '12px',
    '--gestalt-font-size-13': '13px',
    '--gestalt-font-size-14': '14px',
    '--gestalt-font-size-16': '16px',
    '--gestalt-font-size-20': '20px',
    '--gestalt-font-size-24': '24px',
    '--gestalt-font-size-28': '28px',
    '--gestalt-font-size-40': '40px',
  },
  TEXT_TOKENS: {
    '--gestalt-text-caption': 'var(--gestalt-font-size-12)',
    '--gestalt-text-body': 'var(--gestalt-font-size-14)',
    '--gestalt-text-title': 'var(--gestalt-font-size-20)',
    '--gestalt-text-headline': 'var(--gestalt-font-size-28)',
    '--gestalt-text-display': 'var(--gestalt-font-size-40)',
  },
  FONT_WEIGHT_TOKENS: {
    '--gestalt-weight-regular': '400',
    '--gestalt-weight-medium': '510',
    '--gestalt-weight-strong': '590',
  },
  TRACKING_TOKENS: {
    '--gestalt-tracking-display': '-0.022em',
    '--gestalt-tracking-title': '-0.012em',
    '--gestalt-tracking-body': '-0.011em',
  },
  FONT_TOKENS: {
    '--gestalt-font-sans':
      '-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Pretendard",system-ui,sans-serif',
    '--gestalt-font-mono': 'ui-monospace,SFMono-Regular,Menlo,monospace',
    '--gestalt-font-serif':
      '"New York",ui-serif,"Iowan Old Style","Apple Garamond",Georgia,"AppleMyungjo","Nanum Myeongjo","Noto Serif KR","Noto Serif CJK KR","Noto Serif",serif',
  },
  SHADOW_TOKENS: {
    '--gestalt-shadow-overlay': '0 8px 24px rgba(0,0,0,.24)',
    '--gestalt-shadow-edge': 'inset 0 0 0 var(--gestalt-hairline) var(--gestalt-color-line-subtle)',
    '--gestalt-shadow-active': '0 0 0 var(--gestalt-hairline) var(--gestalt-color-info-fill)',
  },
};

const OLD_MOTION_TOKENS = {
  '--gestalt-motion-fast': '160ms',
  '--gestalt-motion-base': '280ms',
  '--gestalt-motion-slow': '800ms',
  '--gestalt-motion-stagger': '80ms',
  '--gestalt-motion-activity': '1200ms',
  '--gestalt-ease-enter': 'cubic-bezier(0.16, 1, 0.3, 1)',
  '--gestalt-ease-move': 'cubic-bezier(0.4, 0, 0.2, 1)',
  '--gestalt-ease-linear': 'linear',
};

describe('옛 토큰 고정', () => {
  const actual = {
    RADIUS_STEPS,
    RADIUS_TOKENS,
    FONT_SIZE_STEPS,
    TEXT_TOKENS,
    FONT_WEIGHT_TOKENS,
    TRACKING_TOKENS,
    FONT_TOKENS,
    SHADOW_TOKENS,
  };

  it.each(Object.keys(OLD_TOKENS) as (keyof typeof OLD_TOKENS)[])(
    '%s는 옛 이름과 값 그대로다',
    (name) => {
      expect(actual[name]).toEqual(OLD_TOKENS[name]);
    },
  );

  it('DESIGN_TOKENS에도 옛 이름이 옛 값으로 실린다', () => {
    for (const group of Object.values(OLD_TOKENS)) {
      for (const [name, value] of Object.entries(group))
        expect(DESIGN_TOKENS[name], name).toBe(value);
    }
  });

  it('옛 모션 값은 그대로이고 MotionId 일곱 개는 옛 값을 가리킨다', () => {
    for (const [name, value] of Object.entries(OLD_MOTION_TOKENS)) {
      expect(MOTION_TOKENS[name as keyof typeof MOTION_TOKENS], name).toBe(value);
    }
    expect(MOTIONS.map((m) => [m.id, m.timing])).toEqual([
      [
        'motion-enter',
        {
          duration: '--gestalt-motion-base',
          easing: '--gestalt-ease-enter',
          stagger: '--gestalt-motion-stagger',
        },
      ],
      ['motion-reveal', { duration: '--gestalt-motion-base', easing: '--gestalt-ease-enter' }],
      ['motion-emphasis', { duration: '--gestalt-motion-fast', easing: '--gestalt-ease-move' }],
      ['motion-data', { duration: '--gestalt-motion-slow', easing: '--gestalt-ease-move' }],
      ['motion-navigate', { duration: '--gestalt-motion-base', easing: '--gestalt-ease-move' }],
      ['motion-live', { duration: '--gestalt-motion-slow', easing: '--gestalt-ease-move' }],
      [
        'motion-activity',
        { duration: '--gestalt-motion-activity', easing: '--gestalt-ease-linear' },
      ],
    ]);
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

  it('굵기는 400(옛 regular), 600, 650, 750이다', () => {
    expect(FONT_WEIGHT_TOKENS['--gestalt-weight-regular']).toBe('400');
    expect(WEIGHT_STEP_TOKENS).toEqual({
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

  it('모서리. card 20px은 PR6까지 tile 이름으로 두고 pill은 옛 999px을 그대로 쓴다', () => {
    expect(RADIUS_ROLE_TOKENS).toEqual({
      '--gestalt-radius-tab': '8px',
      '--gestalt-radius-input': '10px',
      '--gestalt-radius-panel': '12px',
      '--gestalt-radius-dialog': '12px',
      '--gestalt-radius-prompt-card': '14px',
      '--gestalt-radius-tile': '20px',
      '--gestalt-radius-map': '22px',
    });
    expect(RADIUS_STEPS['--gestalt-radius-full']).toBe('999px');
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
    const css = shadowThemeCss();
    expect(css.startsWith(`:root{${shadowCssVars('light')}}`)).toBe(true);
    expect(css).toContain(`:root[data-theme="dark"]{${shadowCssVars('dark')}}`);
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
