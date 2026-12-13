import { createHash } from 'node:crypto';
import { escapeHtml } from '#core/utils/html-escape.js';
import {
  BROWSE_APP_CSS,
  BROWSE_APP_SCRIPTS,
  browseAppMarkup,
  type BrowseAppMode,
} from '#conductor/conductor-web/html.js';
import { ORDER_DETAIL_PATH, ORDER_VIEW_PATH } from '#conductor/conductor-web/server.js';
import { GRAPH_THEME_JS, graphThemePicker } from '#design-system/theme/graph-theme.js';
import { THEME_BOOT_JS, digestThemeCss } from '#design-system/theme/theme-color.js';
import { blickLiveJs } from '#design-system/ui/blick/client.js';
import {
  TABS_CSS,
  TAB_THEME_SLOT,
  tabNav,
  tabScripts,
  type TabKey,
} from '#design-system/ui/blick/tabs.js';
import { AGO_JS } from '#design-system/ui/script.js';
import type { BlickList } from '#viewer/blick/list-model.js';
import {
  BLICK_APP_CSS,
  BLICK_APP_SCRIPTS,
  blickAppMarkup,
  type BlickParts,
} from '#viewer/blick/page.js';
import { errorMessage } from '#core/core/errors.js';

/** 합친 뷰어의 두 탭 페이지. 서버 화면과 --out 파일이 함께 쓴다 */

export const SESSION_VIEW_PATH = '/api/session-view';
export const SESSION_DETAIL_PATH = '/api/session-detail/';

/** 탭 하나를 못 그릴 때 그 탭 자리에 띄우는 안내. 첫 탭이 아닌 쪽만 이렇게 비워 둔다 */
export interface TabError {
  error: string;
}

export interface SessionTab {
  list: BlickList;
  parts: BlickParts;
  stamp?: string;
}

export interface OrderTab {
  mode: BrowseAppMode;
  stateDir: string;
  list: string;
  stamp?: string;
}

export interface ViewerPage {
  first: TabKey;
  live: boolean;
  session: SessionTab | TabError;
  order: OrderTab | TabError;
}

export const isError = (t: object): t is TabError => 'error' in t;
export const errorText = (e: unknown) => errorMessage(e);

function errorMarkup(key: TabKey, title: string, message: string): string {
  return (
    `<header class="top"><strong class="brand">${title}</strong>${tabNav(key)}${TAB_THEME_SLOT}</header>` +
    `<main class="main"><p class="muted">${escapeHtml(message)}</p></main>`
  );
}

function pageScripts(p: ViewerPage): string[] {
  const live = (view: string, detail: string, stampAttr: string) =>
    p.live ? [blickLiveJs({ view, detail, stampAttr })] : [];
  return tabScripts({
    shared: [GRAPH_THEME_JS, AGO_JS],
    s: isError(p.session)
      ? []
      : [
          ...BLICK_APP_SCRIPTS,
          ...live(SESSION_VIEW_PATH.slice(1), SESSION_DETAIL_PATH.slice(1), 'data-blick-stamp'),
        ],
    // 상대 경로로 묻는다. 페이지가 / 하나라 같은 자리다
    o: isError(p.order)
      ? []
      : [
          ...BROWSE_APP_SCRIPTS,
          ...live(ORDER_VIEW_PATH.slice(1), ORDER_DETAIL_PATH.slice(1), 'data-order-stamp'),
        ],
  });
}

const hashCache = new Map<string, string>();
function scriptHash(js: string): string {
  let h = hashCache.get(js);
  if (h === undefined) {
    h = createHash('sha256').update(js, 'utf8').digest('base64');
    hashCache.set(js, h);
  }
  return `'sha256-${h}'`;
}

// 스크립트는 전부 인라인이라 해시로 하나씩 허락한다. 서버 화면은 자기 출처에만 묻고 파일은 아무 데도 안 묻는다
function csp(scripts: readonly string[], live: boolean): string {
  return [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    `script-src ${[THEME_BOOT_JS, ...scripts].map(scriptHash).join(' ')}`,
    `connect-src ${live ? "'self'" : "'none'"}`,
    'img-src data:',
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

// 주문 화면 CSS를 뒤에 둬서 body 글꼴은 주문 화면 것이 된다. 세션 탭은 원래 글꼴로 되돌린다
const PAGE_CSS =
  `${digestThemeCss()}${BLICK_APP_CSS}${BROWSE_APP_CSS}` +
  '[data-tab-root="s"]{font-family:var(--gestalt-font-sans);font-size:var(--gestalt-type-body-size);line-height:var(--gestalt-type-body-line)}' +
  TABS_CSS;

/** 두 탭 페이지. 서버 화면과 파일이 같은 꼴이고 해시 하나로 탭과 상세를 고른다 */
export function renderViewerPage(p: ViewerPage): string {
  const scripts = pageScripts(p);
  const attrs: string[] = [`data-default-tab="${p.first}"`, 'data-blick-home="#s"'];
  if (p.live) {
    attrs.push('data-blick-live');
    if (!isError(p.session)) {
      attrs.push(`data-blick-stamp="${escapeHtml(p.session.stamp ?? '')}"`);
      if (p.session.list.repoRoot) attrs.push('data-blick-scoped');
    }
    if (!isError(p.order)) attrs.push(`data-order-stamp="${escapeHtml(p.order.stamp ?? '')}"`);
  }
  const head = (key: TabKey) => `${tabNav(key)}${TAB_THEME_SLOT}`;
  const session = isError(p.session)
    ? errorMarkup('s', 'blick', p.session.error)
    : blickAppMarkup(p.session.list, p.session.parts, head('s'));
  const order = isError(p.order)
    ? errorMarkup('o', '컨덕터 결과', p.order.error)
    : browseAppMarkup(p.order.mode, p.order.stateDir, p.order.list, head('o'));
  return (
    '<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<meta http-equiv="Content-Security-Policy" content="${csp(scripts, p.live)}"><meta name="referrer" content="no-referrer">` +
    `<title>${p.first === 's' ? 'blick' : '컨덕터 결과'}</title>` +
    `<script>${THEME_BOOT_JS}</script><style>${PAGE_CSS}</style></head>` +
    `<body ${attrs.join(' ')}>` +
    `<div id="tab-host"><div data-tab-root="s">${session}</div><div data-tab-root="o">${order}</div></div>` +
    `<div id="tab-theme" hidden>${graphThemePicker()}</div>` +
    scripts.map((js) => `<script>${js}</script>`).join('') +
    '</body></html>'
  );
}
