import {
  chmodSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DIGEST_CSP,
  DigestServer,
  isAllowableHost,
  REQUEST_PATH,
  TOKEN_META_NAME,
  type DigestServerOptions,
} from '#viewer/digest/server.js';
import type { SendResult } from '#viewer/digest/session-request.js';
import { DIARY_FONT_LINK } from '#viewer/digest/theme-diary.js';
import { THEME_BOOT_JS_SHA256 } from '#design-system/theme/theme-color.js';
import { VIEWER_JS, VIEWER_JS_SHA256 } from '#viewer/digest/viewer-js.js';
import { SLIDE_VIEWER_JS_SHA256 } from '#viewer/digest/render-slides.js';
import { viewerLogic } from '#viewer/digest/viewer-logic.js';
import { lensTranscript } from '../lens/fixture.js';
import { sampleTranscript } from './fixture.js';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function started() {
  const base = resolve('.gestalt-test', `digest-server-${randomUUID()}`);
  const root = join(base, '.gestalt', 'digest');
  mkdirSync(join(root, 's1', 'frames'), { recursive: true });
  mkdirSync(join(root, 's1', 'cache'), { recursive: true });
  writeFileSync(join(root, 's1', 'digest.html'), '<!doctype html><p>hi</p>');
  writeFileSync(join(root, 's1', 'frames', 't00000000.jpg'), 'jpg');
  writeFileSync(join(root, 's1', 'digest.json'), '{}');
  writeFileSync(join(root, 's1', 'cache', 'video.md'), 'cached');
  writeFileSync(join(root, 's1', 'locked.md'), 'locked');
  writeFileSync(join(base, 'secret.md'), 'secret');
  symlinkSync(join(base, 'secret.md'), join(root, 's1', 'link.md'));
  const server = new DigestServer(root);
  await server.start(0);
  cleanups.push(() => rmSync(base, { recursive: true, force: true }));
  cleanups.push(() => chmodSync(join(root, 's1', 'locked.md'), 0o644));
  cleanups.push(() => server.stop());
  return server;
}

