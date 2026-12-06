import { findAvailablePort } from '#core/utils/port-finder.js';
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { snapshotBlick, type BlickBuildOptions, type BlickSnapshot } from './build.js';
import { buildBlickDetails } from './detail-model.js';
import { cachedRepoResolver } from './list-model.js';
import { renderBlickPage } from './page.js';
import { renderDetail, renderDetailTemplate } from '#design-system/ui/blick/render-detail.js';
import { renderListSection } from '#design-system/ui/blick/render-list.js';
import { blickDbPath } from './store.js';

const HOST = '127.0.0.1';
/** 비워 두면 여기서부터 빈 포트를 찾는다. 컨덕터 browse의 실행 카드 링크가 기본으로 이 포트를 가리킨다 */
export const DEFAULT_BLICK_PORT = 7931;

// 세션이 도는 동안은 db가 거의 매초 바뀐다. 접기는 요청 핸들러 안에서 동기로 돌아서 간격을 둬 이벤트 루프를 덜 막는다
const DEFAULT_MIN_FOLD_MS = 500;
const DETAIL_PATH = '/api/detail/';
const TEXT = 'text/plain; charset=utf-8';

/**
 * 포트가 다른 컨덕터 browse의 링크를 눌러 Blick 첫 화면을 통째로 여는 이동인지 본다. 읽기 전용 페이지라 열기만으로는
 * 아무것도 안 바뀌고 frame-ancestors로 감싸기도 막혀 있다. 목록 갱신과 상세 조각, fetch로 오는 요청은 그대로 막는다.
 * 주소의 해시는 서버에 안 와서 세션 상세로 가는 이동도 경로가 `/` 하나다.
 * 컨덕터 browse 서버에 같은 판정이 있고 루트 tests/unit/conductor/cross-port-navigation.test.ts가 둘을 대조한다
 */
export function crossPortNavigation(req: IncomingMessage): boolean {
  return (
    req.method === 'GET' &&
    req.url === '/' &&
    req.headers['sec-fetch-site'] === 'same-site' &&
    req.headers['sec-fetch-mode'] === 'navigate' &&
    req.headers['sec-fetch-dest'] === 'document'
  );
}

export interface BlickServerOptions extends Omit<BlickBuildOptions, 'dbPath'> {
  dbPath?: string;
  /** 비우면 7931부터 빈 포트를 찾는다 */
  port?: number;
  /** 세션을 접는 자리. 테스트가 호출 횟수를 세려고 바꿔 끼운다 */
  snapshot?: (opts: BlickBuildOptions) => BlickSnapshot;
  /** 다시 접기 사이의 최소 간격(ms). 그 안에서는 이전 접기를 돌려준다. 테스트는 0을 넘긴다 */
  minFoldMs?: number;
}

export interface BlickServer {
  url: string;
  port: number;
  /** 지금까지 세션을 다시 접은 횟수 */
  readonly folds: number;
  close(): Promise<void>;
}

interface FoldedView {
  stamp: string;
  page: string;
  /** /api/view 응답 본문. 목록과 세션별 상세 해시만 싣는다 */
  json: string;
  /** 세션 ID별 상세 template. /api/detail/<id>가 하나씩 내준다 */
  details: Map<string, string>;
}

function statKey(path: string, emptyIsMissing = false): string {
  try {
    const st = statSync(path);
    if (emptyIsMissing && st.size === 0) return '-';
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return '-';
  }
}

/**
 * db가 바뀌었는지 가르는 값. WAL 모드에서는 본 파일이 그대로여도 -wal에 쓰기가 쌓이므로 둘 다 본다.
 * 쓰는 쪽이 없을 때 읽기 전용으로 열면 SQLite가 빈 -wal을 만든다. 빈 -wal은 없는 것과 같게 쳐야 읽기만으로 다시 접지 않는다
 */
export function blickStamp(dbPath: string): string {
  return `${statKey(dbPath)}|${statKey(`${dbPath}-wal`, true)}`;
}

function detailHash(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('base64url').slice(0, 16);
}

function fold(snap: BlickSnapshot, stamp: string): FoldedView {
  const missing = snap.missingDb ? { missingDb: snap.missingDb } : {};
  const list = renderListSection(snap.list, missing);
  const details = new Map<string, string>();
  const hashes: Record<string, string> = {};
  for (const d of buildBlickDetails(snap.data, snap.list)) {
    const body = renderDetail(d);
    const hash = detailHash(body);
    hashes[d.id] = hash;
    details.set(d.id, renderDetailTemplate(d.id, body, hash));
  }
  return {
    stamp,
    page: renderBlickPage(snap.list, {
      ...missing,
      liveStamp: stamp,
      parts: { list, details: '' },
    }),
    json: JSON.stringify({ stamp, list, hashes }),
    details,
  };
}

// 이 서버는 상태를 바꾸지 않지만 다른 페이지가 iframe으로 감싸거나 교차 출처로 읽어 가지 못하게 막는다
const SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "frame-ancestors 'none'",
};

