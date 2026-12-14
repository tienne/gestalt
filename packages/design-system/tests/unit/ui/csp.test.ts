import { describe, expect, it } from 'vitest';
import {
  buildCsp,
  cspHash,
  cspHashes,
  cspMeta,
  cspNonce,
  sha256Base64,
} from '#design-system/ui/csp.js';

describe('CSP 빌더', () => {
  it('본문 UTF-8 바이트의 sha256을 base64로 적는다', () => {
    // printf 'alert(1)' | openssl dgst -sha256 -binary | base64
    expect(sha256Base64('alert(1)')).toBe('bhHHL3z2vDgxUt0W3dWQOrprscmda2Y5pLsLg4GF+pI=');
    expect(cspHash('alert(1)')).toBe("'sha256-bhHHL3z2vDgxUt0W3dWQOrprscmda2Y5pLsLg4GF+pI='");
    // 한글은 UTF-16이 아니라 UTF-8 바이트로 해시해야 브라우저 값과 맞는다
    expect(sha256Base64('한')).toBe('iSM2kgMaYsYObvYCtM2fPLUqbdgBP+mHPDYQGn45IOA=');
  });

  it('해시 목록은 중복을 빼고 정렬한다', () => {
    const a = cspHash('a');
    const b = cspHash('b');
    const sorted = [a, b].sort();
    expect(cspHashes(['b', 'a', 'b'])).toEqual(sorted);
    expect(cspHashes(['a', 'b'])).toEqual(cspHashes(['b', 'a']));
  });

  it("해시할 본문이 없으면 'none' 하나다", () => {
    expect(cspHashes([])).toEqual(["'none'"]);
  });

  it('지시문을 적은 순서대로 잇고 빈 소스는 none으로 적어 막는다', () => {
    expect(
      buildCsp({
        'default-src': ["'none'"],
        'script-src': [cspNonce('abc'), cspHash('x')],
        'connect-src': [],
        'img-src': ['data:'],
      }),
    ).toBe(
      `default-src 'none'; script-src 'nonce-abc' ${cspHash('x')}; connect-src 'none'; img-src data:`,
    );
  });

  it('지시문이 없으면 빈 문자열이고 소스 하나면 그 한 줄이다', () => {
    expect(buildCsp({})).toBe('');
    expect(buildCsp({ 'img-src': ['data:'] })).toBe('img-src data:');
  });

  it('실제 정책은 meta content에 글자 그대로 들어간다', () => {
    const policy = buildCsp({
      'default-src': ["'none'"],
      'script-src': [cspHash('x'), cspNonce('n')],
      'base-uri': [],
    });
    const content = /content="([^"]*)"/.exec(cspMeta(policy))?.[1];
    expect(content).toBe(policy);
  });

  it('meta 한 줄은 속성 값을 이스케이프한다', () => {
    expect(cspMeta("default-src 'none'")).toBe(
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'">`,
    );
    expect(cspMeta('a"b&c')).toBe(
      '<meta http-equiv="Content-Security-Policy" content="a&quot;b&amp;c">',
    );
  });
});
