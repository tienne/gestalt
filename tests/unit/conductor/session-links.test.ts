import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Spec } from '#core/core/types.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { ConductorWebServer, DEFAULT_BROWSE_PORT } from '#conductor/conductor-web/server.js';
import { SessionOrderIndex } from '#conductor/conductor-web/session-orders.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { buildBlickHtml } from '#viewer/blick/build.js';
import { DEFAULT_BLICK_PORT, startBlickServer, type BlickServer } from '#viewer/blick/server.js';
import { conductorOrderLinks, serveBlick } from '../../../src/cli/commands/blick.js';
import { serveBrowse } from '../../../src/cli/commands/conductor-results.js';
import { linkPortOf, movedPortNotice, portOf } from '../../../src/cli/commands/port-flags.js';
import { order, worker } from '../../../packages/conductor/tests/unit/conductor/fixtures.js';

// 컨덕터 browse의 실행 카드와 Blick 행의 '주문 보기'는 서로 다른 패키지가 그린다. 둘을 잇는 건 CLI라
// 같은 저장소와 events.db에서 양쪽 링크가 서로를 가리키는지 여기서 본다
const dirs: string[] = [];
const servers: ConductorWebServer[] = [];
const blicks: BlickServer[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const s of servers.splice(0)) await s.stop();
  for (const b of blicks.splice(0)) await b.close();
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

