import { findAvailablePort } from '#core/utils/port-finder.js';
import {
  DEFAULT_VIEWER_PORT,
  HTML_TYPE,
  JSON_TYPE,
  LOCAL_HOST,
  TEXT_TYPE as TEXT,
  listenLocal,
  rejectLocalRequest,
  sendLocal as send,
  sendNoContent,
} from '#core/utils/local-server.js';
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { snapshotBlick, type BlickBuildOptions, type BlickSnapshot } from './build.js';
import { buildBlickDetails } from './detail-model.js';
import { cachedRepoResolver } from './list-model.js';
import { renderBlickPage } from './page.js';
import type { BlickList } from './list-model.js';
import { renderDetail, renderDetailTemplate } from '#design-system/ui/blick/render-detail.js';
import { renderListSection } from '#design-system/ui/blick/render-list.js';
import { blickDbPath } from './store.js';

/** 비워 두면 여기서부터 빈 포트를 찾는다. 컨덕터 결과 뷰어와 같은 포트다 */
export const DEFAULT_BLICK_PORT = DEFAULT_VIEWER_PORT;

// 세션이 도는 동안은 db가 거의 매초 바뀐다. 접기는 요청 핸들러 안에서 동기로 돌아서 간격을 둬 이벤트 루프를 덜 막는다
const DEFAULT_MIN_FOLD_MS = 500;
const DETAIL_PATH = '/api/detail/';

export interface BlickSourceOptions extends Omit<BlickBuildOptions, 'dbPath'> {
  dbPath?: string;
  /** 세션을 접는 자리. 테스트가 호출 횟수를 세려고 바꿔 끼운다 */
  snapshot?: (opts: BlickBuildOptions) => BlickSnapshot;
  /** 다시 접기 사이의 최소 간격(ms). 그 안에서는 이전 접기를 돌려준다. 테스트는 0을 넘긴다 */
  minFoldMs?: number;
  /**
   * false면 스탬프가 events.db만 본다. 합친 뷰어의 세션 탭이 그렇다. 주문 링크는 다음에 db가 바뀌어 다시 접을 때 따라온다.
   * 컨덕터가 세션을 띄우면 db에 기록이 쌓여서 링크가 오래 밀리지 않는다
   */
  stampLinks?: boolean;
}

export interface BlickServerOptions extends BlickSourceOptions {
  /** 비우면 DEFAULT_BLICK_PORT부터 빈 포트를 찾는다 */
  port?: number;
}

export interface BlickServer {
  url: string;
  port: number;
  /** 지금까지 세션을 다시 접은 횟수 */
  readonly folds: number;
  close(): Promise<void>;
}

/** 한 번 접은 세션 화면. 스탬프가 그대로면 다시 접지 않는다 */
export interface BlickFold {
  stamp: string;
  list: BlickList;
  /** 목록 조각 */
  listHtml: string;
  missingDb?: string;
  /** 갱신 응답 본문. 목록과 세션별 상세 해시만 싣는다 */
  json: string;
  /** 세션 ID별 상세 template. 상세 경로가 하나씩 내준다 */
  details: Map<string, string>;
}

/** 세션 화면을 접어 들고 있는 자리. 혼자 뜨는 Blick 서버와 합친 뷰어 서버가 같이 쓴다 */
export interface BlickSource {
  /** 지금 접기. 스탬프가 바뀌었고 간격이 지났으면 다시 접는다. db를 못 읽으면 던진다 */
  view(): BlickFold;
  /** 지금까지 세션을 다시 접은 횟수 */
  readonly folds: number;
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

function fold(snap: BlickSnapshot, stamp: string): BlickFold {
  const missing = snap.missingDb ? { missingDb: snap.missingDb } : {};
  const listHtml = renderListSection(snap.list, missing);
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
    list: snap.list,
    listHtml,
    ...missing,
    json: JSON.stringify({ stamp, list: listHtml, hashes }),
    details,
  };
}

/** 세션 화면을 접는 자리를 만든다. 접기는 처음 view()를 부를 때 한다 */
export function createBlickSource(opts: BlickSourceOptions = {}): BlickSource {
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
  const links = opts.stampLinks === false ? undefined : opts.orderLinks;
  let cache: BlickFold | null = null;
  let foldedAt = 0;
  let folds = 0;

  const view = (): BlickFold => {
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
  return {
    view,
    get folds() {
      return folds;
    },
  };
}

/**
 * 갱신 경로와 상세 경로에 답한다. 경로가 아니면 아무것도 안 보내고 false다.
 * 요청 거르기는 부르는 쪽이 먼저 한다. 합친 뷰어 서버도 같은 자리를 다른 경로 이름으로 부른다
 */
export function respondBlick(
  source: BlickSource,
  url: URL,
  paths: { view: string; detail: string },
  res: ServerResponse,
): boolean {
  if (url.pathname === paths.view) {
    const v = source.view();
    if (url.searchParams.get('since') === v.stamp) sendNoContent(res);
    else send(res, 200, JSON_TYPE, v.json);
    return true;
  }
  if (!url.pathname.startsWith(paths.detail)) return false;
  let id: string;
  try {
    id = decodeURIComponent(url.pathname.slice(paths.detail.length));
  } catch {
    send(res, 404, TEXT, 'Not Found');
    return true;
  }
  const tpl = source.view().details.get(id);
  if (tpl === undefined) send(res, 404, TEXT, 'Not Found');
  // 조각에는 script를 막는 meta CSP가 없다. 주소창으로 바로 열어도 HTML로 렌더되지 않게 text/plain으로 낸다
  else send(res, 200, TEXT, tpl);
  return true;
}

/** 읽기 전용 blick 서버. 127.0.0.1에만 붙고 GET만 받는다 */
export async function startBlickServer(opts: BlickServerOptions = {}): Promise<BlickServer> {
  const source = createBlickSource(opts);
  let page: { stamp: string; html: string } | null = null;
  const pageOf = (v: BlickFold): string => {
    if (page?.stamp !== v.stamp) {
      page = {
        stamp: v.stamp,
        html: renderBlickPage(v.list, {
          ...(v.missingDb ? { missingDb: v.missingDb } : {}),
          liveStamp: v.stamp,
          parts: { list: v.listHtml, details: '' },
        }),
      };
    }
    return page.html;
  };

  const handle = (req: IncomingMessage, res: ServerResponse): void => {
    if (rejectLocalRequest(req, res)) return;
    const url = new URL(req.url ?? '/', `http://${LOCAL_HOST}`);
    if (url.pathname === '/') return send(res, 200, HTML_TYPE, pageOf(source.view()));
    if (respondBlick(source, url, { view: '/api/view', detail: DETAIL_PATH }, res)) return;
    send(res, 404, TEXT, 'Not Found');
  };

  // 첫 요청을 기다리지 않고 미리 접어 db를 못 읽으면 서버를 띄우기 전에 던진다
  source.view();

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
  const bound = await listenLocal(server, port);
  return {
    url: `http://${LOCAL_HOST}:${bound}/`,
    port: bound,
    get folds() {
      return source.folds;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
