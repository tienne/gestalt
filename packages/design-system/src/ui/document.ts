import { THEME_BOOT_JS } from '../theme/theme-color.js';
import { esc } from '../visual/render.js';
import { cspMeta } from './csp.js';

/** 속성 이름에서 값으로. `true`는 값 없는 속성(`data-blick-live`)이다. 적은 순서대로 찍는다 */
export type HtmlAttrs = Readonly<Record<string, string | true>>;

export interface HtmlDocumentOptions {
  /** `<html lang>`. 기본은 ko */
  lang?: string;
  /** `<html>`에 lang 뒤로 붙는 속성 */
  htmlAttrs?: HtmlAttrs;
  /** `<title>` 글자. escape로 이스케이프해서 넣는다 */
  title: string;
  /** `<meta name="generator">`. 생성기가 자기 파일인지 첫머리 글자로 가리는 화면만 쓴다 */
  generator?: string;
  /** meta로 싣는 CSP 정책 문자열. 응답 헤더로 보내는 화면은 비운다 */
  csp?: string;
  /** `<meta name="viewport">` 값. 기본은 width=device-width, initial-scale=1이고 노치 화면까지 칠하는 화면만 바꾼다 */
  viewport?: string;
  /** `<meta name="referrer">` 값. 기본은 no-referrer이고 false면 meta를 안 싣는다(서버가 헤더로 정하는 화면) */
  referrer?: string | false;
  /** title 뒤에 THEME_BOOT_JS를 싣는다. 해시로 열면 정책 script-src에 그 해시를, nonce로 열면 nonce를 같이 준다 */
  themeBoot?: boolean;
  /** 테마 부트 script에 붙일 nonce. 응답 헤더 CSP가 nonce로 여는 화면에서만 준다 */
  nonce?: string;
  /** 테마 부트 뒤 `</head>` 앞에 그대로 넣는 HTML(style, 다른 script, noscript) */
  head?: string;
  /** `<body>`에 붙는 속성 */
  bodyAttrs?: HtmlAttrs;
  /** `<body>` 안에 그대로 넣는 HTML */
  body: string;
  /** title과 속성 값 이스케이프. 화면이 자기 규칙(bidi 가드 등)을 쓰면 넘긴다 */
  escape?: (s: string) => string;
  /** 뼈대 요소 사이에 줄바꿈을 넣는다. 사람이 열어 읽는 파일로 남기는 화면이 쓴다. 기본은 한 줄로 잇는다 */
  lineBreaks?: boolean;
}

function attrs(list: HtmlAttrs | undefined, escape: (s: string) => string): string {
  if (!list) return '';
  return Object.entries(list)
    .map(([name, value]) => (value === true ? ` ${name}` : ` ${name}="${escape(value)}"`))
    .join('');
}

/**
 * HTML 문서 한 장의 뼈대. doctype, charset, (선택) generator, (선택) CSP meta, viewport, referrer meta, title,
 * 테마 부트 순으로 찍고 화면마다 다른 head 꼬리와 body를 끼운다. CSP meta는 정책이 그 뒤 요소에만 걸리므로
 * viewport, referrer, 테마 부트보다 앞에 둔다. 정책은 부르는 쪽이 buildCsp로 만들어 넘긴다
 */
export function htmlDocument(opts: HtmlDocumentOptions): string {
  const escape = opts.escape ?? esc;
  const referrer = opts.referrer ?? 'no-referrer';
  const nonce = opts.nonce !== undefined ? ` nonce="${escape(opts.nonce)}"` : '';
  const parts = [
    '<!doctype html>',
    `<html lang="${escape(opts.lang ?? 'ko')}"${attrs(opts.htmlAttrs, escape)}>`,
    '<head>',
    '<meta charset="utf-8">',
    opts.generator !== undefined
      ? `<meta name="generator" content="${escape(opts.generator)}">`
      : '',
    opts.csp !== undefined ? cspMeta(opts.csp) : '',
    `<meta name="viewport" content="${escape(opts.viewport ?? 'width=device-width, initial-scale=1')}">`,
    referrer !== false ? `<meta name="referrer" content="${escape(referrer)}">` : '',
    `<title>${escape(opts.title)}</title>`,
    opts.themeBoot ? `<script${nonce}>${THEME_BOOT_JS}</script>` : '',
    opts.head ?? '',
    '</head>',
    `<body${attrs(opts.bodyAttrs, escape)}>`,
    opts.body,
    '</body>',
    '</html>',
  ];
  return parts.filter((p) => p !== '').join(opts.lineBreaks ? '\n' : '');
}
