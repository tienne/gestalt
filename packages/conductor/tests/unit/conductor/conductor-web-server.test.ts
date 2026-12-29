import { request, type IncomingHttpHeaders } from 'node:http';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Spec } from '#core/core/types.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { ExecuteSessionManager } from '#engine/execute/session.js';
import { ConductorWebServer } from '#conductor/conductor-web/server.js';
import { updateWorkerInfo } from '#conductor/conductor/activity.js';
import type { BodyCache } from '#conductor/conductor/results.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { cleanupStateDirs, order, tempStateDir } from './fixtures.js';
import { cleanupOutsideDirs, outsideDir, put, seed, snapshotTree } from './results-fixtures.js';

const servers: ConductorWebServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.stop()));
  cleanupStateDirs();
  cleanupOutsideDirs();
});

const A = 'ord-aaaaaaaa';
const B = 'ord-bbbbbbbb';

async function boot(
  stateDir: string,
  repoPaths?: Record<string, string>,
  minFoldMs?: number,
): Promise<{ server: ConductorWebServer; base: string }> {
  const server = new ConductorWebServer({
    stateDir,
    repoPaths,
    ...(minFoldMs !== undefined ? { minFoldMs } : {}),
  });
  servers.push(server);
  await server.start(0);
  return { server, base: `http://127.0.0.1:${server.port}` };
}

async function get(base: string, path: string, headers: Record<string, string> = {}) {
  return fetch(`${base}${path}`, { headers });
}

async function getJson<T = any>(base: string, path: string): Promise<T> {
  const res = await get(base, path);
  expect(res.status, path).toBe(200);
  return (await res.json()) as T;
}

