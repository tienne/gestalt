import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { escapeHtml } from '#core/utils/html-escape.js';
import {
  DEFAULT_VIEWER_PORT,
  HTML_TYPE,
  LOCAL_HOST,
  TEXT_TYPE,
  listenLocal,
  rejectLocalRequest,
  sendLocal,
} from '#core/utils/local-server.js';
import { findAvailablePort } from '#core/utils/port-finder.js';
import {
  BROWSE_APP_CSS,
  BROWSE_APP_SCRIPTS,
  browseAppMarkup,
  type BrowseAppMode,
} from '#conductor/conductor-web/html.js';
import {
  ConductorWebServer,
  ORDER_DETAIL_PATH,
  ORDER_VIEW_PATH,
  type WebServerOptions,
} from '#conductor/conductor-web/server.js';
import { SessionOrderIndex } from '#conductor/conductor-web/session-orders.js';
import { OrderStoreUnavailableError } from '#conductor/conductor/results.js';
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
import { buildBlickDetails } from '#viewer/blick/detail-model.js';
import type { BlickList, OrderLinkSource } from '#viewer/blick/list-model.js';
import { snapshotBlick } from '#viewer/blick/build.js';
import {
  BLICK_APP_CSS,
  BLICK_APP_SCRIPTS,
  blickAppMarkup,
  renderBlickParts,
  type BlickParts,
} from '#viewer/blick/page.js';
import { createBlickSource, respondBlick, type BlickSource } from '#viewer/blick/server.js';

/**
 * `gestalt blick`과 `gestalt conductor browse`가 함께 띄우는 뷰어. 세션 탭(Blick)과 주문 탭(browse)을 한 페이지에 싣는다.
 * viewer와 conductor 패키지는 서로 못 불러서 둘을 다 아는 CLI가 여기서 잇는다.
 *
 * 경로:
 *   GET /                                    → 두 탭 페이지. 첫 탭만 명령마다 다르다
 *   GET /api/session-view, /api/session-detail/:id → 세션 탭 갱신과 상세
 *   GET /api/order-view, /api/order-detail/:id, /api/order-stage/:id → 주문 탭 갱신과 상세, 단계 캔버스
 *   GET /api/view, /api/detail/:id, /api/stage/:id → 합치기 전 browse 경로. 주문 뜻을 그대로 둔다
 *   GET /api/orders…, /api/search, /api/unlinked, /api/file → 주문 탭 API
 */

export const SESSION_VIEW_PATH = '/api/session-view';
export const SESSION_DETAIL_PATH = '/api/session-detail/';

const ORDER_HOME_HASH = (id: string) => `#order/${encodeURIComponent(id)}`;

/**
 * 컨덕터가 띄운 세션 행에 같은 페이지 주문 탭의 그 주문 상세로 가는 링크를 단다. 상태 저장소가 없으면(컨덕터를 안 쓰는 자리)
 * 색인이 비어 칸을 안 그린다. 저장소가 나중에 생기면 다시 띄우지 않아도 다음 갱신부터 칸이 뜬다
 */
export function conductorOrderLinks(opts: { stateDir: string; eventsDb: string }): OrderLinkSource {
  const index = new SessionOrderIndex({ stateDir: opts.stateDir, eventsDb: opts.eventsDb });
  // 서버가 요청마다 stamp()를 부르고 접을 때 resolver()를 부른다. 그 사이 스탬프를 다시 구하지 않게 들고 있는다
  let seen: string | undefined;
  return {
    stamp: () => (seen = index.stamp()),
    resolver: () => {
      const lookup = index.lookup(seen);
      return (kind, id) => {
        const order = lookup(kind, id);
        return order ? { href: ORDER_HOME_HASH(order) } : undefined;
      };
    },
  };
}

/** 주문 탭이 쓸 저장소 설정. 세션 링크 자리(blickBase, stageBlickBase)는 합친 서버가 채운다 */
export type OrderServerOptions = Omit<WebServerOptions, 'blickBase' | 'stageBlickBase'>;

export interface ViewerSources {
  /** 처음 여는 탭. blick은 세션, browse는 주문이다 */
  first: TabKey;
  /** 세션 탭이 다른 레포 세션까지 싣는지. browse는 늘 전부 싣는다 */
  sessionAll: boolean;
  eventsDb: string;
  order: OrderServerOptions;
  /** 세션 다시 접기 사이 최소 간격(ms). 테스트는 0을 넘긴다 */
  minFoldMs?: number;
}

