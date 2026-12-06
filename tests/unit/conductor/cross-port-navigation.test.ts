import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { crossPortNavigation as browseAllows } from '#conductor/conductor-web/server.js';
import { crossPortNavigation as blickAllows } from '#viewer/blick/server.js';

// 두 서버는 서로를 import하지 못해서 같은 판정을 따로 갖고 있다. 한쪽만 넓히면 그쪽 서버만 열리므로
// 같은 요청 표를 두 판정에 대 보고 결과가 같은지 본다
function req(method: string, url: string, headers: Record<string, string>): IncomingMessage {
  return { method, url, headers } as unknown as IncomingMessage;
}

const NAV = {
  'sec-fetch-site': 'same-site',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
};

const CASES: Array<[string, IncomingMessage, boolean]> = [
  ['링크를 눌러 첫 화면을 통째로 여는 이동', req('GET', '/', NAV), true],
  ['쿼리가 붙은 이동', req('GET', '/?x=1', NAV), false],
  ['목록 갱신 경로', req('GET', '/api/view', NAV), false],
  ['상세 조각 경로', req('GET', '/api/detail/a', NAV), false],
  ['iframe 안으로 여는 이동', req('GET', '/', { ...NAV, 'sec-fetch-dest': 'iframe' }), false],
  ['fetch 요청', req('GET', '/', { ...NAV, 'sec-fetch-mode': 'cors' }), false],
  ['POST 이동', req('POST', '/', NAV), false],
  ['다른 사이트에서 온 이동', req('GET', '/', { ...NAV, 'sec-fetch-site': 'cross-site' }), false],
  ['Sec-Fetch 헤더가 없는 요청', req('GET', '/', {}), false],
];

describe('포트 간 이동 판정', () => {
  it.each(CASES)('%s는 두 서버가 같게 판정한다', (_name, r, expected) => {
    expect(browseAllows(r)).toBe(expected);
    expect(blickAllows(r)).toBe(expected);
  });
});
