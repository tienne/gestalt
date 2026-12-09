import { describe, expect, it } from 'vitest';
import { COLOR_CATALOG } from '#design-system/theme/color.js';
import { digestThemeCss } from '#design-system/theme/theme-color.js';
import { DESIGN_TOKENS } from '#design-system/theme/tokens.js';
import {
  WARM_PAPER_ROLES,
  checkWarmPaperContrast,
  resolveWarmPaperTheme,
  warmPaperExtraVars,
  warmPaperRoleVar,
  warmPaperThemeCss,
} from '#design-system/theme/warm-paper.js';

describe('종이 톤 변형', () => {
  it('밝은 톤과 어두운 톤 모두 대비 하한을 넘는다', () => {
    const fails = checkWarmPaperContrast().filter((c) => c.ratio < c.min);
    expect(fails).toEqual([]);
  });

  it('기본 카탈로그에 프리셋을 더하지 않아 기존 뷰어 색이 그대로다', () => {
    const ids = COLOR_CATALOG.backgrounds.map((b) => b.id);
    expect(ids).not.toContain('cream');
    expect(ids).not.toContain('dusk');
    expect(digestThemeCss()).not.toContain('--gestalt-color-mark');
  });

  it('밝은 톤은 :root에, 어두운 톤은 미디어 쿼리와 data-theme="dark"에 깐다', () => {
    const css = warmPaperThemeCss();
    const light = resolveWarmPaperTheme('light').colors['surface-0']!;
    const dark = resolveWarmPaperTheme('dark').colors['surface-0']!;
    expect(css).toMatch(new RegExp(`^:root\\{[^}]*--gestalt-color-surface-0:${light}`));
    expect(css).toContain('@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){');
    expect(css).toContain(`:root[data-theme="dark"]{`);
    expect(css.split(`--gestalt-color-surface-0:${dark}`)).toHaveLength(3);
    expect(css.match(/(?<!prefers-)color-scheme:(light|dark)/g)).toEqual([
      'color-scheme:light',
      'color-scheme:dark',
      'color-scheme:dark',
    ]);
  });

  it('역할 색 다섯과 mark, sheet를 톤마다 싣는다', () => {
    for (const tone of ['light', 'dark'] as const) {
      const vars = warmPaperExtraVars(tone);
      for (const role of WARM_PAPER_ROLES) expect(vars[warmPaperRoleVar(role)]).toMatch(/^#/);
      expect(vars['--gestalt-color-mark']).toMatch(/^#/);
      expect(vars['--gestalt-color-sheet']).toMatch(/^#/);
    }
    expect(warmPaperExtraVars('light')['--gestalt-color-sheet']).not.toBe(
      warmPaperExtraVars('dark')['--gestalt-color-sheet'],
    );
  });

  it('세리프 글꼴과 제목 크기 토큰이 있다', () => {
    expect(DESIGN_TOKENS['--gestalt-font-serif']).toMatch(/serif$/);
    expect(DESIGN_TOKENS['--gestalt-font-serif']).not.toMatch(/url\(|https?:/);
    expect(DESIGN_TOKENS['--gestalt-text-display']).toBe('var(--gestalt-font-size-40)');
    expect(DESIGN_TOKENS['--gestalt-text-headline']).toBe('var(--gestalt-font-size-28)');
  });
});
