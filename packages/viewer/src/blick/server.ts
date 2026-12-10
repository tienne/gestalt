import {
  HTML_TYPE,
  JSON_TYPE,
  TEXT_TYPE as TEXT,
  sendLocal as send,
  sendNoContent,
} from '#core/utils/local-server.js';
import { createHash, timingSafeEqual } from 'node:crypto';
import { statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { snapshotBlick, type BlickBuildOptions, type BlickSnapshot } from './build.js';
import { buildBlickDetails } from './detail-model.js';
import { cachedRepoResolver } from './list-model.js';
import type { BlickList } from './list-model.js';
import { renderDetail, renderDetailTemplate } from '#design-system/ui/blick/render-detail.js';
import { renderListSection } from '#design-system/ui/blick/render-list.js';
import { renderProjectionPage } from './page.js';
import {
  ProjectionViewError,
  isProjectionRepoKey,
  projectionRepoKey,
  type BlickProjection,
  type BlickView,
  type ProjectionViewStore,
} from './projection-view.js';
import { blickDbPath } from './store.js';

// 세션이 도는 동안은 db가 거의 매초 바뀐다. 접기는 요청 핸들러 안에서 동기로 돌아서 간격을 둬 이벤트 루프를 덜 막는다
const DEFAULT_MIN_FOLD_MS = 500;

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

/** 세션 화면을 접어 들고 있는 자리. 합친 뷰어 서버의 세션 탭이 쓴다 */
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
 * 요청 거르기는 부르는 쪽이 먼저 한다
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

/** 구조 그림 화면 경로. 화면과 갱신은 GET이고 선택 저장과 묶음 펼치기는 POST다 */
export const PROJECTION_PATHS = {
  page: '/projection',
  view: '/api/projection-view',
  select: '/api/projection-select',
  expand: '/api/projection-expand',
} as const;

export const PROJECTION_TOKEN_HEADER = 'x-gestalt-blick-token';
/** 선택 저장 요청 본문 상한. 항목 ID 2천 개가 넉넉히 들어간다 */
export const MAX_PROJECTION_BODY_BYTES = 262_144;

export interface ProjectionRoute {
  store: ProjectionViewStore;
  /** 서버가 뜰 때 만든 토큰. 화면에 실어 보내고 POST에서 다시 받는다 */
  token: string;
  /**
   * 펼친 묶음에 맞춰 그림을 다시 그린다. viewer는 렌더러를 모르므로 apps가 넣는다.
   * 비우거나 null을 돌려주면(사용자 렌더러 신뢰가 없을 때 등) 그림은 그대로 두고 옆 목록만 바뀐다
   */
  rerender?: (projection: BlickProjection, expanded: readonly string[]) => Promise<string | null>;
}

/** 구조 그림 화면 주소. 서버 주소 뒤에 붙인다 */
export function projectionPagePath(repoRoot: string): string {
  return `${PROJECTION_PATHS.page}?repo=${projectionRepoKey(repoRoot)}`;
}

function viewJson(view: BlickView, svg?: string): string {
  return JSON.stringify({
    stamp: view.stamp,
    viewId: view.projection?.viewId ?? null,
    selected: view.selected.map((i) => i.id),
    expanded: view.expanded,
    ...(svg !== undefined ? { svg } : {}),
  });
}

/**
 * 구조 그림 화면과 갱신 경로(GET)에 답한다. 경로가 아니면 false다.
 * 요청 거르기(rejectLocalRequest)는 부르는 쪽이 먼저 한다
 */
export function respondProjection(route: ProjectionRoute, url: URL, res: ServerResponse): boolean {
  if (url.pathname !== PROJECTION_PATHS.page && url.pathname !== PROJECTION_PATHS.view)
    return false;
  const key = url.searchParams.get('repo') ?? '';
  if (!isProjectionRepoKey(key)) {
    send(res, 400, TEXT, 'repo 키가 없거나 잘못됐어요');
    return true;
  }
  const view = route.store.currentByKey(key);
  if (url.pathname === PROJECTION_PATHS.page) {
    send(res, 200, HTML_TYPE, renderProjectionPage(view, { repoKey: key, token: route.token }));
  } else if (url.searchParams.get('since') === view.stamp) {
    sendNoContent(res);
  } else {
    send(res, 200, JSON_TYPE, viewJson(view));
  }
  return true;
}

function sameToken(given: string | string[] | undefined, token: string): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(token, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 선택 저장 요청이 이 서버가 내준 화면에서 왔는지 본다. 막았으면 응답까지 보내고 true다 */
function rejectSelectRequest(
  route: ProjectionRoute,
  req: IncomingMessage,
  res: ServerResponse,
): boolean {
  const hostHeader = (req.headers.host ?? '').toLowerCase();
  const host = hostHeader.split(':')[0]!;
  const local = host === '127.0.0.1' || host === 'localhost';
  const origin = req.headers.origin;
  const sameOrigin = origin === undefined || origin === `http://${hostHeader}`;
  if (!local || req.headers['sec-fetch-site'] !== 'same-origin' || !sameOrigin) {
    send(res, 403, TEXT, 'Forbidden');
    return true;
  }
  if (!(req.headers['content-type'] ?? '').startsWith('application/json')) {
    send(res, 415, TEXT, 'application/json만 받아요');
    return true;
  }
  if (!sameToken(req.headers[PROJECTION_TOKEN_HEADER], route.token)) {
    send(res, 403, TEXT, 'Forbidden');
    return true;
  }
  return false;
}

const SELECT_ERROR_STATUS: Record<ProjectionViewError['code'], number> = {
  'no-view': 404,
  'stale-view': 409,
  'bad-request': 400,
};

function applySelect(route: ProjectionRoute, raw: string, res: ServerResponse): void {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    send(res, 400, TEXT, 'JSON이 아니에요');
    return;
  }
  const b = body as { repo?: unknown; viewId?: unknown; ids?: unknown };
  const ids =
    Array.isArray(b.ids) && b.ids.every((i) => typeof i === 'string') ? (b.ids as string[]) : null;
  if (
    typeof b.repo !== 'string' ||
    typeof b.viewId !== 'string' ||
    !ids ||
    !isProjectionRepoKey(b.repo)
  ) {
    send(res, 400, TEXT, 'repo, viewId, ids가 필요해요');
    return;
  }
  try {
    send(res, 200, JSON_TYPE, viewJson(route.store.select(b.repo, b.viewId, ids)));
  } catch (e) {
    if (!(e instanceof ProjectionViewError)) throw e;
    send(res, SELECT_ERROR_STATUS[e.code], TEXT, e.message);
  }
}

async function applyExpand(
  route: ProjectionRoute,
  raw: string,
  res: ServerResponse,
): Promise<void> {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    send(res, 400, TEXT, 'JSON이 아니에요');
    return;
  }
  const b = body as { repo?: unknown; viewId?: unknown; group?: unknown; open?: unknown };
  if (
    typeof b.repo !== 'string' ||
    typeof b.viewId !== 'string' ||
    typeof b.group !== 'string' ||
    typeof b.open !== 'boolean' ||
    !isProjectionRepoKey(b.repo)
  ) {
    send(res, 400, TEXT, 'repo, viewId, group, open이 필요해요');
    return;
  }
  const { repo, viewId, group, open } = b;
  try {
    // 펼침 상태부터 저장하고 그림은 그다음에 바꾼다. 다시 그리기가 실패해도 목록은 맞게 남는다
    const view = route.store.expand(repo, viewId, group, open);
    const projection = view.projection;
    let svg: string | null = null;
    if (route.rerender && projection) {
      try {
        svg = await route.rerender(projection, view.expanded);
      } catch (e) {
        process.stderr.write(
          `[viewer] projection rerender failed: ${e instanceof Error ? e.message : String(e)}\n`,
        );
      }
    }
    if (svg === null) {
      send(res, 200, JSON_TYPE, viewJson(view));
      return;
    }
    const drawn = route.store.expand(repo, viewId, group, open, svg);
    send(res, 200, JSON_TYPE, viewJson(drawn, svg));
  } catch (e) {
    if (!(e instanceof ProjectionViewError)) throw e;
    send(res, SELECT_ERROR_STATUS[e.code], TEXT, e.message);
  }
}

