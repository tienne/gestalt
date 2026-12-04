import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { join, resolve } from 'node:path';
import { EventStore } from '#core/events/store.js';
import { SessionManager } from '#engine/interview/session.js';
import { snapshotTrail, type TrailBuildOptions } from '#viewer/trail/build.js';
import { startTrailServer, trailStamp, type TrailServer } from '#viewer/trail/server.js';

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

describe('trail 서버', () => {
  let home: string;
  let dbPath: string;
  let server: TrailServer | undefined;
  let folds: number;

  const countingSnapshot = (opts: TrailBuildOptions) => {
    folds++;
    return snapshotTrail(opts);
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
    home = resolve(`.gestalt-test/trail-server-${randomUUID()}`);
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
    server = await startTrailServer({ dbPath, all: true, port: 0 });
    expect(server.url).toBe(`http://127.0.0.1:${server.port}/`);
    const res = await call(server.port, '/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('data-trail-live');
    expect(res.body).toContain(`data-trail-stamp="${trailStamp(dbPath)}"`);
    expect(res.body).toContain('첫 인터뷰');
  });

  it('빈 포트를 찾아 뜬다', async () => {
    seed('포트');
    server = await startTrailServer({ dbPath, all: true });
    expect(server.port).toBeGreaterThanOrEqual(7931);
    expect((await call(server.port, '/')).status).toBe(200);
  });

  it('Host가 127.0.0.1이나 localhost가 아니면 403을 낸다', async () => {
    seed('호스트');
    server = await startTrailServer({ dbPath, all: true, port: 0 });
    expect((await call(server.port, '/', { host: 'evil.example' })).status).toBe(403);
    expect((await call(server.port, '/api/view', { host: 'evil.example:80' })).status).toBe(403);
    expect((await call(server.port, '/', { host: `localhost:${server.port}` })).status).toBe(200);
    const cross = await call(server.port, '/', { headers: { 'sec-fetch-site': 'cross-site' } });
    expect(cross.status).toBe(403);
  });

  it('GET이 아니면 405를 내고 쓰기 엔드포인트가 없다', async () => {
    seed('메서드');
    server = await startTrailServer({ dbPath, all: true, port: 0 });
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD']) {
      const res = await call(server.port, '/api/view', { method });
      expect(res.status).toBe(405);
      expect(res.headers.allow).toBe('GET');
    }
    expect((await call(server.port, '/api/gate')).status).toBe(404);
  });

  it('db가 그대로면 다시 접지 않고 204를 낸다. 쓰기가 생기면 한 번만 다시 접는다', async () => {
    seed('처음');
    server = await startTrailServer({ dbPath, all: true, port: 0, snapshot: countingSnapshot });
    expect(folds).toBe(1);

    const first = JSON.parse((await call(server.port, '/api/view')).body) as {
      stamp: string;
      list: string;
      details: string;
    };
    await call(server.port, '/');
    const same = await call(server.port, `/api/view?since=${encodeURIComponent(first.stamp)}`);
    expect(same.status).toBe(204);
    expect(folds).toBe(1);
    expect(server.folds).toBe(1);

    const added = seed('새로 생긴 인터뷰');
    const changed = await call(server.port, `/api/view?since=${encodeURIComponent(first.stamp)}`);
    expect(changed.status).toBe(200);
    const next = JSON.parse(changed.body) as { stamp: string; list: string; details: string };
    expect(next.stamp).not.toBe(first.stamp);
    expect(next.list).toContain(added);
    expect(next.details).toContain(`data-detail="${added}"`);
    expect(folds).toBe(2);

    const again = await call(server.port, `/api/view?since=${encodeURIComponent(next.stamp)}`);
    expect(again.status).toBe(204);
    expect(folds).toBe(2);
  });

  it('스탬프는 본 파일과 -wal의 시각과 크기를 함께 본다', () => {
    expect(trailStamp(dbPath)).toBe('-|-');
    seed('스탬프');
    const stamp = trailStamp(dbPath);
    expect(stamp.split('|')).toHaveLength(2);
    expect(stamp.startsWith('-')).toBe(false);
  });

  it('db가 없으면 만들지 않고 빈 목록을 보이다가 생기면 갱신한다', async () => {
    server = await startTrailServer({ dbPath, all: true, port: 0 });
    const empty = await call(server.port, '/');
    expect(empty.body).toContain('아직 기록된 세션이 없어요');
    expect(existsSync(dbPath)).toBe(false);
    const stamp = trailStamp(dbPath);

    const id = seed('나중에 생긴 인터뷰');
    const res = await call(server.port, `/api/view?since=${encodeURIComponent(stamp)}`);
    expect(res.status).toBe(200);
    expect((JSON.parse(res.body) as { list: string }).list).toContain(id);
  });
});
