import { describe, expect, it } from 'vitest';
import { defaultThemeCss } from '#design-system/theme/css.js';
import { digestThemeCss } from '#design-system/theme/theme-color.js';
import {
  BACKGROUND_PRESETS,
  COLOR_CATALOG,
  contrastRatio,
  mixColor,
  onFillColor,
  resolveColorTheme,
} from '#design-system/theme/color.js';
import {
  COMPONENT_TOKENS,
  DESIGN_TOKEN_CSS_VARS,
  DESIGN_TOKENS,
  RADIUS_ROLE_TOKENS,
  SHADOW_TONE_TOKENS,
  SPACE_STEPS,
  TINT_RATIOS,
  TINT_TOKENS,
  TYPE_TOKENS,
  WEIGHT_STEP_TOKENS,
  spaceStepFor,
} from '#design-system/theme/tokens.js';
import { CONTRAST_RULES, checkAllThemes } from '#design-system/visual/contrast.js';

const declared = (css: string, name: string) => new RegExp(`${name}:[^;}]+`).test(css);

describe('디자인 토큰', () => {
  it('간격, 선 primitive가 제안서 값 그대로다', () => {
    expect(SPACE_STEPS).toEqual({
      '--gestalt-space-half': 2,
      '--gestalt-space-1': 4,
      '--gestalt-space-2': 8,
      '--gestalt-space-3': 12,
      '--gestalt-space-4': 16,
      '--gestalt-space-6': 24,
      '--gestalt-space-8': 32,
    });
    expect(DESIGN_TOKENS['--gestalt-stroke-thin']).toBe('1px');
    expect(DESIGN_TOKENS['--gestalt-stroke-base']).toBe('1.5px');
    expect(DESIGN_TOKENS['--gestalt-stroke-strong']).toBe('2.5px');
    expect(DESIGN_TOKENS['--gestalt-dash-pending']).toBeDefined();
  });

  it('모서리 역할 중 16px 이상은 card와 map, 알약뿐이다', () => {
    const large = Object.entries(RADIUS_ROLE_TOKENS)
      .filter(([, v]) => parseFloat(v) >= 16)
      .map(([k]) => k);
    expect(large).toEqual([
      '--gestalt-radius-card',
      '--gestalt-radius-map',
      '--gestalt-radius-pill',
    ]);
  });

  it('굵기 토큰은 400, 600, 650, 750 네 개뿐이다', () => {
    expect(Object.values(WEIGHT_STEP_TOKENS)).toEqual(['400', '600', '650', '750']);
    expect(Object.keys(DESIGN_TOKENS).filter((k) => k.startsWith('--gestalt-weight-'))).toEqual(
      Object.keys(WEIGHT_STEP_TOKENS),
    );
  });

  it('자간은 title, headline, display, eyebrow 단계에만 붙는다', () => {
    expect(Object.keys(TYPE_TOKENS).filter((k) => k.endsWith('-tracking'))).toEqual([
      '--gestalt-type-title-tracking',
      '--gestalt-type-headline-tracking',
      '--gestalt-type-display-tracking',
      '--gestalt-type-eyebrow-tracking',
    ]);
    expect(Object.keys(DESIGN_TOKENS).filter((k) => k.startsWith('--gestalt-tracking-'))).toEqual(
      [],
    );
  });

  it('반투명 채움은 글자색 5%, 2%, 8%이고 배경 밝기에 따라 뒤집힌다', () => {
    expect(TINT_RATIOS).toEqual({
      '--gestalt-tint-badge': 0.05,
      '--gestalt-tint-card': 0.02,
      '--gestalt-tint-input-line': 0.08,
    });
    for (const [name, ratio] of Object.entries(TINT_RATIOS)) {
      expect(TINT_TOKENS[name as keyof typeof TINT_TOKENS]).toBe(
        `color-mix(in srgb, var(--gestalt-color-text-primary) ${Math.round(ratio * 100)}%, transparent)`,
      );
    }
    // color-mix로 섞은 결과를 surface-0 위에 얹은 색. 어두운 배경은 밝아지고 밝은 배경은 어두워진다
    const lum = (hex: string) => contrastRatio(hex, '#000000');
    for (const b of BACKGROUND_PRESETS) {
      const { colors } = resolveColorTheme({ background: b.id });
      const bg = colors['surface-0']!;
      const tinted = mixColor(
        bg,
        colors['text-primary']!,
        TINT_RATIOS['--gestalt-tint-input-line'],
      );
      if (b.light) expect(lum(tinted), b.id).toBeLessThan(lum(bg));
      else expect(lum(tinted), b.id).toBeGreaterThan(lum(bg));
    }
  });

  it('component 토큰은 여섯 개이고 모서리와 그림자 component 토큰은 없다', () => {
    expect(Object.keys(COMPONENT_TOKENS).sort()).toEqual(
      [
        '--gestalt-control-height',
        '--gestalt-control-pressed-bg',
        '--gestalt-focus-ring',
        '--gestalt-layer-popover',
        '--gestalt-layer-dialog',
        '--gestalt-dialog-backdrop',
      ].sort(),
    );
    expect(
      Object.keys(DESIGN_TOKENS).filter((k) => /control-radius|dialog-radius|-shadow$/.test(k)),
    ).toEqual([]);
  });

  it('단계 밖 값은 가까운 단계로, 한가운데면 위 단계로 붙는다', () => {
    expect(spaceStepFor(6)).toBe('--gestalt-space-2');
    expect(spaceStepFor(10)).toBe('--gestalt-space-3');
    expect(spaceStepFor(14)).toBe('--gestalt-space-4');
    expect(spaceStepFor(3)).toBe('--gestalt-space-1');
    expect(spaceStepFor(5)).toBe('--gestalt-space-1');
    expect(spaceStepFor(20)).toBe('--gestalt-space-6');
  });

  it('그림자 단계는 card, raised, panel, tab-active 넷이고 공통 DESIGN_TOKENS에는 그림자가 없다', () => {
    for (const tone of ['light', 'dark'] as const) {
      expect(Object.keys(SHADOW_TONE_TOKENS[tone]), tone).toEqual([
        '--gestalt-shadow-card',
        '--gestalt-shadow-raised',
        '--gestalt-shadow-panel',
        '--gestalt-shadow-tab-active',
      ]);
    }
    expect(Object.keys(DESIGN_TOKENS).filter((k) => k.startsWith('--gestalt-shadow-'))).toEqual([]);
    expect(DESIGN_TOKEN_CSS_VARS).not.toContain('--gestalt-shadow-');
  });

  it('defaultThemeCss와 digestThemeCss가 :root에 토큰을 깐다', () => {
    for (const css of [defaultThemeCss(), digestThemeCss()]) {
      for (const name of Object.keys(DESIGN_TOKENS)) expect(declared(css, name), name).toBe(true);
    }
  });
});

