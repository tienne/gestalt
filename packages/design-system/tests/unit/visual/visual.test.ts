import { describe, expect, it } from 'vitest';
import {
  ACCENT_PRESETS,
  BACKGROUND_PRESETS,
  DEFAULT_THEME,
  contrastRatio,
  resolveColorTheme,
  updateSelection,
} from '#design-system/theme/color.js';
import { checkAllThemes, checkThemeContrast } from '#design-system/visual/contrast.js';
import {
  VISUAL_STEP_JS,
  WIDGET_RUNTIME_JS,
  themeRuntimeJs,
} from '#design-system/visual/runtime.js';

describe('컬러 시스템', () => {
  it('배경 6개와 강조색 34개를 따로 고른다', () => {
    expect(BACKGROUND_PRESETS).toHaveLength(6);
    expect(ACCENT_PRESETS).toHaveLength(34);
    const other = ACCENT_PRESETS.find((a) => a.id !== 'orange-red')!.id;
    expect(
      updateSelection({ background: 'paper', accent: 'orange-red' }, { accent: other }),
    ).toEqual({ background: 'paper', accent: other });
    expect(
      updateSelection({ background: 'paper', accent: other }, { background: 'white' }),
    ).toEqual({ background: 'white', accent: other });
    expect(updateSelection({ background: 'paper', accent: other }, { background: 'nope' })).toEqual(
      { background: 'paper', accent: other },
    );
  });

  it('기본값은 차콜 배경과 시안 강조색이다', () => {
    const t = resolveColorTheme();
    expect(DEFAULT_THEME).toEqual({ background: 'charcoal', accent: 'cyan' });
    expect(t.colors.background).toBe('#171717');
    expect(t.colors['accent-fill']).toBe('#62D3EA');
  });

  it('204개 테마 전부 역할별 대비 기준을 넘는다', () => {
    const s = checkAllThemes();
    expect(s.themes).toBe(204);
    expect(s.failures).toEqual([]);
  });

  it('대비 판정은 반올림 전 값으로 해서 4.495 이상 4.5 미만을 통과시키지 않는다', () => {
    const raw = contrastRatio('#7171ad', '#ffffff');
    expect(raw).toBeGreaterThanOrEqual(4.495);
    expect(raw).toBeLessThan(4.5);
    const base = resolveColorTheme({ background: 'white' });
    const colors = {
      ...base.colors,
      'accent-text': '#7171ad',
      background: '#ffffff',
      surface: '#ffffff',
    };
    const check = checkThemeContrast({ ...base, colors }).checks.find(
      (c) => c.role === 'accent-text' && c.on === 'background',
    )!;
    expect(check.ratio).toBe(4.5);
    expect(check.pass).toBe(false);
  });
});

describe('공통 런타임', () => {
  it('런타임 문자열은 ES5 스크립트로 해석된다', () => {
    for (const src of [VISUAL_STEP_JS, WIDGET_RUNTIME_JS, themeRuntimeJs()]) {
      expect(() => new Function(src)).not.toThrow();
    }
  });
});

describe('렌더러 링크 스킴', () => {
  it('출처와 인용 링크는 허용한 스킴만 남기고 나머지는 #으로 바꾼다', async () => {
    const { quoteCard, sourceCite } = await import('#design-system/visual/render.js');
    const quote = quoteCard({ quote: 'q', source: { label: 's', href: 'javascript:alert(1)' } });
    const cite = sourceCite({
      text: 't',
      cites: [
        { label: 'a', href: 'JavaScript:alert(1)' },
        { label: 'b', href: 'https://example.com/x' },
      ],
    });
    expect(quote).toContain('href="#"');
    expect(quote + cite).not.toMatch(/javascript:/i);
    expect(cite).toContain('href="https://example.com/x"');
  });

  it('루트 상대 경로만 통과하고 다른 호스트로 나가는 경로는 #으로 바꾼다', async () => {
    const { sourceCite } = await import('#design-system/visual/render.js');
    const hrefOf = (href: string) =>
      sourceCite({ text: 't', cites: [{ label: 'a', href }] }).match(/href="([^"]*)"/)![1];
    for (const h of [
      '//evil.example',
      '/\\evil.example',
      '/\t/evil.example',
      '/\n\\evil.example',
    ]) {
      expect(hrefOf(h), JSON.stringify(h)).toBe('#');
    }
    expect(hrefOf('/docs/a')).toBe('/docs/a');
  });
});
