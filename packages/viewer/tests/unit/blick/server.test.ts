import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { join, resolve } from 'node:path';
import { EventStore } from '#core/events/store.js';
import { SessionManager } from '#engine/interview/session.js';
import { snapshotBlick, type BlickBuildOptions } from '#viewer/blick/build.js';
import { startBlickServer, blickStamp, type BlickServer } from '#viewer/blick/server.js';

interface View {
  stamp: string;
  list: string;
  hashes: Record<string, string>;
}

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

function call(
  port: number,
  path: string,
  opts: { method?: string; host?: string; headers?: Record<string, string> } = {},
): Promise<Reply> {
  return new Promise((done, fail) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: opts.method ?? 'GET',
        headers: { host: opts.host ?? `127.0.0.1:${port}`, ...opts.headers },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (body += c));
        res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on('error', fail);
    req.end();
  });
}

describe('blick 서버', () => {
  let home: string;
  let dbPath: string;
  let server: BlickServer | undefined;
  let folds: number;

  const countingSnapshot = (opts: BlickBuildOptions) => {
    folds++;
    return snapshotBlick(opts);
  };

  const seed = (topic: string) => {
    const writer = new EventStore(dbPath);
    const s = new SessionManager(writer).create(topic, 'greenfield', {
      repoRoot: '/work/repo-a',
      worktreePath: '/work/repo-a',
      branch: 'main',
    });
    writer.close();
    return s.sessionId;
  };

  beforeEach(() => {
    home = resolve(`.gestalt-test/blick-server-${randomUUID()}`);
    dbPath = join(home, 'events.db');
    folds = 0;
  });
  afterEach(async () => {
    await server?.close();
    server = undefined;
    rmSync(home, { recursive: true, force: true });
  });

  it('127.0.0.1에 붙고 주소를 돌려준다. 첫 화면은 실시간 표시와 스탬프를 싣는다', async () => {
    seed('첫 인터뷰');
    server = await startBlickServer({ dbPath, all: true, port: 0 });
    expect(server.url).toBe(`http://127.0.0.1:${server.port}/`);
    const res = await call(server.port, '/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('data-blick-live');
    expect(res.body).toContain(`data-blick-stamp="${blickStamp(dbPath)}"`);
    expect(res.body).toContain('첫 인터뷰');
  });

  it('빈 포트를 찾아 뜬다', async () => {
    seed('포트');
    server = await startBlickServer({ dbPath, all: true });
    expect(server.port).toBeGreaterThanOrEqual(7931);
    expect((await call(server.port, '/')).status).toBe(200);
  });

  it('Host가 127.0.0.1이나 localhost가 아니면 403을 낸다', async () => {
    seed('호스트');
    server = await startBlickServer({ dbPath, all: true, port: 0 });
    expect((await call(server.port, '/', { host: 'evil.example' })).status).toBe(403);
    expect((await call(server.port, '/api/view', { host: 'evil.example:80' })).status).toBe(403);
    expect((await call(server.port, '/', { host: `localhost:${server.port}` })).status).toBe(200);
  });

  it('Sec-Fetch-Site는 same-origin과 none, 헤더 없음만 받는다', async () => {
    seed('출처');
    server = await startBlickServer({ dbPath, all: true, port: 0 });
    const site = (value: string) =>
      call(server!.port, '/', { headers: { 'sec-fetch-site': value } });
    expect((await site('cross-site')).status).toBe(403);
    expect((await site('same-site')).status).toBe(403);
    expect((await site('same-origin')).status).toBe(200);
    expect((await site('none')).status).toBe(200);
    expect((await call(server.port, '/')).status).toBe(200);
  });

  it('같은 127.0.0.1의 다른 포트(same-site)는 컨덕터 링크로 첫 화면을 여는 이동만 받는다', async () => {
    const id = seed('포트 너머');
    server = await startBlickServer({ dbPath, all: true, port: 0 });
    const nav = {
      'sec-fetch-site': 'same-site',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document',
    };
    const page = await call(server.port, '/', { headers: nav });
    expect(page.status).toBe(200);
    expect(page.headers['content-security-policy']).toBe("frame-ancestors 'none'");
    // 목록 갱신과 상세 조각은 이동이어도 막는다
    for (const path of ['/api/view', `/api/detail/${id}`, '/?x=1']) {
      expect((await call(server.port, path, { headers: nav })).status, path).toBe(403);
    }
    const with_ = (over: Record<string, string>) =>
      call(server!.port, '/', { headers: { ...nav, ...over } });
    expect((await with_({ 'sec-fetch-mode': 'cors' })).status).toBe(403);
    expect((await with_({ 'sec-fetch-dest': 'iframe' })).status).toBe(403);
    expect((await with_({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await call(server.port, '/', { method: 'POST', headers: nav })).status).toBe(403);
  });

  it('주문 보기 출처의 스탬프가 바뀌면 db가 그대로여도 다시 접고 새 링크를 싣는다', async () => {
    const id = seed('컨덕터 세션');
    let links: Record<string, string> = {};
    let stamp = 'links-1';
    server = await startBlickServer({
      dbPath,
      all: true,
      port: 0,
      minFoldMs: 0,
      orderLinks: {
        stamp: () => stamp,
        resolver: () => (kind, sid) => {
          const order = links[`${kind}:${sid}`];
          return order ? { href: `http://127.0.0.1:7914/#order/${order}` } : undefined;
        },
      },
    });
    const first = JSON.parse((await call(server.port, '/api/view')).body) as View;
    expect(first.stamp).toBe(`${blickStamp(dbPath)}|links-1`);
    expect(first.list).not.toContain('blick-order-link');
    expect(
      (await call(server.port, `/api/view?since=${encodeURIComponent(first.stamp)}`)).status,
    ).toBe(204);

    links = { [`interview:${id}`]: 'ord-a' };
    stamp = 'links-2';
    const changed = await call(server.port, `/api/view?since=${encodeURIComponent(first.stamp)}`);
    expect(changed.status).toBe(200);
    const next = JSON.parse(changed.body) as View;
    expect(next.list).toContain('href="http://127.0.0.1:7914/#order/ord-a"');
    expect(next.hashes[id]).not.toBe(first.hashes[id]);
    const detail = await call(server.port, `/api/detail/${encodeURIComponent(id)}`);
    expect(detail.body).toContain('#order/ord-a');
  });

  it('응답마다 iframe과 교차 출처 읽기를 막는 헤더를 싣는다. 204도 같다', async () => {
    seed('헤더');
    server = await startBlickServer({ dbPath, all: true, port: 0 });
    const page = await call(server.port, '/');
    const stamp = blickStamp(dbPath);
    const same = await call(server.port, `/api/view?since=${encodeURIComponent(stamp)}`);
    expect(same.status).toBe(204);
    for (const res of [page, same]) {
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
      expect(res.headers['content-security-policy']).toBe("frame-ancestors 'none'");
      expect(res.headers['cache-control']).toBe('no-store');
    }
  });

  it('GET이 아니면 405를 내고 쓰기 엔드포인트가 없다', async () => {
    seed('메서드');
    server = await startBlickServer({ dbPath, all: true, port: 0 });
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD']) {
      const res = await call(server.port, '/api/view', { method });
      expect(res.status).toBe(405);
      expect(res.headers.allow).toBe('GET');
    }
    expect((await call(server.port, '/api/gate')).status).toBe(404);
  });

  it('db가 그대로면 다시 접지 않고 204를 낸다. 쓰기가 생기면 한 번만 다시 접는다', async () => {
    seed('처음');
    server = await startBlickServer({
      dbPath,
      all: true,
      port: 0,
      snapshot: countingSnapshot,
      minFoldMs: 0,
    });
    expect(folds).toBe(1);

    const first = JSON.parse((await call(server.port, '/api/view')).body) as View;
    await call(server.port, '/');
    const same = await call(server.port, `/api/view?since=${encodeURIComponent(first.stamp)}`);
    expect(same.status).toBe(204);
    expect(folds).toBe(1);
    expect(server.folds).toBe(1);

    const added = seed('새로 생긴 인터뷰');
    const changed = await call(server.port, `/api/view?since=${encodeURIComponent(first.stamp)}`);
    expect(changed.status).toBe(200);
    const next = JSON.parse(changed.body) as View;
    expect(next.stamp).not.toBe(first.stamp);
    expect(next.list).toContain(added);
    expect(next).not.toHaveProperty('details');
    expect(Object.keys(next.hashes).sort()).toEqual(Object.keys(first.hashes).concat(added).sort());
    expect(folds).toBe(2);

    const again = await call(server.port, `/api/view?since=${encodeURIComponent(next.stamp)}`);
    expect(again.status).toBe(204);
    expect(folds).toBe(2);
  });

  it('접기 사이 간격 안에서는 이전 접기를 돌려주고 스탬프를 덮지 않는다', async () => {
    seed('간격');
    server = await startBlickServer({
      dbPath,
      all: true,
      port: 0,
      snapshot: countingSnapshot,
      minFoldMs: 60_000,
    });
    const first = JSON.parse((await call(server.port, '/api/view')).body) as View;
    seed('간격 안에 생긴 인터뷰');
    const held = await call(server.port, `/api/view?since=${encodeURIComponent(first.stamp)}`);
    expect(held.status).toBe(204);
    expect(folds).toBe(1);
  });

  it('시계가 뒤로 가면 간격을 믿지 않고 바로 다시 접는다', async () => {
    // http와 타이머는 그대로 두고 Date만 바꾼다
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-11-01T01:00:00.000Z'));
      seed('시계');
      server = await startBlickServer({
        dbPath,
        all: true,
        port: 0,
        snapshot: countingSnapshot,
        minFoldMs: 60_000,
      });
      const first = JSON.parse((await call(server.port, '/api/view')).body) as View;
      vi.setSystemTime(new Date('2026-11-01T00:00:00.000Z'));
      seed('시계를 되돌린 뒤 생긴 인터뷰');
      const changed = await call(server.port, `/api/view?since=${encodeURIComponent(first.stamp)}`);
      expect(changed.status).toBe(200);
      expect(folds).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('상세는 /api/detail/<id>로 하나씩 내주고 첫 화면에는 싣지 않는다', async () => {
    const id = seed('상세');
    server = await startBlickServer({ dbPath, all: true, port: 0 });
    const page = await call(server.port, '/');
    expect(page.body).not.toContain('data-detail=');
    const view = JSON.parse((await call(server.port, '/api/view')).body) as View;
    const detail = await call(server.port, `/api/detail/${encodeURIComponent(id)}`);
    expect(detail.status).toBe(200);
    expect(detail.headers['content-type']).toContain('text/plain');
    expect(detail.headers['x-content-type-options']).toBe('nosniff');
    expect(detail.body).toContain(`data-detail="${id}"`);
    expect(detail.body).toContain(`data-hash="${view.hashes[id]}"`);
    expect((await call(server.port, '/api/detail/nope')).status).toBe(404);
    expect((await call(server.port, '/api/detail/%E0%A4%A')).status).toBe(404);
    expect((await call(server.port, `/api/detail/${id}`, { method: 'POST' })).status).toBe(405);
  });

  it('접을 때마다 서버 수명 동안 같은 레포 resolver를 넘긴다', async () => {
    seed('리졸버');
    const seen: BlickBuildOptions['resolveRepo'][] = [];
    server = await startBlickServer({
      dbPath,
      all: true,
      port: 0,
      minFoldMs: 0,
      snapshot: (opts) => {
        seen.push(opts.resolveRepo);
        return snapshotBlick(opts);
      },
    });
    seed('리졸버 둘');
    await call(server.port, '/api/view');
    expect(seen).toHaveLength(2);
    expect(typeof seen[0]).toBe('function');
    expect(seen[1]).toBe(seen[0]);
  });

  it('스탬프는 본 파일과 -wal의 시각과 크기를 함께 본다', () => {
    expect(blickStamp(dbPath)).toBe('-|-');
    seed('스탬프');
    const stamp = blickStamp(dbPath);
    expect(stamp.split('|')).toHaveLength(2);
    expect(stamp.startsWith('-')).toBe(false);
  });

  it('db가 없으면 만들지 않고 빈 목록을 보이다가 생기면 갱신한다', async () => {
    server = await startBlickServer({ dbPath, all: true, port: 0, minFoldMs: 0 });
    const empty = await call(server.port, '/');
    expect(empty.body).toContain('아직 기록된 세션이 없어요');
    expect(existsSync(dbPath)).toBe(false);
    const stamp = blickStamp(dbPath);

    const id = seed('나중에 생긴 인터뷰');
    const res = await call(server.port, `/api/view?since=${encodeURIComponent(stamp)}`);
    expect(res.status).toBe(200);
    expect((JSON.parse(res.body) as { list: string }).list).toContain(id);
  });
});
