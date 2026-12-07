import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EventStore } from '#core/events/store.js';
import { SessionManager } from '#engine/interview/session.js';
import { ConductorWebServer } from '#conductor/conductor-web/server.js';
import { LOCAL_SECURITY_HEADERS } from '#core/utils/local-server.js';
import { startViewerServer, type ViewerServer } from '../../../src/cli/commands/viewer-server.js';
import { cleanupStateDirs } from '../../../packages/conductor/tests/unit/conductor/fixtures.js';
import { seed } from '../../../packages/conductor/tests/unit/conductor/results-fixtures.js';

// 혼자 뜨는 browse 서버와 합친 뷰어가 같은 보안 규칙을 쓰는지 실제 응답으로 본다

const NOT_SECURITY = new Set([
  'content-type',
  'content-length',
  'date',
  'connection',
  'keep-alive',
  'transfer-encoding',
]);

let conductor: ConductorWebServer | undefined;
let viewer: ViewerServer | undefined;
let home: string | undefined;

afterEach(async () => {
  await conductor?.stop();
  await viewer?.close();
  viewer = undefined;
  conductor = undefined;
  if (home) rmSync(home, { recursive: true, force: true });
  home = undefined;
  cleanupStateDirs();
});

function securityHeaders(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  res.headers.forEach((value, name) => {
    if (!NOT_SECURITY.has(name)) out[name] = value;
  });
  return out;
}

/** 없는 경로의 404, 같은 스탬프로 다시 물은 204, 교차 사이트 요청의 403, POST의 405를 받는다 */
async function replies(base: string): Promise<Record<string, Response>> {
  const notFound = await fetch(`${base}/no-such-path`);
  const first = await fetch(`${base}/api/view`);
  expect(first.status).toBe(200);
  const { stamp } = (await first.json()) as { stamp: string };
  const same = await fetch(`${base}/api/view?since=${encodeURIComponent(stamp)}`);
  const forbidden = await fetch(`${base}/api/view`, {
    headers: { 'sec-fetch-site': 'cross-site' },
  });
  const notAllowed = await fetch(`${base}/api/view`, { method: 'POST' });
  return { notFound, same, forbidden, notAllowed };
}

/** fetch는 Host 헤더를 못 바꿔서 http.request로 직접 보낸다 */
function statusWithHost(port: number, path: string, host: string): Promise<number> {
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, path, headers: { host } }, (res) => {
      res.resume();
      done(res.statusCode ?? 0);
    });
    req.on('error', fail);
    req.end();
  });
}

const expected = Object.fromEntries(
  Object.entries(LOCAL_SECURITY_HEADERS).map(([name, value]) => [name.toLowerCase(), value]),
);

function seedSessionDb(): string {
  home = resolve(`.gestalt-test/browse-headers-${randomUUID()}`);
  const dbPath = join(home, 'events.db');
  const writer = new EventStore(dbPath);
  new SessionManager(writer).create('헤더', 'greenfield', {
    repoRoot: '/work/repo-a',
    worktreePath: '/work/repo-a',
    branch: 'main',
  });
  writer.close();
  return dbPath;
}

