import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { DiffCache } from '#local-pr/local-pr-web/server.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalPrEngine } from '#local-pr/local-pr/engine.js';
import { PrWebServer } from '#local-pr/local-pr-web/server.js';
import { repoKey as key } from '#local-pr/local-pr/registry.js';

/**
 * 진짜 git 레포 위에서 LocalPrEngine을 굴리고 PrWebServer가 그 데이터를 그대로
 * 보여주는지 확인한다. local-pr/engine.contract.test.ts와 같은 준비 방식이다.
 */

function run(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf-8' }).trim();
}

/**
 * 포트는 OS에 맡긴다.
 *
 * 난수로 고르면 이미 쓰이는 자리를 집었을 때 코드가 아니라 환경 때문에 실패한다.
 * vitest가 파일을 병렬로 돌리고 CI가 매트릭스 넷을 굴리는 레포라 실제로 밟는다.
 * 0을 주면 listen이 빈 자리를 잡아준다. port getter가 그 값을 되짚는지도 함께 걸린다.
 */
const ANY_PORT = 0;

describe('PrWebServer', () => {
  let repoRoot: string;
  let engine: LocalPrEngine;
  let server: PrWebServer;
  let repoKey: string;

  beforeEach(() => {
    repoRoot = mkdtempSync(join(tmpdir(), 'gestalt-pr-web-'));
    run(repoRoot, ['init', '-q']);
    run(repoRoot, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    run(repoRoot, ['config', 'user.email', 't@e.st']);
    run(repoRoot, ['config', 'user.name', 'test']);

    writeFileSync(join(repoRoot, 'a.txt'), 'line1\n');
    run(repoRoot, ['add', '-A']);
    run(repoRoot, ['commit', '-q', '-m', 'init']);

    run(repoRoot, ['checkout', '-q', '-b', 'feat/x']);
    writeFileSync(join(repoRoot, 'a.txt'), 'line1\nline2\n');
    run(repoRoot, ['commit', '-q', '-am', '두 번째 줄']);

    engine = new LocalPrEngine(repoRoot);
    repoKey = key(repoRoot);
    server = new PrWebServer(
      new Map([
        [repoKey, { repo: { key: repoKey, path: repoRoot, name: 'r', addedAt: '' }, engine }],
      ]),
      repoKey,
    );
  });

  afterEach(async () => {
    await server.stop();
    engine.dispose();
    rmSync(repoRoot, { recursive: true, force: true });
  });

  it('GET / 은 PR 목록 HTML을 반환한다', async () => {
    engine.create({ title: '두 번째 줄', author: 'codex:worker-1' });

    await server.start(ANY_PORT);
    const port = server.port!;

    const res = await fetch(`http://127.0.0.1:${port}/r/${repoKey}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');

    const body = await res.text();
    // doctype은 대소문자를 안 가린다. 공용 뼈대가 소문자로 찍는다
    expect(body).toMatch(/<!doctype html>/i);
    expect(body).toContain('두 번째 줄');
  });

  it('GET /api/prs 는 PR 목록 JSON을 반환한다', async () => {
    const pr = engine.create({ title: '두 번째 줄', author: 'codex:worker-1' });

    await server.start(ANY_PORT);
    const port = server.port!;

    const res = await fetch(`http://127.0.0.1:${port}/api/r/${repoKey}/prs`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');

    const body = (await res.json()) as Array<{ id: string }>;
    expect(body).toHaveLength(1);
    expect(body[0]!.id).toBe(pr.id);
  });

  it('GET /prs/:id 는 diff가 담긴 상세 HTML을 반환한다', async () => {
    const pr = engine.create({ title: '두 번째 줄', author: 'codex:worker-1' });

    await server.start(ANY_PORT);
    const port = server.port!;

    const res = await fetch(`http://127.0.0.1:${port}/r/${repoKey}/prs/${pr.id}`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('line2');
  });

  it('GET /api/prs/:id 는 PR 하나를 JSON으로 반환한다', async () => {
    const pr = engine.create({ title: '두 번째 줄', author: 'codex:worker-1' });

    await server.start(ANY_PORT);
    const port = server.port!;

    const res = await fetch(`http://127.0.0.1:${port}/api/r/${repoKey}/prs/${pr.id}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; title: string };
    expect(body.id).toBe(pr.id);
    expect(body.title).toBe('두 번째 줄');
  });

  it('없는 PR id는 404를 반환한다', async () => {
    await server.start(ANY_PORT);
    const port = server.port!;

    const htmlRes = await fetch(`http://127.0.0.1:${port}/r/${repoKey}/prs/nope`);
    expect(htmlRes.status).toBe(404);

    const jsonRes = await fetch(`http://127.0.0.1:${port}/api/r/${repoKey}/prs/nope`);
    expect(jsonRes.status).toBe(404);
  });

  it('알 수 없는 경로는 404를 반환한다', async () => {
    await server.start(ANY_PORT);
    const port = server.port!;

    const res = await fetch(`http://127.0.0.1:${port}/nope`);
    expect(res.status).toBe(404);
  });

  it('port getter는 OS가 잡아준 실제 포트를 반환한다', async () => {
    await server.start(ANY_PORT);

    // 요청값을 되받는 게 아니라 listen이 정한 자리를 읽는다. 0을 그대로 돌려주면
    // `pr serve`가 http://127.0.0.1:0 이라는 죽은 주소를 사용자에게 알려준다
    expect(server.port).toBeGreaterThan(0);
    expect((await fetch(`http://127.0.0.1:${server.port}/r/${repoKey}`)).status).toBe(200);
  });

  it('서버가 떠 있는 동안 새로 단 코멘트가 다음 요청에 바로 보인다', async () => {
    const pr = engine.create({ title: '두 번째 줄', author: 'codex:worker-1' });

    await server.start(ANY_PORT);
    const port = server.port!;

    const before = await (await fetch(`http://127.0.0.1:${port}/r/${repoKey}/prs/${pr.id}`)).text();
    expect(before).not.toContain('나중에 단 코멘트');

    engine.comment(pr.id, { author: 'reviewer', path: 'a.txt', body: '나중에 단 코멘트' });

    const after = await (await fetch(`http://127.0.0.1:${port}/r/${repoKey}/prs/${pr.id}`)).text();
    expect(after).toContain('나중에 단 코멘트');
  });
  it('퍼센트 인코딩이 깨져도 서버가 죽지 않는다', async () => {
    await server.start(ANY_PORT);
    const port = server.port!;

    // decodeURIComponent가 던진 URIError가 요청 리스너를 빠져나가면 프로세스가 죽는다.
    // 임의 웹페이지가 img 태그 한 줄로 보낼 수 있는 요청이다
    expect((await fetch(`http://127.0.0.1:${port}/%`)).status).toBe(400);
    expect((await fetch(`http://127.0.0.1:${port}/r/${repoKey}`)).status).toBe(200);
  });

  it('JSON 응답에 CORS 와일드카드를 안 붙인다', async () => {
    await server.start(ANY_PORT);

    const res = await fetch(`http://127.0.0.1:${server.port}/api/r/${repoKey}/prs`);

    // 와일드카드를 열면 127.0.0.1 바인딩으로 얻은 격리가 풀린다
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('HTML과 JSON, 404 모두 공용 보안 헤더를 붙인다', async () => {
    await server.start(ANY_PORT);
    const base = `http://127.0.0.1:${server.port}`;

    for (const path of [`/r/${repoKey}`, `/api/r/${repoKey}/prs`, '/nope']) {
      const res = await fetch(`${base}${path}`);
      expect(res.headers.get('x-frame-options'), path).toBe('DENY');
      expect(res.headers.get('referrer-policy'), path).toBe('no-referrer');
      expect(res.headers.get('cache-control'), path).toBe('no-store');
      expect(res.headers.get('content-security-policy'), path).toContain("frame-ancestors 'none'");
    }
  });

  it('/api/repos는 레포 경로를 안 내보낸다', async () => {
    await server.start(ANY_PORT);

    // 인증이 없는 서버다. URL에 키만 싣기로 한 선을 응답도 지켜야 한다.
    // 키 집합을 통째로 고정해서 나중에 필드가 늘 때도 걸리게 한다
    const res = await fetch(`http://127.0.0.1:${server.port}/api/repos`);
    const body = (await res.json()) as Record<string, unknown>[];

    expect(body).toHaveLength(1);
    expect(Object.keys(body[0]!).sort()).toEqual(['addedAt', 'key', 'name']);
    expect(JSON.stringify(body)).not.toContain(repoRoot);
  });

  describe('응답 헤더', () => {
    it('HTML에 CSP와 frame-ancestors를 붙인다', async () => {
      await server.start(ANY_PORT);

      const res = await fetch(`http://127.0.0.1:${server.port}/r/${repoKey}`);
      const csp = res.headers.get('content-security-policy');

      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    });

    it('목록과 상세 CSP가 nonce 말고는 고정한 정책 문자열과 같다', async () => {
      const pr = engine.create({ title: 't', author: 'a' });
      await server.start(ANY_PORT);

      // 정책을 넓히거나 buildCsp가 지시문 순서를 바꾸면 깨지도록 리터럴로 고정했다. 기대값을 고쳐 통과시키지 않는다
      const cdn = 'https://cdn.jsdelivr.net';
      const legacy =
        `default-src 'none'; script-src 'nonce-N' ${cdn}; style-src 'unsafe-inline' ${cdn}; ` +
        `font-src ${cdn}; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;
      for (const path of [`/r/${repoKey}`, `/r/${repoKey}/prs/${pr.id}`]) {
        const res = await fetch(`http://127.0.0.1:${server.port}${path}`);
        const csp = res.headers.get('content-security-policy')!;
        const nonce = csp.match(/'nonce-([^']+)'/)?.[1];
        expect(nonce, path).toBeTruthy();
        expect(csp.replaceAll(nonce!, 'N'), path).toBe(legacy);
      }
    });

    it('상세 페이지의 인라인 스크립트 nonce가 헤더와 같다', async () => {
      const pr = engine.create({ title: 't', author: 'a' });
      await server.start(ANY_PORT);

      const res = await fetch(`http://127.0.0.1:${server.port}/r/${repoKey}/prs/${pr.id}`);
      const html = await res.text();
      const header = res.headers.get('content-security-policy')!.match(/'nonce-([^']+)'/)?.[1];

      expect(header).toBeTruthy();
      expect(html).toContain(`<script nonce="${header}">`);
    });

    it('목록 페이지도 인라인 스크립트마다 헤더와 같은 nonce를 단다', async () => {
      engine.create({ title: 't', author: 'a' });
      await server.start(ANY_PORT);

      const res = await fetch(`http://127.0.0.1:${server.port}/r/${repoKey}`);
      const html = await res.text();
      const header = res.headers.get('content-security-policy')!.match(/'nonce-([^']+)'/)?.[1];

      // 테마 부트 스크립트가 nonce 없이 막히면 저장해 둔 테마가 안 걸리고 선택기도 안 돈다
      expect(header).toBeTruthy();
      const inline = html.match(/<script(?![^>]*\ssrc=)[^>]*>/g) ?? [];
      expect(inline.length).toBeGreaterThan(0);
      for (const tag of inline) expect(tag).toBe(`<script nonce="${header}">`);
    });

    it('nonce가 추측할 수 없는 값이다', async () => {
      const pr = engine.create({ title: 't', author: 'a' });
      await server.start(ANY_PORT);

      const res = await fetch(`http://127.0.0.1:${server.port}/r/${repoKey}/prs/${pr.id}`);
      const nonce = res.headers.get('content-security-policy')!.match(/'nonce-([^']+)'/)?.[1];

      // 매번 달라지기만 하면 안 된다. 시계나 카운터로 만들면 값이 달라지면서도
      // 남이 맞힐 수 있어 CSP가 막으려던 인라인 주입이 그대로 통과한다.
      // 16바이트 base64는 24자다
      expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$|^[A-Za-z0-9+/]{23}=$|^[A-Za-z0-9+/]{24}$/);
    });

    it('요청마다 nonce가 달라진다', async () => {
      const pr = engine.create({ title: 't', author: 'a' });
      await server.start(ANY_PORT);

      const url = `http://127.0.0.1:${server.port}/r/${repoKey}/prs/${pr.id}`;
      const first = (await fetch(url)).headers.get('content-security-policy');
      const second = (await fetch(url)).headers.get('content-security-policy');

      expect(first).not.toBe(second);
    });
  });

  /**
   * 지금 보는 레포가 아닌 자리의 배지.
   *
   * 활성 레포는 이미 만든 목록에서 세지만 나머지는 엔진에 따로 묻는다. 그 자리가
   * 무엇을 세는지 렌더러 테스트로는 안 걸린다 — 렌더러는 받은 숫자를 그릴 뿐이다.
   */
  it('다른 레포 배지는 그 레포의 열린 PR 수다', async () => {
    // 머지 둘, 열린 하나. 수가 갈려야 어느 상태를 세는지 단언이 가른다
    const open1 = engine.create({ title: '열린 것', author: 'a' });
    const m1 = engine.create({ title: '머지될 것 1', author: 'a' });
    const m2 = engine.create({ title: '머지될 것 2', author: 'a' });
    run(repoRoot, ['checkout', '-q', 'main']);
    engine.merge(m1.id, 'a');
    engine.merge(m2.id, 'a');
    run(repoRoot, ['checkout', '-q', 'feat/x']);
    expect(open1.status).toBe('open');
    expect(engine.countByStatus()).toMatchObject({ open: 1, merged: 2 });

    const otherKey = 'ffffffff';
    const two = new PrWebServer(
      new Map([
        [otherKey, { repo: { key: otherKey, path: repoRoot, name: 'o', addedAt: '' }, engine }],
        [repoKey, { repo: { key: repoKey, path: repoRoot, name: 'r', addedAt: '' }, engine }],
      ]),
      otherKey,
    );
    await two.start(ANY_PORT);

    try {
      // otherKey를 활성으로 두고 repoKey 배지를 본다. 활성 쪽은 이미 만든 목록에서
      // 세므로 이 자리만 엔진에 따로 묻는 경우다
      const html = await (await fetch(`http://127.0.0.1:${two.port}/r/${otherKey}`)).text();
      const badge = html.match(/r <span class="meta">(\d+)<\/span>/)?.[1];

      // 열린 하나만 센다. 상태를 안 가리면 2, 다른 상태를 세면 1이 아니다
      expect(badge).toBe('1');
    } finally {
      await two.stop();
    }
  });

  it('읽기 전용이라 GET과 HEAD 밖은 405로 답한다', async () => {
    await server.start(ANY_PORT);

    const res = await fetch(`http://127.0.0.1:${server.port}/`, { method: 'POST' });

    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET, HEAD');
  });

  it('Host가 로컬이 아니면 거부한다', async () => {
    await server.start(ANY_PORT);

    // fetch는 Host를 못 바꾸게 막으므로 소켓으로 직접 보낸다.
    // 127.0.0.1 바인딩만으로는 DNS 리바인딩이 남의 이름으로 이 자리에 닿는다
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: server.port,
          path: '/api/prs',
          headers: { Host: 'evil.example.com' },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end();
    });

    expect(status).toBe(403);
  });
  it('/ 는 지금 레포로 보낸다', async () => {
    await server.start(ANY_PORT);

    const res = await fetch(`http://127.0.0.1:${server.port}/`, { redirect: 'manual' });

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`/r/${repoKey}`);
  });

  it('등록 안 된 레포 키는 404다', async () => {
    await server.start(ANY_PORT);

    // URL에 실리는 건 경로가 아니라 키다. 요청이 새 자리를 가리킬 방법이 없어야 한다
    expect((await fetch(`http://127.0.0.1:${server.port}/r/deadbeef`)).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${server.port}/api/r/deadbeef/prs`)).status).toBe(404);
  });

  it('레포 키 형식이 아니면 라우트가 안 걸린다', async () => {
    await server.start(ANY_PORT);

    // 경로를 그대로 넣어보는 시도가 키 자리에 안 맞는다
    for (const bad of ['..%2F..%2Fetc', '/etc/passwd', 'zzzzzzzz!']) {
      const res = await fetch(`http://127.0.0.1:${server.port}/r/${encodeURIComponent(bad)}`);
      expect(res.status).toBe(404);
    }
  });
});