function get(
  port: number,
  path: string,
  opts: { host?: string; method?: string } = {},
): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
  return new Promise((done, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: opts.method ?? 'GET',
        headers: { host: opts.host ?? `127.0.0.1:${port}` },
      },
      (res) => {
        let body = '';
        res.on('data', (c: Buffer) => (body += c.toString()));
        res.on('end', () => done({ status: res.statusCode!, headers: res.headers, body }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('DigestServer', () => {
  it('미완성 폴더가 있어도 빈 보관함을 열 수 있다', async () => {
    const server = await started();
    const r = await get(server.port!, '/');
    expect(r.status).toBe(200);
    expect(r.body).toContain('아직 열 수 있는 요약이 없어요.');
    expect((await get(server.port!, '/', { host: 'outside.test' })).status).toBe(403);
  });

  it('완성된 영상과 렌즈를 최신순으로 보여 주고 제목과 유형을 함께 검색한다', async () => {
    const server = await started();
    const root = server['root'];
    for (const [slug, transcript, title, day] of [
      ['video', sampleTranscript(), 'Common <Talk>', 1],
      ['paper', lensTranscript(), 'Common Paper', 2],
    ] as const) {
      mkdirSync(join(root, slug));
      writeFileSync(
        join(root, slug, 'transcript.json'),
        JSON.stringify({
          ...transcript,
          slug,
          meta: { ...transcript.meta, title },
        }),
      );
      const page = join(root, slug, 'digest.html');
      writeFileSync(page, title);
      utimesSync(page, new Date(Date.UTC(2025, 0, day)), new Date(Date.UTC(2025, 0, day)));
      expect((await get(server.port!, `/${slug}/`)).body).toBe(title);
    }
    const all = await get(server.port!, '/');
    expect(all.body).toContain('Common &lt;Talk&gt;');
    expect(all.body.indexOf('href="/paper/"')).toBeLessThan(all.body.indexOf('href="/video/"'));
    expect(all.body).toContain('<span class="kind" data-kind="pdf">');
    expect(all.headers['content-security-policy']).toContain(`'sha256-${THEME_BOOT_JS_SHA256}'`);
    expect(all.headers['content-security-policy']).toContain("default-src 'none'");
    const pdf = await get(server.port!, '/?q=cOmMoN&kind=pdf');
    expect(pdf.body).toContain('href="/paper/"');
    expect(pdf.body).not.toContain('href="/video/"');
    expect((await get(server.port!, '/?q=talk&kind=pdf')).body).toContain('검색 결과가 없어요.');
    const head = await get(server.port!, '/', { method: 'HEAD' });
    expect(head.headers['content-length']).toBe(all.headers['content-length']);
    expect(head.body).toBe('');
  });

  it('127.0.0.1에만 바인딩한다', async () => {
    const server = await started();
    // @ts-expect-error 바인딩 주소를 보려고 내부 서버를 연다
    expect(server.server.address().address).toBe('127.0.0.1');
  });

  it('슬러그 폴더의 digest.html을 CSP와 referrer 정책과 함께 내준다', async () => {
    const server = await started();
    const r = await get(server.port!, '/s1/');
    expect(r.status).toBe(200);
    expect(r.body).toContain('<p>hi</p>');
    expect(r.headers['content-security-policy']).toBe(DIGEST_CSP);
    expect(r.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(DIGEST_CSP).toContain('frame-src https://www.youtube.com');
    const scriptSrc = DIGEST_CSP.split('; ').find((d) => d.startsWith('script-src'))!;
    expect(scriptSrc).toContain(`'sha256-${VIEWER_JS_SHA256}'`);
    expect(scriptSrc).toContain(`'sha256-${THEME_BOOT_JS_SHA256}'`);
    const directive = (name: string) =>
      DIGEST_CSP.split('; ').find((d) => d.startsWith(`${name} `))!;
    expect(directive('style-src')).toBe(
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    );
    expect(directive('font-src')).toBe("font-src 'self' https://fonts.gstatic.com");
    // 글꼴 링크가 받는 스타일시트와 글꼴 파일 출처가 CSP에 들어 있어야 글꼴이 막히지 않는다
    const stylesheet = /rel="stylesheet" href="(https:\/\/[^/"]+)/.exec(DIARY_FONT_LINK)![1]!;
    const fontOrigin = /href="(https:\/\/[^/"]+)" crossorigin/.exec(DIARY_FONT_LINK)![1]!;
    expect(directive('style-src')).toContain(stylesheet);
    expect(directive('font-src')).toContain(fontOrigin);
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(DIGEST_CSP).toContain("frame-ancestors 'none'");
    expect(DIGEST_CSP).toContain("object-src 'none'");
    // 정책을 넓히거나 buildCsp가 지시문 순서를 바꾸거나 DIGEST_CSP의 해시 순서가 바뀌면 깨지도록 리터럴로 고정했다. 기대값을 고쳐 통과시키지 않는다
    expect(DIGEST_CSP).toBe(
      [
        "default-src 'self'",
        `script-src 'self' 'sha256-${THEME_BOOT_JS_SHA256}' 'sha256-${VIEWER_JS_SHA256}' 'sha256-${SLIDE_VIEWER_JS_SHA256}' https://www.youtube.com https://s.ytimg.com`,
        'frame-src https://www.youtube.com https://www.youtube-nocookie.com',
        "img-src 'self' data: https://i.ytimg.com",
        "media-src 'self'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com",
        "connect-src 'self'",
        "base-uri 'none'",
        "form-action 'none'",
        "object-src 'none'",
        "frame-ancestors 'none'",
      ].join('; '),
    );
    const img = await get(server.port!, '/s1/frames/t00000000.jpg');
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/jpeg');
  });

  it('Host가 로컬이 아니면 403', async () => {
    const server = await started();
    expect((await get(server.port!, '/s1/', { host: 'evil.example' })).status).toBe(403);
    expect((await get(server.port!, '/s1/', { host: 'localhost' })).status).toBe(200);
  });

  it('루트 밖 경로와 심링크, 받아 둔 영상, JSON은 내주지 않는다', async () => {
    const server = await started();
    const port = server.port!;
    expect((await get(port, '/s1/..%2f..%2f..%2fsecret.md')).status).toBe(404);
    expect((await get(port, '/../../secret.md')).status).toBe(404);
    expect((await get(port, '/s1/link.md')).status).toBe(404);
    expect((await get(port, '/s1/cache/video.md')).status).toBe(404);
    expect((await get(port, '/s1/digest.json')).status).toBe(404);
    expect((await get(port, '/s1/%E0%A4%A')).status).toBe(400);
  });

  it('파일을 열다 실패해도 그 요청만 끊고 서버는 계속 돈다', async () => {
    const server = await started();
    const port = server.port!;
    chmodSync(join(server['root'], 's1', 'locked.md'), 0o000);
    // root로 돌면 권한과 무관하게 읽히니 응답 내용 대신 서버가 살아 있는지만 본다
    await new Promise<void>((done) => {
      const req = request(
        { host: '127.0.0.1', port, path: '/s1/locked.md', headers: { host: `127.0.0.1:${port}` } },
        (res) => {
          res.on('error', () => done());
          res.on('close', () => done());
          res.resume();
        },
      );
      req.on('error', () => done());
      req.end();
    });
    expect((await get(port, '/s1/')).status).toBe(200);
  });

  it('GET과 HEAD 말고는 405', async () => {
    const server = await started();
    const r = await get(server.port!, '/s1/', { method: 'POST' });
    expect(r.status).toBe(405);
    expect(r.headers.allow).toBe('GET, HEAD');
  });
});

describe('DigestServer 세션 요청', () => {
  const PAGE = '<!doctype html><html><head><title>t</title></head><body><p>hi</p></body></html>';

  async function serve(opts: DigestServerOptions = {}) {
    const base = resolve('.gestalt-test', `digest-request-${randomUUID()}`);
    const root = join(base, '.gestalt', 'digest');
    mkdirSync(join(root, 's1'), { recursive: true });
    mkdirSync(join(root, 'paper'), { recursive: true });
    writeFileSync(join(root, 's1', 'digest.html'), PAGE);
    writeFileSync(
      join(root, 's1', 'transcript.json'),
      JSON.stringify(sampleTranscript({ slug: 's1' })),
    );
    writeFileSync(
      join(root, 'paper', 'transcript.json'),
      JSON.stringify({ ...lensTranscript('web'), slug: 'paper' }),
    );
    const sent: string[] = [];
    const server = new DigestServer(root, {
      templates: [{ id: 'quiz' }, { id: 'comments', kinds: ['video'] }],
      sendToSession: (text) => {
        sent.push(text);
        return Promise.resolve({ ok: true });
      },
      ...opts,
    });
    await server.start(0);
    cleanups.push(() => rmSync(base, { recursive: true, force: true }));
    cleanups.push(() => server.stop());
    const page = await get(server.port!, '/s1/');
    const token = new RegExp(`<meta name="${TOKEN_META_NAME}" content="([^"]+)">`).exec(
      page.body,
    )![1]!;
    return { server, port: server.port!, root, token, sent };
  }

  function post(
    port: number,
    body: string,
    headers: Record<string, string | undefined>,
  ): Promise<{ status: number; json: { ok: boolean; code: string } }> {
    return new Promise((done, reject) => {
      const h: Record<string, string> = { host: `127.0.0.1:${port}` };
      for (const [k, v] of Object.entries(headers)) if (v !== undefined) h[k] = v;
      const req = request(
        { host: '127.0.0.1', port, path: REQUEST_PATH, method: 'POST', headers: h },
        (res) => {
          let text = '';
          res.on('data', (c: Buffer) => (text += c.toString()));
          res.on('end', () =>
            done({
              status: res.statusCode!,
              json: JSON.parse(text) as { ok: boolean; code: string },
            }),
          );
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  }

  const ok = (port: number, token: string) => ({
    origin: `http://127.0.0.1:${port}`,
    'x-gestalt-token': token,
    'content-type': 'application/json',
  });
  const easy = JSON.stringify(viewerLogic.reportRequest('s1', 'easy', 'ko'));
  const normal = JSON.stringify(viewerLogic.reportRequest('s1', 'normal', 'ko'));

  it('토큰은 내줄 때만 head에 끼우고 디스크에는 쓰지 않는다. HEAD도 같은 길이를 알린다', async () => {
    const { port, root, token } = await serve();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(readFileSync(join(root, 's1', 'digest.html'), 'utf8')).toBe(PAGE);
    const page = await get(port, '/s1/');
    expect(page.body.indexOf(TOKEN_META_NAME)).toBeLessThan(page.body.indexOf('</head>'));
    const head = await get(port, '/s1/', { method: 'HEAD' });
    expect(head.body).toBe('');
    expect(head.headers['content-length']).toBe(String(Buffer.byteLength(page.body)));
    expect(page.headers['content-length']).toBe(String(Buffer.byteLength(page.body)));
    // 뷰어 스크립트가 같은 이름과 경로를 쓴다
    expect(VIEWER_JS).toContain(`meta[name="${TOKEN_META_NAME}"]`);
    expect(VIEWER_JS).toContain(`'${REQUEST_PATH}'`);
  });

  it('head가 없는 HTML도 HEAD가 GET과 같은 길이를 알린다. 파일이 그대로면 HEAD는 다시 읽지 않아도 같은 값이다', async () => {
    const { port, root } = await serve();
    writeFileSync(join(root, 's1', 'bare.html'), '<!doctype html><p>no head</p>');
    const page = await get(port, '/s1/bare.html');
    expect(page.body).not.toContain(TOKEN_META_NAME);
    for (let i = 0; i < 2; i++) {
      const head = await get(port, '/s1/bare.html', { method: 'HEAD' });
      expect(head.headers['content-length']).toBe(String(Buffer.byteLength(page.body)));
    }
    const full = await get(port, '/s1/');
    for (let i = 0; i < 2; i++) {
      const head = await get(port, '/s1/', { method: 'HEAD' });
      expect(head.headers['content-length']).toBe(String(Buffer.byteLength(full.body)));
    }
  });

  it('HTML ETag는 디스크 파일이 다시 쓰이면 바뀐다. 요청을 넣은 뷰어가 이 값으로 새로고침할 때를 안다', async () => {
    const { port, root } = await serve();
    const before = (await get(port, '/s1/', { method: 'HEAD' })).headers.etag;
    expect(before).toMatch(/^"\d+-\d+"$/);
    expect((await get(port, '/s1/', { method: 'HEAD' })).headers.etag).toBe(before);
    writeFileSync(join(root, 's1', 'digest.html'), PAGE.replace('hi', 'hi again'));
    expect((await get(port, '/s1/', { method: 'HEAD' })).headers.etag).not.toBe(before);
    expect(VIEWER_JS).toContain("res.headers.get('ETag')");
  });

  it('통과한 요청은 서버가 조립한 틀로 세션에 넣고 고정 코드로 답한다', async () => {
    const { port, token, sent } = await serve();
    const r = await post(port, easy, ok(port, token));
    expect(r).toEqual({ status: 200, json: { ok: true, code: 'sent' } });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.split('\n')[1]).toBe(
      '/gestalt:video-digest slug=s1 difficulty=easy reportLang=ko',
    );
  });

  it('localhost 출처도 같은 포트면 받는다', async () => {
    const { port, token } = await serve();
    const r = await post(port, easy, {
      ...ok(port, token),
      host: `localhost:${port}`,
      origin: `http://localhost:${port}`,
    });
    expect(r.status).toBe(200);
  });

  it('넘겨받은 이름은 Host와 https 출처로 받고 그 밖의 이름은 여전히 막는다', async () => {
    const ts = 'home-macbook.tailnet.ts.net';
    const { port, token, sent } = await serve({ allowHosts: [ts] });
    const page = await get(port, '/s1/', { host: ts });
    expect(page.status).toBe(200);
    expect(
      await post(port, easy, { ...ok(port, token), host: ts, origin: `https://${ts}` }),
    ).toEqual({ status: 200, json: { ok: true, code: 'sent' } });
    expect(
      (await post(port, normal, { ...ok(port, token), host: ts, origin: `http://${ts}:${port}` }))
        .status,
    ).toBe(200);
    for (const origin of [`http://${ts}`, `https://${ts}:8443`, `https://evil.${ts}`]) {
      expect((await post(port, easy, { ...ok(port, token), host: ts, origin })).status).toBe(403);
    }
    expect((await get(port, '/s1/', { host: `evil.${ts}` })).status).toBe(403);
    expect(sent).toHaveLength(2);
  });

  it('호스트 이름 꼴이 아닌 값은 서버를 만들 때 거절한다', () => {
    for (const bad of ['*.ts.net', 'a.ts.net:443', 'http://a.ts.net', 'a/b', '']) {
      expect(isAllowableHost(bad)).toBe(false);
      expect(() => new DigestServer('.', { allowHosts: [bad] })).toThrow();
    }
    expect(isAllowableHost('home-macbook.tailb87648.ts.net')).toBe(true);
  });

  it('렌즈 자료는 transcript에서 종류를 읽어 lens 명령을 넣는다', async () => {
    const { port, token, sent } = await serve();
    const body = JSON.stringify(viewerLogic.templateRequest('paper', 'quiz', 'ko'));
    expect((await post(port, body, ok(port, token))).status).toBe(200);
    expect(sent[0]!.split('\n')[1]).toBe('/gestalt:lens slug=paper templates=quiz reportLang=ko');
  });

  it('Origin이 없거나 다르면, 토큰이 없거나 틀리면 403이고 세션에 넣지 않는다', async () => {
    const { port, token, sent } = await serve();
    const cases: Array<Record<string, string | undefined>> = [
      { ...ok(port, token), origin: undefined },
      { ...ok(port, token), origin: 'https://evil.example' },
      { ...ok(port, token), origin: `http://127.0.0.1:${port + 1}` },
      { ...ok(port, token), origin: 'null' },
      { ...ok(port, token), 'x-gestalt-token': undefined },
      { ...ok(port, token), 'x-gestalt-token': token.slice(1) },
      {
        ...ok(port, token),
        'x-gestalt-token': `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`,
      },
    ];
    for (const headers of cases) {
      expect(await post(port, easy, headers)).toEqual({
        status: 403,
        json: { ok: false, code: 'forbidden' },
      });
    }
    expect(sent).toEqual([]);
  });

  it('Host가 로컬이 아니면 Origin과 토큰이 맞아도 403이다', async () => {
    const { port, token, sent } = await serve();
    const r = await new Promise<number>((done) => {
      const req = request(
        {
          host: '127.0.0.1',
          port,
          path: REQUEST_PATH,
          method: 'POST',
          headers: { ...ok(port, token), host: 'evil.example' },
        },
        (res) => {
          res.resume();
          done(res.statusCode!);
        },
      );
      req.end(easy);
    });
    expect(r).toBe(403);
    expect(sent).toEqual([]);
  });

  it('JSON이 아니거나 2KB를 넘거나 꼴이 틀리면 거절한다', async () => {
    const { port, token, sent } = await serve();
    const h = ok(port, token);
    expect((await post(port, easy, { ...h, 'content-type': 'text/plain' })).status).toBe(415);
    expect((await post(port, 'x'.repeat(3000), h)).json.code).toBe('too_large');
    expect((await post(port, '{not json', h)).json.code).toBe('bad_request');
    const bad = [
      { action: 'report', slug: 's1', difficulty: 'easy', prompt: 'rm -rf' },
      { action: 'report', slug: '../s1', difficulty: 'easy' },
      { action: 'report', slug: 's1', difficulty: 'easy', lang: 'ko\n/x' },
      { action: 'report', slug: 's1', difficulty: 'easy', range: [10, 5] },
    ];
    for (const body of bad) {
      expect((await post(port, JSON.stringify(body), h)).json.code).toBe('bad_request');
    }
    expect(sent).toEqual([]);
  });

  it('없는 slug, 목록에 없거나 종류가 안 맞는 템플릿은 404다', async () => {
    const { port, token, sent } = await serve();
    const h = ok(port, token);
    const missing = JSON.stringify(viewerLogic.reportRequest('nope', 'easy'));
    expect((await post(port, missing, h)).json.code).toBe('unknown_slug');
    const unknown = JSON.stringify(viewerLogic.templateRequest('s1', 'mindmap'));
    expect((await post(port, unknown, h)).json.code).toBe('unknown_template');
    const videoOnly = JSON.stringify(viewerLogic.templateRequest('paper', 'comments'));
    expect((await post(port, videoOnly, h)).json.code).toBe('unknown_template');
    expect(sent).toEqual([]);
    const fits = JSON.stringify(viewerLogic.templateRequest('s1', 'comments'));
    expect((await post(port, fits, h)).status).toBe(200);
  });

  it('세션을 못 찾거나 쓰다 실패하면 이유 없이 코드만 돌려준다', async () => {
    let result: SendResult = {
      ok: false,
      code: 'no_session',
      reason: '/Users/x/.claude 세션 없음',
    };
    const { port, token } = await serve({ sendToSession: () => Promise.resolve(result) });
    const r = await post(port, easy, ok(port, token));
    expect(r).toEqual({ status: 503, json: { ok: false, code: 'no_session' } });
    result = { ok: false, code: 'send_failed', reason: 'x' };
    expect((await post(port, easy, ok(port, token))).json).toEqual({
      ok: false,
      code: 'send_failed',
    });
  });

  it('세션에 넣을 요청만 1분에 6건까지 받는다. 토큰이 틀리거나 본문이 잘못된 요청은 세지 않는다', async () => {
    let now = 1_000_000;
    const { port, token } = await serve({ now: () => now });
    for (let i = 0; i < 3; i++) {
      expect((await post(port, easy, { ...ok(port, token), 'x-gestalt-token': 'x' })).status).toBe(
        403,
      );
      expect((await post(port, '{not json', ok(port, token))).json.code).toBe('bad_request');
    }
    const bodies = ['ko', 'en', 'ja', 'fr', 'de', 'es', 'it'].map((l) =>
      JSON.stringify(viewerLogic.reportRequest('s1', 'easy', l)),
    );
    for (const b of bodies.slice(0, 6)) {
      expect((await post(port, b, ok(port, token))).status).toBe(200);
    }
    expect((await post(port, bodies[6]!, ok(port, token))).json.code).toBe('rate_limited');
    now += 60_000;
    expect((await post(port, bodies[6]!, ok(port, token))).status).toBe(200);
  });

  it('같은 요청이 2분 안에 다시 오면 페이지가 그대로일 때 세션에 다시 넣지 않는다', async () => {
    let now = 1_000_000;
    const { port, root, token, sent } = await serve({ now: () => now });
    expect((await post(port, easy, ok(port, token))).json.code).toBe('sent');
    expect((await post(port, easy, ok(port, token))).json.code).toBe('sent');
    expect(sent).toHaveLength(1);
    // 세션이 다시 렌더해 페이지가 바뀌면 같은 요청도 새로 넣는다
    const later = new Date(Date.now() + 10_000);
    utimesSync(join(root, 's1', 'digest.html'), later, later);
    expect((await post(port, easy, ok(port, token))).json.code).toBe('sent');
    expect(sent).toHaveLength(2);
    now += 2 * 60_000;
    expect((await post(port, easy, ok(port, token))).json.code).toBe('sent');
    expect(sent).toHaveLength(3);
  });

  it('합친 요청은 속도 제한 몫을 깎지 않는다', async () => {
    const { port, token, sent } = await serve();
    for (let i = 0; i < 6; i++) {
      expect((await post(port, easy, ok(port, token))).json.code).toBe('sent');
    }
    const others = ['en', 'ja', 'fr', 'de', 'es'].map((l) =>
      JSON.stringify(viewerLogic.reportRequest('s1', 'easy', l)),
    );
    for (const b of others) expect((await post(port, b, ok(port, token))).json.code).toBe('sent');
    expect(sent).toHaveLength(6);
  });

  it('세션에 넣지 못한 요청은 기억하지 않아 다시 누르면 다시 넣는다', async () => {
    let fail = true;
    const sent: string[] = [];
    const { port, token } = await serve({
      sendToSession: (text) => {
        sent.push(text);
        return Promise.resolve(
          fail ? { ok: false, code: 'no_session', reason: 'x' } : { ok: true },
        );
      },
    });
    expect((await post(port, easy, ok(port, token))).json.code).toBe('no_session');
    fail = false;
    expect((await post(port, easy, ok(port, token))).json.code).toBe('sent');
    expect(sent).toHaveLength(2);
  });

  it('렌즈 자료에 구간을 실은 리포트 요청은 거절한다. 구간은 영상 리포트에만 있다', async () => {
    const { port, token, sent } = await serve();
    const body = JSON.stringify({
      action: 'report',
      slug: 'paper',
      difficulty: 'easy',
      range: [0, 10],
    });
    expect((await post(port, body, ok(port, token))).json.code).toBe('bad_request');
    expect(sent).toEqual([]);
  });

  it('요청 자리는 POST만 받고 다른 경로의 POST는 여전히 405다', async () => {
    const { port } = await serve();
    expect((await get(port, REQUEST_PATH)).status).toBe(404);
    expect((await get(port, '/s1/', { method: 'POST' })).status).toBe(405);
  });

  it('다른 출처의 사전 요청(OPTIONS)은 405이고 CORS 허용 헤더를 붙이지 않는다', async () => {
    const { port } = await serve();
    const r = await get(port, REQUEST_PATH, { method: 'OPTIONS' });
    expect(r.status).toBe(405);
    expect(r.headers['allow']).toBe('GET, HEAD');
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('포트 고르기', () => {
  async function takenPort(): Promise<number> {
    const blocker = createServer();
    await new Promise<void>((done) => blocker.listen(0, '127.0.0.1', done));
    cleanups.push(() => new Promise<void>((done) => blocker.close(() => done())));
    return (blocker.address() as AddressInfo).port;
  }

  function newServer(): DigestServer {
    const base = resolve('.gestalt-test', `digest-port-${randomUUID()}`);
    mkdirSync(base, { recursive: true });
    cleanups.push(() => rmSync(base, { recursive: true, force: true }));
    return new DigestServer(base);
  }

  it('startInRange()는 포트가 차 있으면 다음 포트로 띄운다', async () => {
    const taken = await takenPort();
    const server = newServer();
    await server.startInRange(taken);
    cleanups.push(() => server.stop());

    expect(server.port).toBeGreaterThan(taken);
    expect((await get(server.port!, '/')).status).toBe(200);
  });

  it('start()는 포트가 차 있으면 옮기지 않고 EADDRINUSE로 실패한다', async () => {
    const taken = await takenPort();
    await expect(newServer().start(taken)).rejects.toMatchObject({ code: 'EADDRINUSE' });
  });
});
