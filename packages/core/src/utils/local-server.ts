import { readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { errorMessage } from '../core/errors.js';

/**
 * 로컬 읽기 전용 뷰어(Blick과 컨덕터 결과)가 함께 쓰는 기본 포트. 비워 두면 여기서부터 빈 포트를 찾는다.
 * graph-viz 7891, pr 7892, digest 7893, 아키텍처 라이브 7894가 각자 20칸씩 찾는 범위(7891~7913) 바깥의 첫 자리다
 */
export const DEFAULT_VIEWER_PORT = 7914;

export const LOCAL_HOST = '127.0.0.1';
export const TEXT_TYPE = 'text/plain; charset=utf-8';
export const JSON_TYPE = 'application/json; charset=utf-8';
export const HTML_TYPE = 'text/html; charset=utf-8';

/**
 * 모든 응답에 붙는 헤더. 서버는 상태를 바꾸지 않지만 다른 페이지가 iframe으로 감싸거나 교차 출처로 읽어 가지 못하게 막는다.
 * 화면에 워커 보고와 PR 같은 바깥 링크가 실려서 rel=noreferrer가 빠져도 이 서버 주소가 Referer로 나가지 않게 한다
 */
export const LOCAL_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
};

export function sendLocal(
  res: ServerResponse,
  status: number,
  type: string,
  body: string,
  extra: Record<string, string> = {},
): void {
  res.writeHead(status, { 'Content-Type': type, ...LOCAL_SECURITY_HEADERS, ...extra });
  res.end(body);
}

export function sendNoContent(res: ServerResponse): void {
  res.writeHead(204, LOCAL_SECURITY_HEADERS);
  res.end();
}

/** Host 헤더에서 포트를 뗀 이름. 소문자로 맞춘다 */
function requestHostName(req: IncomingMessage): string {
  return (req.headers.host ?? '').split(':')[0]!.toLowerCase();
}

/**
 * Host가 127.0.0.1이나 localhost, 또는 allowHosts의 이름인지 본다.
 * 127.0.0.1에만 붙어도 DNS 리바인딩이면 남의 이름으로 여기 닿아서 Host까지 봐야 그 경로가 막힌다.
 * allowHosts는 사람이 직접 넘긴 앞단 프록시 이름(테일스케일 serve 같은)만 담는다
 */
export function isLocalHost(req: IncomingMessage, allowHosts: Iterable<string> = []): boolean {
  const host = requestHostName(req);
  if (host === '127.0.0.1' || host === 'localhost') return true;
  for (const h of allowHosts) if (host === h) return true;
  return false;
}

/**
 * POST를 받는 서버의 Origin 검사. 127.0.0.1 서버라도 브라우저에 열린 아무 사이트가 여기로 POST할 수 있다.
 * 루프백은 포트까지 같은 http 출처만 받는다. allowHosts의 이름은 앞단 프록시가 https로 받아 넘기는 경우가 있어
 * https 출처와 포트 붙은 http 출처를 받는다. 서버가 아직 안 떠 있으면(port가 없으면) 다 거절한다
 */
export function isLocalOrigin(
  origin: string | undefined,
  port: number | undefined,
  allowHosts: Iterable<string> = [],
): boolean {
  if (!origin || port === undefined) return false;
  if (origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`) return true;
  for (const h of allowHosts) {
    if (origin === `https://${h}` || origin === `http://${h}:${port}`) return true;
  }
  return false;
}

/**
 * 받으면 안 되는 요청이면 거절 응답을 보내고 true를 돌려준다.
 * - Host가 127.0.0.1이나 localhost가 아니다(isLocalHost)
 * - Sec-Fetch-Site가 same-origin이나 none이 아니다. 주소창으로 열면 none, 화면의 요청은 same-origin이다.
 *   같은 127.0.0.1의 다른 포트(same-site)도 페이지와 API 모두 막는다
 * - GET이 아니다
 */
export function rejectLocalRequest(req: IncomingMessage, res: ServerResponse): boolean {
  if (!isLocalHost(req)) {
    sendLocal(res, 403, TEXT_TYPE, 'Forbidden');
    return true;
  }
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') {
    sendLocal(res, 403, TEXT_TYPE, 'Forbidden');
    return true;
  }
  if (req.method !== 'GET') {
    sendLocal(res, 405, TEXT_TYPE, 'Method Not Allowed', { Allow: 'GET' });
    return true;
  }
  return false;
}

/** 퍼센트 인코딩이 깨져 있으면 null. 부르는 쪽이 400으로 접는다 */
export function safeDecode(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * 핸들러가 던져도 프로세스가 안 죽는 http 서버를 만든다. 던지면 createServer 콜백을 빠져나가
 * uncaughtException으로 프로세스가 내려가는데, `GET /%` 같은 요청 하나면 되고 그건 아무 웹페이지가
 * img 태그로 보낼 수 있다. 잡은 에러는 `[label] request failed:`로 남기고 헤더를 아직 안 보냈으면 500으로 답한다
 *
 * @param log 한 줄을 받아 남긴다. 기본은 stderr다. MCP 서버 안에서 도는 서버는 log()를 넘긴다
 */
export function createLocalServer(
  label: string,
  handler: (req: IncomingMessage, res: ServerResponse) => void,
  log: (line: string) => void = (line) => process.stderr.write(`${line}\n`),
): Server {
  return createServer((req, res) => {
    try {
      handler(req, res);
    } catch (err) {
      log(`[${label}] request failed: ${errorMessage(err)}`);
      if (!res.headersSent) sendLocal(res, 500, TEXT_TYPE, 'Internal Server Error');
      else res.end();
    }
  });
}

/** listen이 끝난 뒤에 나는 서버 에러(소켓 에러 같은)를 stderr에 남긴다. 리스너가 없으면 프로세스가 죽는다 */
export function logLocalServerErrors(server: Server, label: string): void {
  server.on('error', (err) => {
    process.stderr.write(`[${label}] server error: ${err.message}\n`);
  });
}

/** 127.0.0.1에만 붙이고 실제로 붙은 포트를 돌려준다. 0을 넘기면 아무 빈 포트다 */
export function listenLocal(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, LOCAL_HOST, () => {
      server.off('error', reject);
      const addr = server.address();
      resolve(addr && typeof addr === 'object' ? addr.port : port);
    });
  });
}

