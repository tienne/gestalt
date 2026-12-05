import { describe, expect, it } from 'vitest';
import { defaultThemeCss } from '#design-system/theme/css.js';
import { digestThemeCss } from '#design-system/theme/theme-color.js';
import {
  COLOR_CATALOG,
  contrastRatio,
  onFillColor,
  resolveColorTheme,
} from '#design-system/theme/color.js';
import {
  COMPONENT_TOKENS,
  DESIGN_TOKEN_CSS_VARS,
  DESIGN_TOKENS,
  RADIUS_STEPS,
  RADIUS_TOKENS,
  SHADOW_TOKENS,
  SPACE_STEPS,
  spaceStepFor,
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
      '--gestalt-radius-md': '8px',
      '--gestalt-radius-lg': '12px',
      '--gestalt-radius-full': '999px',
    });
    expect(DESIGN_TOKENS['--gestalt-stroke-thin']).toBe('1px');
    expect(DESIGN_TOKENS['--gestalt-stroke-base']).toBe('1.5px');
    expect(DESIGN_TOKENS['--gestalt-stroke-strong']).toBe('2.5px');
    expect(DESIGN_TOKENS['--gestalt-dash-pending']).toBeDefined();
  });

  it('semantic 모서리는 primitive를 가리킨다', () => {
    expect(RADIUS_TOKENS).toEqual({
      '--gestalt-radius-control': 'var(--gestalt-radius-sm)',
      '--gestalt-radius-card': 'var(--gestalt-radius-md)',
      '--gestalt-radius-panel': 'var(--gestalt-radius-lg)',
      '--gestalt-radius-overlay': 'var(--gestalt-radius-lg)',
      '--gestalt-radius-pill': 'var(--gestalt-radius-full)',
    });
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

  it('활성 그림자는 info-fill 1px 테두리에 overlay 그림자를 겹친다', () => {
    expect(SHADOW_TOKENS['--gestalt-shadow-active']).toBe(
      '0 0 0 1px var(--gestalt-color-info-fill), var(--gestalt-shadow-overlay)',
    );
    expect(DESIGN_TOKEN_CSS_VARS).toContain(
      '--gestalt-shadow-active:0 0 0 1px var(--gestalt-color-info-fill), var(--gestalt-shadow-overlay)',
    );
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
