import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Spec } from '#core/core/types.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { DEFAULT_VIEWER_PORT } from '#core/utils/local-server.js';
import { ConductorWebServer, DEFAULT_BROWSE_PORT } from '#conductor/conductor-web/server.js';
import { SessionOrderIndex } from '#conductor/conductor-web/session-orders.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { renderOrderLink } from '#design-system/ui/blick/render-list.js';
import { serveBlick } from '../../../src/cli/commands/blick.js';
import { serveBrowse } from '../../../src/cli/commands/conductor-results.js';
import { portOf } from '../../../src/cli/commands/port-flags.js';
import {
  conductorOrderLinks,
  renderViewerFile,
  startViewerServer,
  type ViewerServer,
  type ViewerSources,
} from '../../../src/cli/commands/viewer-server.js';
import { order, worker } from '../../../packages/conductor/tests/unit/conductor/fixtures.js';

// 주문 탭의 실행 카드와 세션 탭 행의 '주문 보기'는 서로 다른 패키지가 그린다. 둘을 잇는 건 CLI의 합친 뷰어라
// 같은 저장소와 events.db에서 양쪽 링크가 같은 페이지의 서로를 가리키는지 여기서 본다
const dirs: string[] = [];
const servers: ViewerServer[] = [];
let prevDb: string | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  if (prevDb === undefined) delete process.env.GESTALT_DB_PATH;
  else process.env.GESTALT_DB_PATH = prevDb;
  prevDb = undefined;
  for (const s of servers.splice(0)) await s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = resolve('.gestalt-test', `session-links-${randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  dirs.push(dir);
  return dir;
}

/** 기본 포트를 잡아 둔다. 다른 프로그램이 이미 쓰고 있어도 서버는 옮겨 뜨므로 그대로 둔다 */
async function hold(port: number): Promise<() => Promise<void>> {
  const blocker = createServer();
  const held = await new Promise<boolean>((done) => {
    blocker.once('error', () => done(false));
    blocker.listen(port, '127.0.0.1', () => done(true));
  });
  return () =>
    held ? new Promise<void>((done) => blocker.close(() => done())) : Promise.resolve();
}

function spec(id: string): Spec {
  return {
    version: '1',
    goal: '배너 교체',
    constraints: [],
    acceptanceCriteria: ['배너가 바뀐다'],
    ontologySchema: { entities: [], relations: [] },
    gestaltAnalysis: [],
    metadata: {
      specId: id,
      interviewSessionId: 'text-input',
      resolutionScore: 0.9,
      generatedAt: '2026-11-01T00:00:00.000Z',
    },
  } as Spec;
}

/** 워커 워크트리에서 돈 실행 세션 하나와 컨덕터 밖 세션 하나. git 없이 시작 이벤트를 바로 심는다 */
function fixture() {
  const base = tempDir();
  const stateDir = join(base, 'state');
  const wt = join(base, 'wt-a');
  mkdirSync(wt);
  const store = ConductorStore.open(stateDir);
  store.addOrder(order({ id: 'ord-a', status: 'running' }));
  store.startWorker(worker('ord-a', { id: 'wrk-a', kind: 'git-worktree', handle: wt }));
  store.flushSnapshot();
  const eventsDb = join(base, 'events.db');
  const events = new EventStore(eventsDb);
  for (const [id, path] of [
    ['ex-a', wt],
    ['ex-free', join(base, 'outside')],
  ] as const) {
    events.append('execute', id, EventType.EXECUTE_SESSION_STARTED, {
      specId: `sp-${id}`,
      goal: '배너 교체',
      acCount: 1,
      spec: spec(`sp-${id}`),
      worktreePath: path,
    });
  }
  events.close();
  return { stateDir, eventsDb };
}

function sources(first: 's' | 'o', stateDir: string, eventsDb: string): ViewerSources {
  return {
    first,
    sessionAll: true,
    eventsDb,
    order: { stateDir, eventsDb, minFoldMs: 0 },
    minFoldMs: 0,
  };
}

async function viewer(first: 's' | 'o', stateDir: string, eventsDb: string): Promise<ViewerServer> {
  const server = await startViewerServer({ ...sources(first, stateDir, eventsDb), port: 0 });
  servers.push(server);
  return server;
}

const get = async (server: ViewerServer, path: string) =>
  fetch(`http://127.0.0.1:${server.port}${path}`);

interface ListView {
  stamp: string;
  list: string;
  hashes: Record<string, string>;
}

describe('합친 뷰어의 세션 탭과 주문 탭 링크', () => {
  it('세션 탭 행의 주문 보기는 같은 페이지 주문 탭으로, 주문 상세의 실행 카드는 같은 페이지 세션 탭으로 간다', async () => {
    const { stateDir, eventsDb } = fixture();
    const server = await viewer('s', stateDir, eventsDb);
    const view = (await (await get(server, '/api/session-view')).json()) as ListView;
    const row = view.list.slice(view.list.indexOf('data-id="ex-a"'));
    expect(row.slice(0, row.indexOf('</tr>'))).toContain(
      '<a class="blick-order-link" href="#order/ord-a">주문 보기</a>',
    );
    const free = view.list.slice(view.list.indexOf('data-id="ex-free"'));
    expect(free.slice(0, free.indexOf('</tr>'))).not.toContain('blick-order-link');

    const detail = await (await get(server, '/api/order-detail/ord-a')).text();
    expect(detail).toContain('href="#s/ex-a"');
    expect(detail).not.toContain('#s/ex-free');
    expect(detail).not.toContain('http://127.0.0.1');
  });

  it('단계 캔버스 JSON은 새 경로와 합치기 전 경로 모두 이 서버의 절대 주소로 세션을 가리킨다', async () => {
    // 오르카 터미널은 http 주소만 열어서 해시만으로는 못 간다
    const { stateDir, eventsDb } = fixture();
    const server = await viewer('o', stateDir, eventsDb);
    const fresh = await (await get(server, '/api/order-stage/ord-a')).text();
    const legacy = await (await get(server, '/api/stage/ord-a')).text();
    expect(legacy).toBe(fresh);
    expect(fresh).toContain(`http://127.0.0.1:${server.port}/#s/ex-a`);
  });

  it('합치기 전 browse 경로는 주문 뜻 그대로 같은 본문을 내고 같은 스탬프면 204를 낸다', async () => {
    const { stateDir, eventsDb } = fixture();
    const server = await viewer('s', stateDir, eventsDb);
    const fresh = (await (await get(server, '/api/order-view')).json()) as ListView;
    const legacyRes = await get(server, '/api/view');
    expect(legacyRes.status).toBe(200);
    const legacy = (await legacyRes.json()) as ListView;
    expect(Object.keys(legacy).sort()).toEqual(['hashes', 'list', 'stamp']);
    expect(legacy).toEqual(fresh);
    expect(legacy.hashes['ord-a']).toBeDefined();
    const since = `?since=${encodeURIComponent(legacy.stamp)}`;
    expect((await get(server, `/api/view${since}`)).status).toBe(204);
    expect((await get(server, `/api/order-view${since}`)).status).toBe(204);
    expect(await (await get(server, '/api/detail/ord-a')).text()).toBe(
      await (await get(server, '/api/order-detail/ord-a')).text(),
    );
    for (const path of ['/api/orders', '/api/search?q=x', '/api/unlinked']) {
      expect((await get(server, path)).status, path).toBe(200);
    }
  });

  it('세션 탭 스탬프는 events.db만 보고 주문 탭 스탬프는 저장소와 events.db를 함께 본다', async () => {
    const { stateDir, eventsDb } = fixture();
    const server = await viewer('s', stateDir, eventsDb);
    const stamps = async () => ({
      s: ((await (await get(server, '/api/session-view')).json()) as ListView).stamp,
      o: ((await (await get(server, '/api/order-view')).json()) as ListView).stamp,
    });
    const first = await stamps();

    const store = ConductorStore.open(stateDir);
    store.addOrder(order({ id: 'ord-b', status: 'running' }));
    store.flushSnapshot();
    const afterStore = await stamps();
    expect(afterStore.s).toBe(first.s);
    expect(afterStore.o).not.toBe(first.o);

    const events = new EventStore(eventsDb);
    events.append('execute', 'ex-late', EventType.EXECUTE_SESSION_STARTED, {
      specId: 'sp-late',
      goal: '늦게 온 세션',
      acCount: 1,
      spec: spec('sp-late'),
      worktreePath: join(dirname(stateDir), 'late'),
    });
    events.close();
    const afterDb = await stamps();
    expect(afterDb.s).not.toBe(afterStore.s);
    expect(afterDb.o).not.toBe(afterStore.o);
  });

  it('파일 한 장에 두 탭을 싣고 링크는 파일 안 해시로 간다. 두 명령의 파일은 첫 탭만 다르다', () => {
    const { stateDir, eventsDb } = fixture();
    const at = new Date('2026-11-01T00:00:00.000Z');
    const blick = renderViewerFile(sources('s', stateDir, eventsDb), at);
    const browse = renderViewerFile(sources('o', stateDir, eventsDb), at);
    for (const html of [blick, browse]) {
      expect(html).toContain('<a class="blick-order-link" href="#order/ord-a">주문 보기</a>');
      expect(html).toContain('href="#s/ex-a"');
      expect(html).toContain('<template data-detail="ord-a"');
      expect(html).not.toMatch(/href="http:\/\/(127\.0\.0\.1|localhost)/);
      expect(html.match(/<body[^>]*>/)![0]).not.toContain('data-blick-live');
      expect(html).toContain("connect-src 'none'");
    }
    expect(blick).toContain('data-default-tab="s"');
    expect(browse).toContain('data-default-tab="o"');
    const firstTabOnly = (html: string) =>
      html.replace(/data-default-tab="[so]"/, '').replace(/<title>[^<]*<\/title>/, '');
    expect(firstTabOnly(blick)).toBe(firstTabOnly(browse));
  });

  it('파일에서 첫 탭이 아닌 주문 탭을 못 읽으면 안내를 싣고 stderr에 알린다. 저장소가 아직 없으면 알리지 않는다', () => {
    const { stateDir, eventsDb } = fixture();
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const notices = () =>
      err.mock.calls
        .map(([line]) => String(line))
        .filter((l) => l.includes('탭은 안내만 실었어요'));
    try {
      expect(renderViewerFile(sources('s', join(tempDir(), 'no-state'), eventsDb))).toContain(
        '컨덕터 결과를 못 읽었어요',
      );
      expect(notices()).toEqual([]);

      const snap = vi
        .spyOn(ConductorWebServer.prototype, 'snapshotParts')
        .mockImplementation(() => {
          throw new Error('boom');
        });
      try {
        expect(renderViewerFile(sources('s', stateDir, eventsDb))).toContain(
          '컨덕터 결과를 못 읽었어요: boom',
        );
        expect(notices()).toEqual(['[viewer] 주문 탭은 안내만 실었어요: boom\n']);
        expect(() => renderViewerFile(sources('o', stateDir, eventsDb))).toThrow('boom');
      } finally {
        snap.mockRestore();
      }
    } finally {
      err.mockRestore();
    }
  });

  it('상태 저장소가 없으면 칸을 안 그리고 저장소도 안 만든다. 저장소가 나중에 생기면 다시 띄우지 않아도 칸이 뜬다', () => {
    const { stateDir, eventsDb } = fixture();
    const late = join(dirname(stateDir), 'late-state');
    const links = conductorOrderLinks({ stateDir: late, eventsDb });
    links.stamp();
    expect(links.resolver()('execute', 'ex-a')).toBeUndefined();
    expect(existsSync(late)).toBe(false);

    const store = ConductorStore.open(late);
    store.addOrder(order({ id: 'ord-a', status: 'running' }));
    store.startWorker(
      worker('ord-a', {
        id: 'wrk-a',
        kind: 'git-worktree',
        handle: join(dirname(stateDir), 'wt-a'),
      }),
    );
    store.flushSnapshot();
    links.stamp();
    expect(links.resolver()('execute', 'ex-a')).toEqual({ href: '#order/ord-a' });
  });

  it('컨덕터 저장소가 없어도 blick은 뜨고 주문 탭에 안내를 싣는다. 주문 API는 404다', async () => {
    const { eventsDb } = fixture();
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const server = await viewer('s', join(tempDir(), 'no-state'), eventsDb);
      const page = await (await get(server, '/')).text();
      expect(page).toContain('컨덕터 결과를 못 읽었어요');
      expect((await get(server, '/api/order-view')).status).toBe(404);
      expect((await get(server, '/api/view')).status).toBe(404);
      expect((await get(server, '/api/session-view')).status).toBe(200);
      const warned = err.mock.calls.filter(([line]) =>
        String(line).includes('주문 탭 자료가 없어요'),
      );
      expect(warned).toHaveLength(1);
    } finally {
      err.mockRestore();
    }
  });

  it('주문 API가 저장소 없음 말고 다른 오류로 실패하면 404로 덮지 않고 500을 낸다', async () => {
    const { stateDir, eventsDb } = fixture();
    const server = await viewer('o', stateDir, eventsDb);
    const respond = vi.spyOn(ConductorWebServer.prototype, 'respond').mockImplementation(() => {
      throw new Error('깨진 저장소');
    });
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      expect((await get(server, '/api/order-view')).status).toBe(500);
    } finally {
      respond.mockRestore();
      err.mockRestore();
    }
  });

  it('주문 id에 /나 %가 있어도 해시 한 칸으로 인코딩해 주문 보기 칸을 그린다', () => {
    const base = tempDir();
    const stateDir = join(base, 'state');
    const wt = join(base, 'wt-odd');
    mkdirSync(wt);
    const store = ConductorStore.open(stateDir);
    store.addOrder(order({ id: 'ord/a%b', status: 'running' }));
    store.startWorker(worker('ord/a%b', { id: 'wrk-odd', kind: 'git-worktree', handle: wt }));
    store.flushSnapshot();
    const eventsDb = join(base, 'events.db');
    const events = new EventStore(eventsDb);
    events.append('execute', 'ex-odd', EventType.EXECUTE_SESSION_STARTED, {
      specId: 'sp-odd',
      goal: '배너 교체',
      acCount: 1,
      spec: spec('sp-odd'),
      worktreePath: wt,
    });
    events.close();
    const links = conductorOrderLinks({ stateDir, eventsDb });
    links.stamp();
    const link = links.resolver()('execute', 'ex-odd');
    expect(link).toEqual({ href: '#order/ord%2Fa%25b' });
    expect(renderOrderLink(link)).toContain('href="#order/ord%2Fa%25b"');
  });

  it('요청마다 구한 스탬프를 목록을 접을 때 다시 구하지 않는다', () => {
    const { stateDir, eventsDb } = fixture();
    const stamp = vi.spyOn(SessionOrderIndex.prototype, 'stamp');
    const links = conductorOrderLinks({ stateDir, eventsDb });
    links.stamp();
    links.resolver()('execute', 'ex-a');
    expect(stamp).toHaveBeenCalledTimes(1);
  });

  it('서버 포트는 0부터 65535까지 받고 0은 아무 빈 포트다', () => {
    expect(portOf('--port', undefined)).toBeUndefined();
    expect(portOf('--port', '0')).toBe(0);
    expect(portOf('--port', '65535')).toBe(65535);
    for (const bad of ['abc', '-1', '1.5', '65536', '123456', '']) {
      expect(() => portOf('--port', bad), bad).toThrow('--port는');
    }
  });

  it('browse 기본 포트는 합친 뷰어 기본 포트다', () => {
    expect(DEFAULT_BROWSE_PORT).toBe(DEFAULT_VIEWER_PORT);
  });

  it('기본 포트가 차 있으면 두 번째로 띄운 쪽은 다음 빈 포트에 뜨고 그 포트를 알린다', async () => {
    const { stateDir, eventsDb } = fixture();
    prevDb = process.env.GESTALT_DB_PATH;
    process.env.GESTALT_DB_PATH = eventsDb;
    const release = await hold(DEFAULT_VIEWER_PORT);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const blick = await serveBlick({ all: true }, { stateDir, eventsDb });
      servers.push(blick);
      const { server: browse, url } = await serveBrowse({ stateDir });
      servers.push(browse);
      expect(blick.port).toBeGreaterThan(DEFAULT_VIEWER_PORT);
      expect(browse.port).toBeGreaterThan(blick.port);
      expect(log.mock.calls.map((c) => c[0])).toContain(`blick: ${blick.url}`);
      expect(log.mock.calls.map((c) => c[0])).toContain(`컨덕터 결과 뷰어: ${url}`);
      const lines = err.mock.calls.map((c) => c[0]);
      expect(lines).toContain(`${DEFAULT_VIEWER_PORT} 포트가 차서 ${blick.port} 포트에 띄웠어요.`);
      expect(lines).toContain(`${DEFAULT_VIEWER_PORT} 포트가 차서 ${browse.port} 포트에 띄웠어요.`);
    } finally {
      await release();
    }
  });

  it('포트 0은 옮겨 떴다고 알리지 않는다', async () => {
    const { stateDir, eventsDb } = fixture();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const blick = await serveBlick({ all: true, port: '0' }, { stateDir, eventsDb });
    servers.push(blick);
    expect(blick.movedFrom).toBeUndefined();
    expect(err).not.toHaveBeenCalled();
  });
});
