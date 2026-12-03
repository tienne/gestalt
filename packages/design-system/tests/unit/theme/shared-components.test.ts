import { describe, expect, it } from 'vitest';
import {
  BADGE_CSS,
  CARD_CSS,
  DIGEST_VAR_BRIDGE,
  SHARED_COMPONENT_CSS,
  TAB_CSS,
  TABLE_CSS,
  VISUAL_CSS,
} from '#design-system/theme/css.js';
import { resolveColorTheme } from '#design-system/theme/color.js';

describe('카드, 표, 탭 공통 CSS', () => {
  it('세 화면이 싣는 묶음은 배지, 카드, 표, 탭을 다 담는다', () => {
    expect(SHARED_COMPONENT_CSS).toBe(BADGE_CSS + CARD_CSS + TABLE_CSS + TAB_CSS);
  });

  it('공통 컴포넌트는 숫자 대신 토큰을 읽는다', () => {
    // 카드 묶음의 최소 폭(180px)은 칸 나눔 기준이라 간격 토큰 대상이 아니다
    for (const css of [CARD_CSS, TABLE_CSS, TAB_CSS]) {
      expect(css.replace('minmax(180px,1fr)', '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|\d+px/i);
    }
  });

  it('탭은 선택 상태를 ARIA 속성으로 읽는다', () => {
    expect(TAB_CSS).toContain('[aria-selected="true"]');
    expect(TAB_CSS).toContain('[aria-current="page"]');
    expect(TAB_CSS).not.toMatch(/\.(sel|active|is-selected)\b/);
  });

  it('공통 시각화 CSS도 같은 카드, 표, 탭 규칙을 한 번만 싣는다', () => {
    for (const css of [CARD_CSS, TABLE_CSS, TAB_CSS]) expect(VISUAL_CSS).toContain(css);
    expect(VISUAL_CSS.match(/(?<![\w>+ -])\.vs-card\{/g)).toHaveLength(1);
    expect(VISUAL_CSS.match(/(?<![\w>+ -])\.vs-table\{/g)).toHaveLength(1);
    expect(VISUAL_CSS.match(/(?<![\w>+ -])\.vs-tabs\{/g)).toHaveLength(1);
  });
});

describe('칩 별칭', () => {
  it('--chip은 surface-raised를 읽고 --card는 surface를 읽는다', () => {
    expect(DIGEST_VAR_BRIDGE).toContain('--chip:var(--gestalt-color-surface-raised)');
    expect(DIGEST_VAR_BRIDGE).toContain('--card:var(--gestalt-color-surface)');
  });

  it.each([
    ['paper', 'light'],
    ['charcoal', 'dark'],
  ] as const)('%s 배경에서 칩과 카드는 다른 색으로 풀린다', (background, tone) => {
    const theme = resolveColorTheme({ background, accent: 'cyan' });
    expect(theme.tone).toBe(tone);
    const raised = theme.colors['surface-raised'];
    expect(raised).toMatch(/^#[0-9a-f]{6}$/i);
    expect(raised).not.toBe(theme.colors.surface);
  });
});
