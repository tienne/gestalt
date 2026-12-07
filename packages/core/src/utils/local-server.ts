import type { IncomingMessage, Server, ServerResponse } from 'node:http';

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

/**
 * 받으면 안 되는 요청이면 거절 응답을 보내고 true를 돌려준다.
 * - Host가 127.0.0.1이나 localhost가 아니다. 127.0.0.1에만 붙어도 DNS 리바인딩이면 남의 이름으로 여기 닿는다
 * - Sec-Fetch-Site가 same-origin이나 none이 아니다. 주소창으로 열면 none, 화면의 요청은 same-origin이다.
 *   같은 127.0.0.1의 다른 포트(same-site)도 페이지와 API 모두 막는다
 * - GET이 아니다
 */
export function rejectLocalRequest(req: IncomingMessage, res: ServerResponse): boolean {
  const host = (req.headers.host ?? '').split(':')[0]!.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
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