/**
 * 선택 저장(POST)에 답한다. 경로가 아니면 false다. rejectLocalRequest가 GET만 받으므로 그보다 먼저 부른다.
 * 본문은 비동기로 읽고 응답도 그 뒤에 보낸다
 */
export function respondProjectionSelect(
  route: ProjectionRoute,
  req: IncomingMessage,
  res: ServerResponse,
): boolean {
  const path = (req.url ?? '/').split('?', 1)[0];
  if (req.method !== 'POST') return false;
  if (path !== PROJECTION_PATHS.select && path !== PROJECTION_PATHS.expand) return false;
  if (rejectSelectRequest(route, req, res)) return true;
  const chunks: Buffer[] = [];
  let size = 0;
  let tooLarge = false;
  req.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > MAX_PROJECTION_BODY_BYTES) tooLarge = true;
    else chunks.push(chunk);
  });
  const failed = (e: unknown) => {
    process.stderr.write(
      `[viewer] projection ${path} failed: ${e instanceof Error ? e.message : String(e)}\n`,
    );
    if (!res.headersSent) send(res, 500, TEXT, 'Internal Server Error');
  };
  req.on('end', () => {
    if (tooLarge) {
      send(res, 413, TEXT, '요청이 너무 커요');
      return;
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    try {
      if (path === PROJECTION_PATHS.select) applySelect(route, raw, res);
      else applyExpand(route, raw, res).catch(failed);
    } catch (e) {
      failed(e);
    }
  });
  req.on('error', () => {
    if (!res.headersSent) send(res, 400, TEXT, 'Bad Request');
  });
  return true;
}
