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
  FONT_WEIGHT_TOKENS,
  RADIUS_STEPS,
  RADIUS_TOKENS,
  SHADOW_TOKENS,
  SPACE_STEPS,
  TINT_RATIOS,
  TINT_TOKENS,
  TRACKING_TOKENS,
  spaceStepFor,
  trackingFor,
} from '#design-system/theme/tokens.js';
import { CONTRAST_RULES, checkAllThemes } from '#design-system/visual/contrast.js';

const declared = (css: string, name: string) => new RegExp(`${name}:[^;}]+`).test(css);

describe('디자인 토큰', () => {
  it('간격, 모서리, 선 primitive가 제안서 값 그대로다', () => {
    expect(SPACE_STEPS).toEqual({
      '--gestalt-space-half': 2,
      '--gestalt-space-1': 4,
      '--gestalt-space-2': 8,
      '--gestalt-space-3': 12,
      '--gestalt-space-4': 16,
      '--gestalt-space-6': 24,
      '--gestalt-space-8': 32,
    });
    expect(RADIUS_STEPS).toEqual({
      '--gestalt-radius-sm': '4px',
      '--gestalt-radius-md': '6px',
      '--gestalt-radius-lg': '12px',
      '--gestalt-radius-full': '999px',
    });
    expect(DESIGN_TOKENS['--gestalt-stroke-thin']).toBe('1px');
    expect(DESIGN_TOKENS['--gestalt-stroke-base']).toBe('1.5px');
    expect(DESIGN_TOKENS['--gestalt-stroke-strong']).toBe('2.5px');
    expect(DESIGN_TOKENS['--gestalt-dash-pending']).toBeDefined();
  });

  it('semantic 모서리는 control 6, card 12, pill full, badge 4 네 개뿐이다', () => {
    expect(RADIUS_TOKENS).toEqual({
      '--gestalt-radius-control': 'var(--gestalt-radius-md)',
      '--gestalt-radius-card': 'var(--gestalt-radius-lg)',
      '--gestalt-radius-pill': 'var(--gestalt-radius-full)',
      '--gestalt-radius-badge': 'var(--gestalt-radius-sm)',
    });
    const px = (name: keyof typeof RADIUS_TOKENS) =>
      RADIUS_STEPS[RADIUS_TOKENS[name].slice(4, -1) as keyof typeof RADIUS_STEPS];
    expect(px('--gestalt-radius-control')).toBe('6px');
    expect(px('--gestalt-radius-card')).toBe('12px');
    expect(px('--gestalt-radius-badge')).toBe('4px');
    for (const v of Object.values(RADIUS_STEPS)) {
      if (v !== '999px') expect(parseFloat(v), v).toBeLessThan(16);
    }
  });

  it('굵기 토큰은 400, 510, 590 세 개뿐이다', () => {
    expect(Object.values(FONT_WEIGHT_TOKENS)).toEqual(['400', '510', '590']);
    expect(DESIGN_TOKENS['--gestalt-weight-strong']).toBe('590');
  });

  it('자간은 48px 이상, 20~32px, 15px에만 붙는다', () => {
    expect(TRACKING_TOKENS).toEqual({
      '--gestalt-tracking-display': '-0.022em',
      '--gestalt-tracking-title': '-0.012em',
      '--gestalt-tracking-body': '-0.011em',
    });
    expect(trackingFor(48)).toBe('--gestalt-tracking-display');
    expect(trackingFor(64)).toBe('--gestalt-tracking-display');
    expect(trackingFor(20)).toBe('--gestalt-tracking-title');
    expect(trackingFor(32)).toBe('--gestalt-tracking-title');
    expect(trackingFor(15)).toBe('--gestalt-tracking-body');
    for (const n of [11, 12, 13, 14, 16, 18, 33, 40]) expect(trackingFor(n), String(n)).toBeNull();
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

  it('component 토큰은 일곱 개이고 모서리 component 토큰은 없다', () => {
    expect(Object.keys(COMPONENT_TOKENS).sort()).toEqual(
      [
        '--gestalt-control-height',
        '--gestalt-control-pressed-bg',
        '--gestalt-focus-ring',
        '--gestalt-popover-shadow',
        '--gestalt-layer-popover',
        '--gestalt-layer-dialog',
        '--gestalt-dialog-backdrop',
      ].sort(),
    );
    expect(
      Object.keys(DESIGN_TOKENS).filter((k) => /control-radius|dialog-radius/.test(k)),
    ).toEqual([]);
  });

  it('primitive와 semantic이 같은 이름을 쓰지 않는다', () => {
    const radiusTails = Object.keys(RADIUS_STEPS).map((k) => k.replace('--gestalt-radius-', ''));
    const semanticTails = Object.keys(RADIUS_TOKENS).map((k) => k.replace('--gestalt-radius-', ''));
    expect(radiusTails.filter((t) => semanticTails.includes(t))).toEqual([]);
  });

  it('단계 밖 값은 가까운 단계로, 한가운데면 위 단계로 붙는다', () => {
    expect(spaceStepFor(6)).toBe('--gestalt-space-2');
    expect(spaceStepFor(10)).toBe('--gestalt-space-3');
    expect(spaceStepFor(14)).toBe('--gestalt-space-4');
    expect(spaceStepFor(3)).toBe('--gestalt-space-1');
    expect(spaceStepFor(5)).toBe('--gestalt-space-1');
    expect(spaceStepFor(20)).toBe('--gestalt-space-6');
  });

  it('활성 그림자는 info-fill 헤어라인 고리만 두고 바깥 그림자를 겹치지 않는다', () => {
    expect(SHADOW_TOKENS['--gestalt-shadow-active']).toBe(
      '0 0 0 var(--gestalt-hairline) var(--gestalt-color-info-fill)',
    );
    expect(DESIGN_TOKEN_CSS_VARS).toContain(
      '--gestalt-shadow-active:0 0 0 var(--gestalt-hairline) var(--gestalt-color-info-fill)',
    );
  });

  it('바깥으로 번지는 그림자 토큰은 overlay 하나뿐이고 edge는 안쪽 헤어라인이다', () => {
    expect(Object.keys(SHADOW_TOKENS)).not.toContain('--gestalt-shadow-raised');
    const spread = Object.entries(SHADOW_TOKENS).filter(
      ([, val]) => !val.startsWith('inset') && !val.startsWith('0 0 0 '),
    );
    expect(spread.map(([k]) => k)).toEqual(['--gestalt-shadow-overlay']);
    expect(SHADOW_TOKENS['--gestalt-shadow-edge']).toMatch(/^inset /);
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