export interface ViewerServerOptions extends ViewerSources {
  /** 비우면 기본 포트부터 빈 포트를 찾는다. 0이면 아무 빈 포트다. 준 포트가 차 있어도 다음 빈 포트를 찾는다 */
  port?: number;
}

export interface ViewerServer {
  url: string;
  port: number;
  /** 원한 포트(안 줬으면 기본 포트)가 차서 다른 포트에 떴으면 원한 포트. 아니면 undefined */
  movedFrom?: number;
  close(): Promise<void>;
}

/** 탭 하나를 못 그릴 때 그 탭 자리에 띄우는 안내. 첫 탭이 아닌 쪽만 이렇게 비워 둔다 */
interface TabError {
  error: string;
}

interface SessionTab {
  list: BlickList;
  parts: BlickParts;
  stamp?: string;
}

interface OrderTab {
  mode: BrowseAppMode;
  stateDir: string;
  list: string;
  stamp?: string;
}

interface ViewerPage {
  first: TabKey;
  live: boolean;
  session: SessionTab | TabError;
  order: OrderTab | TabError;
}

const isError = (t: object): t is TabError => 'error' in t;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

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
  '[data-tab-root="s"]{font-family:var(--gestalt-font-sans);font-size:var(--gestalt-text-body);line-height:1.5}' +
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

/** 탭 하나를 읽는다. 실패하면 그 탭에 띄울 안내로 바꾼다. onFail이 던지면 그대로 올라간다 */
function tryTab<T>(prefix: string, read: () => T, onFail?: (e: unknown) => void): T | TabError {
  try {
    return read();
  } catch (e) {
    onFail?.(e);
    return { error: `${prefix}: ${errorText(e)}` };
  }
}

function orderServer(order: OrderServerOptions): ConductorWebServer {
  return new ConductorWebServer({ ...order, blickBase: '' });
}

/**
 * 서버 없이 여는 두 탭 파일 한 장. 두 탭 모두 상세를 전부 template으로 싣고 링크는 같은 파일 안 해시로 간다.
 * 첫 탭을 못 그리면 던진다. 다른 탭은 안내로 비워 둔다
 */
export function renderViewerFile(src: ViewerSources, at: Date = new Date()): string {
  // 첫 탭을 못 그리면 파일을 안 쓴다. 다른 탭은 안내로 비우고 저장소가 아직 없는 게 아니면 stderr에 알린다.
  // 종료 코드는 0 그대로다. 파일은 첫 탭 자료로 쓸 만하다
  const failed = (tab: TabKey) => (e: unknown) => {
    if (src.first === tab) throw e;
    if (e instanceof OrderStoreUnavailableError) return;
    process.stderr.write(
      `[viewer] ${tab === 's' ? '세션' : '주문'} 탭은 안내만 실었어요: ${errorText(e)}\n`,
    );
  };
  const session = tryTab<SessionTab>(
    '세션을 못 읽었어요',
    () => {
      const snap = snapshotBlick({
        ...(src.sessionAll ? { all: true } : {}),
        dbPath: src.eventsDb,
        orderLinks: conductorOrderLinks({ stateDir: src.order.stateDir, eventsDb: src.eventsDb }),
      });
      return {
        list: snap.list,
        parts: renderBlickParts(snap.list, {
          details: buildBlickDetails(snap.data, snap.list),
          ...(snap.missingDb ? { missingDb: snap.missingDb } : {}),
        }),
      };
    },
    failed('s'),
  );
  const order = tryTab<OrderTab>(
    '컨덕터 결과를 못 읽었어요',
    () => {
      const parts = orderServer(src.order).snapshotParts(homedir(), '');
      return {
        mode: { kind: 'file', at, templates: parts.details.join('') },
        stateDir: parts.stateDir,
        list: parts.list,
      };
    },
    failed('o'),
  );
  return renderViewerPage({ first: src.first, live: false, session, order });
}

/**
 * 127.0.0.1에 합친 뷰어를 띄운다. 첫 탭의 저장소를 못 읽으면 띄우기 전에 던진다.
 * 다른 탭은 저장소가 없어도 띄우고 그 탭에 안내를 보인다. 저장소가 나중에 생기면 새로 열 때 보인다
 */
