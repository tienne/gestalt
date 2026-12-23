import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { request, type IncomingMessage, type Server } from 'node:http';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createLocalServer,
  injectHeadMeta,
  isLocalHost,
  isLocalOrigin,
  listenLocal,
  listenLocalInRange,
  readLocalJsonBody,
  safeDecode,
  sendLocal,
  sendRewrittenHtmlFile,
  TEXT_TYPE,
  type HtmlHeadCache,
  type JsonBodyRejection,
} from '#core/utils/local-server.js';

const servers: { close(cb?: () => void): unknown }[] = [];
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const fakeReq = (host: string | undefined) =>
  ({ headers: host === undefined ? {} : { host } }) as IncomingMessage;

interface Reply {
  status: number;
  headers: IncomingMessage['headers'];
  body: string;
}

function send(
  port: number,
  opts: { method?: string; path?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Reply> {
  return new Promise((done, fail) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method: opts.method ?? 'GET',
        path: opts.path ?? '/',
        headers: opts.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          done({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', fail);
    req.end(opts.body);
  });
}

async function serve(server: Server): Promise<number> {
  servers.push(server);
  return listenLocal(server, 0);
}

describe('isLocalHost', () => {
  it('127.0.0.1과 localhost만 받고 포트와 대소문자는 가리지 않는다', () => {
    expect(isLocalHost(fakeReq('127.0.0.1:7891'))).toBe(true);
    expect(isLocalHost(fakeReq('LOCALHOST:1'))).toBe(true);
    expect(isLocalHost(fakeReq('evil.example:7891'))).toBe(false);
    expect(isLocalHost(fakeReq('127.0.0.1.evil.example'))).toBe(false);
    expect(isLocalHost(fakeReq(undefined))).toBe(false);
  });

  it('allowHosts에 넘긴 이름만 더 받는다', () => {
    expect(isLocalHost(fakeReq('box.tail.ts.net'), ['box.tail.ts.net'])).toBe(true);
    expect(isLocalHost(fakeReq('other.tail.ts.net'), ['box.tail.ts.net'])).toBe(false);
  });
});

describe('isLocalOrigin', () => {
  it('루프백은 포트까지 같은 http 출처만 받는다', () => {
    expect(isLocalOrigin('http://127.0.0.1:7893', 7893)).toBe(true);
    expect(isLocalOrigin('http://localhost:7893', 7893)).toBe(true);
    expect(isLocalOrigin('http://127.0.0.1:7894', 7893)).toBe(false);
    expect(isLocalOrigin('https://127.0.0.1:7893', 7893)).toBe(false);
    expect(isLocalOrigin('https://evil.example', 7893)).toBe(false);
  });

  it('Origin이 없거나 서버가 안 떠 있으면 거절한다', () => {
    expect(isLocalOrigin(undefined, 7893)).toBe(false);
    expect(isLocalOrigin('http://127.0.0.1:7893', undefined)).toBe(false);
  });

  it('allowHosts는 https 출처와 포트 붙은 http 출처를 받는다', () => {
    const allow = ['box.tail.ts.net'];
    expect(isLocalOrigin('https://box.tail.ts.net', 7893, allow)).toBe(true);
    expect(isLocalOrigin('http://box.tail.ts.net:7893', 7893, allow)).toBe(true);
    expect(isLocalOrigin('http://box.tail.ts.net', 7893, allow)).toBe(false);
    expect(isLocalOrigin('https://other.tail.ts.net', 7893, allow)).toBe(false);
  });
});

describe('safeDecode', () => {
  it('깨진 퍼센트 인코딩이면 null이다', () => {
    expect(safeDecode('/a%20b')).toBe('/a b');
    expect(safeDecode('/%')).toBeNull();
    expect(safeDecode('/%E0%A4%A')).toBeNull();
  });
});

describe('createLocalServer', () => {
  it('핸들러가 던지면 500으로 답하고 다음 요청도 받는다', async () => {
    const lines: string[] = [];
    const server = createLocalServer(
      'test',
      (req, res) => {
        if (req.url === '/boom') throw new Error('boom');
        sendLocal(res, 200, TEXT_TYPE, 'ok');
      },
      (line) => lines.push(line),
    );
    const port = await serve(server);
    const failed = await send(port, { path: '/boom' });
    expect(failed.status).toBe(500);
    expect(failed.headers['x-frame-options']).toBe('DENY');
    expect(lines).toEqual(['[test] request failed: boom']);
    expect((await send(port)).body).toBe('ok');
  });
});

describe('listenLocalInRange', () => {
  it('차 있는 포트는 건너뛰고 다음 칸에 127.0.0.1로 묶는다', async () => {
    const taken = createNetServer();
    servers.push(taken);
    const first = await new Promise<number>((r) =>
      taken.listen(0, '127.0.0.1', () => r((taken.address() as { port: number }).port)),
    );
    const server = createLocalServer('test', (_req, res) => sendLocal(res, 200, TEXT_TYPE, 'ok'));
    servers.push(server);
    const port = await listenLocalInRange(server, first, 5);
    expect(port).toBeGreaterThan(first);
    expect((server.address() as { address: string }).address).toBe('127.0.0.1');
  });

  it('칸이 다 차 있으면 범위를 알리며 던진다', async () => {
    const taken = createNetServer();
    servers.push(taken);
    const first = await new Promise<number>((r) =>
      taken.listen(0, '127.0.0.1', () => r((taken.address() as { port: number }).port)),
    );
    const server = createLocalServer('test', () => undefined);
    await expect(listenLocalInRange(server, first, 1)).rejects.toThrow(
      `${first}부터 ${first}까지 빈 포트가 없어요.`,
    );
  });
});

describe('readLocalJsonBody', () => {
  async function bodyServer(maxBytes: number) {
    const server = createLocalServer('test', (req, res) => {
      readLocalJsonBody(
        req,
        res,
        maxBytes,
        (r: JsonBodyRejection) => sendLocal(res, r.status, TEXT_TYPE, `${r.code} ${r.reason}`),
        (raw) => sendLocal(res, 200, TEXT_TYPE, raw),
      );
    });
    return serve(server);
  }

  it('JSON 본문을 문자열로 넘긴다', async () => {
    const port = await bodyServer(64);
    const r = await send(port, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: '{"a":1}',
    });
    expect(r).toMatchObject({ status: 200, body: '{"a":1}' });
  });

  it('JSON이 아니면 415다', async () => {
    const port = await bodyServer(64);
    const r = await send(port, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'x',
    });
    expect(r).toMatchObject({ status: 415, body: 'unsupported_media_type text/plain' });
  });

  it('선언한 길이나 실제 본문이 상한을 넘으면 413이다', async () => {
    const port = await bodyServer(8);
    const declared = await send(port, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': '9' },
      body: '"1234567"',
    });
    expect(declared).toMatchObject({ status: 413, body: 'too_large content-length' });
    const chunked = await send(port, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
      body: '"12345678"',
    });
    expect(chunked).toMatchObject({ status: 413, body: 'too_large body' });
    expect(chunked.headers.connection).toBe('close');
  });
});

