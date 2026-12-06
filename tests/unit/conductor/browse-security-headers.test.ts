import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EventStore } from '#core/events/store.js';
import { SessionManager } from '#engine/interview/session.js';
import { ConductorWebServer } from '#conductor/conductor-web/server.js';
import { startBlickServer, type BlickServer } from '#viewer/blick/server.js';
import { cleanupStateDirs } from '../../../packages/conductor/tests/unit/conductor/fixtures.js';
import { seed } from '../../../packages/conductor/tests/unit/conductor/results-fixtures.js';

// 두 서버는 보안 헤더 상수를 따로 들고 있다. 기능 그룹끼리 import하지 못해 한 상수로 합칠 수 없으니
// 실제 응답 헤더를 나란히 받아 한쪽만 바뀌면 여기서 걸리게 한다.
// 헤더 값은 각 서버 테스트가 고정하고 여기서는 두 서버가 같은지만 본다

const NOT_SECURITY = new Set([
  'content-type',
  'content-length',
  'date',
  'connection',
  'keep-alive',
  'transfer-encoding',
]);
const CONDUCTOR_ONLY = ['referrer-policy'];

let blick: BlickServer | undefined;
let conductor: ConductorWebServer | undefined;
let home: string | undefined;

afterEach(async () => {
  await blick?.close();
  await conductor?.stop();
  blick = undefined;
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

describe('browse와 Blick 서버의 보안 헤더', () => {
  it('Blick이 붙이는 보안 헤더를 컨덕터도 같은 값으로 붙이고 컨덕터만 Referrer-Policy를 더한다', async () => {
    home = resolve(`.gestalt-test/browse-headers-${randomUUID()}`);
    const dbPath = join(home, 'events.db');
    const writer = new EventStore(dbPath);
    new SessionManager(writer).create('헤더', 'greenfield', {
      repoRoot: '/work/repo-a',
      worktreePath: '/work/repo-a',
      branch: 'main',
    });
    writer.close();
    blick = await startBlickServer({ dbPath, all: true, port: 0, minFoldMs: 0 });
    const { dir } = seed([{ order: { title: '헤더' } }]);
    conductor = new ConductorWebServer({ stateDir: dir, minFoldMs: 0 });
    await conductor.start(0);

    const b = await replies(`http://127.0.0.1:${blick.port}`);
    const c = await replies(`http://127.0.0.1:${conductor.port}`);
    for (const key of ['notFound', 'same', 'forbidden', 'notAllowed'] as const) {
      const bh = securityHeaders(b[key]!);
      const ch = securityHeaders(c[key]!);
      expect(Object.keys(bh).length, key).toBeGreaterThan(0);
      for (const [name, value] of Object.entries(bh))
        expect(ch[name], `${key} ${name}`).toBe(value);
      expect(
        Object.keys(ch).filter((name) => !(name in bh)),
        key,
      ).toEqual(CONDUCTOR_ONLY);
    }
    expect(b.notFound!.status).toBe(404);
    expect(c.notFound!.status).toBe(404);
    expect(b.same!.status).toBe(204);
    expect(c.same!.status).toBe(204);
    expect(b.forbidden!.status).toBe(403);
    expect(c.forbidden!.status).toBe(403);
    expect(b.notAllowed!.status).toBe(405);
    expect(c.notAllowed!.status).toBe(405);
  });
});
