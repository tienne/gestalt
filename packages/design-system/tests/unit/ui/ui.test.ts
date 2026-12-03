import { describe, expect, it } from 'vitest';
import {
  BUTTON_CSS,
  DIALOG_CSS,
  DISCLOSURE_CSS,
  EMPTY_CSS,
  FIELD_CSS,
  POPOVER_CSS,
  TOGGLE_GROUP_CSS,
  UI_CSS,
} from '#design-system/ui/css.js';
import { disclosureHtml, toggleGroupHtml } from '#design-system/ui/html.js';

describe('일반 UI CSS', () => {
  it('포커스 링 규칙이 맨 앞에 오고 component 토큰을 읽는다', () => {
    expect(UI_CSS.startsWith(':focus-visible{outline:var(--gestalt-focus-ring)')).toBe(true);
  });

  it('sr-only와 버튼, 토글 묶음, 입력칸, 선택을 다 담는다', () => {
    for (const sel of [
      '.sr-only{',
      '.ui-button{',
      '.ui-toggle-group{',
      '.ui-input',
      '.ui-select',
    ]) {
      expect(UI_CSS).toContain(sel);
    }
    expect(UI_CSS.match(/\.sr-only\{/g)).toHaveLength(1);
  });

  it('컴포넌트는 숫자 대신 토큰을 읽는다', () => {
    // sr-only의 1px은 숨김 기법이라 모양 값이 아니어서 컴포넌트 묶음만 본다
    for (const css of [
      BUTTON_CSS,
      TOGGLE_GROUP_CSS,
      FIELD_CSS,
      DISCLOSURE_CSS,
      POPOVER_CSS,
      DIALOG_CSS,
      EMPTY_CSS,
    ]) {
      expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|\d+px/i);
    }
  });

  it('상태는 클래스가 아니라 ARIA 속성으로 고른다', () => {
    expect(BUTTON_CSS).toContain('[aria-pressed="true"]');
    expect(BUTTON_CSS).toContain('[aria-disabled="true"]');
    expect(BUTTON_CSS).toContain('var(--gestalt-control-pressed-bg)');
    // 조용한 버튼 규칙이 눌림 바탕을 덮지 않는다
    expect(BUTTON_CSS).not.toMatch(/\.is-quiet\{[^}]*background/);
    expect(UI_CSS).not.toMatch(/\.(?:is-)?(?:active|selected|pressed|disabled)\b/);
  });

  it('대화상자와 팝오버는 층과 뒷배경, 그림자를 component 토큰으로 읽는다', () => {
    expect(DIALOG_CSS).toContain('.ui-dialog::backdrop{background:var(--gestalt-dialog-backdrop)}');
    expect(DIALOG_CSS).toContain('z-index:var(--gestalt-layer-dialog)');
    expect(DIALOG_CSS).toContain('border-radius:var(--gestalt-radius-overlay)');
    expect(POPOVER_CSS).toContain('z-index:var(--gestalt-layer-popover)');
    expect(POPOVER_CSS).toContain('box-shadow:var(--gestalt-popover-shadow)');
    expect(POPOVER_CSS).toContain('var(--gestalt-color-surface-raised)');
  });

  it('클래스 이름은 sr-only를 빼면 전부 .ui-로 시작한다', () => {
    const classes = new Set(
      [...UI_CSS.matchAll(/\.([a-z][\w-]*)/g)].map((m) => m[1]!).filter((c) => !/^is-/.test(c)),
    );
    classes.delete('sr-only');
    for (const c of classes) expect(c.startsWith('ui-')).toBe(true);
  });
});

describe('toggleGroupHtml', () => {
  it('묶음에 이름을 달고 버튼마다 눌림 상태를 둔다', () => {
    const html = toggleGroupHtml('보기', [
      { label: '쪽', pressed: true, data: { view: 'pages' } },
      { label: '글', data: { view: 'text' } },
    ]);
    expect(html).toBe(
      '<div class="ui-toggle-group" role="group" aria-label="보기">' +
        '<button type="button" class="ui-button" aria-pressed="true" data-view="pages">쪽</button>' +
        '<button type="button" class="ui-button" aria-pressed="false" data-view="text">글</button>' +
        '</div>',
    );
  });

  it('화면 클래스를 덧붙일 수 있다', () => {
    expect(toggleGroupHtml('x', [], { className: 'w-toggle' })).toContain(
      'class="ui-toggle-group w-toggle"',
    );
  });

  it('라벨과 data 값을 이스케이프한다', () => {
    const html = toggleGroupHtml('<b>"', [{ label: '<i>&', data: { k: '"><x' } }]);
    expect(html).toContain('aria-label="&lt;b&gt;&quot;"');
    expect(html).toContain('>&lt;i&gt;&amp;</button>');
    expect(html).toContain('data-k="&quot;&gt;&lt;x"');
  });

  it('data 키가 속성 이름 꼴이 아니면 던진다', () => {
    for (const key of ['x y', '"onclick', 'A', '1a', '']) {
      expect(() => toggleGroupHtml('x', [{ label: 'a', data: { [key]: 'v' } }])).toThrow();
    }
  });
});

describe('disclosureHtml', () => {
  it('details와 summary로 접기를 만들고 화면 클래스와 id를 덧붙인다', () => {
    expect(disclosureHtml('<b>제목</b>', '<p>본문</p>', { className: 'ctx-card', id: 'c-1' })).toBe(
      '<details class="ui-disclosure ctx-card" id="c-1"><summary><b>제목</b></summary><p>본문</p></details>',
    );
  });

  it('작은 접기와 열린 상태를 고를 수 있고 id를 이스케이프한다', () => {
    const html = disclosureHtml('원문', '', { quiet: true, open: true, id: '"x' });
    expect(html).toBe(
      '<details class="ui-disclosure is-quiet" id="&quot;x" open><summary>원문</summary></details>',
    );
  });
});
