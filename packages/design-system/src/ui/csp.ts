import { createHash } from 'node:crypto';

/**
 * 인라인 본문의 sha256을 base64로 적는다. 브라우저처럼 본문 UTF-8 바이트를 해시한다.
 * `*_JS_SHA256` 상수가 이 값을 내보내고 쓰는 쪽이 `'sha256-…'`로 감싼다
 */
export function sha256Base64(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('base64');
}

/** CSP 소스 표현 `'sha256-…'` 한 개 */
export function cspHash(body: string): string {
  return `'sha256-${sha256Base64(body)}'`;
}

/**
 * 본문 여러 개의 CSP 해시. 같은 본문이 두 번 나와도 한 번만 적고 정렬해 두어서
 * 렌더 순서가 바뀌어도 같은 정책 문자열이 나온다. 본문이 없으면 `'none'` 하나다
 */
export function cspHashes(bodies: readonly string[]): string[] {
  const hashes = [...new Set(bodies.map(cspHash))].sort();
  return hashes.length > 0 ? hashes : ["'none'"];
}

/** CSP 소스 표현 `'nonce-…'` 한 개. 응답마다 새로 뽑은 값을 넣는다 */
export function cspNonce(nonce: string): string {
  return `'nonce-${nonce}'`;
}

/** 지시문 이름에서 소스 목록으로. 적은 순서대로 직렬화한다 */
export type CspDirectives = Readonly<Record<string, readonly string[]>>;

/** 지시문을 적은 순서대로 `이름 소스 소스; …` 꼴로 잇는다. 소스가 빈 지시문은 `'none'`으로 적어 모두 막는다 */
export function buildCsp(directives: CspDirectives): string {
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.length > 0 ? sources.join(' ') : "'none'"}`)
    .join('; ');
}

const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** `<meta http-equiv="Content-Security-Policy">` 한 줄. 정책 문자열은 속성 값으로 이스케이프한다 */
export function cspMeta(policy: string): string {
  return `<meta http-equiv="Content-Security-Policy" content="${escAttr(policy)}">`;
}
