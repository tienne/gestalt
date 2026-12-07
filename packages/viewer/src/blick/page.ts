import { VISUAL_CSS, SHARED_COMPONENT_CSS } from '#design-system/theme/css.js';
import {
  GRAPH_THEME_JS,
  THEME_POP_CSS,
  graphThemePicker,
} from '#design-system/theme/graph-theme.js';
import {
  THEME_BOOT_JS,
  THEME_BOOT_JS_SHA256,
  digestThemeCss,
} from '#design-system/theme/theme-color.js';
import { UI_CSS } from '#design-system/ui/css.js';
import { AGO_JS } from '#design-system/ui/script.js';
import { createHash } from 'node:crypto';
import { BLICK_CSS } from '#design-system/ui/blick/css.js';
import {
  BLICK_CAMERA_JS,
  BLICK_DETAIL_JS,
  BLICK_LIST_JS,
  BLICK_LIVE_JS,
} from '#design-system/ui/blick/client.js';
import type { BlickDetail } from './detail-model.js';
import { esc } from '#design-system/ui/blick/html.js';
import type { BlickList } from './list-model.js';
import { renderDetailTemplates } from '#design-system/ui/blick/render-detail.js';
import { renderListSection } from '#design-system/ui/blick/render-list.js';

export interface BlickPageOptions {
  /** db 파일이 없을 때 그 경로. 빈 목록 안내에 쓴다 */
  missingDb?: string;
  /** 목록 행마다 하나. 비우면 상세 없이 목록만 그린다 */
  details?: BlickDetail[];
  /** 서버가 띄운 화면이면 이 스탬프로 1초마다 바뀐 것만 받아 온다. 비우면 정적 화면이다 */
  liveStamp?: string;
  /** 이미 그려 둔 조각. 서버가 같은 접기에서 조각을 두 번 그리지 않게 넘긴다 */
  parts?: BlickParts;
}

/** 화면에 싣는 두 조각. 서버 화면은 상세를 열 때 따로 받아 와서 details가 비어 있다 */
export interface BlickParts {
  list: string;
  details: string;
}

/** 세션 화면만 쓰는 스크립트. 합친 페이지는 여기에 자기 갱신 스크립트를 붙여 세션 탭에 싣는다 */
export const BLICK_APP_SCRIPTS: readonly string[] = [
  BLICK_LIST_JS,
  BLICK_DETAIL_JS,
  BLICK_CAMERA_JS,
];

// 테마 부트는 head에서 먼저 돌아야 첫 화면이 깜빡이지 않는다. 나머지는 body 끝에 한 덩어리로 싣는다
const BODY_JS = [GRAPH_THEME_JS, AGO_JS, ...BLICK_APP_SCRIPTS, BLICK_LIVE_JS].join('\n');
const BODY_JS_SHA256 = createHash('sha256').update(BODY_JS, 'utf8').digest('base64');

const CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  `script-src 'sha256-${THEME_BOOT_JS_SHA256}' 'sha256-${BODY_JS_SHA256}'`,
  "connect-src 'self'",
  'img-src data:',
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** 세션 화면 CSS. 테마 토큰(digestThemeCss)은 빼 두어 합친 페이지가 한 번만 싣는다 */
export const BLICK_APP_CSS = `${UI_CSS}${THEME_POP_CSS}${SHARED_COMPONENT_CSS}${VISUAL_CSS}${BLICK_CSS}`;

const STYLE = `${digestThemeCss()}${BLICK_APP_CSS}`;

export function renderBlickParts(list: BlickList, opts: BlickPageOptions = {}): BlickParts {
  return {
    list: renderListSection(list, opts),
    details: renderDetailTemplates(opts.details ?? []),
  };
}

/**
 * 세션 화면의 뿌리 요소. head는 머리 오른쪽 끝에 붙는다. 혼자 뜨는 화면은 테마 선택기를,
 * 합친 페이지는 탭 링크와 선택기 자리를 넘긴다
 */
export function blickAppMarkup(list: BlickList, parts: BlickParts, head: string): string {
  const scope = list.repoRoot ? esc(list.repoRoot) : '모든 레포';
  return (
    `<div class="blick-app" id="blick-app">` +
    `<header class="blick-head"><h1>blick</h1><span class="blick-sub" title="${scope}">${scope}</span>${head}</header>` +
    `<main class="blick-main">${parts.list}<div id="blick-detail" class="blick-view" hidden></div>` +
    `<div id="blick-templates" hidden>${parts.details}</div></main>` +
    `</div>`
  );
}

/** blick 화면 한 장. liveStamp가 없으면 상세를 전부 실어 서버 없이도 열린다 */
export function renderBlickPage(list: BlickList, opts: BlickPageOptions = {}): string {
  const parts =
    opts.parts ??
    (opts.liveStamp !== undefined
      ? { list: renderListSection(list, opts), details: '' }
      : renderBlickParts(list, opts));
  const live =
    opts.liveStamp !== undefined
      ? ` data-blick-live data-blick-stamp="${esc(opts.liveStamp)}"${list.repoRoot ? ' data-blick-scoped' : ''}`
      : '';
  return (
    '<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<meta http-equiv="Content-Security-Policy" content="${CSP}"><meta name="referrer" content="no-referrer">` +
    `<title>blick</title><script>${THEME_BOOT_JS}</script><style>${STYLE}</style></head>` +
    `<body${live}>${blickAppMarkup(list, parts, graphThemePicker())}` +
    `<script>${BODY_JS}</script></body></html>`
  );
}
