import { describe, expect, it } from 'vitest';
import { SHARED_COMPONENT_CSS, VISUAL_CSS } from '#design-system/theme/css.js';
import { THEME_POP_CSS } from '#design-system/theme/graph-theme.js';
import { BLICK_CSS, BLICK_STAGE_CSS } from '#design-system/ui/blick/css.js';
import { TABS_CSS } from '#design-system/ui/blick/tabs.js';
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
  it('굵기는 regular, semibold, bold, heavy 토큰만 쓰고 날값이 없다', () => {
    const bad = SKIN.flatMap(({ sel, decls }) => {
      const w = decls.get('font-weight');
      if (w === undefined || /^var\(--gestalt-weight-(regular|semibold|bold|heavy)\)$/.test(w))
        return [];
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

  it('모서리는 역할 토큰(tab, input, panel, dialog, prompt-card, card, map, pill)과 0, 원(50%)만 쓴다', () => {
    const ok =
      /^(var\(--gestalt-radius-(tab|input|panel|dialog|prompt-card|card|map|pill)\)|0|50%)$/;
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
    const active = /(\.vs-focus|\.is-focus|\.vs-src a|\.vs-cite)(?![\w-])/;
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

  it('공용 CSS와 blick 화면에서 글자 크기가 title, headline, display 단계면 같은 단계의 자간 토큰을 붙인다', () => {
    const order = ['eyebrow', 'caption', 'body', 'title', 'headline', 'display'];
    const tracked = ['title', 'headline', 'display'];
    let seen = 0;
    for (const { sel, decls } of [...SKIN, ...rules(BLICK_CSS)]) {
      const size = decls.get('font-size') ?? '';
      const single = /^var\(--gestalt-type-(\w+)-size\)$/.exec(size)?.[1];
      // clamp는 큰 쪽 단계의 자간을 따른다(docs/design-system.md 직접 적은 값 표)
      const ends =
        /^clamp\(var\(--gestalt-type-(\w+)-size\),[^,]+,var\(--gestalt-type-(\w+)-size\)\)$/.exec(
          size,
        );
      let step = single;
      if (ends) {
        const lo = order.indexOf(ends[1]!);
        const hi = order.indexOf(ends[2]!);
        if (lo < 0 || hi < 0) expect.fail(`${sel} clamp 끝 단계를 모른다: ${size}`);
        step = order[Math.max(lo, hi)];
      }
      if (step && tracked.includes(step)) {
        expect(decls.get('letter-spacing'), sel).toBe(`var(--gestalt-type-${step}-tracking)`);
        seen++;
      }
      // 토큰을 걷어내고 남은 날값이 title 단계(17px) 이상이면 단계 토큰으로 옮겨야 한다
      const raw = [...size.replace(/var\([^)]*\)/g, '').matchAll(/(\d+(?:\.\d+)?)px/g)].map((m) =>
        Number(m[1]),
      );
      expect(
        raw.filter((px) => px >= 17),
        `${sel} ${size}`,
      ).toEqual([]);
    }
    expect(seen).toBeGreaterThanOrEqual(8);
  });

  it('링이나 패널, 활성 탭 그림자로 윤곽을 그리는 선택자는 강제 색 모드에서 border를 되살린다', () => {
    const forced = /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{((?:[^{}]*\{[^{}]*\})*)\}/g;
    for (const [name, css] of Object.entries({ UI_CSS, BLICK_CSS })) {
      const restored = new Set(
        [...css.matchAll(forced)].flatMap((m) =>
          rules(m[1]!)
            .filter(({ decls }) => decls.get('border') === 'var(--gestalt-stroke-thin) solid')
            .flatMap(({ sel }) => sel.split(',').map((s) => s.trim())),
        ),
      );
      expect(
        restored.size,
        `${name}에서 border를 되살린 forced-colors 블록을 못 찾았다`,
      ).toBeGreaterThan(0);
      const outlined = rules(css.replace(forced, '')).flatMap(({ sel, decls }) =>
        /var\(--gestalt-(ring|shadow-panel|shadow-tab-active)\)/.test(decls.get('box-shadow') ?? '')
          ? sel.split(',').map((s) => s.trim())
          : [],
      );
      expect(outlined.length).toBeGreaterThan(0);
      expect(
        outlined.filter((s) => !restored.has(s)),
        name,
      ).toEqual([]);
    }
  });

  it('공용 CSS와 ui 조각, blick 화면 CSS에 PR6에서 지울 옛 토큰 이름이 다시 나오지 않는다', () => {
    const css = [
      UI_CSS,
      SHARED_COMPONENT_CSS,
      VISUAL_CSS,
      THEME_POP_CSS,
      BLICK_CSS,
      BLICK_STAGE_CSS,
      TABS_CSS,
    ].join('');
    const legacy =
      /--gestalt-(?:radius-(?:sm|md|lg|full|control|badge)|weight-(?:medium|strong)|font-size-\d+|text-(?:caption|body|title|headline|display)|tracking-(?:display|title|body)|shadow-(?:overlay|edge|active)|popover-shadow|motion-(?:fast|base|slow)|ease-(?:enter|move))(?![\w-])/g;
    expect([...css.matchAll(legacy)].map((m) => m[0])).toEqual([]);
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