describe('injectHeadMeta', () => {
  it('첫 </head> 앞에 끼우고 head가 없으면 그대로 둔다', () => {
    expect(injectHeadMeta('<head></head><head></head>', 't', 'v')).toBe(
      '<head><meta name="t" content="v">\n</head><head></head>',
    );
    expect(injectHeadMeta('<p>x</p>', 't', 'v')).toBe('<p>x</p>');
  });
});

describe('sendRewrittenHtmlFile', () => {
  it('고친 본문 길이와 디스크 기준 ETag를 알리고 HEAD는 파일이 그대로면 다시 읽지 않는다', async () => {
    const dir = resolve('.gestalt-test', `local-server-${randomUUID()}`);
    mkdirSync(dir, { recursive: true });
    dirs.push(dir);
    const file = join(dir, 'a.html');
    writeFileSync(file, '<head></head>');
    const cache: HtmlHeadCache = new Map();
    let reads = 0;
    const server = createLocalServer('test', (req, res) =>
      sendRewrittenHtmlFile(
        req,
        res,
        file,
        (html) => {
          reads++;
          return injectHeadMeta(html, 't', 'v');
        },
        () => ({ 'Content-Type': 'text/html' }),
        cache,
      ),
    );
    const port = await serve(server);
    const get = await send(port);
    expect(get.body).toBe('<head><meta name="t" content="v">\n</head>');
    expect(get.headers['content-length']).toBe(String(Buffer.byteLength(get.body)));
    expect(get.headers.etag).toMatch(/^"\d+-13"$/);
    const head = await send(port, { method: 'HEAD' });
    expect(head.headers['content-length']).toBe(get.headers['content-length']);
    expect(head.headers.etag).toBe(get.headers.etag);
    expect(head.body).toBe('');
    expect(reads).toBe(1);
  });

  it('내용으로 정하는 헤더도 파일이 그대로면 앞의 값을 쓰고 바뀌면 다시 정한다', async () => {
    const dir = resolve('.gestalt-test', `local-server-${randomUUID()}`);
    mkdirSync(dir, { recursive: true });
    dirs.push(dir);
    const file = join(dir, 'a.html');
    writeFileSync(file, '<p>one</p>');
    const cache: HtmlHeadCache = new Map();
    const seen: string[] = [];
    const server = createLocalServer('test', (req, res) =>
      sendRewrittenHtmlFile(
        req,
        res,
        file,
        (html) => html.toUpperCase(),
        (html) => {
          seen.push(html);
          return { 'X-Kind': html.includes('one') ? 'one' : 'other' };
        },
        cache,
      ),
    );
    const port = await serve(server);
    for (let i = 0; i < 3; i++) {
      expect((await send(port, { method: 'HEAD' })).headers['x-kind']).toBe('one');
    }
    expect(seen).toEqual(['<p>one</p>']);
    writeFileSync(file, '<p>three</p>');
    expect((await send(port, { method: 'HEAD' })).headers['x-kind']).toBe('other');
    expect((await send(port)).headers['x-kind']).toBe('other');
  });
});
