const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface ToggleItem {
  label: string;
  pressed?: boolean;
  /** 버튼에 붙일 data- 속성. 키는 data- 뒤 이름이다 */
  data?: Record<string, string>;
}

/**
 * 토글 묶음. 묶음에 이름(aria-label)을 달고 버튼마다 aria-pressed를 둔다.
 * 누를 때 상태를 바꾸는 스크립트는 화면이 갖는다
 */
export function toggleGroupHtml(
  label: string,
  items: readonly ToggleItem[],
  opts: { className?: string } = {},
): string {
  const cls = opts.className ? `ui-toggle-group ${opts.className}` : 'ui-toggle-group';
  const buttons = items
    .map((it) => {
      const data = Object.entries(it.data ?? {})
        .map(([k, val]) => {
          if (!/^[a-z][a-z0-9-]*$/.test(k)) throw new Error(`data 속성 이름이 아니다: ${k}`);
          return ` data-${k}="${esc(val)}"`;
        })
        .join('');
      return `<button type="button" class="ui-button" aria-pressed="${it.pressed ? 'true' : 'false'}"${data}>${esc(it.label)}</button>`;
    })
    .join('');
  return `<div class="${cls}" role="group" aria-label="${esc(label)}">${buttons}</div>`;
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
  return `<details class="${esc(cls)}"${id}${open}><summary>${summaryHtml}</summary>${bodyHtml}</details>`;
}
