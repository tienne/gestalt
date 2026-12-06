import { resolveSessionOrigin } from '#core/utils/session-origin.js';
import { buildBlickDetails } from './detail-model.js';
import { buildBlickList, type BlickList, type OrderLinkSource } from './list-model.js';
import { renderBlickPage } from './page.js';
import {
  emptyBlickData,
  loadBlickData,
  openBlickStore,
  blickDbPath,
  type BlickData,
} from './store.js';

export interface BlickBuildOptions {
  /** 레포로 좁히지 않고 전부 보인다 */
  all?: boolean;
  /** 현재 레포를 찾을 자리. 기본은 프로세스 cwd다 */
  cwd?: string;
  dbPath?: string;
  now?: number;
  /** 옛 세션의 대상 경로를 레포로 바꾼다. 서버는 수명 동안 결과를 기억하는 resolver를 넣는다 */
  resolveRepo?: (path: string) => string | undefined;
  /** 컨덕터에서 시작한 세션의 '주문 보기' 링크. 앱이 넣어 준다 */
  orderLinks?: OrderLinkSource;
}

export interface BlickSnapshot {
  data: BlickData;
  list: BlickList;
  /** db 파일이 없었으면 그 경로 */
  missingDb?: string;
}

/** db를 읽기 전용으로 한 번 열어 세션을 접고 바로 닫는다 */
export function readBlickData(dbPath: string = blickDbPath()): {
  data: BlickData;
  missing: boolean;
} {
  const store = openBlickStore(dbPath);
  if (!store) return { data: emptyBlickData(), missing: true };
  try {
    return { data: loadBlickData(store), missing: false };
  } finally {
    store.close();
  }
}

export function blickRepoScope(opts: Pick<BlickBuildOptions, 'all' | 'cwd'>): string | undefined {
  if (opts.all) return undefined;
  return resolveSessionOrigin(opts.cwd).repoRoot;
}

export function snapshotBlick(opts: BlickBuildOptions = {}): BlickSnapshot {
  const dbPath = opts.dbPath ?? blickDbPath();
  const { data, missing } = readBlickData(dbPath);
  const repoRoot = blickRepoScope(opts);
  const list = buildBlickList(data, {
    ...(repoRoot ? { repoRoot } : {}),
    ...(opts.now !== undefined ? { now: opts.now } : {}),
    ...(opts.resolveRepo ? { resolveRepo: opts.resolveRepo } : {}),
    ...(opts.orderLinks ? { orderLinks: opts.orderLinks } : {}),
  });
  return { data, list, ...(missing ? { missingDb: dbPath } : {}) };
}

/**
 * 서버 없이 열리는 HTML 한 장. '주문 보기' 링크는 싣지 않는다.
 * file://에서 누른 이동은 cross-site라 컨덕터 browse 서버가 403으로 막는다
 */
export function buildBlickHtml(opts: Omit<BlickBuildOptions, 'orderLinks'> = {}): string {
  const { orderLinks: _links, ...rest } = opts as BlickBuildOptions;
  const snap = snapshotBlick(rest);
  return renderBlickPage(snap.list, {
    details: buildBlickDetails(snap.data, snap.list),
    ...(snap.missingDb ? { missingDb: snap.missingDb } : {}),
  });
}
