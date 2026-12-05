import { type UiOrientation, uiAttrs } from './contract.js';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// 약속 속성(docs/design-system.md)은 빌더가 찍으므로 부르는 쪽이 data로 덮어쓰지 못하게 막는다
const RESERVED_DATA = new Set([
  'scope',
  'part',
  'state',
  'disabled',
  'orientation',
  'tone',
  'variant',
]);

export interface ToggleItem {
  label: string;
  pressed?: boolean;
  /** 버튼에 붙일 data- 속성. 키는 data- 뒤 이름이다 */
  data?: Record<string, string>;
}

/**
 * 토글 묶음. 묶음에 이름(aria-label)을 달고 버튼마다 aria-pressed와 같은 값의 data-state(on|off)를 둔다.
 * 누를 때 aria-pressed를 바꾸는 스크립트는 화면이 갖고 data-state는 DIALOG_JS, POPOVER_JS에 실린 동기화가 맞춘다
 */
export function toggleGroupHtml(
  label: string,
  items: readonly ToggleItem[],
  opts: { className?: string; orientation?: UiOrientation } = {},
): string {
  const cls = opts.className ? `ui-toggle-group ${opts.className}` : 'ui-toggle-group';
  const buttons = items
    .map((it) => {
      const data = Object.entries(it.data ?? {})
        .map(([k, val]) => {
          if (!/^[a-z][a-z0-9-]*$/.test(k)) throw new Error(`data 속성 이름이 아니다: ${k}`);
          if (RESERVED_DATA.has(k)) throw new Error(`약속 속성은 빌더가 찍는다: data-${k}`);
          return ` data-${k}="${esc(val)}"`;
        })
        .join('');
      const item = uiAttrs('toggle-group', 'item', { state: it.pressed ? 'on' : 'off' });
      return `<button type="button" class="ui-button"${item} aria-pressed="${it.pressed ? 'true' : 'false'}"${data}>${esc(it.label)}</button>`;
    })
    .join('');
  const root = uiAttrs('toggle-group', 'root', { orientation: opts.orientation });
  const ariaOrientation = opts.orientation ? ` aria-orientation="${opts.orientation}"` : '';
  return `<div class="${cls}"${root} role="group" aria-label="${esc(label)}"${ariaOrientation}>${buttons}</div>`;
}

/**
 * 접기. summaryHtml과 bodyHtml은 부르는 쪽이 이미 이스케이프한 HTML이다.
 * quiet는 본문 곁에 붙는 작은 접기(원문 표 보기 같은 것)다
 */
export function disclosureHtml(
  summaryHtml: string,
  bodyHtml: string,
  opts: { className?: string; id?: string; quiet?: boolean; open?: boolean } = {},
): string {
  const cls = ['ui-disclosure', opts.quiet ? 'is-quiet' : '', opts.className ?? '']
    .filter(Boolean)
    .join(' ');
  const id = opts.id ? ` id="${esc(opts.id)}"` : '';
  const open = opts.open ? ' open' : '';
  const root = uiAttrs('disclosure', 'root', {
    state: opts.open ? 'open' : 'closed',
    variant: opts.quiet ? 'quiet' : undefined,
  });
  return `<details class="${esc(cls)}"${root}${id}${open}><summary${uiAttrs('disclosure', 'trigger')}>${summaryHtml}</summary>${bodyHtml}</details>`;
}
