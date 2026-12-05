import { resolveSessionOrigin } from '#core/utils/session-origin.js';
import { buildTrailDetails } from './detail-model.js';
import { buildTrailList, defaultResolveRepo, type TrailList } from './list-model.js';
import { renderTrailPage } from './page.js';
import {
  emptyTrailData,
  loadTrailData,
  openTrailStore,
  trailDbPath,
  type TrailData,
} from './store.js';

export interface TrailBuildOptions {
  /** 레포로 좁히지 않고 전부 보인다 */
  all?: boolean;
  /** 현재 레포를 찾을 자리. 기본은 프로세스 cwd다 */
  cwd?: string;
  dbPath?: string;
  now?: number;
  /** 옛 세션의 대상 경로를 레포로 바꾼다. 서버는 수명 동안 결과를 기억하는 resolver를 넣는다 */
  resolveRepo?: (path: string) => string | undefined;
}

export interface TrailSnapshot {
  data: TrailData;
  list: TrailList;
  /** db 파일이 없었으면 그 경로 */
  missingDb?: string;
}

/** db를 읽기 전용으로 한 번 열어 세션을 접고 바로 닫는다 */
export function readTrailData(dbPath: string = trailDbPath()): {
  data: TrailData;
  missing: boolean;
} {
  const store = openTrailStore(dbPath);
  if (!store) return { data: emptyTrailData(), missing: true };
  try {
    return { data: loadTrailData(store), missing: false };
  } finally {
    store.close();
  }
}

export function trailRepoScope(opts: Pick<TrailBuildOptions, 'all' | 'cwd'>): string | undefined {
  if (opts.all) return undefined;
  return resolveSessionOrigin(opts.cwd).repoRoot;
}

export function snapshotTrail(opts: TrailBuildOptions = {}): TrailSnapshot {
  const dbPath = opts.dbPath ?? trailDbPath();
  const { data, missing } = readTrailData(dbPath);
  const repoRoot = trailRepoScope(opts);
  const list = buildTrailList(data, {
    ...(repoRoot ? { repoRoot } : {}),
    ...(opts.now !== undefined ? { now: opts.now } : {}),
    ...(opts.resolveRepo ? { resolveRepo: opts.resolveRepo } : {}),
  });
  return { data, list, ...(missing ? { missingDb: dbPath } : {}) };
}

// 옛 세션의 레포는 시작 이벤트를 다시 쓰지 않는 한 안 바뀌고 사라진 경로의 결과도 그대로라 만료 없이 둔다.
// 상한은 경로가 끝없이 늘어나는 db에서 메모리를 묶어 두려는 값이다
const REPO_CACHE_MAX = 256;

/** 경로별 결과를 기억하는 resolver. 서버가 하나 만들어 접을 때마다 같은 걸 넘긴다 */
export function cachedRepoResolver(
  resolve: (path: string) => string | undefined = defaultResolveRepo,
): (path: string) => string | undefined {
  const cache = new Map<string, string | undefined>();
  return (path) => {
    if (cache.has(path)) return cache.get(path);
    const repo = resolve(path);
    if (cache.size >= REPO_CACHE_MAX) cache.clear();
    cache.set(path, repo);
    return repo;
  };
}

/** 서버 없이 열리는 HTML 한 장 */
export function buildTrailHtml(opts: TrailBuildOptions = {}): string {
  const snap = snapshotTrail(opts);
  return renderTrailPage(snap.list, {
    details: buildTrailDetails(snap.data, snap.list),
    ...(snap.missingDb ? { missingDb: snap.missingDb } : {}),
  });
}