describe('새 색 역할', () => {
  it('surface-raised, border-strong, focus가 해석 결과에 있다', () => {
    const { colors } = resolveColorTheme();
    expect(colors['surface-raised']).toMatch(/^#[0-9A-F]{6}$/);
    expect(colors['border-strong']).toMatch(/^#[0-9A-F]{6}$/);
    expect(colors.focus).toMatch(/^#[0-9A-F]{6}$/);
  });

  it('CONTRAST_RULES에 기준이 걸려 있고 모든 테마가 통과한다', () => {
    const find = (role: string, on: string) =>
      CONTRAST_RULES.find((r) => r.role === role && r.on.includes(on))?.min;
    for (const on of ['surface-0', 'surface-1', 'surface-2', 'surface-3']) {
      expect(find('line-strong', on), on).toBe(3);
      expect(find('focus', on), on).toBe(3);
      expect(find('text-primary', on), on).toBe(4.5);
      expect(find('text-secondary', on), on).toBe(4.5);
      expect(find('text-tertiary', on), on).toBe(COLOR_CATALOG.ladder.floors.tertiary);
      expect(find('text-disabled', on), on).toBe(COLOR_CATALOG.ladder.floors.disabled);
      expect(find('accent-text', on), on).toBe(4.5);
      expect(find('accent-fill', on), on).toBe(3);
    }
    // line-subtle은 장식용 구분이라 기준이 없다
    expect(CONTRAST_RULES.some((r) => r.role === 'line-subtle')).toBe(false);
    for (const s of ['info', 'success', 'warning', 'danger', 'accent']) {
      expect(find('text', `${s}-subtle`)).toBe(4.5);
      expect(find(`${s}-text`, `${s}-subtle`)).toBe(4.5);
    }
    expect(CONTRAST_RULES).toHaveLength(44);
    expect(checkAllThemes().failures).toEqual([]);
  });

  it('onFill을 API로 내서 채운 면 위 글자색을 해석기와 같은 규칙으로 고른다', () => {
    const { colors } = resolveColorTheme();
    expect(onFillColor(colors['accent-fill']!)).toBe(colors['on-accent']);
    for (const fill of ['#FFFFFF', '#000000', '#808080', '#3366CC']) {
      expect(contrastRatio(onFillColor(fill), fill)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
