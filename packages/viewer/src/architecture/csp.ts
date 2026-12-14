import {
  buildCsp as buildPolicy,
  cspHashes,
  cspMeta as policyMeta,
} from '#design-system/ui/csp.js';
import { liveOrigin } from './live-port.js';

export { cspHash } from '#design-system/ui/csp.js';

export type CspAudience = 'private' | 'shared';

export interface CspSources {
  /** 실행되는 인라인 script 본문. type="application/json" 데이터 블록은 실행되지 않으니 넣지 않는다 */
  scripts: readonly string[];
  /** 인라인 style 요소 본문 */
  styles: readonly string[];
}

// 공유본은 남에게 넘기는 파일이라 어떤 통신도 하지 않는다고 connect-src 'none'으로 적어 둔다.
// 본인용은 라이브 Ask가 127.0.0.1 라이브 서버와 주고받으므로 그 주소 한 줄만 연다.
// 서버가 다른 포트를 잡으면 서빙할 때 이 지시문만 바꿔 끼운다
function connectSrc(audience: CspAudience): string[] {
  return audience === 'shared' ? ["'none'"] : [liveOrigin()];
}

/**
 * 인라인 본문 해시로 CSP 정책 문자열을 만든다. 같은 본문이면 같은 문자열이다.
 * 외부로 나가는 길(이미지 말고는 전부)과 base, form을 닫는다. 이미지는 캡처와 아이콘이 전부 data: URI라 그것만 연다.
 * style 속성(style="left:..px")은 서버가 숫자로만 만드는 배치 값이라 style-src-attr로 따로 연다.
 * 이 값이 없으면 캔버스 배치가 전부 무너진다. style 요소는 해시로만 연다
 */
export function buildCsp(audience: CspAudience, sources: CspSources): string {
  const styles = cspHashes(sources.styles);
  return buildPolicy({
    'default-src': ["'none'"],
    'script-src': cspHashes(sources.scripts),
    'style-src': styles,
    'style-src-elem': styles,
    'style-src-attr': ["'unsafe-inline'"],
    'img-src': ['data:'],
    'base-uri': ["'none'"],
    'form-action': ["'none'"],
    'connect-src': connectSrc(audience),
  });
}

/** `<meta http-equiv="Content-Security-Policy">` 한 줄 */
export function cspMeta(audience: CspAudience, sources: CspSources): string {
  return policyMeta(buildCsp(audience, sources));
}
