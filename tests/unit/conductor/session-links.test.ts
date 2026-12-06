import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Spec } from '#core/core/types.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { ConductorWebServer } from '#conductor/conductor-web/server.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { buildBlickHtml } from '#viewer/blick/build.js';
import { startBlickServer, type BlickServer } from '#viewer/blick/server.js';
import { conductorOrderLinks } from '../../../src/cli/commands/blick.js';
import { linkPortOf, movedPortNotice, portOf } from '../../../src/cli/commands/port-flags.js';
import { order, worker } from '../../../packages/conductor/tests/unit/conductor/fixtures.js';

// 컨덕터 browse의 실행 카드와 Blick 행의 '주문 보기'는 서로 다른 패키지가 그린다. 둘을 잇는 건 CLI라
// 같은 저장소와 events.db에서 양쪽 링크가 서로를 가리키는지 여기서 본다
const dirs: string[] = [];
const servers: ConductorWebServer[] = [];
const blicks: BlickServer[] = [];
afterEach(async () => {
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
    const links = conductorOrderLinks(7894, { stateDir, eventsDb })!;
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
      '<a class="blick-order-link" href="http://127.0.0.1:7894/#order/ord-a">주문 보기</a>',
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
    const links = conductorOrderLinks(7894, { stateDir, eventsDb })!;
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

  it('상태 저장소가 없으면 링크 출처를 만들지 않고 저장소도 만들지 않는다', () => {
    const missing = join(tempDir(), 'no-state');
    expect(
      conductorOrderLinks(7894, { stateDir: missing, eventsDb: join(missing, 'e.db') }),
    ).toBeUndefined();
    expect(existsSync(missing)).toBe(false);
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

  it('포트를 안 줬는데 기본 포트가 차서 옮겨 떴을 때만 상대 서버 포트를 알린다', () => {
    expect(movedPortNotice(undefined, 7895, 7894, '힌트')).toBe(
      '7894가 차서 7895에 띄웠어요. 힌트',
    );
    expect(movedPortNotice(undefined, 7894, 7894, '힌트')).toBeUndefined();
    expect(movedPortNotice(8000, 8001, 7894, '힌트')).toBeUndefined();
    expect(movedPortNotice(0, 51234, 7894, '힌트')).toBeUndefined();
  });
});
