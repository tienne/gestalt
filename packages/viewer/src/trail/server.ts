import { findAvailablePort } from '#core/utils/port-finder.js';
import { statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { snapshotTrail, type TrailBuildOptions, type TrailSnapshot } from './build.js';
import { buildTrailDetails } from './detail-model.js';
import { renderTrailPage, renderTrailParts, type TrailPageOptions } from './page.js';
import { trailDbPath } from './store.js';

const HOST = '127.0.0.1';
const DEFAULT_PORT = 7931;

export interface TrailServerOptions extends Omit<TrailBuildOptions, 'dbPath'> {
  dbPath?: string;
  /** 비우면 7931부터 빈 포트를 찾는다 */
  port?: number;
  /** 세션을 접는 자리. 테스트가 호출 횟수를 세려고 바꿔 끼운다 */
  snapshot?: (opts: TrailBuildOptions) => TrailSnapshot;
}

export interface TrailServer {
  url: string;
  port: number;
  /** 지금까지 세션을 다시 접은 횟수 */
  readonly folds: number;
  close(): Promise<void>;
}

interface FoldedView {
  stamp: string;
  page: string;
  parts: { list: string; details: string };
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
export function trailStamp(dbPath: string): string {
  return `${statKey(dbPath)}|${statKey(`${dbPath}-wal`, true)}`;
}

function pageOptions(snap: TrailSnapshot): TrailPageOptions {
  return {
    details: buildTrailDetails(snap.data, snap.list),
    ...(snap.missingDb ? { missingDb: snap.missingDb } : {}),
  };
}

function send(
  res: ServerResponse,
  status: number,
  type: string,
  body: string,
  extra: Record<string, string> = {},
): void {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  });
  res.end(body);
}

/** 읽기 전용 trail 서버. 127.0.0.1에만 붙고 GET만 받는다 */
export async function startTrailServer(opts: TrailServerOptions = {}): Promise<TrailServer> {
  const dbPath = opts.dbPath ?? trailDbPath();
  const snapshot = opts.snapshot ?? snapshotTrail;
  const build: TrailBuildOptions = {
    dbPath,
    ...(opts.all ? { all: true } : {}),
    ...(opts.cwd ? { cwd: opts.cwd } : {}),
  };
  let cache: FoldedView | null = null;
  let folds = 0;

  const view = (): FoldedView => {
    const stamp = trailStamp(dbPath);
    if (cache?.stamp === stamp) return cache;
    const snap = snapshot(build);
    folds++;
    const page = pageOptions(snap);
    cache = {
      stamp,
      page: renderTrailPage(snap.list, { ...page, liveStamp: stamp }),
      parts: renderTrailParts(snap.list, page),
    };
    return cache;
  };

  const handle = (req: IncomingMessage, res: ServerResponse): void => {
    // 127.0.0.1에만 붙어도 DNS 리바인딩이면 남의 이름으로 여기 닿는다
    const host = (req.headers.host ?? '').split(':')[0]!.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost') {
      return send(res, 403, 'text/plain; charset=utf-8', 'Forbidden');
    }
    if (req.headers['sec-fetch-site'] === 'cross-site') {
      return send(res, 403, 'text/plain; charset=utf-8', 'Forbidden');
    }
    if (req.method !== 'GET') {
      return send(res, 405, 'text/plain; charset=utf-8', 'Method Not Allowed', { Allow: 'GET' });
    }
    const url = new URL(req.url ?? '/', `http://${HOST}`);
    if (url.pathname === '/') return send(res, 200, 'text/html; charset=utf-8', view().page);
    if (url.pathname === '/api/view') {
      const v = view();
      if (url.searchParams.get('since') === v.stamp) {
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      return send(
        res,
        200,
        'application/json; charset=utf-8',
        JSON.stringify({ stamp: v.stamp, ...v.parts }),
      );
    }
    return send(res, 404, 'text/plain; charset=utf-8', 'Not Found');
  };

  // 첫 요청을 기다리지 않고 미리 접어 db를 못 읽으면 서버를 띄우기 전에 던진다
  view();

  const port = opts.port ?? (await findAvailablePort(DEFAULT_PORT));
  const server: Server = createServer((req, res) => {
    try {
      handle(req, res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`[trail] request failed: ${msg}\n`);
      if (!res.headersSent) send(res, 500, 'text/plain; charset=utf-8', 'Internal Server Error');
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
