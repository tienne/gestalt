import { describe, expect, it } from 'vitest';
import { THEME_BOOT_JS } from '#design-system/theme/theme-color.js';
import { cspMeta } from '#design-system/ui/csp.js';
import { htmlDocument } from '#design-system/ui/document.js';

describe('htmlDocument', () => {
  it('뼈대를 정해진 순서로 찍는다', () => {
    const html = htmlDocument({
      title: '제목',
      csp: "default-src 'none'",
      themeBoot: true,
      head: '<style>a{}</style>',
      body: '<main></main>',
    });
    expect(html).toBe(
      '<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
        cspMeta("default-src 'none'") +
        '<meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<meta name="referrer" content="no-referrer">' +
        `<title>제목</title><script>${THEME_BOOT_JS}</script><style>a{}</style>` +
        '</head><body><main></main></body></html>',
    );
  });

  it('고르지 않은 meta와 테마 부트는 싣지 않는다', () => {
    const html = htmlDocument({ title: 't', referrer: false, body: '' });
    expect(html).not.toContain('Content-Security-Policy');
    expect(html).not.toContain('name="referrer"');
    expect(html).not.toContain('<script');
  });

  it('테마 부트에 nonce를 붙인다', () => {
    const html = htmlDocument({ title: 't', themeBoot: true, nonce: 'n0', body: '' });
    expect(html).toContain(`<script nonce="n0">${THEME_BOOT_JS}</script>`);
  });

  it('generator meta는 charset 바로 뒤에 둔다', () => {
    const html = htmlDocument({ title: 't', generator: 'gen', body: '' });
    expect(
      html.startsWith(
        '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="generator" content="gen">',
      ),
    ).toBe(true);
  });

  it('title과 속성 값을 이스케이프하고 값 없는 속성은 이름만 적는다', () => {
    const html = htmlDocument({
      lang: 'en',
      title: '<a & "b">',
      htmlAttrs: { 'data-x': 'a"b' },
      bodyAttrs: { 'data-live': true, 'data-stamp': '1<2' },
      body: '',
    });
    expect(html).toContain('<html lang="en" data-x="a&quot;b">');
    expect(html).toContain('<title>&lt;a &amp; &quot;b&quot;&gt;</title>');
    expect(html).toContain('<body data-live data-stamp="1&lt;2">');
  });

  it('줄바꿈을 고르면 뼈대 요소마다 한 줄씩 찍는다', () => {
    const html = htmlDocument({
      title: 't',
      csp: "default-src 'none'",
      referrer: false,
      body: '<p>x</p>',
      lineBreaks: true,
    });
    expect(html).toBe(
      [
        '<!doctype html>',
        '<html lang="ko">',
        '<head>',
        '<meta charset="utf-8">',
        cspMeta("default-src 'none'"),
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        '<title>t</title>',
        '</head>',
        '<body>',
        '<p>x</p>',
        '</body>',
        '</html>',
      ].join('\n'),
    );
  });

  it('줄바꿈을 고르면 선택 요소까지 전부 정해진 순서로 한 줄씩 찍는다', () => {
    const html = htmlDocument({
      title: 't',
      generator: 'gen',
      csp: "default-src 'none'",
      themeBoot: true,
      head: '<style>a{}</style>',
      bodyAttrs: { 'data-x': '1' },
      body: '<p>x</p>',
      lineBreaks: true,
    });
    expect(html).toBe(
      [
        '<!doctype html>',
        '<html lang="ko">',
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="generator" content="gen">',
        cspMeta("default-src 'none'"),
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        '<meta name="referrer" content="no-referrer">',
        '<title>t</title>',
        `<script>${THEME_BOOT_JS}</script>`,
        '<style>a{}</style>',
        '</head>',
        '<body data-x="1">',
        '<p>x</p>',
        '</body>',
        '</html>',
      ].join('\n'),
    );
  });

  it('nonce 값의 따옴표를 이스케이프한다', () => {
    const html = htmlDocument({ title: 't', themeBoot: true, nonce: 'a"b', body: '' });
    expect(html).toContain(`<script nonce="a&quot;b">${THEME_BOOT_JS}</script>`);
  });

  it('referrer 값을 문자열로 받으면 그 값을 싣는다', () => {
    const html = htmlDocument({ title: 't', referrer: 'same-origin', body: '' });
    expect(html).toContain('<meta name="referrer" content="same-origin">');
    expect(html).not.toContain('no-referrer');
  });

  it('viewport 값을 받으면 기본값 대신 그 값을 싣는다', () => {
    const html = htmlDocument({
      title: 't',
      viewport: 'width=device-width, viewport-fit=cover',
      body: '',
    });
    expect(html).toContain(
      '<meta name="viewport" content="width=device-width, viewport-fit=cover">',
    );
    expect(html).not.toContain('initial-scale');
  });

  it('빈 bodyAttrs는 속성 없는 body를 찍는다', () => {
    const html = htmlDocument({ title: 't', bodyAttrs: {}, body: '' });
    expect(html).toContain('<body></body>');
  });

  it('화면이 넘긴 이스케이프 규칙을 쓴다', () => {
    const html = htmlDocument({ title: 'x', escape: (s) => `[${s}]`, body: '' });
    expect(html).toContain('<title>[x]</title>');
  });
});