function send(
  res: ServerResponse,
  status: number,
  type: string,
  body: string,
  extra: Record<string, string> = {},
): void {
  res.writeHead(status, { 'Content-Type': type, ...SECURITY_HEADERS, ...extra });
  res.end(body);
}

/** 읽기 전용 blick 서버. 127.0.0.1에만 붙고 GET만 받는다 */
export async function startBlickServer(opts: BlickServerOptions = {}): Promise<BlickServer> {
  const dbPath = opts.dbPath ?? blickDbPath();
  const snapshot = opts.snapshot ?? snapshotBlick;
  const minFoldMs = opts.minFoldMs ?? DEFAULT_MIN_FOLD_MS;
  const build: BlickBuildOptions = {
    dbPath,
    ...(opts.all ? { all: true } : {}),
    ...(opts.cwd ? { cwd: opts.cwd } : {}),
    // 서버 수명 동안 같은 resolver를 써야 옛 세션 경로마다 git을 다시 부르지 않는다
    resolveRepo: opts.resolveRepo ?? cachedRepoResolver(),
    ...(opts.orderLinks ? { orderLinks: opts.orderLinks } : {}),
  };
  const links = opts.orderLinks;
  let cache: FoldedView | null = null;
  let foldedAt = 0;
  let folds = 0;

  const view = (): FoldedView => {
    // '주문 보기' 링크는 컨덕터 저장소에서 온다. 세션 db가 그대로여도 주문이 생기거나 워커가 뜨면 세션을 다시 접어 목록을 다시 만든다
    const stamp = links ? `${blickStamp(dbPath)}|${links.stamp()}` : blickStamp(dbPath);
    if (cache?.stamp === stamp) return cache;
    // 간격 안에서는 이전 접기를 그대로 돌려준다. stamp를 새 값으로 덮으면 클라이언트가 204만 받고 갱신을 놓친다
    // 시계가 뒤로 가면 차이가 음수라 간격 안으로 읽힌다. 그때는 기다리지 않고 다시 접는다
    const sinceFold = Date.now() - foldedAt;
    if (cache && sinceFold >= 0 && sinceFold < minFoldMs) return cache;
    const snap = snapshot(build);
    folds++;
    foldedAt = Date.now();
    cache = fold(snap, stamp);
    return cache;
  };

  const handle = (req: IncomingMessage, res: ServerResponse): void => {
    // 127.0.0.1에만 붙어도 DNS 리바인딩이면 남의 이름으로 여기 닿는다
    const host = (req.headers.host ?? '').split(':')[0]!.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost') {
      return send(res, 403, TEXT, 'Forbidden');
    }
    // 주소창으로 열면 none, 화면의 폴링은 same-origin이다. 같은 127.0.0.1의 다른 포트(same-site)는
    // 컨덕터 browse의 실행 카드 링크로 첫 화면을 여는 이동만 받는다(crossPortNavigation)
    const site = req.headers['sec-fetch-site'];
    if (
      site !== undefined &&
      site !== 'same-origin' &&
      site !== 'none' &&
      !crossPortNavigation(req)
    ) {
      return send(res, 403, TEXT, 'Forbidden');
    }
    if (req.method !== 'GET') {
      return send(res, 405, TEXT, 'Method Not Allowed', { Allow: 'GET' });
    }
    const url = new URL(req.url ?? '/', `http://${HOST}`);
    if (url.pathname === '/') return send(res, 200, 'text/html; charset=utf-8', view().page);
    if (url.pathname === '/api/view') {
      const v = view();
      if (url.searchParams.get('since') === v.stamp) {
        res.writeHead(204, SECURITY_HEADERS);
        res.end();
        return;
      }
      return send(res, 200, 'application/json; charset=utf-8', v.json);
    }
    if (url.pathname.startsWith(DETAIL_PATH)) {
      let id: string;
      try {
        id = decodeURIComponent(url.pathname.slice(DETAIL_PATH.length));
      } catch {
        return send(res, 404, TEXT, 'Not Found');
      }
      const tpl = view().details.get(id);
      if (tpl === undefined) return send(res, 404, TEXT, 'Not Found');
      // 조각에는 script를 막는 meta CSP가 없다. 주소창으로 바로 열어도 HTML로 렌더되지 않게 text/plain으로 낸다
      return send(res, 200, TEXT, tpl);
    }
    return send(res, 404, TEXT, 'Not Found');
  };

  // 첫 요청을 기다리지 않고 미리 접어 db를 못 읽으면 서버를 띄우기 전에 던진다
  view();

  const port = opts.port ?? (await findAvailablePort(DEFAULT_BLICK_PORT));
  const server: Server = createServer((req, res) => {
    try {
      handle(req, res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`[blick] request failed: ${msg}\n`);
      if (!res.headersSent) send(res, 500, TEXT, 'Internal Server Error');
      else res.end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const addr = server.address();
  const bound = addr && typeof addr === 'object' ? addr.port : port;
  return {
    url: `http://${HOST}:${bound}/`,
    port: bound,
    get folds() {
      return folds;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
