import { describe, expect, it } from 'vitest';
import { SHARED_COMPONENT_CSS, VISUAL_CSS } from '#design-system/theme/css.js';
import { trackingFor } from '#design-system/theme/tokens.js';
import { BUTTON_CSS, UI_CSS } from '#design-system/ui/css.js';

type Rule = { sel: string; decls: Map<string, string> };

/** 안쪽 블록만 뽑는다. @media 안 규칙도 선택자와 본문으로 나온다 */
function rules(css: string): Rule[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => {
    const decls = new Map<string, string>();
    for (const d of m[2]!.split(';')) {
      const i = d.indexOf(':');
      if (i > 0) decls.set(d.slice(0, i).trim(), d.slice(i + 1).trim());
    }
    return { sel: m[1]!.trim(), decls };
  });
}

const SKIN = rules(UI_CSS + SHARED_COMPONENT_CSS + VISUAL_CSS);
const UI = rules(UI_CSS);

describe('Linear 원칙 스킨', () => {
  it('굵기는 400, 510, 590 토큰만 쓰고 600 이상 날값이 없다', () => {
    const bad = SKIN.flatMap(({ sel, decls }) => {
      const w = decls.get('font-weight');
      if (w === undefined || w.startsWith('var(--gestalt-weight-')) return [];
      return ['400', 'normal'].includes(w) ? [] : [`${sel} ${w}`];
    });
    expect(bad).toEqual([]);
  });

  it('버튼 상태 조건은 :where() 밖에 붙어 기능 그룹의 클래스 하나보다 높다', () => {
    // 기본 규칙만 클래스 하나와 같다. 상태 모양을 바꾸려면 기능 그룹도 같은 상태를 붙여야 한다(docs/design-system.md)
    const sels = rules(BUTTON_CSS).flatMap(({ sel }) => sel.split(','));
    for (const state of [
      ':hover',
      '[aria-pressed="true"]',
      '[aria-disabled="true"]',
      ':disabled',
      ':not([aria-pressed="true"])',
    ]) {
      const hit = sels.filter((x) => x.includes(state));
      expect(hit.length, state).toBeGreaterThan(0);
      for (const x of hit) expect(x.replace(/:where\([^)]*\)/g, ''), x).toContain(state);
    }
  });

  it('모서리는 네 토큰(control, card, pill, badge)과 0, 원(50%)만 쓴다', () => {
    const ok = /^(var\(--gestalt-radius-(control|card|pill|badge)\)|0|50%)$/;
    const bad = SKIN.flatMap(({ sel, decls }) => {
      const r = decls.get('border-radius');
      if (r === undefined) return [];
      return r.split(/\s+(?![^(]*\))/).every((v) => ok.test(v)) ? [] : [`${sel} ${r}`];
    });
    expect(bad).toEqual([]);
  });

  it('바깥 그림자는 팝오버와 대화상자에만 있다', () => {
    const outer = SKIN.filter(({ decls }) => {
      const s = decls.get('box-shadow');
      return s !== undefined && s !== 'none' && !s.startsWith('inset');
    }).map((r) => r.sel);
    expect(outer.sort()).toEqual(
      [
        ':where([data-scope="dialog"])[data-part="content"]',
        ':where([data-scope="popover"])[data-part="content"]',
      ].sort(),
    );
  });

  it('시각화 CSS는 강조색을 활성 표시와 링크에만 쓰고 장식 테두리와 글자색에는 쓰지 않는다', () => {
    const active = /vs-focus|is-focus|is-on|is-last|vs-donut-arc|\.vs-src a|\.vs-cite/;
    const misuse = rules(VISUAL_CSS).flatMap(({ sel, decls }) =>
      [...decls]
        .filter(([k, val]) => !k.startsWith('--') && /accent-(fill|text)|on-accent/.test(val))
        .filter(() => !active.test(sel))
        .map(([k]) => `${sel} ${k}`),
    );
    expect(misuse).toEqual([]);
  });

  it('버튼, 카드, 글자 규칙에 그라데이션이 없다', () => {
    expect(UI_CSS + SHARED_COMPONENT_CSS + VISUAL_CSS).not.toMatch(/gradient\(/);
  });

  it('글자 크기가 자간 구간(15px, 20~32px, 48px 이상)에 들면 그 자간 토큰을 붙인다', () => {
    let seen = 0;
    for (const { sel, decls } of SKIN) {
      const size = decls.get('font-size');
      if (!size) continue;
      // clamp는 최솟값과 최댓값이 같은 구간에 들 때만 본다
      const px = [...size.matchAll(/(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
      if (px.length === 0) continue;
      const kinds = new Set(px.map(trackingFor));
      const kind = kinds.size === 1 ? [...kinds][0] : null;
      if (!kind) continue;
      expect(decls.get('letter-spacing'), sel).toBe(`var(${kind})`);
      seen++;
    }
    expect(seen).toBeGreaterThanOrEqual(5);
  });

  it('ui 조각 규칙은 data-scope와 data-part로 고르고 .ui-* 클래스를 쓰지 않는다', () => {
    const base = new Set([':focus-visible', '.sr-only']);
    for (const { sel } of UI) {
      if (base.has(sel)) continue;
      for (const one of sel.split(',')) {
        expect(one, one).toContain('[data-scope="');
        expect(one, one).toContain('[data-part="');
      }
    }
    expect(UI_CSS).not.toMatch(/\.ui-/);
    // 상태는 ARIA가 없을 때 data-state와 data-tone으로 고른다
    expect(UI_CSS).toContain('[data-state="');
    expect(UI_CSS).toContain('[data-tone="');
  });

  it('입력칸 테두리는 반투명 8% 토큰이고 배지와 단계 띠 바탕은 5% 토큰이다', () => {
    const field = UI.find((r) => r.sel === ':where([data-scope="field"])[data-part="root"]')!;
    expect(field.decls.get('border')).toContain('var(--gestalt-tint-input-line)');
    const step = UI.find((r) => r.sel === ':where([data-scope="steps"])[data-part="item"]')!;
    expect(step.decls.get('background')).toBe('var(--gestalt-tint-badge)');
    const badge = rules(SHARED_COMPONENT_CSS).find((r) => r.sel === '.vs-badge')!;
    expect(badge.decls.get('background')).toBe('var(--gestalt-tint-badge)');
  });
});
