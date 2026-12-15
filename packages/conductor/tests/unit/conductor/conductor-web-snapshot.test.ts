import { createHash } from 'node:crypto';
import { dirname, resolve, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { renderBrowsePage, renderBrowseSnapshot } from '#conductor/conductor-web/html.js';
import { ConductorWebServer } from '#conductor/conductor-web/server.js';
import { cleanupStateDirs } from './fixtures.js';
import { cleanupOutsideDirs, seed, snapshotTree } from './results-fixtures.js';

afterEach(() => {
  cleanupStateDirs();
  cleanupOutsideDirs();
});

const A = 'ord-aaaaaaaa';
const B = 'ord-bbbbbbbb';
// 머리의 뽑은 시각은 뽑는 쪽 시간대로 적는다. 로컬 시각으로 만들어 어느 시간대에서 돌려도 같은 글자가 나온다
const AT = new Date(2026, 11, 6, 9, 5);

function fixture() {
  return seed([
    {
      order: { id: A, status: 'running', title: '<script>alert(1)</script> 배너' },
      reports: [{ summary: '<img src=x onerror=alert(2)> 요약' }],
    },
    { order: { id: B, status: 'done', title: '끝난 주문' } },
  ]);
}

function shot(dir: string): string {
  return new ConductorWebServer({ stateDir: dir, minFoldMs: 0 }).snapshot(AT);
}

const sha256 = (js: string) => createHash('sha256').update(js, 'utf8').digest('base64');

describe('browse 파일 뽑기', () => {
  it('갱신 표시 없이 모든 주문 상세를 template으로 싣는다', () => {
    const html = shot(fixture().dir);
    // 갱신 스크립트가 물어볼 표시(data-blick-live)가 body에 없다. 화면 스크립트 본문에도 같은 글자가 있어 body 태그만 본다
    expect(/<body([^>]*)>/.exec(html)?.[1]).toBe('');
    const ids = [...html.matchAll(/<template data-detail="([^"]+)"/g)].map((m) => m[1]!);
    expect(ids.sort()).toEqual([A, B]);
  });

  it('meta CSP가 실린 인라인 스크립트를 해시로 하나씩 허락하고 바깥 연결을 막는다', () => {
    const html = shot(fixture().dir);
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1];
    expect(csp).toBeDefined();
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).not.toContain('nonce-');
    expect(html).toContain('<meta name="referrer" content="no-referrer">');
    // nonce나 src를 단 스크립트 없이 맨 인라인 스크립트만 있다
    expect(html).not.toMatch(/<script\s[^>]*>/);
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
    expect(scripts.length).toBeGreaterThan(1);
    const allowed = [...csp!.matchAll(/'sha256-([^']+)'/g)].map((m) => m[1]!);
    expect(scripts.map(sha256).sort()).toEqual(allowed.sort());
    // 지시문 이름과 순서, script-src 말고는 값까지 옮기기 전과 같다
    const parts = csp!.split('; ');
    expect(parts.map((p) => p.split(' ')[0])).toEqual([
      'default-src',
      'style-src',
      'script-src',
      'connect-src',
      'img-src',
      'base-uri',
      'form-action',
    ]);
    expect(parts.filter((p) => !p.startsWith('script-src '))).toEqual([
      "default-src 'none'",
      "style-src 'unsafe-inline'",
      "connect-src 'none'",
      'img-src data:',
      "base-uri 'none'",
      "form-action 'none'",
    ]);
  });

  it('서버가 띄우는 페이지는 nonce와 갱신 표시를 그대로 달고 meta CSP가 없다', () => {
    const page = renderBrowsePage('n0', '/state', { list: '', stamp: 's1' });
    expect(page).toContain('data-blick-live data-blick-stamp="s1"');
    expect(page).toContain('<script nonce="n0">');
    expect(page).not.toContain('http-equiv');
    expect(page).toContain('id="q"');
    expect(page).toContain('id="unlinked-link"');
  });

  it('바깥 글자는 이스케이프해 싣는다', () => {
    const html = shot(fixture().dir);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; 배너');
    expect(html).not.toContain('<img src=x');
  });

  it('검색 칸과 주문 없는 파일 링크를 빼고 뽑은 시각을 적는다', () => {
    const html = shot(fixture().dir);
    expect(html).not.toContain('id="q"');
    expect(html).not.toContain('id="unlinked-link"');
    expect(html).toMatch(/2026-12-06 09:05 \(UTC[+-]\d{2}:\d{2}\)에 뽑은 파일/);
  });

  it('뽑은 시각에 뽑은 쪽 UTC 오프셋을 붙인다', () => {
    // 워커를 재사용해서 앞 파일이 process.env를 갈아 끼웠으면 TZ를 바꿔도 시간대가 안 바뀐다. 그래서 오프셋만 흉내 낸다
    const at = new Date(2026, 11, 6, 9, 5);
    at.getTimezoneOffset = () => -330;
    expect(renderBrowseSnapshot('/state', { list: '', details: [], at })).toContain(
      '2026-12-06 09:05 (UTC+05:30)에 뽑은 파일',
    );
    at.getTimezoneOffset = () => 480;
    expect(renderBrowseSnapshot('/state', { list: '', details: [], at })).toContain(
      '2026-12-06 09:05 (UTC-08:00)에 뽑은 파일',
    );
    at.getTimezoneOffset = () => 0;
    expect(renderBrowseSnapshot('/state', { list: '', details: [], at })).toContain(
      '2026-12-06 09:05 (UTC+00:00)에 뽑은 파일',
    );
  });

  it('머리의 상태 저장소 경로를 홈 아래면 ~로 줄인다', () => {
    const { dir } = fixture();
    const abs = resolve(dir);
    const home = dirname(abs);
    const html = new ConductorWebServer({ stateDir: abs, minFoldMs: 0 }).snapshot(AT, home);
    expect(html).toContain(`~${sep}${abs.slice(home.length + 1)}`);
    expect(html).not.toContain(abs);
  });

  it('저장소 파일을 건드리지 않는다', () => {
    const { dir } = fixture();
    const before = snapshotTree(dir);
    shot(dir);
    expect(snapshotTree(dir)).toEqual(before);
  });
});
