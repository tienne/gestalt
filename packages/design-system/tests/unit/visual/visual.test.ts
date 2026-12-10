import { describe, expect, it } from 'vitest';
import {
  ACCENT_PRESETS,
  BACKGROUND_PRESETS,
  DEFAULT_THEME,
  contrastRatio,
  mixColor,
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

  it('옅은 상태 바탕은 다섯 역할에만 있고 범주색에는 없다', () => {
    // line-subtle은 테두리 사다리라 옅은 바탕이 아니다
    const keys = Object.keys(resolveColorTheme().colors).filter(
      (k) => k.endsWith('-subtle') && k !== 'line-subtle',
    );
    expect(keys.sort()).toEqual(
      ['accent-subtle', 'danger-subtle', 'info-subtle', 'success-subtle', 'warning-subtle'].sort(),
    );
    expect(keys.filter((k) => k.startsWith('series-'))).toEqual([]);
  });

  it('옅은 상태 바탕은 14%에서 2%씩 줄이고 4% 밑으로 내려가지 않으며 surface와 다르다', () => {
    const ratios: number[] = [];
    for (let a = 0.14; ; a -= 0.02) {
      ratios.push(a);
      if (a <= 0.04) break;
    }
    expect(ratios.map((a) => Math.round(a * 100))).toEqual([14, 12, 10, 8, 6, 4]);
    for (const b of BACKGROUND_PRESETS) {
      for (const a of ACCENT_PRESETS) {
        const { colors } = resolveColorTheme({ background: b.id, accent: a.id });
        for (const role of ['info', 'success', 'warning', 'danger', 'accent']) {
          const subtle = colors[`${role}-subtle`]!;
          expect(subtle).not.toBe(colors.surface);
          const passes = (c: string) =>
            Math.min(contrastRatio(colors.text!, c), contrastRatio(colors[`${role}-text`]!, c)) >=
            4.5;
          const tints = ratios.map((r) => mixColor(colors.surface!, colors[`${role}-fill`]!, r));
          const first = tints.find(passes);
          if (first && first !== colors.surface) {
            expect(subtle).toBe(first);
          } else {
            // 글자색이 표면 네 단계 대비로 맞춰지면서 지금 조합에서는 이 길로 오지 않는다. 와도 대비는 지켜야 한다
            expect(passes(subtle)).toBe(true);
          }
        }
      }
    }
  });

  it('대비 판정은 반올림 전 값으로 해서 4.495 이상 4.5 미만을 통과시키지 않는다', () => {
    const raw = contrastRatio('#7171ad', '#ffffff');
    expect(raw).toBeGreaterThanOrEqual(4.495);
    expect(raw).toBeLessThan(4.5);
    const base = resolveColorTheme({ background: 'white' });
    const colors = {
      ...base.colors,
      'accent-text': '#7171ad',
      'surface-0': '#ffffff',
    };
    const check = checkThemeContrast({ ...base, colors }).checks.find(
      (c) => c.role === 'accent-text' && c.on === 'surface-0',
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

describe('묶음 지도', () => {
  const groups = Array.from({ length: 7 }, (_, i) => ({
    name: `묶음 ${i + 1}`,
    when: `${i + 1}번째 쓰임새`,
    items: [`/cmd-${i + 1}`, `/alt-${i + 1}`],
    ...(i === 0 ? { href: '#g1' } : {}),
  }));

  it('묶음마다 번호와 칩을 순서대로 그리고 계열색은 여섯 개를 돌려 쓴다', async () => {
    const { groupMap } = await import('#design-system/visual/render.js');
    const html = groupMap({ title: '지도', groups });
    expect(html).toContain('data-vs="group-map"');
    expect(html.match(/class="vs-group-n">\d+</g)).toEqual(
      groups.map((_, i) => `class="vs-group-n">${i + 1}<`),
    );
    expect(html.match(/class="vs-group-chip"/g)).toHaveLength(14);
    expect(html).toContain('class="vs-group vs-s1"');
    expect(html).toContain('class="vs-group vs-s6"');
    expect(html.match(/class="vs-group vs-s1"/g)).toHaveLength(2);
  });

  it('href가 있는 묶음만 링크이고 링크 스킴은 걸러진다', async () => {
    const { groupMap } = await import('#design-system/visual/render.js');
    const html = groupMap({ groups });
    expect(html.match(/<a class="vs-group/g)).toHaveLength(1);
    expect(html).toContain('href="#g1"');
    const bad = groupMap({
      groups: [{ name: 'x', when: 'y', items: [], href: 'javascript:alert(1)' }],
    });
    expect(bad).toContain('href="#"');
    expect(bad).not.toMatch(/javascript:/i);
  });

  it('이름과 칩 글자를 이스케이프한다', async () => {
    const { groupMap } = await import('#design-system/visual/render.js');
    const html = groupMap({ groups: [{ name: '<b>', when: '"q"', items: ['<i>'] }] });
    expect(html).not.toContain('<b><');
    expect(html).toContain('&lt;b&gt;');
    expect(html).toContain('&lt;i&gt;');
    expect(html).toContain('&quot;q&quot;');
  });

  it('카탈로그에 흐름 범주로 있다', async () => {
    const { catalogById } = await import('#design-system/visual/catalog.js');
    expect(catalogById('group-map')?.category).toBe('flow-structure');
  });
});
