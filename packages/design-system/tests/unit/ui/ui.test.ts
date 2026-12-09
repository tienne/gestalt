import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  AGO_CSS,
  BUTTON_CSS,
  DIALOG_CSS,
  DISCLOSURE_CSS,
  EMPTY_CSS,
  FIELD_CSS,
  POPOVER_CSS,
  STEPS_CSS,
  TASK_ROW_CSS,
  TOGGLE_GROUP_CSS,
  UI_CSS,
} from '#design-system/ui/css.js';
import { AGO_JS, AGO_JS_SHA256 } from '#design-system/ui/script.js';
import { disclosureHtml, toggleGroupHtml } from '#design-system/ui/html.js';

/** 선택자 목록에 sel이 들어 있는 규칙의 본문. :where() 안에 쉼표를 쓰지 않아서 쉼표로 나눠도 된다 */
const ruleOf = (css: string, sel: string) => {
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (m[1]!.split(',').includes(sel)) return m[2]!;
  }
  return undefined;
};

const item = (scope: string, part: string) =>
  `:where([data-scope="${scope}"])[data-part="${part}"]`;

describe('일반 UI CSS', () => {
  it('포커스 링 규칙이 맨 앞에 오고 component 토큰을 읽는다', () => {
    expect(UI_CSS.startsWith(':focus-visible{outline:var(--gestalt-focus-ring)')).toBe(true);
  });

  it('sr-only와 버튼, 토글 묶음, 입력칸, 선택을 다 담는다', () => {
    expect(UI_CSS).toContain('.sr-only{');
    for (const sel of [
      item('button', 'root'),
      item('toggle-group', 'root'),
      item('field', 'root'),
    ]) {
      expect(ruleOf(UI_CSS, sel), sel).toBeDefined();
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
      STEPS_CSS,
      TASK_ROW_CSS,
      AGO_CSS,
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
    // 단계 띠의 네 상태는 대응하는 ARIA 속성이 없어서 이 검사에서 뺀다
    expect(UI_CSS.replace(STEPS_CSS, '')).not.toMatch(
      /\.(?:is-)?(?:active|selected|pressed|disabled)\b/,
    );
  });

  it('대화상자와 팝오버는 층과 뒷배경, 그림자를 component 토큰으로 읽는다', () => {
    expect(ruleOf(DIALOG_CSS, `${item('dialog', 'content')}::backdrop`)).toBe(
      'background:var(--gestalt-dialog-backdrop)',
    );
    expect(DIALOG_CSS).toContain('z-index:var(--gestalt-layer-dialog)');
    expect(DIALOG_CSS).toContain('border-radius:var(--gestalt-radius-dialog)');
    expect(POPOVER_CSS).toContain('z-index:var(--gestalt-layer-popover)');
    expect(POPOVER_CSS).toContain('border-radius:var(--gestalt-radius-panel)');
    expect(POPOVER_CSS).toContain('box-shadow:var(--gestalt-ring),var(--gestalt-shadow-raised)');
    expect(POPOVER_CSS).toContain('var(--gestalt-color-surface-2)');
    expect(DIALOG_CSS).toContain('var(--gestalt-color-surface-2)');
    expect(DIALOG_CSS).toContain('box-shadow:var(--gestalt-shadow-panel)');
  });

  it('단계 띠는 상태마다 옅은 상태 바탕과 상태 글자색을 읽고 진행 중은 테두리를 같이 쓴다', () => {
    const step = item('steps', 'item');
    for (const [attr, role] of [
      ['[data-state="done"]', 'success'],
      ['[data-state="current"]', 'info'],
      ['[data-tone="warning"]', 'warning'],
      ['[data-tone="danger"]', 'danger'],
    ] as const) {
      const rule = ruleOf(STEPS_CSS, `${step}${attr}`);
      expect(rule, attr).toContain(`background:var(--gestalt-color-${role}-subtle)`);
      expect(rule, attr).toContain(`color:var(--gestalt-color-${role}-text)`);
    }
    expect(ruleOf(STEPS_CSS, `${step}[data-state="current"]`)).toContain(
      'border-color:var(--gestalt-color-info-fill)',
    );
    // 판단 대기와 실패는 current와 done 규칙 뒤에 와야 색을 덮는다
    expect(STEPS_CSS.indexOf(`${step}[data-tone="warning"]`)).toBeGreaterThan(
      STEPS_CSS.indexOf(`${step}[data-state="current"]`),
    );
    expect(STEPS_CSS.indexOf(`${step}[data-tone="danger"]`)).toBeGreaterThan(
      STEPS_CSS.indexOf(`${step}[data-state="done"]`),
    );
  });

  it('진행 중인 작업 행은 data-state="active"로 고르고 초점은 공용 포커스 링만 쓴다', () => {
    const row = `${item('task-row', 'root')}[data-state="active"]`;
    expect(ruleOf(TASK_ROW_CSS, row)).toBe(
      'border-color:var(--gestalt-color-info-fill);background:var(--gestalt-color-info-subtle)',
    );
    // FOCUS_CSS와 같은 값을 조각마다 다시 적으면 포커스 링을 바꿀 때 옛 값이 남는다
    expect(TASK_ROW_CSS).not.toContain(':focus-visible');
    expect(STEPS_CSS).not.toContain(':focus-visible');
  });

  it('스크립트가 맞추는 data-state 값(open, closed, on, off)은 CSS 선택자로 쓰지 않는다', () => {
    // 이 값은 DIALOG_JS나 POPOVER_JS를 실은 화면에서만 갱신된다. 눌림과 열림은 ARIA와 [open]으로 고른다
    for (const state of ['open', 'closed', 'on', 'off']) {
      expect(UI_CSS, state).not.toContain(`[data-state="${state}"]`);
    }
  });

  it('버튼 모양은 토글 item과 대화상자 close, 버튼 모양 팝오버 trigger도 받는다', () => {
    const base = ruleOf(BUTTON_CSS, item('button', 'root'));
    expect(base).toContain('min-height:var(--gestalt-control-height)');
    for (const sel of [
      item('toggle-group', 'item'),
      item('dialog', 'close'),
      ':where([data-scope="popover"][data-part="trigger"])[data-variant="button"]',
    ]) {
      expect(ruleOf(BUTTON_CSS, sel), sel).toBe(base);
    }
    expect(
      ruleOf(
        BUTTON_CSS,
        `${item('button', 'root')}[data-variant="quiet"]:not([aria-pressed="true"])`,
      ),
    ).toBe('border-color:transparent;background:none');
  });

  it('scope를 :where()에 넣어 data 선택자의 우선순위를 클래스 하나와 맞춘다', () => {
    // 기능 그룹 화면이 자기 클래스 하나로 조각 규칙을 덮던 자리가 그대로 이기게 하려는 것이다
    expect(UI_CSS).not.toMatch(/(?<!:where\()\[data-scope=/);
  });

  it('상대 시간은 mono 글꼴과 가장 작은 글자 단계, text-tertiary를 읽는다', () => {
    expect(AGO_CSS).toContain('font-family:var(--gestalt-font-mono)');
    expect(AGO_CSS).toContain('font-size:var(--gestalt-type-caption-size)');
    expect(AGO_CSS).toContain('color:var(--gestalt-color-text-tertiary)');
    expect(UI_CSS).not.toContain('text-subtle');
  });

  it('클래스 선택자는 sr-only 하나뿐이고 조각은 data 속성으로 고른다', () => {
    expect([...new Set([...UI_CSS.matchAll(/\.([a-z][\w-]*)/g)].map((m) => m[1]!))]).toEqual([
      'sr-only',
    ]);
  });
});

describe('toggleGroupHtml', () => {
  it('묶음에 이름을 달고 버튼마다 눌림 상태를 둔다', () => {
    const html = toggleGroupHtml('보기', [
      { label: '쪽', pressed: true, data: { view: 'pages' } },
      { label: '글', data: { view: 'text' } },
    ]);
    expect(html).toBe(
      '<div data-scope="toggle-group" data-part="root" role="group" aria-label="보기">' +
        '<button type="button" data-scope="toggle-group" data-part="item" data-state="on" aria-pressed="true" data-view="pages">쪽</button>' +
        '<button type="button" data-scope="toggle-group" data-part="item" data-state="off" aria-pressed="false" data-view="text">글</button>' +
        '</div>',
    );
  });

  it('방향은 정했을 때만 data-orientation과 aria-orientation으로 찍는다', () => {
    expect(toggleGroupHtml('x', [])).not.toContain('orientation');
    const html = toggleGroupHtml('x', [], { orientation: 'vertical' });
    expect(html).toContain(' data-orientation="vertical"');
    expect(html).toContain(' aria-orientation="vertical"');
  });

  it('약속에 쓰는 data 키를 항목 data로 덮어쓰려 하면 던진다', () => {
    for (const key of ['scope', 'part', 'state', 'disabled', 'orientation', 'tone', 'variant']) {
      expect(() => toggleGroupHtml('x', [{ label: 'a', data: { [key]: 'v' } }])).toThrow();
    }
  });

  it('화면 클래스를 덧붙일 수 있다', () => {
    expect(toggleGroupHtml('x', [], { className: 'w-toggle' })).toContain(
      '<div class="w-toggle" data-scope="toggle-group"',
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
      '<details class="ctx-card" data-scope="disclosure" data-part="root" data-state="closed" id="c-1"><summary data-scope="disclosure" data-part="trigger"><b>제목</b></summary><p>본문</p></details>',
    );
  });

  it('작은 접기와 열린 상태를 고를 수 있고 id를 이스케이프한다', () => {
    const html = disclosureHtml('원문', '', { quiet: true, open: true, id: '"x' });
    expect(html).toBe(
      '<details data-scope="disclosure" data-part="root" data-state="open" data-variant="quiet" id="&quot;x" open><summary data-scope="disclosure" data-part="trigger">원문</summary></details>',
    );
  });
});

describe('AGO_JS', () => {
  const run = (now: number, datetimes: string[]) => {
    const els = datetimes.map((d) => ({
      textContent: '처음',
      getAttribute: () => d,
    }));
    const win: Record<string, unknown> = {};
    const doc = {
      hidden: false,
      querySelectorAll: (sel: string) => (sel === 'time[data-scope="ago"][datetime]' ? els : []),
      addEventListener: () => {},
    };
    const fakeDate = { now: () => now, parse: Date.parse };
    const timers: number[] = [];
    const exec = new Function('window', 'document', 'setInterval', 'Date', AGO_JS);
    exec(win, doc, (_: unknown, ms: number) => timers.push(ms), fakeDate);
    exec(win, doc, (_: unknown, ms: number) => timers.push(ms), fakeDate);
    return { texts: els.map((e) => e.textContent), timers };
  };

  it('경과 시간을 한국어 상대 시간으로 바꾸고 읽을 수 없는 값은 그대로 둔다', () => {
    const now = Date.parse('2026-12-05T12:00:00Z');
    const at = (s: number) => new Date(now - s * 1000).toISOString();
    const { texts, timers } = run(now, [
      at(2),
      at(42),
      at(5 * 60),
      at(3 * 3600),
      at(2 * 86400),
      'nope',
    ]);
    expect(texts).toEqual(['방금', '42초 전', '5분 전', '3시간 전', '2일 전', '처음']);
    // 두 번 실어도 한 번만 돈다
    expect(timers).toEqual([1000]);
  });

  it('ES5로 해석되고 CSP 해시 상수가 본문과 맞는다', () => {
    expect(() => new Function(AGO_JS)).not.toThrow();
    expect(AGO_JS).not.toMatch(/=>|`|\blet\b|\bconst\b/);
    expect(AGO_JS_SHA256).toBe(createHash('sha256').update(AGO_JS, 'utf8').digest('base64'));
  });
});
