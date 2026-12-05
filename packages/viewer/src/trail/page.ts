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
import { TRAIL_CSS } from './css.js';
import { TRAIL_CAMERA_JS, TRAIL_DETAIL_JS, TRAIL_LIST_JS, TRAIL_LIVE_JS } from './client.js';
import type { TrailDetail } from './detail-model.js';
import { esc } from './html.js';
import type { TrailList } from './list-model.js';
import { renderDetailTemplates } from './render-detail.js';
import { renderListSection } from './render-list.js';

export interface TrailPageOptions {
  /** db 파일이 없을 때 그 경로. 빈 목록 안내에 쓴다 */
  missingDb?: string;
  /** 목록 행마다 하나. 비우면 상세 없이 목록만 그린다 */
  details?: TrailDetail[];
  /** 서버가 띄운 화면이면 이 스탬프로 1초마다 바뀐 것만 받아 온다. 비우면 정적 화면이다 */
  liveStamp?: string;
  /** 이미 그려 둔 조각. 서버가 같은 접기에서 조각을 두 번 그리지 않게 넘긴다 */
  parts?: TrailParts;
}

/** 화면에 싣는 두 조각. 서버 화면은 상세를 열 때 따로 받아 와서 details가 비어 있다 */
export interface TrailParts {
  list: string;
  details: string;
}

// 테마 부트는 head에서 먼저 돌아야 첫 화면이 깜빡이지 않는다. 나머지는 body 끝에 한 덩어리로 싣는다
const BODY_JS = `${GRAPH_THEME_JS}\n${AGO_JS}\n${TRAIL_LIST_JS}\n${TRAIL_DETAIL_JS}\n${TRAIL_CAMERA_JS}\n${TRAIL_LIVE_JS}`;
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

const STYLE = `${digestThemeCss()}${UI_CSS}${THEME_POP_CSS}${SHARED_COMPONENT_CSS}${VISUAL_CSS}${TRAIL_CSS}`;

export function renderTrailParts(list: TrailList, opts: TrailPageOptions = {}): TrailParts {
  return {
    list: renderListSection(list, opts),
    details: renderDetailTemplates(opts.details ?? []),
  };
}

/** trail 화면 한 장. liveStamp가 없으면 상세를 전부 실어 서버 없이도 열린다 */
export function renderTrailPage(list: TrailList, opts: TrailPageOptions = {}): string {
  const scope = list.repoRoot ? esc(list.repoRoot) : '모든 레포';
  const parts =
    opts.parts ??
    (opts.liveStamp !== undefined
      ? { list: renderListSection(list, opts), details: '' }
      : renderTrailParts(list, opts));
  const live =
    opts.liveStamp !== undefined
      ? ` data-trail-live data-trail-stamp="${esc(opts.liveStamp)}"`
      : '';
  return (
    '<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<meta http-equiv="Content-Security-Policy" content="${CSP}"><meta name="referrer" content="no-referrer">` +
    `<title>trail</title><script>${THEME_BOOT_JS}</script><style>${STYLE}</style></head>` +
    `<body${live}><div class="trail-app" id="trail-app">` +
    `<header class="trail-head"><h1>trail</h1><span class="trail-sub" title="${scope}">${scope}</span>${graphThemePicker()}</header>` +
    `<main class="trail-main">${parts.list}<div id="trail-detail" class="trail-view" hidden></div>` +
    `<div id="trail-templates" hidden>${parts.details}</div></main>` +
    `</div><script>${BODY_JS}</script></body></html>`
  );
}