describe('browse와 합친 뷰어 서버의 보안 헤더', () => {
  it('두 서버가 404, 204, 403, 405 응답 모두에 같은 보안 헤더를 붙인다', async () => {
    const dbPath = seedSessionDb();
    const { dir } = seed([{ order: { title: '헤더' } }]);
    conductor = new ConductorWebServer({ stateDir: dir, minFoldMs: 0 });
    await conductor.start(0);
    viewer = await startViewerServer({
      first: 'o',
      sessionAll: true,
      eventsDb: dbPath,
      order: { stateDir: dir, minFoldMs: 0 },
      minFoldMs: 0,
      port: 0,
    });

    const all = {
      conductor: await replies(`http://127.0.0.1:${conductor.port}`),
      viewer: await replies(`http://127.0.0.1:${viewer.port}`),
    };
    for (const [server, r] of Object.entries(all)) {
      for (const key of ['notFound', 'same', 'forbidden', 'notAllowed'] as const) {
        const headers = securityHeaders(r[key]!);
        // 405는 Allow를 더 싣는다
        delete headers['allow'];
        expect(headers, `${server} ${key}`).toEqual(expected);
      }
      expect(r.notFound!.status, server).toBe(404);
      expect(r.same!.status, server).toBe(204);
      expect(r.forbidden!.status, server).toBe(403);
      expect(r.notAllowed!.status, server).toBe(405);
    }
  });

  it('합친 뷰어는 Host가 127.0.0.1이나 localhost가 아니면 모든 경로에 403을 낸다', async () => {
    const dbPath = seedSessionDb();
    const { dir } = seed([{ order: { title: '호스트' } }]);
    viewer = await startViewerServer({
      first: 's',
      sessionAll: true,
      eventsDb: dbPath,
      order: { stateDir: dir, minFoldMs: 0 },
      minFoldMs: 0,
      port: 0,
    });
    const port = viewer.port;
    const paths = [
      '/',
      '/api/session-view',
      '/api/session-detail/x',
      '/api/order-view',
      '/api/order-detail/x',
      '/api/order-stage/x',
      '/api/file?id=x',
      '/api/orders/x/work',
    ];
    for (const host of ['evil.example.com', `evil.example.com:${port}`, '10.0.0.5']) {
      for (const path of paths) {
        expect(await statusWithHost(port, path, host), `${host} ${path}`).toBe(403);
      }
    }
    for (const host of [`localhost:${port}`, `127.0.0.1:${port}`]) {
      for (const path of ['/', '/api/session-view', '/api/order-view', '/api/orders']) {
        expect(await statusWithHost(port, path, host), `${host} ${path}`).toBe(200);
      }
      for (const path of ['/api/session-detail/x', '/api/order-detail/x', '/api/order-stage/x']) {
        expect(await statusWithHost(port, path, host), `${host} ${path}`).toBe(404);
      }
    }
  });

  it('합친 뷰어는 same-site와 cross-site 요청을 페이지와 API 모두 막고 same-origin과 none은 받는다', async () => {
    const dbPath = seedSessionDb();
    const { dir } = seed([{ order: { title: '출처' } }]);
    viewer = await startViewerServer({
      first: 's',
      sessionAll: true,
      eventsDb: dbPath,
      order: { stateDir: dir, minFoldMs: 0 },
      minFoldMs: 0,
      port: 0,
    });
    const base = `http://127.0.0.1:${viewer.port}`;
    const paths = ['/', '/api/session-view', '/api/order-view', '/api/view', '/api/orders'];
    for (const path of paths) {
      for (const site of ['same-site', 'cross-site']) {
        const res = await fetch(`${base}${path}`, {
          headers: {
            'sec-fetch-site': site,
            'sec-fetch-mode': 'navigate',
            'sec-fetch-dest': 'document',
          },
        });
        expect(res.status, `${site} ${path}`).toBe(403);
      }
      for (const site of ['same-origin', 'none']) {
        const res = await fetch(`${base}${path}`, { headers: { 'sec-fetch-site': site } });
        expect(res.status, `${site} ${path}`).toBe(200);
      }
    }
  });

  it('링크 호스트를 바꾸는 스크립트와 다른 포트로 가는 링크를 만드는 코드가 남아 있지 않다', () => {
    // 두 화면이 한 페이지라 다른 포트 서버를 가리킬 일이 없다. 단계 캔버스 JSON의 절대 주소는 같은 서버라 예외다
    const root = resolve(import.meta.dirname, '../../..');
    const dirs = [
      'src',
      ...['core', 'design-system', 'viewer', 'conductor'].map((p) => `packages/${p}/src`),
    ];
    const hits: string[] = [];
    for (const dir of dirs) {
      for (const e of readdirSync(join(root, dir), { recursive: true, withFileTypes: true })) {
        if (!e.isFile() || !e.name.endsWith('.ts')) continue;
        const path = join(e.parentPath, e.name);
        const text = readFileSync(path, 'utf8');
        for (const word of [
          '__gestaltOrderLinkHost',
          'ORDER_LINK_HOST',
          'linkPortOf',
          'movedPortNotice',
        ]) {
          if (text.includes(word)) hits.push(`${path}: ${word}`);
        }
        if (/conductorPort\s*\?\?|blickPort\s*\?\?|DEFAULT_(BLICK|BROWSE)_PORT\}/.test(text)) {
          hits.push(`${path}: 다른 포트 링크`);
        }
      }
    }
    expect(hits).toEqual([]);
  });
});