/** fetch는 Host를 못 바꾼다. 위조 Host는 http.request로 보낸다 */
function raw(
  port: number,
  path: string,
  headers: Record<string, string>,
  method = 'GET',
): Promise<{ status: number; body: string; headers: IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

function fixture() {
  const base = tempStateDir();
  const abs = realpathSync(base);
  const note = put(
    join(abs, 'reports', 'final.md'),
    '# 최종\n\n**굵게** <script>alert(1)</script>\n',
  );
  const log = put(join(abs, 'reports', 'run.log'), '로그 <b>줄</b>');
  const dirRef = join(abs, 'refs', 'bundle');
  put(join(dirRef, 'one.md'), '하나 needle');
  put(join(dirRef, 'two.txt'), '둘');
  const outside = put(join(outsideDir(), 'tmp.md'), '밖의 비밀');
  put(join(abs, 'reports', 'loose.md'), '떠도는 needle');
  put(join(abs, 'notes', `${A}-extra.md`), '관련 needle');
  const { dir } = seed(
    [
      {
        order: {
          id: A,
          title: '뷰어 만들기',
          repo: 'acme/app',
          status: 'done',
          issueKey: 'ACME-1',
          updatedAt: '2026-11-03T00:00:00.000Z',
        },
        reports: [
          { summary: '요약 needle', refs: [note, log, dirRef, outside, 'https://example.com/x'] },
        ],
      },
      {
        order: {
          id: B,
          title: '다른 일',
          repo: 'acme/web',
          status: 'queued',
          updatedAt: '2026-11-04T00:00:00.000Z',
        },
      },
    ],
    base,
  );
  return { dir, abs, outside };
}

describe('보안 헤더와 요청 거절', () => {
  it('/는 200이고 CSP, nosniff, no-store, no-referrer가 붙고 CORS 헤더는 없다', async () => {
    const { base } = await boot(fixture().dir);
    const res = await get(base, '/');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const csp = res.headers.get('content-security-policy')!;
    const nonce = /script-src 'nonce-([^']+)'/.exec(csp)?.[1];
    expect(nonce).toBeTruthy();
    for (const d of [
      "default-src 'none'",
      "style-src 'unsafe-inline'",
      "img-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ]) {
      expect(csp).toContain(d);
    }
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect([...res.headers.keys()].filter((k) => k.startsWith('access-control-'))).toEqual([]);
    const html = await res.text();
    expect(html).toContain(`nonce="${nonce}"`);
    // 정책을 넓히거나 buildCsp가 지시문 순서를 바꾸면 깨지도록 리터럴로 고정했다. 기대값을 고쳐 통과시키지 않는다
    expect(csp.replaceAll(nonce!, 'N')).toBe(
      "default-src 'none'; script-src 'nonce-N'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
  });

  it('요청마다 nonce가 바뀐다', async () => {
    const { base } = await boot(fixture().dir);
    const n = async () =>
      /nonce-([^']+)'/.exec((await get(base, '/')).headers.get('content-security-policy')!)![1];
    expect(await n()).not.toBe(await n());
  });

  it('JSON API 응답에도 CORS 헤더가 없다', async () => {
    const { base } = await boot(fixture().dir);
    const res = await get(base, '/api/orders', { Origin: 'https://evil.example.com' });
    expect(res.status).toBe(200);
    expect([...res.headers.keys()].filter((k) => k.startsWith('access-control-'))).toEqual([]);
  });

  it('GET이 아니면 HEAD까지 405와 Allow: GET이고 쓰기 엔드포인트가 없다', async () => {
    const { server } = await boot(fixture().dir);
    const port = server.port!;
    for (const path of ['/', '/api/view', `/api/detail/${A}`, `/api/stage/${A}`, '/api/orders']) {
      for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD']) {
        const r = await raw(port, path, { Host: `127.0.0.1:${port}` }, method);
        expect(r.status, `${method} ${path}`).toBe(405);
        expect(r.headers.allow).toBe('GET');
      }
    }
  });

  it('응답마다 no-store와 frame-ancestors를 싣는다. 204, 404, 405, 403, 400도 같다', async () => {
    const { server } = await boot(fixture().dir);
    const port = server.port!;
    const host = { Host: `127.0.0.1:${port}` };
    const view = JSON.parse((await raw(port, '/api/view', host)).body) as { stamp: string };
    const all = [
      await raw(port, '/', host),
      await raw(port, '/api/view', host),
      await raw(port, `/api/view?since=${encodeURIComponent(view.stamp)}`, host),
      await raw(port, `/api/detail/${A}`, host),
      await raw(port, `/api/stage/${A}`, host),
      await raw(port, '/api/orders', host),
      await raw(port, '/nope', host),
      await raw(port, '/api/view', host, 'POST'),
      await raw(port, '/api/view', { Host: 'evil.example.com' }),
      await raw(port, '/api/orders/%E0%A4%A', host),
    ];
    expect(all.map((r) => r.status)).toEqual([200, 200, 204, 200, 200, 200, 404, 405, 403, 400]);
    expect(all[2]!.headers['content-type']).toBeUndefined();
    for (const r of all) {
      expect(r.headers['cache-control'], String(r.status)).toBe('no-store');
      expect(r.headers['content-security-policy'], String(r.status)).toContain(
        "frame-ancestors 'none'",
      );
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['x-frame-options']).toBe('DENY');
      expect(r.headers['cross-origin-resource-policy']).toBe('same-origin');
    }
    // 페이지만 nonce를 단 CSP 전체를 싣고 나머지는 frame-ancestors 하나만 싣는다
    expect(all.slice(1).map((r) => r.headers['content-security-policy'])).toEqual(
      Array(all.length - 1).fill("frame-ancestors 'none'"),
    );
  });

  it('Host가 다르면 403(DNS 리바인딩)이고 localhost와 127.0.0.1은 통과', async () => {
    const { server } = await boot(fixture().dir);
    const port = server.port!;
    for (const host of ['evil.example.com', `evil.example.com:${port}`, '10.0.0.5']) {
      const r = await raw(port, '/api/orders', { Host: host });
      expect(r.status, host).toBe(403);
    }
    expect((await raw(port, '/api/orders', { Host: `localhost:${port}` })).status).toBe(200);
    expect((await raw(port, '/api/orders', { Host: `127.0.0.1:${port}` })).status).toBe(200);
  });

  it('Sec-Fetch-Site는 same-origin과 none, 헤더 없음만 받는다', async () => {
    const { base } = await boot(fixture().dir);
    for (const path of ['/', '/api/view', `/api/detail/${A}`, `/api/stage/${A}`, '/api/orders']) {
      for (const site of ['cross-site', 'same-site']) {
        expect((await get(base, path, { 'Sec-Fetch-Site': site })).status, `${site} ${path}`).toBe(
          403,
        );
      }
    }
    expect((await get(base, '/api/view')).status).toBe(200);
    expect((await get(base, '/api/orders', { 'Sec-Fetch-Site': 'same-origin' })).status).toBe(200);
    expect((await get(base, '/api/orders', { 'Sec-Fetch-Site': 'none' })).status).toBe(200);
  });

  it('같은 127.0.0.1의 다른 포트(same-site)에서 온 이동도 페이지와 API 모두 막는다', async () => {
    const { server } = await boot(fixture().dir);
    const port = server.port!;
    const nav = {
      Host: `127.0.0.1:${port}`,
      'Sec-Fetch-Site': 'same-site',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Dest': 'document',
    };
    for (const path of ['/', '/api/view', `/api/detail/${A}`, `/api/stage/${A}`, '/api/orders']) {
      expect((await raw(port, path, nav)).status, path).toBe(403);
    }
  });

  it('깨진 퍼센트 인코딩은 400', async () => {
    const { server } = await boot(fixture().dir);
    const r = await raw(server.port!, '/api/orders/%E0%A4%A', { Host: `127.0.0.1:${server.port}` });
    expect(r.status).toBe(400);
  });

  it('모르는 경로는 404', async () => {
    const { base } = await boot(fixture().dir);
    for (const p of [
      '/nope',
      '/api',
      '/api/orders/x/y',
      '/api/orders/x/refs/abc',
      '/static/a.js',
    ]) {
      expect((await get(base, p)).status, p).toBe(404);
    }
  });

  it('잘못된 since는 400', async () => {
    const { base } = await boot(fixture().dir);
    expect((await get(base, '/api/orders?since=nope')).status).toBe(400);
    expect((await get(base, '/api/search?q=a&since=nope')).status).toBe(400);
  });
});

describe('시작과 종료', () => {
  it('저장소가 없으면 start가 거절하고 포트를 안 연다', async () => {
    const server = new ConductorWebServer({
      stateDir: join('.gestalt-test', 'conductor-없는경로-web'),
    });
    servers.push(server);
    await expect(server.start(0)).rejects.toThrow('상태 저장소가 없어요');
    expect(server.port).toBeUndefined();
  });

  it('stop은 SIGINT 핸들러를 거두고 두 번 불러도 안전하다', async () => {
    const before = process.listenerCount('SIGINT');
    const { server } = await boot(fixture().dir);
    expect(process.listenerCount('SIGINT')).toBe(before + 1);
    await server.stop();
    expect(process.listenerCount('SIGINT')).toBe(before);
    await server.stop();
    expect(server.port).toBeUndefined();
  });

  it('127.0.0.1에만 붙는다', async () => {
    const { server } = await boot(fixture().dir);
    const addr = (
      server as unknown as { server: { address(): { address: string } } }
    ).server.address();
    expect(addr.address).toBe('127.0.0.1');
  });
});

describe('주문 API', () => {
  it('/api/orders는 목록과 필터 선택지, 주문 없음 개수를 준다', async () => {
    const { base } = await boot(fixture().dir);
    const j = await getJson(base, '/api/orders');
    expect(j.total).toBe(2);
    expect(j.matched).toBe(2);
    expect(j.orders.map((o: { id: string }) => o.id)).toEqual([B, A]);
    expect(j.repos).toEqual(['acme/app', 'acme/web']);
    expect(j.statuses).toEqual(expect.arrayContaining(['done', 'queued']));
    expect(j.unlinkedCount).toBe(1);
  });

  it('repo, status, since, issue, q 필터', async () => {
    const { base } = await boot(fixture().dir);
    const ids = async (qs: string) =>
      (await getJson(base, `/api/orders?${qs}`)).orders.map((o: { id: string }) => o.id);
    expect(await ids('repo=acme/web')).toEqual([B]);
    expect(await ids('status=done')).toEqual([A]);
    expect(await ids('since=2026-11-04')).toEqual([B]);
    expect(await ids('issue=ACME-1')).toEqual([A]);
    expect(await ids('q=뷰어')).toEqual([A]);
    expect(await ids('q=ACME-1')).toEqual([A]);
    expect(await ids('q=ORD-BBB')).toEqual([B]);
    const j = await getJson(base, '/api/orders?q=뷰어');
    expect(j.total).toBe(2);
    expect(j.matched).toBe(1);
  });

  it('/api/orders/:id는 상세를 주고 실제 경로와 워커 handle은 안 내보낸다', async () => {
    const { dir, abs, outside } = fixture();
    const { base } = await boot(dir);
    const res = await get(base, `/api/orders/${A}`);
    const raw = await res.text();
    const j = JSON.parse(raw);
    expect(j.order.id).toBe(A);
    expect(j.reports).toHaveLength(1);
    expect(j.workers[0]).not.toHaveProperty('handle');
    expect(j.refs.map((r: { kind: string }) => r.kind)).toEqual([
      'file',
      'file',
      'dir',
      'outside',
      'url',
    ]);
    expect(j.refs[2].entries.map((e: { name: string }) => e.name)).toEqual(['one.md', 'two.txt']);
    expect(j.related.map((f: { rel: string }) => f.rel)).toEqual([`notes/${A}-extra.md`]);
    // display와 reports[].refs는 워커가 적은 값을 그대로 보여 주는 설계다. 서버가 풀어낸 path 필드만 안 나간다
    expect(JSON.stringify(j.refs)).not.toContain('"path"');
    expect(JSON.stringify(j.related)).not.toContain('"path"');
    expect(JSON.stringify(j.refs[2].entries)).not.toContain(abs);
    expect(j.refs[3].display).toBe(outside);
    expect(j.related[0]).not.toHaveProperty('path');
  });

  it('주문 설명과 보고 요약은 렌더한 HTML을 같이 주고 원시 HTML은 이스케이프', async () => {
    const { dir } = seed([
      {
        order: { id: A, description: '## 할 일\n\n- 하나 <img src=x onerror=alert(1)>' },
        reports: [{ summary: '**끝** [x](javascript:alert(1))' }],
      },
      { order: { id: B } },
    ]);
    const { base } = await boot(dir);
    const j = await getJson(base, `/api/orders/${A}`);
    expect(j.order.description).toContain('## 할 일');
    expect(j.order.descriptionHtml).toContain('<h2>할 일</h2>');
    expect(j.order.descriptionHtml).toContain('&lt;img');
    expect(j.order.descriptionHtml).not.toContain('<img');
    expect(j.reports[0].summaryHtml).toContain('<strong>끝</strong>');
    expect(j.reports[0].summaryHtml).not.toContain('href="javascript');
    const other = await getJson(base, `/api/orders/${B}`);
    expect(other.order).not.toHaveProperty('descriptionHtml');
  });

  it('모르는 주문과 퍼센트 인코딩된 가짜 id는 404', async () => {
    const { base } = await boot(fixture().dir);
    expect((await get(base, '/api/orders/ord-00000000')).status).toBe(404);
    expect((await get(base, '/api/orders/..%2F..%2Fetc%2Fpasswd')).status).toBe(404);
    expect((await get(base, `/api/orders/${A.slice(0, 6)}`)).status).toBe(404);
  });
});

describe('refs 본문', () => {
  it('md는 렌더한 html과 원문, 크기를 준다. 원시 HTML은 이스케이프', async () => {
    const { base } = await boot(fixture().dir);
    const j = await getJson(base, `/api/orders/${A}/refs/1`);
    expect(j.kind).toBe('file');
    expect(j.text).toContain('<script>alert(1)</script>');
    expect(j.html).toContain('<h1>최종</h1>');
    expect(j.html).toContain('<strong>굵게</strong>');
    expect(j.html).not.toContain('<script');
    expect(j.html).toContain('&lt;script&gt;');
    expect(j.truncated).toBe(false);
  });

  it('md가 아닌 파일은 html 없이 원문만 보낸다', async () => {
    const { base } = await boot(fixture().dir);
    const j = await getJson(base, `/api/orders/${A}/refs/2`);
    expect(j.html).toBeUndefined();
    expect(j.text).toBe('로그 <b>줄</b>');
  });

  it('디렉토리 ref는 ?entry=로 항목 본문을 열고 entry 없이는 404', async () => {
    const { base } = await boot(fixture().dir);
    const one = await getJson(base, `/api/orders/${A}/refs/3?entry=0`);
    expect(one.text).toBe('하나 needle');
    expect(one.display).toBe('one.md');
    expect((await get(base, `/api/orders/${A}/refs/3`)).status).toBe(404);
    expect((await get(base, `/api/orders/${A}/refs/3?entry=9`)).status).toBe(404);
  });

  it('디렉토리 ref는 상세에 자르기 전 파일 수(entriesTotal)를 싣는다', async () => {
    const { base } = await boot(fixture().dir);
    const j = await getJson(base, `/api/orders/${A}`);
    const dirRef = j.refs.find((r: { kind: string }) => r.kind === 'dir');
    expect(dirRef.entriesTotal).toBe(2);
    expect(dirRef.entries).toHaveLength(2);
  });

  it('줄이 너무 긴 md는 렌더하지 않고 원문만 보낸다', async () => {
    const { dir, abs } = fixture();
    const { base } = await boot(dir);
    put(join(abs, 'reports', 'final.md'), `# 긴 줄\n${'가'.repeat(10_001)}`);
    const j = await getJson(base, `/api/orders/${A}/refs/1`);
    expect(j.html).toBeUndefined();
    expect(j.renderSkipped).toBe(true);
    expect(j.text.startsWith('# 긴 줄')).toBe(true);
  });

  it('줄은 짧아도 512KB가 넘는 md는 렌더하지 않고 원문만 보낸다', async () => {
    const { dir, abs } = fixture();
    const { base } = await boot(dir);
    put(join(abs, 'reports', 'final.md'), `${'a'.repeat(100)}\n`.repeat(6000));
    const j = await getJson(base, `/api/orders/${A}/refs/1`);
    expect(j.html).toBeUndefined();
    expect(j.renderSkipped).toBe(true);
    expect(j.text.startsWith('a'.repeat(100))).toBe(true);
  });

  it('잘못된 entry는 400', async () => {
    const { base } = await boot(fixture().dir);
    for (const e of ['-1', 'abc', '1.5', '12345', '']) {
      expect((await get(base, `/api/orders/${A}/refs/3?entry=${e}`)).status, e).toBe(400);
    }
  });

  it('outside, url ref와 범위 밖 번호는 404', async () => {
    const { base } = await boot(fixture().dir);
    expect((await get(base, `/api/orders/${A}/refs/4`)).status).toBe(404);
    expect((await get(base, `/api/orders/${A}/refs/5`)).status).toBe(404);
    expect((await get(base, `/api/orders/${A}/refs/0`)).status).toBe(404);
    expect((await get(base, `/api/orders/${A}/refs/99`)).status).toBe(404);
    expect((await get(base, `/api/orders/ord-00000000/refs/1`)).status).toBe(404);
  });

  it('분류 뒤 심링크로 바뀐 파일은 본문을 안 준다', async () => {
    const { dir, abs } = fixture();
    const { base } = await boot(dir);
    const secret = put(join(outsideDir(), 'secret.md'), '비밀');
    rmSync(join(abs, 'reports', 'final.md'));
    symlinkSync(secret, join(abs, 'reports', 'final.md'));
    // events.jsonl은 그대로라 서버는 캐시된 분류(file)를 쓰지만 본문 읽기에서 다시 막아야 한다
    expect((await get(base, `/api/orders/${A}/refs/1`)).status).toBe(404);
  });
});

describe('주문 없음 파일과 파일 키', () => {
  it('/api/unlinked는 주문에 안 붙은 파일만 키와 상대 경로로 주고 path는 없다', async () => {
    const { dir, abs } = fixture();
    const { base } = await boot(dir);
    const res = await get(base, '/api/unlinked');
    const raw = await res.text();
    const j = JSON.parse(raw);
    expect(j.files.map((f: { rel: string }) => f.rel)).toEqual(['reports/loose.md']);
    expect(j.files[0].key).toMatch(/^[0-9a-f]{16}$/);
    expect(j.files[0]).not.toHaveProperty('path');
    expect(raw).not.toContain(abs);
  });

  it('/api/file은 발급된 키로만 본문을 연다', async () => {
    const { base } = await boot(fixture().dir);
    const { files } = await getJson(base, '/api/unlinked');
    const j = await getJson(base, `/api/file?id=${files[0].key}`);
    expect(j.text).toBe('떠도는 needle');
    expect(j.html).toBe('<p>떠도는 needle</p>');
    expect(j).not.toHaveProperty('path');
  });

  it('관련 파일 키도 같은 /api/file로 열린다', async () => {
    const { base } = await boot(fixture().dir);
    const detail = await getJson(base, `/api/orders/${A}`);
    const j = await getJson(base, `/api/file?id=${detail.related[0].key}`);
    expect(j.text).toBe('관련 needle');
  });

  it('위조한 키, 경로, 빈 키, 키 없음은 404', async () => {
    const { dir, abs, outside } = fixture();
    const { base } = await boot(dir);
    for (const id of [
      'ffffffffffffffff',
      '../../etc/passwd',
      '..%2F..%2Fetc%2Fpasswd',
      'reports/loose.md',
      join(abs, 'reports', 'loose.md'),
      outside,
      '/etc/passwd',
      '',
    ]) {
      expect((await get(base, `/api/file?id=${encodeURIComponent(id)}`)).status, id).toBe(404);
    }
    expect((await get(base, '/api/file')).status).toBe(404);
  });
});

describe('검색 API', () => {
  it('searchResults와 같은 결과를 주고 body=0이면 본문을 뺀다', async () => {
    const { base } = await boot(fixture().dir);
    const full = await getJson(base, '/api/search?q=needle');
    expect(full.total).toBeGreaterThanOrEqual(4);
    const sources = new Set(full.hits.map((h: { source: string }) => h.source));
    expect(sources).toEqual(new Set(['summary', 'ref', 'file']));
    const light = await getJson(base, '/api/search?q=needle&body=0');
    expect(new Set(light.hits.map((h: { source: string }) => h.source))).toEqual(
      new Set(['summary']),
    );
  });

  it('필터가 걸리고 빈 검색어는 빈 결과', async () => {
    const { base } = await boot(fixture().dir);
    const web = await getJson(base, '/api/search?q=needle&repo=acme/web');
    expect(web.total).toBe(0);
    const empty = await getJson(base, '/api/search?q=');
    expect(empty).toEqual({ query: '', total: 0, hits: [] });
    const miss = await getJson(base, `/api/search?q=needle&issue=ACME-1`);
    expect(miss.hits.every((h: { orderId: string | null }) => h.orderId === A)).toBe(true);
  });

  it('검색 결과에 실제 경로(absPath)는 싣지 않는다', async () => {
    const { base } = await boot(fixture().dir);
    const j = await getJson(base, '/api/search?q=needle');
    expect(j.hits.some((h: { source: string }) => h.source === 'file')).toBe(true);
    expect(j.hits.every((h: object) => !('absPath' in h))).toBe(true);
  });

  it('심링크 디렉토리 ref의 항목 결과에는 워커가 적은 경로만 싣고 푼 실제 경로는 안 싣는다', async () => {
    const repo = outsideDir();
    const target = join(repo, 'resolved-target-dir');
    put(join(target, 'item.md'), 'linkneedle 본문');
    const alias = join(repo, 'alias');
    symlinkSync(target, alias);
    const { dir } = seed([{ order: { id: A }, reports: [{ refs: [alias] }] }]);
    const { base } = await boot(dir, { 'acme/app': repo });
    const res = await get(base, '/api/search?q=linkneedle');
    const raw = await res.text();
    const j = JSON.parse(raw);
    expect(j.hits).toHaveLength(1);
    expect(j.hits[0]).toMatchObject({ source: 'ref', where: `${alias}/item.md`, entryIndex: 0 });
    expect(raw).not.toContain('resolved-target-dir');
  });

  it('결과는 200건까지만 보내고 total은 전체 건수', async () => {
    const dir = tempStateDir();
    const store = ConductorStore.open(dir);
    store.addOrder(order({ id: A, title: '대량' }));
    // 제목에 맞는 주문 250개를 더 만든다
    for (let i = 0; i < 250; i++) {
      store.addOrder(order({ id: `ord-${i.toString(16).padStart(8, '0')}`, title: `대량 ${i}` }));
    }
    const { base } = await boot(dir);
    const j = await getJson(base, '/api/search?q=대량');
    expect(j.total).toBe(251);
    expect(j.hits).toHaveLength(200);
  });
});

describe('읽기 전용', () => {
  it('API를 여러 번 불러도 저장소 파일의 이름, 크기, mtime이 그대로다', async () => {
    const { dir } = fixture();
    const { base } = await boot(dir);
    const before = snapshotTree(dir);
    await getJson(base, '/api/orders');
    await getJson(base, `/api/orders/${A}`);
    await getJson(base, `/api/orders/${A}/refs/1`);
    await getJson(base, `/api/orders/${A}/refs/3?entry=0`);
    await getJson(base, '/api/search?q=needle');
    await getJson(base, '/api/unlinked');
    await get(base, '/');
    await getJson(base, '/api/view');
    expect((await get(base, `/api/detail/${A}`)).status).toBe(200);
    await getJson(base, `/api/orders/${A}/work`);
    expect(snapshotTree(dir)).toEqual(before);
  });

  it('없는 상태 저장소 안에 db나 디렉토리를 만들지 않는다', async () => {
    const { dir } = fixture();
    const { base } = await boot(dir);
    const before = snapshotTree(dir);
    for (const p of ['/', '/api/view', `/api/detail/${A}`, `/api/orders/${A}/work`, '/nope']) {
      await get(base, p);
    }
    expect(snapshotTree(dir).filter((e) => !before.includes(e))).toEqual([]);
  });
});

interface View {
  stamp: string;
  list: string;
  hashes: Record<string, string>;
}

describe('실시간 갱신', () => {
  it('첫 화면은 목록 조각과 스탬프를 싣고 상세 조각은 싣지 않는다', async () => {
    const { base } = await boot(fixture().dir);
    const page = await (await get(base, '/')).text();
    const view = await getJson<View>(base, '/api/view');
    expect(page).toContain(`<body data-blick-live data-blick-stamp="${view.stamp}">`);
    expect(page).toContain(view.list);
    expect(page).not.toContain('data-detail=');
    expect(page).toContain('<div id="blick-templates" hidden></div>');
  });

  it('스탬프가 같으면 다시 모으지 않고 204를 낸다. 저장소가 바뀌면 한 번만 다시 모은다', async () => {
    const { dir } = fixture();
    const { server, base } = await boot(dir, undefined, 0);
    expect(server.folds).toBe(1);
    const first = await getJson<View>(base, '/api/view');
    await get(base, '/');
    const same = await get(base, `/api/view?since=${encodeURIComponent(first.stamp)}`);
    expect(same.status).toBe(204);
    expect(await same.text()).toBe('');
    expect(server.folds).toBe(1);

    ConductorStore.open(dir).addOrder(order({ id: 'ord-cccccccc', title: '새 주문' }));
    const changed = await get(base, `/api/view?since=${encodeURIComponent(first.stamp)}`);
    expect(changed.status).toBe(200);
    expect(changed.headers.get('content-type')).toContain('application/json');
    const next = (await changed.json()) as View;
    expect(next.stamp).not.toBe(first.stamp);
    expect(next.list).toContain('새 주문');
    expect(next).not.toHaveProperty('details');
    expect(Object.keys(next.hashes).sort()).toEqual([A, B, 'ord-cccccccc']);
    expect(server.folds).toBe(2);

    expect((await get(base, `/api/view?since=${encodeURIComponent(next.stamp)}`)).status).toBe(204);
    expect(server.folds).toBe(2);
  });

  it('모으기 사이 간격 안에서는 직전 결과를 돌려주고 스탬프를 덮지 않는다', async () => {
    const { dir } = fixture();
    const { server, base } = await boot(dir, undefined, 60_000);
    const first = await getJson<View>(base, '/api/view');
    ConductorStore.open(dir).addOrder(order({ id: 'ord-cccccccc' }));
    expect((await get(base, `/api/view?since=${encodeURIComponent(first.stamp)}`)).status).toBe(
      204,
    );
    expect(server.folds).toBe(1);
  });

  it('시계가 뒤로 가면 간격을 믿지 않고 바로 다시 모은다', async () => {
    // http와 타이머는 그대로 두고 Date만 바꾼다
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-11-01T01:00:00.000Z'));
      const { dir } = fixture();
      const { server, base } = await boot(dir, undefined, 60_000);
      const first = await getJson<View>(base, '/api/view');
      vi.setSystemTime(new Date('2026-11-01T00:00:00.000Z'));
      ConductorStore.open(dir).addOrder(order({ id: 'ord-cccccccc' }));
      expect((await get(base, `/api/view?since=${encodeURIComponent(first.stamp)}`)).status).toBe(
        200,
      );
      expect(server.folds).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('바뀐 주문의 상세 해시만 바뀐다', async () => {
    const { dir } = fixture();
    const { base } = await boot(dir, undefined, 0);
    const first = await getJson<View>(base, '/api/view');
    ConductorStore.open(dir).updateOrder(B, { title: '다른 일 고침' });
    const next = await getJson<View>(base, '/api/view');
    expect(next.hashes[A]).toBe(first.hashes[A]);
    expect(next.hashes[B]).not.toBe(first.hashes[B]);
  });

  it('상세는 /api/detail/<id>로 하나씩 text/plain으로 내주고 해시를 template에 싣는다', async () => {
    const { base } = await boot(fixture().dir);
    const view = await getJson<View>(base, '/api/view');
    const res = await get(base, `/api/detail/${A}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/plain');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const body = await res.text();
    expect(body).toMatch(
      new RegExp(`^<template data-detail="${A}" data-hash="${view.hashes[A]}">`),
    );
    expect(body).toContain('<h1>뷰어 만들기</h1>');
    for (const p of [
      '/api/detail/nope',
      '/api/detail/__proto__',
      '/api/detail/',
      '/api/detail/constructor',
    ]) {
      expect((await get(base, p)).status, p).toBe(404);
    }
    expect((await get(base, '/api/detail/%E0%A4%A')).status).toBe(400);
  });

  it('상세 조각에 실린 바깥 글자는 이스케이프한다', async () => {
    const { dir } = seed([
      {
        order: {
          id: A,
          title: '<img src=x onerror=alert(1)>',
          description: '<script>x()</script>',
        },
        worker: { status: 'finished' },
        reports: [{ summary: '<iframe src="//evil.example.com"></iframe>' }],
      },
    ]);
    const { base } = await boot(dir);
    const body = await (await get(base, `/api/detail/${A}`)).text();
    const list = (await getJson<View>(base, '/api/view')).list;
    for (const html of [body, list]) {
      expect(html).not.toMatch(/<(?:img|script|iframe)\b/i);
    }
    expect(body).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('해시가 그대로면 상세를 다시 그리지 않고 앞서 그린 조각을 돌려준다', async () => {
    const { server, base } = await boot(fixture().dir);
    const render = vi.spyOn(
      server as unknown as { renderTemplate: (...args: unknown[]) => string | undefined },
      'renderTemplate',
    );
    const first = await (await get(base, `/api/detail/${A}`)).text();
    const second = await (await get(base, `/api/detail/${A}`)).text();
    expect(second).toBe(first);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('조각을 못 만들면 남기지 않고 전에 남긴 조각도 버린다', async () => {
    const { server, base } = await boot(fixture().dir);
    const render = vi
      .spyOn(
        server as unknown as { renderTemplate: (...args: unknown[]) => string | undefined },
        'renderTemplate',
      )
      .mockReturnValueOnce(undefined);
    expect((await get(base, `/api/detail/${A}`)).status).toBe(404);
    expect((await get(base, `/api/detail/${A}`)).status).toBe(200);
    expect(render).toHaveBeenCalledTimes(2);

    type Cache = {
      getOrMake(id: string, hash: string, make: () => string | undefined): string | undefined;
      has(id: string): boolean;
    };
    const cache = (server as unknown as { details: Cache }).details;
    expect(cache.getOrMake('o', 'h1', () => 'a')).toBe('a');
    expect(cache.getOrMake('o', 'h1', () => 'b')).toBe('a');
    expect(cache.getOrMake('o', 'h2', () => undefined)).toBeUndefined();
    expect(cache.has('o')).toBe(false);
    expect(cache.getOrMake('o', 'h1', () => 'c')).toBe('c');
  });

  it('단계 모델도 해시가 그대로면 다시 만들지 않는다', async () => {
    const { server, base } = await boot(fixture().dir);
    const make = vi.spyOn(
      server as unknown as { stageView: (...args: unknown[]) => unknown },
      'stageView',
    );
    const first = await (await get(base, `/api/stage/${A}`)).text();
    const second = await (await get(base, `/api/stage/${A}`)).text();
    expect(second).toBe(first);
    expect(make).toHaveBeenCalledTimes(1);
  });
});

describe('단계 캔버스', () => {
  async function bootWith(
    dir: string,
    opts: Partial<ConstructorParameters<typeof ConductorWebServer>[0]>,
  ): Promise<string> {
    const server = new ConductorWebServer({ stateDir: dir, minFoldMs: 0, ...opts });
    servers.push(server);
    await server.start(0);
    return `http://127.0.0.1:${server.port}`;
  }

  it('상세 조각 맨 앞에 단계 캔버스를 싣고 못 찾은 출처는 모름으로 그린다', async () => {
    const { dir } = fixture();
    const base = await bootWith(dir, {});
    const body = await (await get(base, `/api/detail/${A}`)).text();
    expect(body).toMatch(
      /<div class="order-result"[^>]*><div id="blick-detail" class="order-stage">/,
    );
    expect(body.match(/data-stage-card=/g)).toHaveLength(4);
    expect(body).toContain('리뷰 라운드 모름');
    // 캔버스에는 도는 표시를 두지 않는다. 한 화면에 하나만 두는 자리는 목록 행이다
    expect(body.slice(body.indexOf('blick-stage-canvas'))).not.toContain('vs-activity');
  });

  it('/api/stage/<id>는 상세 해시와 단계 캔버스 모델을 JSON으로 내주고 모르는 주문은 404다', async () => {
    const { dir } = fixture();
    const base = await bootWith(dir, {});
    const view = await getJson<View>(base, '/api/view');
    const res = await get(base, `/api/stage/${A}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    const body = (await res.json()) as {
      hash: string;
      canvas: { cards: { kind: string }[]; edges: unknown[] };
    };
    expect(body.hash).toBe(view.hashes[A]);
    expect(body.canvas.cards).toHaveLength(4);
    expect(body.canvas.edges).toHaveLength(3);
    for (const path of [
      '/api/stage/nope',
      '/api/stage/__proto__',
      '/api/stage/',
      '/api/stage/constructor',
    ]) {
      expect((await get(base, path)).status, path).toBe(404);
    }
    expect((await get(base, '/api/stage/%E0%A4%A')).status).toBe(400);
  });

  it('받은 단계 캔버스도 다른 주문의 세션이 바뀌어도 해시가 그대로다', async () => {
    const { dir, abs } = fixture();
    const db = join(abs, 'events.db');
    const addSession = () => {
      const store = new EventStore(db);
      new ExecuteSessionManager(store).create({
        version: '1',
        goal: '다른 일',
        constraints: [],
        acceptanceCriteria: ['된다'],
        ontologySchema: { entities: [], relations: [] },
        gestaltAnalysis: [],
        metadata: {
          specId: `sp-${Math.random()}`,
          interviewSessionId: 'iv-x',
          resolutionScore: 0.9,
          generatedAt: new Date().toISOString(),
        },
      } as Spec);
      store.close();
    };
    addSession();
    const base = await bootWith(dir, { eventsDb: db });
    await get(base, `/api/stage/${A}`);
    addSession();
    const first = await getJson<View>(base, '/api/view');
    addSession();
    const second = await getJson<View>(base, '/api/view');
    expect(second.stamp).not.toBe(first.stamp);
    expect(second.hashes[A]).toBe(first.hashes[A]);
    expect(second.hashes[B]).not.toBe(first.hashes[B]);
    // 해시가 그대로면 앞서 만든 JSON을 그대로 돌려준다
    const again = (await getJson<{ hash: string }>(base, `/api/stage/${A}`)).hash;
    expect(again).toBe(second.hashes[A]);
  });

  it('blickBase를 받으면 찾은 실행 세션 칸이 Blick 상세 링크가 되고 없으면 세션 id만 둔다', async () => {
    const { dir, abs } = fixture();
    const wt = join(abs, 'wt-a');
    mkdirSync(wt);
    updateWorkerInfo(
      dir,
      ConductorStore.open(dir)
        .workers()
        .find((w) => w.orderId === A)!.id,
      {
        worktreePath: wt,
      },
    );
    const db = join(tempStateDir(), 'events.db');
    const store = new EventStore(db);
    // git 없이 워커 워크트리에서 시작한 실행 세션을 심는다. 시작 시각은 지금이라 워커보다 늦다
    store.append('execute', 'ex-a', EventType.EXECUTE_SESSION_STARTED, {
      specId: 'sp-a',
      goal: '배너 교체',
      acCount: 1,
      spec: {
        version: '1',
        goal: '배너 교체',
        constraints: [],
        acceptanceCriteria: ['배너가 바뀐다'],
        ontologySchema: { entities: [], relations: [] },
        gestaltAnalysis: [],
        metadata: {
          specId: 'sp-a',
          interviewSessionId: 'text-input',
          resolutionScore: 0.9,
          generatedAt: '2026-11-01T00:00:00.000Z',
        },
      } as Spec,
      worktreePath: wt,
    });
    store.close();
    const plain = await (
      await get(await bootWith(dir, { eventsDb: db }), `/api/detail/${A}`)
    ).text();
    expect(plain).toContain('<code>ex-a</code>');
    expect(plain).not.toContain('#s/ex-a');
    const linked = await (
      await get(
        await bootWith(dir, { eventsDb: db, blickBase: 'http://127.0.0.1:7931/' }),
        `/api/detail/${A}`,
      )
    ).text();
    expect(linked).toContain('<a class="blick-order-link" href="http://127.0.0.1:7931/#s/ex-a">');
  });

  it.each([
    ['철자가 같은', 'acme/app'],
    ['대소문자만 다른', 'Acme/App'],
  ])(
    '리뷰 라운드는 %s repoPaths 키의 레포와 주문 브랜치로 묻고 결과를 ship 카드에 싣는다',
    async (_name, key) => {
      const { dir, abs } = fixture();
      const asked: [string, string][] = [];
      const store = ConductorStore.open(dir);
      store.updateOrder(A, { prRef: 'acme/app#3' });
      store.updateWorker(store.workers().find((w) => w.orderId === A)!.id, { branch: 'feat/view' });
      const base = await bootWith(dir, {
        repoPaths: { [key]: abs },
        reviewRounds: {
          stamp: () => 'r1',
          rounds: (root, branch) => {
            asked.push([root, branch]);
            return [{ round: 1, verdict: 'approve', comments: 0 }];
          },
        },
      });
      const body = await (await get(base, `/api/detail/${A}`)).text();
      expect(asked).toContainEqual([abs, 'feat/view']);
      expect(asked.every(([root, branch]) => root === abs && branch === 'feat/view')).toBe(true);
      expect(body).toContain('리뷰 1라운드');
      expect(body).toContain('acme/app#3');
    },
  );

  it('events.db나 reviews.db가 바뀌면 스탬프와 상세 해시가 바뀐다', async () => {
    const { dir, abs } = fixture();
    const db = join(abs, 'events.db');
    let reviews = 'r1';
    const base = await bootWith(dir, {
      eventsDb: db,
      repoPaths: { 'acme/app': abs },
      reviewRounds: { stamp: () => reviews, rounds: () => null },
    });
    const first = await getJson<View>(base, '/api/view');
    expect(existsSync(db)).toBe(false);
    writeFileSync(db, 'x');
    const second = await getJson<View>(base, '/api/view');
    expect(second.stamp).not.toBe(first.stamp);
    expect(second.hashes[A]).not.toBe(first.hashes[A]);
    reviews = 'r2';
    const third = await getJson<View>(base, '/api/view');
    expect(third.stamp).not.toBe(second.stamp);
    expect((await get(base, `/api/view?since=${encodeURIComponent(third.stamp)}`)).status).toBe(
      204,
    );
  });

  it('받은 상세는 다른 주문의 세션이 바뀌어도 해시가 그대로다', async () => {
    const { dir, abs } = fixture();
    const db = join(abs, 'events.db');
    // 이 테스트 프로세스의 cwd로 기록돼서 어느 주문 워커의 워크트리와도 안 맞는 세션이다
    const addSession = () => {
      const store = new EventStore(db);
      new ExecuteSessionManager(store).create({
        version: '1',
        goal: '다른 일',
        constraints: [],
        acceptanceCriteria: ['된다'],
        ontologySchema: { entities: [], relations: [] },
        gestaltAnalysis: [],
        metadata: {
          specId: `sp-${Math.random()}`,
          interviewSessionId: 'iv-x',
          resolutionScore: 0.9,
          generatedAt: new Date().toISOString(),
        },
      } as Spec);
      store.close();
    };
    addSession();
    const base = await bootWith(dir, { eventsDb: db });
    await get(base, `/api/detail/${A}`);
    addSession();
    const first = await getJson<View>(base, '/api/view');
    addSession();
    const second = await getJson<View>(base, '/api/view');
    expect(second.stamp).not.toBe(first.stamp);
    expect(second.hashes[A]).toBe(first.hashes[A]);
    // 안 받은 상세는 세션을 찾지 않고 events.db 스탬프로 가른다
    expect(second.hashes[B]).not.toBe(first.hashes[B]);
  });

  it('안 받은 상세도 repoPaths 키와 대소문자만 다른 레포면 그 경로의 reviews.db로 해시를 만든다', async () => {
    const { dir, abs } = fixture();
    let reviews = 'r1';
    const base = await bootWith(dir, {
      repoPaths: { 'Acme/App': abs },
      reviewRounds: { stamp: () => reviews, rounds: () => null },
    });
    const first = await getJson<View>(base, '/api/view');
    reviews = 'r2';
    const second = await getJson<View>(base, '/api/view');
    expect(second.hashes[A]).not.toBe(first.hashes[A]);
  });

  it('안 받은 상세는 repoPaths 밖 레포의 워커 워크트리를 찾지 않는다', async () => {
    const { dir } = fixture();
    const base = await bootWith(dir, { reviewRounds: { stamp: () => '-', rounds: () => null } });
    const inner = servers.at(-1) as unknown as {
      places: { value: { byWorker: Map<string, unknown> } } | null;
    };
    await getJson<View>(base, '/api/view');
    expect(inner.places?.value.byWorker.size ?? 0).toBe(0);
    await get(base, `/api/detail/${A}`);
    expect(inner.places?.value.byWorker.size).toBeGreaterThan(0);
  });

  it('repoPaths에 없는 레포도 받은 상세면 워커 워크트리의 reviews.db가 바뀔 때 해시가 바뀐다', async () => {
    const { dir, abs } = fixture();
    const wt = join(abs, 'wt-a');
    mkdirSync(wt);
    const store = ConductorStore.open(dir);
    updateWorkerInfo(dir, store.workers().find((w) => w.orderId === A)!.id, {
      worktreePath: wt,
    });
    const roots = new Set<string>();
    let reviews = 'r1';
    const base = await bootWith(dir, {
      reviewRounds: {
        stamp: (root) => {
          roots.add(root);
          return root === wt ? reviews : '-';
        },
        rounds: () => null,
      },
    });
    await get(base, `/api/detail/${A}`);
    const first = await getJson<View>(base, '/api/view');
    expect(roots).toContain(wt);
    reviews = 'r2';
    const res = await get(base, `/api/view?since=${encodeURIComponent(first.stamp)}`);
    expect(res.status).toBe(200);
    const second = (await res.json()) as View;
    expect(second.hashes[A]).not.toBe(first.hashes[A]);
    expect(second.hashes[B]).toBe(first.hashes[B]);
  });
});

describe('요청 처리 실패', () => {
  it('핸들러가 던지면 500을 내고 로그를 남기며 같은 서버가 계속 응답한다', async () => {
    const { dir } = fixture();
    const { base } = await boot(dir);
    const events = join(dir, 'events.jsonl');
    const saved = readFileSync(events);
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      rmSync(events);
      const res = await get(base, '/api/orders');
      expect(res.status).toBe(500);
      expect(await res.text()).toBe('Internal Server Error');
      expect(write).toHaveBeenCalledWith(expect.stringContaining('[conductor-web] request failed'));
    } finally {
      write.mockRestore();
    }
    writeFileSync(events, saved);
    expect((await getJson(base, '/api/orders')).total).toBe(2);
  });
});

describe('갱신 반영', () => {
  it('events.jsonl이 바뀌면 다음 요청에서 새 주문이 보인다', async () => {
    const { dir } = fixture();
    const { base } = await boot(dir);
    expect((await getJson(base, '/api/orders')).total).toBe(2);
    ConductorStore.open(dir).addOrder(order({ id: 'ord-cccccccc', title: '새 주문' }));
    const j = await getJson(base, '/api/orders');
    expect(j.total).toBe(3);
    expect((await get(base, '/api/orders/ord-cccccccc')).status).toBe(200);
  });

  it('events.jsonl이 안 바뀌면 파일만 추가돼도 목록을 다시 모으지 않는다(설계대로)', async () => {
    const { dir, abs } = fixture();
    const { base } = await boot(dir);
    expect((await getJson(base, '/api/unlinked')).files).toHaveLength(1);
    put(join(abs, 'reports', 'later.md'), '나중에 생김');
    expect((await getJson(base, '/api/unlinked')).files).toHaveLength(1);
    ConductorStore.open(dir).addOrder(order({ id: 'ord-dddddddd' }));
    expect((await getJson(base, '/api/unlinked')).files).toHaveLength(2);
  });

  it('events.jsonl이 바뀌어 다시 로드해도 본문 캐시는 서버 것을 이어 쓴다', async () => {
    const { dir } = fixture();
    const { server, base } = await boot(dir);
    const inner = server as unknown as { bodies: BodyCache; results(): { bodies: BodyCache } };
    await getJson(base, `/api/orders/${A}/refs/1`);
    expect(inner.bodies.size).toBe(1);
    ConductorStore.open(dir).addOrder(order({ id: 'ord-cccccccc', title: '새 주문' }));
    expect((await getJson(base, '/api/orders')).total).toBe(3);
    await getJson(base, `/api/orders/${A}/refs/1`);
    expect(inner.results().bodies).toBe(inner.bodies);
    expect(inner.bodies.size).toBe(1);
  });

  it('검색은 본문 캐시를 채우지 않는다', async () => {
    const { server, base } = await boot(fixture().dir);
    const inner = server as unknown as { bodies: BodyCache };
    expect((await getJson(base, '/api/search?q=needle')).total).toBeGreaterThan(0);
    expect(inner.bodies.size).toBe(0);
  });

  it('refs 본문은 events.jsonl이 그대로여도 파일이 바뀌면 새로 읽고 렌더도 새로 한다', async () => {
    const { dir, abs } = fixture();
    const { base } = await boot(dir);
    expect((await getJson(base, `/api/orders/${A}/refs/1`)).text).toContain('# 최종');
    put(join(abs, 'reports', 'final.md'), '# 바뀜');
    const j = await getJson(base, `/api/orders/${A}/refs/1`);
    expect(j.text).toBe('# 바뀜');
    expect(j.html).toBe('<h1>바뀜</h1>');
  });

  it('지운 주문은 목록, 상세, 검색에서 사라진다', async () => {
    const { dir } = seed([
      {
        order: { id: A, title: '지울 주문 needle', status: 'done' },
        worker: { status: 'finished' },
        reports: [{ summary: 'needle' }],
      },
      { order: { id: B, title: '남는 주문' } },
    ]);
    const { base } = await boot(dir);
    expect((await getJson(base, '/api/orders')).total).toBe(2);
    ConductorStore.open(dir).removeOrder(A);
    const j = await getJson(base, '/api/orders');
    expect(j.orders.map((o: { id: string }) => o.id)).toEqual([B]);
    expect((await get(base, `/api/orders/${A}`)).status).toBe(404);
    expect((await getJson(base, '/api/search?q=needle')).total).toBe(0);
  });
});

describe('ord-/wrk- 최상위 디렉토리', () => {
  it('ord-는 그 주문 관련 파일로, wrk-는 주문 없음으로 웹에 보인다', async () => {
    const base = tempStateDir();
    const abs = realpathSync(base);
    put(join(abs, `${A}-x`, 'a.md'), '주문 디렉토리');
    put(join(abs, 'wrk-abc12345', 'b.md'), '워커 디렉토리');
    put(join(abs, 'other', 'c.md'), '수집 안 됨');
    seed([{ order: { id: A } }], base);
    const { base: url } = await boot(base);
    const detail = await getJson(url, `/api/orders/${A}`);
    expect(detail.related.map((f: { rel: string }) => f.rel)).toEqual([`${A}-x/a.md`]);
    const un = await getJson(url, '/api/unlinked');
    expect(un.files.map((f: { rel: string }) => f.rel)).toEqual(['wrk-abc12345/b.md']);
  });
});

describe('repoPaths 허용 루트', () => {
  it('repoPaths 밑 파일 ref는 본문을 주고 없는 repoPaths는 무시', async () => {
    const repo = outsideDir();
    const doc = put(join(repo, 'docs', 'plan.md'), '# 계획');
    const { dir } = seed([{ order: { id: A }, reports: [{ refs: [doc] }] }]);
    const closed = await boot(dir);
    expect((await get(closed.base, `/api/orders/${A}/refs/1`)).status).toBe(404);
    const open = await boot(dir, { 'acme/app': repo, 'acme/gone': join(repo, 'nope') });
    expect((await getJson(open.base, `/api/orders/${A}/refs/1`)).text).toBe('# 계획');
  });
});