describe('Blick과 컨덕터 browse의 양방향 링크', () => {
  it('Blick 서버 행의 주문 보기는 browse의 그 주문 상세를, browse 실행 카드는 Blick의 그 세션 상세를 가리킨다', async () => {
    const { stateDir, eventsDb } = fixture();
    const links = conductorOrderLinks(7914, { stateDir, eventsDb });
    const blick = await startBlickServer({
      dbPath: eventsDb,
      all: true,
      port: 0,
      minFoldMs: 0,
      orderLinks: links,
    });
    blicks.push(blick);
    const html = await (await fetch(blick.url)).text();
    const row = html.slice(html.indexOf('data-id="ex-a"'));
    expect(row.slice(0, row.indexOf('</tr>'))).toContain(
      '<a class="blick-order-link" href="http://127.0.0.1:7914/#order/ord-a">주문 보기</a>',
    );
    const free = html.slice(html.indexOf('data-id="ex-free"'));
    expect(free.slice(0, free.indexOf('</tr>'))).not.toContain('blick-order-link');

    const server = new ConductorWebServer({
      stateDir,
      eventsDb,
      blickBase: 'http://127.0.0.1:7931/',
      minFoldMs: 0,
    });
    servers.push(server);
    await server.start(0);
    const detail = await (await fetch(`http://127.0.0.1:${server.port}/api/detail/ord-a`)).text();
    expect(detail).toContain('href="http://127.0.0.1:7931/#s/ex-a"');
    expect(detail).not.toContain('#s/ex-free');
  });

  it('파일로 뽑은 두 화면은 상대 서버로 가는 링크를 싣지 않는다', () => {
    // file://에서 누른 이동은 cross-site라 상대 서버가 403으로 막는다
    const { stateDir, eventsDb } = fixture();
    const links = conductorOrderLinks(7914, { stateDir, eventsDb });
    const blickFile = buildBlickHtml({ dbPath: eventsDb, all: true, orderLinks: links } as never);
    expect(blickFile).toContain('data-id="ex-a"');
    expect(blickFile).not.toContain('class="blick-order-link"');
    expect(blickFile).not.toContain('#order/ord-a');

    const server = new ConductorWebServer({
      stateDir,
      eventsDb,
      blickBase: 'http://127.0.0.1:7931/',
      minFoldMs: 0,
    });
    const browseFile = server.snapshot();
    expect(browseFile).toContain('<code>ex-a</code>');
    expect(browseFile).not.toContain('127.0.0.1:7931');
  });

  it('상태 저장소가 없으면 칸을 안 그리고 저장소도 안 만든다. 저장소가 나중에 생기면 다시 띄우지 않아도 칸이 뜬다', () => {
    const { stateDir, eventsDb } = fixture();
    const late = join(dirname(stateDir), 'late-state');
    const links = conductorOrderLinks(7914, { stateDir: late, eventsDb });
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
    expect(links.resolver()('execute', 'ex-a')).toEqual({
      href: 'http://127.0.0.1:7914/#order/ord-a',
    });
  });

  it('요청마다 구한 스탬프를 목록을 접을 때 다시 구하지 않는다', () => {
    const { stateDir, eventsDb } = fixture();
    const stamp = vi.spyOn(SessionOrderIndex.prototype, 'stamp');
    const links = conductorOrderLinks(7914, { stateDir, eventsDb });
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

  it('링크 포트는 실제로 떠 있는 포트를 가리켜야 해서 0을 받지 않는다', () => {
    expect(linkPortOf('--conductor-port', undefined)).toBeUndefined();
    expect(linkPortOf('--conductor-port', '1')).toBe(1);
    expect(linkPortOf('--conductor-port', '65535')).toBe(65535);
    for (const bad of ['0', '00', 'abc', '-1', '1.5', '65536', '']) {
      expect(() => linkPortOf('--conductor-port', bad), bad).toThrow(
        '--conductor-port는 1부터 65535',
      );
    }
  });

  it('고른 포트(안 줬으면 기본 포트)가 차서 옮겨 떴을 때만 상대 서버를 띄울 명령을 알린다', () => {
    expect(movedPortNotice(undefined, 7915, 7914, '목적', '명령')).toBe(
      '7914 포트가 차서 7915 포트에 띄웠어요. 목적 이렇게 띄워요: 명령',
    );
    expect(movedPortNotice(undefined, 7914, 7914, '목적', '명령')).toBeUndefined();
    expect(movedPortNotice(8000, 8001, 7914, '목적', '명령')).toBe(
      '8000 포트가 차서 8001 포트에 띄웠어요. 목적 이렇게 띄워요: 명령',
    );
    expect(movedPortNotice(8000, 8000, 7914, '목적', '명령')).toBeUndefined();
    expect(movedPortNotice(0, 51234, 7914, '목적', '명령')).toBeUndefined();
  });

  it('Blick 기본 포트가 차서 옮겨 뜨면 browse에 넘길 Blick 포트를 stderr로 알린다', async () => {
    const { stateDir, eventsDb } = fixture();
    const release = await hold(DEFAULT_BLICK_PORT);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const blick = await serveBlick({ all: true }, { stateDir, eventsDb });
      blicks.push(blick);
      expect(blick.port).not.toBe(DEFAULT_BLICK_PORT);
      expect(err.mock.calls.map((c) => c[0])).toContain(
        `${DEFAULT_BLICK_PORT} 포트가 차서 ${blick.port} 포트에 띄웠어요. browse 실행 카드의 Blick 링크가 여기로 오게 하려면 Blick 포트를 넘겨서 이렇게 띄워요: gestalt conductor browse --blick-port ${blick.port}`,
      );
    } finally {
      await release();
    }
  });

  it('컨덕터 저장소가 없으면 Blick이 옮겨 떠도 browse 포트 안내를 내지 않는다', async () => {
    const { eventsDb } = fixture();
    const release = await hold(DEFAULT_BLICK_PORT);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const blick = await serveBlick(
        { all: true },
        { stateDir: join(tempDir(), 'no-state'), eventsDb },
      );
      blicks.push(blick);
      expect(err).not.toHaveBeenCalled();
    } finally {
      await release();
    }
  });

  it('browse 기본 포트가 차서 옮겨 뜨면 Blick에 넘길 컨덕터 포트를 stderr로 알린다', async () => {
    const { stateDir } = fixture();
    const release = await hold(DEFAULT_BROWSE_PORT);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { server } = await serveBrowse({ stateDir });
      servers.push(server);
      expect(server.port).not.toBe(DEFAULT_BROWSE_PORT);
      expect(err.mock.calls.map((c) => c[0])).toContain(
        `${DEFAULT_BROWSE_PORT} 포트가 차서 ${server.port} 포트에 띄웠어요. Blick의 '주문 보기' 링크가 여기로 오게 하려면 컨덕터 포트를 넘겨서 이렇게 띄워요: gestalt blick --conductor-port ${server.port}`,
      );
    } finally {
      await release();
    }
  });
});