/**
 * 캐시가 예산을 지키는가.
 *
 * 셈이 어긋나도 화면은 정상으로 보인다 — 캐시가 좀 덜 맞거나 좀 더 먹을 뿐이다.
 * 그래서 테스트가 없으면 아무도 안 잡는다. 세 경우를 따로 세운다.
 */
describe('DiffCache 예산', () => {
  it('같은 키를 다시 채우면 그게 가장 새 항목이 된다', () => {
    const cache = new DiffCache(2, 1024);
    cache.set('a', 'A');
    cache.set('b', 'B');

    // a를 다시 채웠으니 이제 b가 가장 오래된 것이다. Map은 덮어써도 자리를 안 옮기므로
    // 지우고 다시 넣지 않으면 방금 채운 a가 먼저 나간다
    cache.set('a', 'A2');
    cache.set('c', 'C');

    expect(cache.get('a')).toBe('A2');
    expect(cache.get('b')).toBeUndefined();
  });

  it('항목 수 상한을 넘기지 않는다', () => {
    const cache = new DiffCache(2, 1024);
    cache.set('a', 'A');
    cache.set('b', 'B');
    cache.set('c', 'C');

    expect([cache.get('a'), cache.get('b'), cache.get('c')].filter(Boolean)).toHaveLength(2);
  });

  it('바이트 상한을 넘기면 오래된 것부터 나간다', () => {
    const cache = new DiffCache(10, 8);
    cache.set('a', 'x'.repeat(6));
    cache.set('b', 'y'.repeat(6));

    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBe('y'.repeat(6));
  });
});

/**
 * CSP가 실제로 나가는가.
 *
 * 헤더는 없어도 화면이 정상으로 보이므로 테스트가 없으면 조용히 사라진다.
 * 인라인 스크립트가 nonce로만 허용되는지도 함께 본다 — nonce가 헤더와 본문에서
 * 어긋나면 diff가 그려지지 않는다.
 */