export async function startViewerServer(opts: ViewerServerOptions): Promise<ViewerServer> {
  const session: BlickSource = createBlickSource({
    ...(opts.sessionAll ? { all: true } : {}),
    dbPath: opts.eventsDb,
    orderLinks: conductorOrderLinks({ stateDir: opts.order.stateDir, eventsDb: opts.eventsDb }),
    stampLinks: false,
    ...(opts.minFoldMs !== undefined ? { minFoldMs: opts.minFoldMs } : {}),
  });
  const order = orderServer(opts.order);

  if (opts.first === 's') session.view();
  else order.listView();

  const sessionTab = (): SessionTab | TabError =>
    tryTab('세션을 못 읽었어요', () => {
      const v = session.view();
      return { list: v.list, parts: { list: v.listHtml, details: '' }, stamp: v.stamp };
    });
  const orderTab = (): OrderTab | TabError =>
    tryTab('컨덕터 결과를 못 읽었어요', () => {
      const v = order.listView();
      return {
        mode: { kind: 'live' },
        stateDir: opts.order.stateDir,
        list: v.list,
        stamp: v.stamp,
      };
    });
  let warnedNoStore = false;
  // 저장소가 아직 없으면 주문 API는 404로 둔다. 그 밖의 오류는 다시 던져 500으로 드러낸다
  const respondOrder = (rawPath: string, rawQuery: string, res: ServerResponse): boolean => {
    try {
      return order.respond(rawPath, rawQuery, res);
    } catch (e) {
      if (!(e instanceof OrderStoreUnavailableError)) throw e;
      if (!warnedNoStore) {
        warnedNoStore = true;
        process.stderr.write(`[viewer] 주문 탭 자료가 없어요: ${e.message}\n`);
      }
      return false;
    }
  };

  const handle = (req: IncomingMessage, res: ServerResponse): void => {
    if (rejectLocalRequest(req, res)) return;
    const url = new URL(req.url ?? '/', `http://${LOCAL_HOST}`);
    if (url.pathname === '/') {
      const html = renderViewerPage({
        first: opts.first,
        live: true,
        session: sessionTab(),
        order: orderTab(),
      });
      return sendLocal(res, 200, HTML_TYPE, html);
    }
    if (respondBlick(session, url, { view: SESSION_VIEW_PATH, detail: SESSION_DETAIL_PATH }, res))
      return;
    const [rawPath, rawQuery = ''] = (req.url ?? '/').split('?', 2) as [string, string?];
    if (rawPath.startsWith('/api/') && respondOrder(rawPath, rawQuery, res))
      return;
    sendLocal(res, 404, TEXT_TYPE, 'Not Found');
  };

  const wanted = opts.port ?? DEFAULT_VIEWER_PORT;
  const port = wanted === 0 ? 0 : await findAvailablePort(wanted);
  const server: Server = createServer((req, res) => {
    try {
      handle(req, res);
    } catch (err) {
      process.stderr.write(`[viewer] request failed: ${errorText(err)}\n`);
      if (!res.headersSent) sendLocal(res, 500, TEXT_TYPE, 'Internal Server Error');
      else res.end();
    }
  });
  const bound = await listenLocal(server, port);
  // 단계 캔버스 JSON의 세션 링크는 오르카 터미널이 열어서 이 서버의 절대 주소여야 한다.
  // listen 콜백 뒤로 이어지는 이 자리는 첫 요청보다 먼저 돈다
  order.setStageBlickBase(`http://${LOCAL_HOST}:${bound}/`);
  server.on('error', (err) => process.stderr.write(`[viewer] server error: ${err.message}\n`));
  return {
    url: `http://${LOCAL_HOST}:${bound}/`,
    port: bound,
    ...(wanted !== 0 && bound !== wanted ? { movedFrom: wanted } : {}),
    close: () =>
      new Promise<void>((resolve, reject) => {
        // 화면이 1초마다 묻느라 keep-alive 연결이 늘 열려 있다. 끊지 않으면 close가 안 끝난다
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

/** 원한 포트가 차서 다른 포트에 떴을 때 알리는 한 줄 */
export function movedPortLine(server: ViewerServer): string | undefined {
  return server.movedFrom === undefined
    ? undefined
    : `${server.movedFrom} 포트가 차서 ${server.port} 포트에 띄웠어요.`;
}
