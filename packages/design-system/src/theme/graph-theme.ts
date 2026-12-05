import { THEME_BOOT_JS, THEME_SWITCH_JS, digestThemeCss, themeSwitchHtml } from './theme-color.js';
import { UI_CSS } from '../ui/css.js';
import { uiAttrs } from '../ui/contract.js';

/**
 * 테마 버튼을 누르면 펼쳐지는 선택기 팝업. CSP 때문에 head를 따로 짜는 화면도 같이 쓴다.
 * 팝오버 바탕과 그림자, 층, 버튼과 선택 모양은 UI_CSS가 깔고 여기는 자리와 폭만 정한다
 */
export const THEME_POP_CSS = `
.theme-pop{flex:none}
.theme-pop>summary{font-size:var(--gestalt-text-caption)}
.theme-pop[open]>summary{background:var(--gestalt-color-surface-raised)}
.theme-pop .ui-popover-panel{top:calc(100% + var(--gestalt-space-2));right:0;width:220px;font-size:var(--gestalt-text-caption)}
.theme-pop .theme-switch{display:grid;gap:var(--gestalt-gap-inline)}
.theme-pop .theme-switch label{display:grid;gap:var(--gestalt-space-1);color:var(--gestalt-color-text-muted)}
`;

/** head에 넣는 공용 테마. 역할 변수와 선택기 스타일을 깔고 저장된 선택을 첫 화면 전에 적용한다 */
export const GRAPH_THEME_HEAD = `<style>${digestThemeCss()}${UI_CSS}${THEME_POP_CSS}</style>
  <script>${THEME_BOOT_JS}</script>`;

export function graphThemePicker(): string {
  return `<details class="theme-pop ui-popover"${uiAttrs('popover', 'root', { state: 'closed' })}><summary class="ui-button"${uiAttrs('popover', 'trigger', { variant: 'button' })}>테마</summary><div class="ui-popover-panel"${uiAttrs('popover', 'content')}>${themeSwitchHtml()}</div></details>`;
}

// 캔버스로 그리는 차트는 CSS 변수를 못 읽어서 역할 값을 꺼내 주는 함수를 같이 싣는다
export const GRAPH_THEME_JS = `${THEME_SWITCH_JS}
window.gestaltRole = function (role, alpha) {
  var v = getComputedStyle(document.documentElement).getPropertyValue('--gestalt-color-' + role).trim();
  if (alpha == null || !/^#[0-9a-f]{6}$/i.test(v)) return v;
  return v + ('0' + Math.round(alpha * 255).toString(16)).slice(-2);
};`;