/** 기본 포트가 차 있을 때 이어서 붙여 보는 칸 수 */
export const PORT_ATTEMPTS = 20;

/**
 * start부터 attempts칸 안에서 처음 붙는 포트에 127.0.0.1로 묶고 그 포트를 돌려준다.
 * 빈 포트를 먼저 찾고 나중에 붙이면 그사이 남이 가져갈 수 있어서 직접 붙여 보고 차 있으면(EADDRINUSE) 다음 칸으로 넘어간다.
 * 그 밖의 에러는 그대로 던진다
 */
export async function listenLocalInRange(
  server: Server,
  start: number,
  attempts: number,
): Promise<number> {
  for (let i = 0; i < attempts; i++) {
    try {
      return await listenLocal(server, start + i);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err;
    }
  }
  throw new Error(`${start}부터 ${start + attempts - 1}까지 빈 포트가 없어요.`);
}

/** readLocalJsonBody가 본문을 안 받고 거절한 이유. reason은 로그에만 쓴다 */
export type JsonBodyRejection =
  | { status: 415; code: 'unsupported_media_type'; reason: string }
  | { status: 413; code: 'too_large'; reason: 'content-length' | 'body' };

/**
 * 작은 JSON 본문을 받는다. Content-Type이 application/json이 아니면 415, 선언한 길이나 실제 본문이 maxBytes를 넘으면 413으로
 * onReject를 부른다. 본문을 다 받으면 onBody에 문자열로 넘긴다. JSON 파싱과 응답은 부르는 쪽 몫이다.
 * JSON만 받으면 다른 출처의 fetch는 사전 요청(OPTIONS)부터 나가서, OPTIONS에 답하지 않는 서버에서는 거기서 막힌다
 */
export function readLocalJsonBody(
  req: IncomingMessage,
  res: ServerResponse,
  maxBytes: number,
  onReject: (rejection: JsonBodyRejection) => void,
  onBody: (raw: string) => void,
): void {
  const type = (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
  if (type !== 'application/json') {
    req.resume();
    return onReject({ status: 415, code: 'unsupported_media_type', reason: type });
  }
  if (Number(req.headers['content-length'] ?? 0) > maxBytes) {
    req.resume();
    return onReject({ status: 413, code: 'too_large', reason: 'content-length' });
  }
  const chunks: Buffer[] = [];
  let size = 0;
  let over = false;
  req.on('data', (c: Buffer) => {
    if (over) return;
    size += c.length;
    if (size > maxBytes) {
      over = true;
      // 남은 본문을 받지 않고 끊는다. 응답을 다 보낸 뒤에 끊어야 화면이 413을 받는다
      res.setHeader('Connection', 'close');
      res.once('finish', () => req.destroy());
      onReject({ status: 413, code: 'too_large', reason: 'body' });
      return;
    }
    chunks.push(c);
  });
  req.on('error', () => res.destroy());
  req.on('end', () => {
    if (over) return;
    onBody(Buffer.concat(chunks).toString('utf8'));
  });
}

/** 첫 `</head>` 앞에 meta 한 줄을 끼운다. head가 없는 HTML이면 그대로 둔다 */
export function injectHeadMeta(html: string, name: string, content: string): string {
  const at = html.indexOf('</head>');
  if (at < 0) return html;
  return `${html.slice(0, at)}<meta name="${name}" content="${content}">\n${html.slice(at)}`;
}

/** 디스크 파일의 수정 시각과 크기, 그 파일을 고쳐 내준 본문 길이와 헤더 */
export type HtmlHeadCache = Map<
  string,
  { mtimeMs: number; size: number; length: number; headers: Record<string, string> }
>;

/**
 * 디스크의 HTML 파일을 rewrite로 고쳐 내준다. 토큰을 끼우는 것처럼 내줄 때만 고치고 디스크에는 안 쓴다.
 * ETag는 디스크 파일의 수정 시각과 크기로 만든다. 화면이 HEAD로 이 값이 바뀌는지 계속 보기 때문에
 * 파일이 그대로면 HEAD는 다시 읽지 않고 cache에 둔 길이와 헤더를 알린다.
 * headersFor는 디스크에서 읽은 HTML을 받는다. 파일을 다시 읽을 때만 불린다
 */
export function sendRewrittenHtmlFile(
  req: IncomingMessage,
  res: ServerResponse,
  file: string,
  rewrite: (html: string) => string,
  headersFor: (html: string) => Record<string, string>,
  cache: HtmlHeadCache,
): void {
  const { mtimeMs, size } = statSync(file);
  const isHead = req.method === 'HEAD';
  let known = cache.get(file);
  let body: Buffer | undefined;
  if (!isHead || !known || known.mtimeMs !== mtimeMs || known.size !== size) {
    const html = readFileSync(file, 'utf8');
    body = Buffer.from(rewrite(html), 'utf8');
    known = { mtimeMs, size, length: body.length, headers: headersFor(html) };
    cache.set(file, known);
  }
  res.writeHead(200, {
    ...known.headers,
    'Content-Length': String(known.length),
    ETag: `"${Math.floor(mtimeMs)}-${size}"`,
  });
  res.end(isHead ? undefined : body);
}
