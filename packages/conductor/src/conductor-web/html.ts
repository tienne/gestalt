import { buildCsp, cspHash } from '#design-system/ui/csp.js';
import { htmlDocument } from '#design-system/ui/document.js';
import {
  THEME_BOOT_JS,
  THEME_SWITCH_JS,
  digestThemeCss,
} from '#design-system/theme/theme-color.js';
import { THEME_POP_CSS, graphThemePicker } from '#design-system/theme/graph-theme.js';
import { escapeHtml, jsonForScript } from '#core/utils/html-escape.js';
import { ORDER_STATUS_ROLE } from '#design-system/theme/status.js';
import { SHARED_COMPONENT_CSS, VISUAL_CSS } from '#design-system/theme/css.js';
import { UI_CSS } from '#design-system/ui/css.js';
import { BLICK_LIST_CSS, BLICK_STAGE_CSS, BP_STACK_PX } from '#design-system/ui/blick/css.js';
import {
  BLICK_CAMERA_JS,
  BLICK_LIST_JS,
  BLICK_LIVE_JS,
  STAGE_CANVAS_JS,
} from '#design-system/ui/blick/client.js';
import { STATE_LABEL, type BlickState } from '#design-system/ui/blick/status.js';
import { FILTERS, type BlickRow } from '#design-system/ui/blick/view.js';
import { ORDER_STATUSES } from '../conductor/types.js';
import { BUCKET_LABEL, BUCKET_ORDER, SPINNER_BUCKET } from './list.js';

/** 서버가 모아 둔 목록 조각과 그때의 스탬프. 화면은 이 스탬프로 바뀐 것만 받아 온다 */
export interface BrowseView {
  list: string;
  stamp: string;
}

/** 파일로 뽑을 때 싣는 것. 상세 조각은 주문마다 하나씩 전부 싣고 뽑은 시각을 머리에 적는다 */
export interface BrowseSnapshot {
  list: string;
  /** 주문 id마다 renderDetailTemplate로 감싼 상세 조각 */
  details: readonly string[];
  at: Date;
}

// 홈 문구는 셸이 처음 그릴 때와 SCRIPT가 홈으로 돌아와 다시 그릴 때 같아야 해서 한 곳에 둔다.
// 파일 화면에는 검색칸이 없어 화면마다 문구가 다르다. SCRIPT가 모듈을 읽을 때 이 값을 박으므로 SCRIPT보다 위에 둔다
const HOME_LIVE = '왼쪽에서 주문을 고르거나 위에서 검색하세요.';
const HOME_FILE = '왼쪽에서 주문을 고르세요.';

/**
 * 컨덕터 결과 웹 뷰어의 페이지 한 장. 목록 조각은 처음부터 싣고 주문 상세는 열 때 `/api/detail`에서 받는다.
 * 검색과 주문 없는 파일, 작업 내용 탭은 `/api/*` JSON을 받아 그린다.
 *
 * 주문 제목, 요약, 경로 같은 값은 워커와 바깥이 적은 글자라 서버가 이스케이프해 조각에 싣거나 화면이 textContent로만 넣는다.
 * innerHTML로 넣는 건 서버가 그린 목록과 상세 조각, 마크다운 렌더러가 만든 본문 HTML뿐이다.
 * 스크립트는 nonce를 단 인라인(테마 부트, 목록 필터, 화면 본문, 실시간 갱신, 테마 선택기)뿐이고 바깥 자산을 끌어오지 않는다.
 * 조각에 실린 바깥 글자의 script는 서버가 이스케이프해 태그로 나가지 않는다. 페이지 CSP의 script-src는 이 nonce 하나만 받는다.
 */
export function renderBrowsePage(nonce: string, stateDir: string, view: BrowseView): string {
  return shell({ kind: 'live', nonce, stamp: view.stamp }, stateDir, view.list);
}

/**
 * 서버 없이 여는 결과 화면 한 장(`gestalt conductor browse --out`). 뽑은 시점에 멈추고 갱신하지 않는다.
 * 물을 서버가 없으니 주문 상세를 전부 template으로 싣고 갱신 스크립트와 검색 칸, 주문 없는 파일 링크는 뺀다.
 * refs 본문과 관련 파일 본문, 작업 내용 탭은 서버가 파일을 읽어 주는 자리라 안내 문구만 보인다.
 * nonce를 쓸 응답 헤더가 없어서 meta CSP가 인라인 스크립트를 해시로 하나씩 허락하고 바깥 연결은 막는다.
 */
export function renderBrowseSnapshot(stateDir: string, snap: BrowseSnapshot): string {
  return shell(
    { kind: 'file', at: snap.at, templates: snap.details.join('') },
    stateDir,
    snap.list,
  );
}

type ShellMode =
  | { kind: 'live'; nonce: string; stamp: string }
  | { kind: 'file'; at: Date; templates: string };

/** 주문 화면을 그릴 자리. 서버 화면은 상세를 열 때 받아 오고 파일은 상세를 전부 싣는다 */
export type BrowseAppMode = { kind: 'live' } | { kind: 'file'; at: Date; templates: string };

/**
 * 주문 화면의 머리와 본문. head는 머리 오른쪽 끝에 붙는다. 혼자 뜨는 화면은 테마 선택기를,
 * 합친 페이지는 탭 링크와 선택기 자리를 넘긴다
 */
export function browseAppMarkup(
  mode: BrowseAppMode,
  stateDir: string,
  list: string,
  head: string,
): string {
  const live = mode.kind === 'live';
  const search = live
    ? `<input id="q" data-scope="field" data-part="root" type="search" placeholder="요약과 refs 본문 검색 (Enter)" autocomplete="off">
  <label class="chk"><input id="q-body" type="checkbox" checked> 본문 포함</label>`
    : `<span class="muted small" title="뽑은 뒤로는 갱신하지 않아요">${snapshotLabel(mode.at)}에 뽑은 파일</span>`;
  const unlinked = live
    ? '\n    <a id="unlinked-link" class="unlinked" href="#unlinked">주문 없는 파일</a>'
    : '';
  return `<header class="top">
  <strong class="brand">컨덕터 결과</strong>
  ${search}
  <span class="muted small path" title="상태 저장소">${escapeHtml(stateDir)}</span>
  ${head}
</header>
<div class="layout">
  <aside class="side">
    <div class="filters">
      <select id="f-repo" data-scope="field" data-part="root"><option value="">모든 레포</option></select>
      <select id="f-status" data-scope="field" data-part="root"><option value="">모든 상태</option></select>
      <input id="f-since" data-scope="field" data-part="root" type="date" title="이 날 이후 갱신">
      <input id="f-issue" data-scope="field" data-part="root" type="text" placeholder="지라 키" autocomplete="off">
      <select id="f-group" data-scope="field" data-part="root" title="목록 묶기">
        <option value="state">기본 세 묶음</option>
        <option value="repo">레포별로 묶기</option>
        <option value="ticket">티켓, PR별로 묶기</option>
        <option value="date">날짜별로 묶기</option>
        <option value="status">상태별로 묶기</option>
        <option value="">묶지 않기</option>
      </select>
      <input id="f-text" data-scope="field" data-part="root" type="text" placeholder="목록 안에서 거르기" autocomplete="off">
    </div>
    <div id="count" class="muted small"></div>
    <div id="orders" class="orders" data-mode="state">${list}</div>${unlinked}
  </aside>
  <main id="main" class="main" tabindex="-1"><p class="muted">${live ? HOME_LIVE : HOME_FILE}</p></main>
</div>
<div id="blick-templates" hidden>${mode.kind === 'file' ? mode.templates : ''}</div>`;
}

function shell(mode: ShellMode, stateDir: string, list: string): string {
  const live = mode.kind === 'live' ? mode : undefined;
  const scriptAttr = live ? ` nonce="${live.nonce}"` : '';
  const app: BrowseAppMode =
    mode.kind === 'live'
      ? { kind: 'live' }
      : { kind: 'file', at: mode.at, templates: mode.templates };
  const scripts = pageScripts(mode.kind === 'live')
    .map((js) => `<script${scriptAttr}>${js}</script>`)
    .join('\n');
  return htmlDocument({
    title: '컨덕터 결과',
    // 서버 화면은 응답 헤더가 CSP와 리퍼러 정책을 정하고 파일은 meta로 싣는다
    csp: live ? undefined : snapshotCsp(),
    referrer: live ? false : 'no-referrer',
    themeBoot: true,
    nonce: live?.nonce,
    lineBreaks: true,
    head: `<style>${digestThemeCss()}${BROWSE_APP_CSS}</style>`,
    bodyAttrs: live ? { 'data-blick-live': true, 'data-blick-stamp': live.stamp } : undefined,
    escape: escapeHtml,
    body: `${browseAppMarkup(app, stateDir, list, graphThemePicker())}\n${scripts}`,
  });
}

// 파일 이름을 보고 언제 뽑았는지 모를 수 있어서 머리에 적는다. 목록과 상세 시각은 여는 쪽 시간대로 그려지니 뽑은 쪽 오프셋을 같이 적어 둘을 맞춰 읽게 한다
function snapshotLabel(at: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const off = -at.getTimezoneOffset();
  const zone = `UTC${off < 0 ? '-' : '+'}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`;
  return `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())} ${p(at.getHours())}:${p(at.getMinutes())} (${zone})`;
}

const STAGE_TWO_COL_PX = 640;

const STYLE = `
/* 글자 역할은 배경과 표면 위에서만 대비가 보장된다. 선택과 초점은 바탕을 칠하지 않고 왼쪽 강조선으로 보인다 */
:root { --side:var(--card); --code:var(--chip); --mark:inset 3px 0 0 var(--accent); }
* { box-sizing: border-box; }
body { margin:0; font: var(--gestalt-type-body-size)/var(--gestalt-type-body-line) -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Segoe UI", sans-serif; background:var(--bg); color:var(--fg); }
.top { display:flex; gap:var(--gestalt-gap-stack); align-items:center; padding:10px 16px; border-bottom:1px solid var(--line); position:sticky; top:0; background:var(--bg); z-index:1; }
.brand { white-space:nowrap; }
#q { flex:1; max-width:640px; }
.chk { white-space:nowrap; }
.layout { display:flex; height:calc(100vh - 49px); }
.side { width:340px; min-width:260px; border-right:1px solid var(--line); background:var(--side); display:flex; flex-direction:column; }
.filters { display:grid; grid-template-columns:1fr 1fr; gap:var(--gestalt-gap-inline); padding:10px; }
.filters [data-scope="field"] { width:100%; }
#count { padding:0 12px 6px; }
.unlinked { display:block; padding:10px 12px; border-top:1px solid var(--line); color:inherit; }
.main { flex:1; overflow:auto; padding:24px 40px 80px; }
.main h1 { font-size:var(--gestalt-type-title-size); line-height:var(--gestalt-type-title-line); letter-spacing:var(--gestalt-type-title-tracking); margin:0 0 8px; }
.meta { display:flex; flex-wrap:wrap; gap:var(--gestalt-gap-inline) 16px; color:var(--muted); margin-bottom:20px; }
${UI_CSS}${SHARED_COMPONENT_CSS}${VISUAL_CSS}${BLICK_LIST_CSS}${BLICK_STAGE_CSS}
/* 상세 칸은 사이드바 옆이라 Blick보다 좁다. 캔버스를 한 줄 위로 올리고 파일과 활동은 그 아래 두 칸으로 둔다 */
.order-stage { container-type:inline-size; }
.order-stage .blick-d-body { grid-template-columns:minmax(0,1fr) minmax(0,1fr); }
.order-stage .blick-canvas { grid-column:1/-1; }
/* 창이 Blick 상세가 쌓는 폭보다 좁으면 파일 칸과 활동 칸도 한 줄씩 쌓는다 */
@media (max-width:${BP_STACK_PX}px) { .order-stage .blick-d-body { grid-template-columns:minmax(0,1fr); } }
/* 창은 넓어도 사이드바를 뺀 상세 칸이 좁으면 두 칸이 각각 300px 아래로 줄어서 상세 칸 폭으로도 쌓는다 */
@container (max-width:${STAGE_TWO_COL_PX}px) { .order-stage .blick-d-body { grid-template-columns:minmax(0,1fr); } }
/* 목록은 실시간 갱신이 #blick-list째 갈아 끼운다. 세로 스크롤은 그 바깥 .orders가 맡아야 갈아 끼워도 위치가 남는다.
   position이 없으면 목록 안 숨김 글자(absolute)가 페이지를 기준으로 놓여 문서 높이를 늘린다 */
.orders { position:relative; overflow:auto; flex:1; padding:0 10px 10px; scroll-padding-top:calc(var(--gestalt-space-4) + var(--gestalt-space-2) + var(--gestalt-type-body-line) * var(--gestalt-type-caption-size) + var(--gestalt-stroke-thin)); }
.orders .blick-group-head th { position:sticky; top:0; z-index:1; background:var(--side); }
.orders .blick-link { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; }
.orders .blick-row.sel .blick-c-icon { box-shadow:var(--mark); }
.order-meta { display:flex; flex-wrap:wrap; gap:0 var(--gestalt-gap-inline); align-items:center; color:var(--muted); font-size:var(--gestalt-type-caption-size); }
/* 결정이 많이 쌓여도 주문 표가 밀려나지 않게 접어 두고 펼친 목록도 높이를 묶어 안에서 스크롤한다 */
.order-decisions { margin:0 0 var(--gestalt-space-3); padding:var(--gestalt-space-3); border:var(--gestalt-stroke-thin) solid var(--line); border-radius:var(--gestalt-radius-panel); }
.order-decisions summary { cursor:pointer; }
.order-decisions ul { list-style:none; margin:var(--gestalt-space-2) 0; padding:0; max-height:25vh; overflow:auto; }
.order-decisions li { display:flex; flex-wrap:wrap; gap:0 var(--gestalt-gap-inline); align-items:center; padding:var(--gestalt-space-1) 0; font-size:var(--gestalt-type-caption-size); }
.order-decisions li a { color:inherit; }
.order-decisions time { color:var(--muted); }
.order-decisions code { overflow-wrap:anywhere; }
.order-decisions .blick-notice { margin:0; }
/* 묶는 기준과 같은 값은 묶음 머리에 이미 있어서 행에서는 숨긴다 */
.orders[data-mode="repo"] [data-meta="repo"], .orders[data-mode="date"] [data-meta="date"], .orders[data-mode="ticket"] [data-meta="ticket"], .orders[data-mode="status"] [data-meta="status"] { display:none; }
.muted { color:var(--muted); }
.small { font-size:var(--gestalt-type-caption-size); }
section { margin:28px 0; }
section > h2 { font-size:var(--gestalt-type-body-size); border-bottom:1px solid var(--line); padding-bottom:4px; }
.timeline { list-style:none; padding:0; margin:0; border-left:2px solid var(--line); }
.timeline > li { padding:6px 0 12px 16px; position:relative; }
/* 보고 요약 안의 목록에 점이 겹쳐 찍히지 않게 바로 아래 항목만 잡는다 */
.timeline > li::before { content:""; position:absolute; left:-6px; top:12px; width:10px; height:10px; border-radius:50%; background:var(--line); }
.timeline > li.focus { background:var(--card); box-shadow:var(--mark); }
.summary { white-space:pre-wrap; margin-top:4px; }
.md { margin-top:4px; overflow-wrap:anywhere; }
.md > :first-child { margin-top:0; }
.md > :last-child { margin-bottom:0; }
.md h1, .md h2, .md h3, .md h4 { font-size:var(--gestalt-type-body-size); margin:12px 0 4px; border:0; padding:0; }
.md p, .md ul, .md ol { margin:4px 0; }
.vs-card.focus { outline:var(--gestalt-focus-ring); }
.work-box:focus:not(:focus-visible) { outline:none; }
#main:focus:not(:focus-visible) { outline:none; }
.body { overflow-wrap:anywhere; }
.body pre { background:var(--code); padding:10px; border-radius:var(--gestalt-radius-panel); overflow:auto; }
.body code { background:var(--code); padding:0 3px; border-radius:var(--gestalt-radius-tab); }
.body pre code { padding:0; }
.body blockquote { margin:0; padding-left:12px; border-left:3px solid var(--line); color:var(--muted); }
.raw { white-space:pre-wrap; font-family: ui-monospace, Menlo, monospace; font-size:var(--gestalt-type-caption-size); }
mark { background:var(--hl); color:inherit; }
.hits { list-style:none; padding:0; }
.hits li { padding:8px 0; border-bottom:1px solid var(--line); }
.hits a { color:inherit; }
.ex { font-size:var(--gestalt-type-body-size); overflow-wrap:anywhere; }
.order-head .vs-tabs { border-bottom:var(--gestalt-stroke-thin) solid var(--line); margin:0 0 var(--gestalt-space-4); }
.work-tl { list-style:none; padding:0; margin:0; font-size:var(--gestalt-type-body-size); }
.work-tl li { display:flex; gap:var(--gestalt-gap-inline); padding:3px 0; border-bottom:1px solid var(--line); }
.work-tl .at { color:var(--muted); white-space:nowrap; font-family: ui-monospace, Menlo, monospace; }
.work-tl .tool { font-weight:var(--gestalt-weight-semibold); white-space:nowrap; }
.work-tl .d { overflow-wrap:anywhere; font-family: ui-monospace, Menlo, monospace; }
.work-tl .bad { color:var(--gestalt-color-danger-text); }
.work-tl li.say { display:block; padding:6px 8px; background:var(--side); white-space:pre-wrap; overflow-wrap:anywhere; }
.work-lists { display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:var(--gestalt-gap-stack); margin:8px 0 12px; }
.work-lists ul { margin:4px 0; padding-left:18px; font-size:var(--gestalt-type-body-size); overflow-wrap:anywhere; }
.work-lists .files li::marker { color:var(--gestalt-color-diff-changed-text); }
.live::before { content:""; display:inline-block; width:8px; height:8px; margin-right:6px; border-radius:50%; background:var(--gestalt-color-success-text); vertical-align:1px; }
.top .path { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }
@media (max-width: 640px) {
  .top { flex-wrap:wrap; }
  .top .path { flex-basis:100%; order:3; }
  .layout { flex-direction:column; height:auto; }
  .side { width:auto; min-width:0; border-right:0; border-bottom:1px solid var(--line); }
  .orders { max-height:40vh; }
  .main { padding:16px 16px 60px; }
}
`;

/** 주문 화면 CSS. 테마 토큰(digestThemeCss)은 빼 두어 합친 페이지가 한 번만 싣는다 */
export const BROWSE_APP_CSS = `${STYLE}${THEME_POP_CSS}`;

const STATES = Object.keys(STATE_LABEL) as BlickState[];
// 칩마다 거르는 행 상태를 FILTERS에서 뽑는다. 손으로 다시 적으면 Blick 필터가 바뀔 때 browse 칩 개수만 어긋난다
const CHIP_STATES = Object.fromEntries(
  FILTERS.map((f) => [f.key, STATES.filter((s) => f.match({ state: s } as BlickRow))]),
);

/**
 * 화면 본문 스크립트. TS 템플릿 안에 있으니 백틱과 달러-중괄호를 쓰지 않는다.
 * 바깥 값은 전부 text()와 textContent로 넣는다.
 *
 * 목록 필터 칩은 BLICK_LIST_JS가, 1초 주기 갱신과 상세 받아 오기는 BLICK_LIVE_JS가 맡는다.
 * 이 스크립트는 둘 사이에 돌며 T.applyFilter를 감싸 묶는 방식과 select 필터를 더한다.
 * BLICK_LIVE_JS가 부르는 T.template, T.reindex, T.showDetail도 여기 둔다
 */
const SCRIPT = `(function () {
'use strict';
var T = window.gestaltBlick = window.gestaltBlick || { filter: 'all' };
var GROUP_KEY = 'conductor-results-group';
// 받아 둔 상세 조각 상한. 넘으면 먼저 받은 것부터 버리고 다시 열 때 새로 받는다
var MAX_TEMPLATES = 40;
// 파일로 뽑은 화면(body에 data-blick-live 없음)은 상세를 전부 싣고 물을 서버가 없다
var LIVE = document.body.hasAttribute('data-blick-live');
var OFFLINE = '파일로 뽑은 화면이라 여기서는 못 읽어요. gestalt conductor browse로 띄우면 보여요';
var HOME = LIVE ? ${jsonForScript(HOME_LIVE)} : ${jsonForScript(HOME_FILE)};
var CHIP_STATES = ${jsonForScript(CHIP_STATES)};
var STATUSES = ${jsonForScript(ORDER_STATUSES)};
var BUCKETS = ${jsonForScript(BUCKET_ORDER.map((k) => [k, BUCKET_LABEL[k]]))};
var SPINNER_BUCKET = ${jsonForScript(SPINNER_BUCKET)};
// 배지 색을 손으로 적으면 주문 상태 표가 바뀔 때 Orca 패널과 결과 웹이 다르게 칠한다. 같은 표에서 뽑는다
var ROLE = ${jsonForScript(ORDER_STATUS_ROLE)};
var route = { kind: 'home' };
var work = { gen: 0 };
function $(id) { return document.getElementById(id); }
function el(tag, cls, text) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = String(text);
  return e;
}
function add(parent) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) parent.appendChild(arguments[i]); return parent; }
function each(list, fn) { Array.prototype.forEach.call(list, fn); }
function pad(n) { return n < 10 ? '0' + n : String(n); }
function stamp(iso) {
  if (!iso) return '';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}
function getJson(url) {
  return fetch(url, { headers: { Accept: 'application/json' } }).then(function (r) {
    if (!r.ok) return r.text().then(function (t) { throw new Error(r.status + ' ' + t); });
    return r.json();
  });
}
function qs(obj) {
  var parts = [];
  Object.keys(obj).forEach(function (k) { if (obj[k]) parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(obj[k])); });
  return parts.length ? '?' + parts.join('&') : '';
}
function badge(status) {
  var role = Object.prototype.hasOwnProperty.call(ROLE, status) ? ROLE[status] : 'neutral';
  return el('span', 'vs-badge vs-badge-' + role, status);
}
function highlight(parent, text, start, len) {
  add(parent, document.createTextNode(text.slice(0, start)), el('mark', '', text.slice(start, start + len)), document.createTextNode(text.slice(start + len)));
  return parent;
}
// 서버는 시각을 ISO로 싣는다. 서버 시간대를 타지 않게 브라우저 시간대로 바꿔 보인다
function formatTimes(root) {
  if (!root) return;
  each(root.querySelectorAll('time[data-stamp]'), function (t) {
    var s = stamp(t.getAttribute('datetime'));
    t.textContent = t.getAttribute('data-stamp') === 'date' ? s.slice(0, 10) : s;
  });
}
function stopWork() { work.gen += 1; }
function setMain(nodes) {
  stopWork();
  var main = $('main');
  main.removeAttribute('data-order');
  main.textContent = '';
  nodes.forEach(function (n) { if (n) main.appendChild(n); });
  main.scrollTop = 0;
}
function fail(e) { setMain([el('p', 'muted', '불러오지 못했어요: ' + e.message)]); }

// ---- 목록 ----
function filters() {
  return { repo: $('f-repo').value, status: $('f-status').value, since: $('f-since').value, issue: $('f-issue').value.trim(), q: $('f-text').value.trim() };
}
function rows() { return Array.prototype.slice.call(document.querySelectorAll('#blick-list tr[data-id]')); }
function fillSelect(sel, values) {
  var joined = values.join('\\n');
  if (sel.getAttribute('data-values') === joined) return;
  sel.setAttribute('data-values', joined);
  var cur = sel.value;
  while (sel.options.length > 1) sel.remove(1);
  values.forEach(function (v) { var o = el('option', '', v); o.value = v; sel.appendChild(o); });
  sel.value = cur;
}
function groupMode() { return $('f-group').value; }
function groupOf(tr, mode) {
  if (mode === 'state') return tr.getAttribute('data-bucket') || '';
  if (mode === 'repo') return tr.getAttribute('data-repo') || '';
  if (mode === 'date') return stamp(tr.getAttribute('data-updated')).slice(0, 10);
  if (mode === 'status') return tr.getAttribute('data-status') || '';
  if (mode === 'ticket') return tr.getAttribute('data-issue') || tr.getAttribute('data-pr') || '';
  return '';
}
function bucketLabel(k) {
  for (var i = 0; i < BUCKETS.length; i++) if (BUCKETS[i][0] === k) return BUCKETS[i][1];
  return k;
}
// 값이 없는 행은 추정해 채우지 않고 없다고 보이게 묶는다. 키는 빈 값 그대로 둬서 다른 묶음과 섞이지 않는다
var EMPTY_GROUP = { repo: '레포 없음', ticket: '티켓 없음', date: '날짜 없음', status: '모름' };
function groupLabel(mode, k) {
  if (mode === 'state') return bucketLabel(k);
  return k || EMPTY_GROUP[mode] || '모름';
}
// 서버는 늘 기본 세 묶음으로 그린다. 다른 방식을 고르면 행을 옮겨 묶음을 다시 만든다.
// 묶음 안과 묶음 사이 순서는 갱신순이라 가장 최근 주문이 든 묶음부터 나온다
function regroup(mode) {
  var sec = $('blick-list');
  if (!sec || sec.getAttribute('data-empty') === 'true' || sec.getAttribute('data-mode') === mode) return;
  var table = sec.querySelector('table');
  if (!table) return;
  var cols = table.querySelectorAll('thead th').length || 2;
  var list = rows().sort(function (a, b) {
    var x = a.getAttribute('data-updated') || '', y = b.getAttribute('data-updated') || '';
    if (x !== y) return x < y ? 1 : -1;
    var i = a.getAttribute('data-id') || '', j = b.getAttribute('data-id') || '';
    return i < j ? -1 : i > j ? 1 : 0;
  });
  var keys = [], by = Object.create(null);
  if (mode === 'state') BUCKETS.forEach(function (b) { keys.push(b[0]); by[b[0]] = []; });
  list.forEach(function (tr) {
    var k = groupOf(tr, mode);
    if (!by[k]) { by[k] = []; keys.push(k); }
    by[k].push(tr);
  });
  each(table.querySelectorAll('tbody'), function (tb) { tb.remove(); });
  keys.forEach(function (k) {
    var rs = by[k];
    if (!rs.length) return;
    var tb = el('tbody', 'blick-group');
    tb.setAttribute('data-group', mode === 'state' ? k : mode ? mode + ':' + k : 'all');
    if (mode) {
      var head = el('tr', 'blick-group-head'), th = el('th');
      th.setAttribute('colspan', String(cols));
      th.setAttribute('scope', 'rowgroup');
      if (mode === 'state' && k === SPINNER_BUCKET) {
        var spin = el('span', 'vs-activity');
        spin.setAttribute('aria-hidden', 'true');
        th.appendChild(spin);
      }
      add(th, document.createTextNode(groupLabel(mode, k) + ' '), el('span', 'blick-count', rs.length));
      tb.appendChild(add(head, th));
    }
    rs.forEach(function (tr) { tb.appendChild(tr); });
    table.appendChild(tb);
  });
  sec.setAttribute('data-mode', mode);
}
function localDay(v) {
  var m = /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(v);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : null;
}
function matcher() {
  var f = filters(), since = f.since ? localDay(f.since) : null, q = f.q.toLowerCase();
  return function (tr) {
    if (f.repo && tr.getAttribute('data-repo') !== f.repo) return false;
    if (f.status && tr.getAttribute('data-status') !== f.status) return false;
    if (f.issue && tr.getAttribute('data-issue') !== f.issue) return false;
    if (since !== null && Date.parse(tr.getAttribute('data-updated')) < since) return false;
    if (!q) return true;
    var a = tr.querySelector('a.blick-link');
    return [tr.getAttribute('data-id'), a ? a.textContent : '', tr.getAttribute('data-repo'), tr.getAttribute('data-issue'), tr.getAttribute('data-pr')]
      .some(function (v) { return String(v || '').toLowerCase().indexOf(q) >= 0; });
  };
}
function markSelected() {
  var id = route.kind === 'order' ? route.id : null;
  rows().forEach(function (tr) {
    var on = tr.getAttribute('data-id') === id, a = tr.querySelector('a.blick-link');
    tr.classList.toggle('sel', on);
    if (!a) return;
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}
// 칩 필터(BLICK_LIST_JS) 위에 묶는 방식과 select 필터를 더한다. 실시간 갱신이 목록을 갈아 끼운 뒤에도 이 함수를 부르므로
// 고른 묶음과 필터가 새 목록에 그대로 다시 걸린다
var chipFilter = T.applyFilter;
T.applyFilter = function (f) {
  regroup(groupMode());
  chipFilter(f);
  var ok = matcher(), all = rows(), shown = 0, chips = {}, repos = [], present = {};
  Object.keys(CHIP_STATES).forEach(function (k) { chips[k] = 0; });
  all.forEach(function (tr) {
    var repo = tr.getAttribute('data-repo') || '';
    if (repos.indexOf(repo) < 0) repos.push(repo);
    present[tr.getAttribute('data-status')] = true;
    if (!ok(tr)) { tr.hidden = true; return; }
    var s = tr.getAttribute('data-state');
    Object.keys(CHIP_STATES).forEach(function (k) { if (CHIP_STATES[k].indexOf(s) >= 0) chips[k] += 1; });
    if (!tr.hidden) shown += 1;
  });
  each(document.querySelectorAll('#blick-list tbody[data-group]'), function (tb) {
    var n = tb.querySelectorAll('tr[data-id]:not([hidden])').length, c = tb.querySelector('.blick-count');
    tb.hidden = n === 0;
    if (c) c.textContent = String(n);
  });
  each(document.querySelectorAll('#blick-list [data-filter]'), function (chip) {
    var c = chip.querySelector('.blick-chip-count'), k = chip.getAttribute('data-filter');
    if (c && Object.prototype.hasOwnProperty.call(chips, k)) c.textContent = String(chips[k]);
  });
  fillSelect($('f-repo'), repos.sort());
  fillSelect($('f-status'), STATUSES.filter(function (s) { return present[s]; }));
  $('count').textContent = '주문 ' + shown + '개 / 전체 ' + all.length + '개';
  var sec = $('blick-list'), unlinked = sec ? sec.getAttribute('data-unlinked') : null, link = $('unlinked-link');
  if (link) link.textContent = '주문 없는 파일' + (unlinked !== null ? ' (' + unlinked + ')' : '');
  formatTimes(sec);
  markSelected();
};

// ---- 상세 ----
var index = null;
T.reindex = function () {
  index = new Map();
  var box = $('blick-templates');
  if (!box) return;
  // 상한은 서버에서 받아 쌓이는 조각을 덜어내는 것이다. 파일로 뽑은 화면은 실린 조각이 전부라 지우면 다시 못 연다
  var ts = box.querySelectorAll('template[data-detail]'), extra = LIVE ? ts.length - MAX_TEMPLATES : 0;
  each(ts, function (t) {
    var id = t.getAttribute('data-detail');
    if (extra > 0 && id !== T.current) { t.remove(); extra -= 1; return; }
    index.set(id, t);
  });
};
T.template = function (id) {
  var t = index ? index.get(id) : null;
  if (!t || !t.isConnected) { T.reindex(); t = index.get(id); }
  return t || null;
};
function note(text, cls) {
  setMain([el('p', 'muted ' + cls, text)]);
  $('main').firstChild.setAttribute('role', 'status');
}
function offlineNote() {
  var p = el('p', 'muted', OFFLINE);
  p.setAttribute('role', 'status');
  return p;
}
function loadBody(d) {
  if (d.hasAttribute('data-loaded')) return;
  var body = d.querySelector('.body'), url = d.getAttribute('data-body');
  if (!body || !url) return;
  d.setAttribute('data-loaded', '');
  if (!LIVE) { body.textContent = ''; body.appendChild(offlineNote()); return; }
  body.textContent = '불러오는 중…';
  getJson(url).then(function (b) {
    body.textContent = '';
    if (b.truncated) body.appendChild(el('p', 'muted small', '파일이 커서 앞 ' + Math.round(b.text.length / 1024) + 'KB만 보여요 (전체 ' + Math.round(b.size / 1024) + 'KB)'));
    if (b.renderSkipped) body.appendChild(el('p', 'muted small', '문서가 커서 마크다운으로 그리지 않고 원문으로 보여요'));
    if (typeof b.html !== 'string') {
      body.appendChild(el('pre', '', b.text));
      return;
    }
    var rendered = el('div');
    // 서버의 마크다운 렌더러가 이스케이프를 마친 HTML이다
    rendered.innerHTML = b.html;
    body.appendChild(rendered);
    var raw = el('details');
    add(raw, el('summary', 'muted small', '원문'), el('div', 'raw', b.text));
    body.appendChild(raw);
  }).catch(function (e) {
    body.textContent = '못 읽었어요: ' + e.message;
    // 다시 펼치면 새로 읽게 둔다
    d.removeAttribute('data-loaded');
  });
}
function openBody(d) { if (!d) return; d.open = true; loadBody(d); }
// 같은 상세를 다시 그릴 때 펼친 카드와 읽어 둔 본문, 스크롤, 초점을 담아 두었다 되돌린다
function keep(main) {
  var k = { top: main.scrollTop, seen: {}, open: {}, bodies: {}, focus: null };
  each(main.querySelectorAll('details[data-keep]'), function (d) {
    var key = d.getAttribute('data-keep'), b = d.querySelector('.body');
    k.seen[key] = true;
    if (d.open) k.open[key] = true;
    if (d.hasAttribute('data-loaded') && b) k.bodies[key] = b;
  });
  var a = document.activeElement;
  if (a && a.closest && main.contains(a)) {
    var tab = a.closest('[data-tab]'), card = a.closest('details[data-keep]');
    if (tab) k.focus = { tab: tab.getAttribute('data-tab') };
    // 단계 캔버스 안의 초점은 T.stageKeep이 따로 담고 T.stagePut이 되돌린다
    else if (a.closest('#blick-detail')) k.focus = { stage: true };
    else if (a.closest('.work-box')) k.focus = { work: true };
    else if (card) k.focus = { keep: card.getAttribute('data-keep') };
    else k.focus = { main: true };
  }
  return k;
}
function put(main, k) {
  var target = null;
  each(main.querySelectorAll('details[data-keep]'), function (d) {
    var key = d.getAttribute('data-keep');
    if (k.focus && k.focus.keep === key) target = d.querySelector('summary');
    if (!k.seen[key]) return;
    var old = k.bodies[key], fresh = d.querySelector('.body');
    // 펼치기 전에 읽어 둔 본문부터 옮긴다. 펼치면 toggle이 돌아 본문을 또 받아 온다
    if (old && fresh) { fresh.parentNode.replaceChild(old, fresh); d.setAttribute('data-loaded', ''); }
    d.open = !!k.open[key];
    if (d.open) loadBody(d);
  });
  if (k.focus && k.focus.tab) each(main.querySelectorAll('[data-tab]'), function (t) { if (t.getAttribute('data-tab') === k.focus.tab) target = t; });
  if (k.focus && k.focus.work) target = main.querySelector('.work-box');
  // 되돌릴 자리가 사라졌으면 초점이 body로 떨어지지 않게 main에 둔다
  if (!target && k.focus && !k.focus.stage) target = main;
  main.scrollTop = k.top;
  if (target && target.focus) target.focus({ preventScroll: true });
}
function focusTarget(main, f) {
  var t = null;
  if (f.type === 'report') t = $('report-' + f.n);
  else if (f.type === 'ref') {
    t = $('ref-' + f.n);
    if (t && f.entry !== undefined) {
      each(t.querySelectorAll('details[data-entry]'), function (e) { if (Number(e.getAttribute('data-entry')) === f.entry) openBody(e); });
    } else if (t && t.tagName === 'DETAILS') openBody(t);
  } else if (f.type === 'file') {
    t = $('file-' + f.key);
    openBody(t);
  }
  if (!t) return;
  t.classList.add('focus');
  if (t.scrollIntoView) t.scrollIntoView({ block: 'center' });
}
function paint(id, refresh, res) {
  var main = $('main'), tpl = T.template(id);
  if (!tpl) {
    var cls = res === 'error' ? 'detail-error' : 'detail-missing';
    // 같은 안내가 떠 있으면 다시 그리지 않는다. 갈아 끼우면 화면 읽기 프로그램이 같은 문장을 또 읽는다
    if (refresh && main.querySelector('.' + cls)) return;
    note(res === 'error' ? '상세를 불러오지 못했어요. 잠시 뒤 다시 열어 주세요' : '이 주문을 찾을 수 없어요: ' + id, cls);
    return;
  }
  var same = refresh && main.getAttribute('data-order') === id;
  var k = same ? keep(main) : null;
  var ks = same && typeof T.stageKeep === 'function' ? T.stageKeep(main) : null;
  var box = same && route.tab === 'work' ? main.querySelector('.work-box') : null;
  main.textContent = '';
  main.appendChild(tpl.content.cloneNode(true));
  main.setAttribute('data-order', id);
  each(main.querySelectorAll('[data-tab]'), function (t) {
    if (t.getAttribute('data-tab') === route.tab) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  if (route.tab === 'work') {
    var result = main.querySelector('.order-result');
    if (result) result.remove();
    if (!box) {
      box = el('div', 'work-box');
      // 다시 읽기 버튼이 지워질 때 키보드 포커스를 받을 자리다
      box.tabIndex = -1;
      box.appendChild(el('p', 'muted', '읽는 중…'));
    }
    main.appendChild(box);
    loadWork(id, box);
  } else stopWork();
  formatTimes(main);
  if (k) put(main, k);
  else {
    main.scrollTop = 0;
    if (route.focus) focusTarget(main, route.focus);
  }
  if (typeof T.stagePut === 'function') T.stagePut(main, ks, main);
  if (typeof T.onDetail === 'function') T.onDetail(main, !!refresh);
  markSelected();
}
// 실시간 갱신(BLICK_LIVE_JS)이 보던 주문의 해시가 바뀌면 refresh로 부른다. 조각이 없거나 낡았으면 받아 온 뒤 그린다
T.showDetail = function (id, refresh) {
  if (route.kind !== 'order' || route.id !== id) return;
  T.current = id;
  if (!LIVE) return paint(id, refresh);
  var ready = typeof T.loadDetail === 'function' && typeof T.staleDetail === 'function';
  if (!ready || T.staleDetail(id)) {
    if (!refresh) note('불러오는 중이에요', 'detail-loading');
    // 갱신 스크립트는 이 스크립트 뒤에 돈다. 처음 열 때는 그 스크립트 끝에서 다시 불러 받아 온다
    if (!ready) return;
    T.loadDetail(id).then(function (r) { if (r !== 'stale' && T.current === id && route.id === id) paint(id, refresh, r); });
    return;
  }
  paint(id, refresh);
};

// ---- 작업 내용 ----
var SOURCE_LABEL = { transcript: '트랜스크립트', summary: '저장한 요약', none: '기록 없음' };
var TASK_MARK = { completed: '✓', in_progress: '▸', pending: '·' };
function clock(iso) {
  var d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}
function listBlock(title, items, cls) {
  var b = el('div', cls);
  b.appendChild(el('div', 'small muted', title));
  var ul = el('ul');
  items.forEach(function (t) { ul.appendChild(el('li', '', t)); });
  if (!items.length) ul.appendChild(el('li', 'muted', '없음'));
  return add(b, ul);
}
function workSection(s) {
  var sec = el('section');
  sec.appendChild(el('h2', '', s.attempt + '회차 · ' + s.workerId));
  var meta = el('div', 'meta small');
  add(meta, badge(s.status), el('span', '', '시작 ' + stamp(s.startedAt)), el('span', '', '출처 ' + (SOURCE_LABEL[s.source] || s.source)));
  if (s.partial) meta.appendChild(el('span', '', '앞부분은 건너뛰고 읽었어요'));
  sec.appendChild(meta);
  var lists = el('div', 'work-lists');
  if (s.tasks) lists.appendChild(listBlock('todo', s.tasks.map(function (t) { return (TASK_MARK[t.status] || '·') + ' ' + t.title; })));
  lists.appendChild(listBlock('서브에이전트', s.subagents.map(function (a) { return a.name + ' · ' + a.state; })));
  if (s.changedFiles) lists.appendChild(listBlock('고친 파일 (' + s.changedFiles.length + ')', s.changedFiles, 'files'));
  sec.appendChild(lists);
  var tl = s.timeline.map(function (t) { return { at: t.at, tool: t }; })
    .concat(s.texts.map(function (x) { return { at: x.at, text: x.text }; }))
    .sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; });
  if (!tl.length) { sec.appendChild(el('p', 'muted', s.source === 'none' ? '트랜스크립트도 저장한 요약도 없어요' : '아직 기록이 없어요')); return sec; }
  var ul = el('ul', 'work-tl');
  tl.forEach(function (r) {
    if (r.text !== undefined) { ul.appendChild(el('li', 'say', r.text)); return; }
    var t = r.tool;
    var li = el('li');
    add(li, el('span', 'at', clock(t.at)), el('span', 'tool' + (t.ok === false ? ' bad' : ''), (t.ok === false ? '✗ ' : '') + t.tool), el('span', 'd', t.detail));
    if (typeof t.ms === 'number') li.appendChild(el('span', 'at', (t.ms / 1000).toFixed(1) + 's'));
    ul.appendChild(li);
  });
  sec.appendChild(ul);
  return sec;
}
// 주기를 따로 두지 않는다. 열 때 한 번 읽고 트랜스크립트가 자라 상세 해시가 바뀌면 paint가 다시 부른다
function loadWork(id, box) {
  stopWork();
  if (!LIVE) { box.textContent = ''; box.appendChild(offlineNote()); return; }
  // 화면을 옮기면 세대가 바뀐다. 늦게 온 옛 응답은 새 화면을 건드리지 않는다
  var gen = work.gen;
  getJson('/api/orders/' + encodeURIComponent(id) + '/work').then(function (d) {
    if (gen !== work.gen || T.current !== id || !box.isConnected) return;
    var main = $('main');
    var top = main.scrollTop;
    var atEnd = top + main.clientHeight >= main.scrollHeight - 40;
    box.textContent = '';
    if (!d.sections.length) box.appendChild(el('p', 'muted', '이 주문에는 워커가 없어요'));
    d.sections.forEach(function (s) { box.appendChild(workSection(s)); });
    if (d.live) box.appendChild(el('p', 'muted small live', '도는 중이에요. 트랜스크립트가 자라면 이어서 읽어요'));
    main.scrollTop = atEnd && d.live ? main.scrollHeight : top;
  }).catch(function (e) {
    if (gen !== work.gen) return;
    var msg = box.querySelector('.work-error');
    if (!msg) {
      msg = box.insertBefore(el('p', 'muted small work-error'), box.firstChild);
      msg.setAttribute('role', 'status');
    }
    msg.textContent = '못 읽었어요: ' + e.message;
    // 문구 안에 두면 다음 실패 때 textContent로 덮여 사라져서 형제로 둔다
    if (box.querySelector('.work-retry')) return;
    var retry = el('button', 'work-retry', '다시 읽기');
    retry.type = 'button';
    retry.setAttribute('data-scope', 'button');
    retry.setAttribute('data-part', 'root');
    retry.addEventListener('click', function () {
      // 요청 중에 또 누르면 응답이 둘로 갈라져서 막아 둔다. 다시 실패하면 위에서 새 버튼을 단다
      retry.remove();
      msg.textContent = '다시 읽는 중이에요';
      box.focus();
      loadWork(id, box);
    });
    msg.after(retry);
  });
}

// ---- 검색과 주문 없는 파일 ----
function bodyCard(title, url, focus) {
  var d = el('details', 'vs-card' + (focus ? ' focus' : ''));
  var s = el('summary');
  if (typeof title === 'string') s.textContent = title; else s.appendChild(title);
  d.setAttribute('data-body', url);
  add(d, s, el('div', 'body'));
  return d;
}
function showUnlinked(focusKey) {
  getJson('/api/unlinked').then(function (d) {
    if (route.kind !== 'unlinked') return;
    var nodes = [el('h1', '', '주문 없는 파일'), el('p', 'muted', '상태 저장소에 있지만 어느 주문 보고에도 안 걸리고 이름에 주문 id도 없는 파일 ' + d.files.length + '개')];
    d.files.forEach(function (f) {
      var label = el('span');
      add(label, el('span', '', f.rel), el('span', 'muted small', '  ' + stamp(f.mtime) + '  ' + Math.max(1, Math.round(f.size / 1024)) + 'KB'));
      var c = bodyCard(label, '/api/file?id=' + encodeURIComponent(f.key), f.key === focusKey);
      c.id = 'file-' + f.key;
      nodes.push(c);
    });
    setMain(nodes);
    var t = focusKey ? $('file-' + focusKey) : null;
    if (t) { openBody(t); t.scrollIntoView({ block: 'center' }); }
  }).catch(fail);
}
function hitHref(h) {
  if (!h.orderId) return '#unlinked/' + encodeURIComponent(h.fileKey || '');
  var base = '#order/' + encodeURIComponent(h.orderId);
  if (h.source === 'summary') return base + '/report/' + h.reportIndex;
  if (h.source === 'ref') return base + '/ref/' + h.refIndex + (h.entryIndex !== undefined ? '/' + h.entryIndex : '');
  if (h.source === 'file') return base + '/file/' + encodeURIComponent(h.fileKey);
  return base;
}
var WHERE = { title: '제목', summary: '요약', ref: '참조', file: '파일' };
function showSearch(q) {
  $('q').value = q;
  var f = filters();
  var params = { q: q, repo: f.repo, status: f.status, since: f.since, issue: f.issue, body: $('q-body').checked ? '' : '0' };
  setMain([el('p', 'muted', '찾는 중…')]);
  getJson('/api/search' + qs(params)).then(function (d) {
    if (route.kind !== 'search' || route.q !== q) return;
    var count = d.total > d.hits.length ? '전체 ' + d.total + '건 중 ' + d.hits.length + '건만 보여요' : d.total + '건';
    var partial = d.partialFiles ? '. 큰 파일은 앞부분만 찾았어요' : '';
    var nodes = [el('h1', '', '"' + d.query + '" 검색'), el('p', 'muted', count + partial)];
    var ul = el('ul', 'hits');
    d.hits.forEach(function (h) {
      var li = el('li');
      var a = el('a');
      a.href = hitHref(h);
      add(a, el('strong', '', h.title));
      var meta = el('div', 'muted small', (h.orderId ? h.orderId + '  ' + h.repo + '  ' : '주문 없음  ') + stamp(h.at) + '  ' + (WHERE[h.source] || h.source) + (h.reportIndex ? ' #' + h.reportIndex : '') + (h.source === 'ref' || h.source === 'file' ? '  ' + h.where + (h.line ? ':' + h.line : '') : '') + (h.moreInFile ? '  이 파일에 ' + h.moreInFile + '건 더' : ''));
      add(li, a, meta, highlight(el('div', 'ex'), h.excerpt, h.matchStart, h.matchLength));
      ul.appendChild(li);
    });
    nodes.push(ul);
    setMain(nodes);
  }).catch(fail);
}

// ---- 라우팅 ----
function parseRoute() {
  var parts = location.hash.replace(/^#/, '').split('/').map(function (p) { try { return decodeURIComponent(p); } catch (e) { return ''; } });
  if (parts[0] === 'order' && parts[1]) {
    var focus = null;
    if (parts[2] === 'report') focus = { type: 'report', n: Number(parts[3]) };
    else if (parts[2] === 'ref') focus = { type: 'ref', n: Number(parts[3]), entry: parts[4] !== undefined ? Number(parts[4]) : undefined };
    else if (parts[2] === 'file') focus = { type: 'file', key: parts[3] };
    return { kind: 'order', id: parts[1], tab: parts[2] === 'work' ? 'work' : 'result', focus: focus };
  }
  if (parts[0] === 'unlinked') return { kind: 'unlinked', key: parts[1] };
  if (parts[0] === 'search' && parts[1]) return { kind: 'search', q: parts[1] };
  return { kind: 'home' };
}
function onRoute() {
  route = parseRoute();
  if (route.kind === 'order') { T.showDetail(route.id, false); markSelected(); return; }
  T.current = null;
  markSelected();
  if (!LIVE && (route.kind === 'unlinked' || route.kind === 'search')) return setMain([offlineNote()]);
  if (route.kind === 'unlinked') return showUnlinked(route.key);
  if (route.kind === 'search') return showSearch(route.q);
  setMain([el('p', 'muted', HOME)]);
}

// toggle은 버블링하지 않아서 캡처로 받는다. 본문 카드는 펼칠 때 처음 한 번만 읽는다
document.addEventListener('toggle', function (e) {
  var d = e.target;
  if (d && d.matches && d.matches('#main details[data-body]') && d.open) loadBody(d);
}, true);
if ($('q')) $('q').addEventListener('keydown', function (e) {
  if (e.key !== 'Enter') return;
  var q = $('q').value.trim();
  if (!q) return;
  var next = '#search/' + encodeURIComponent(q);
  if (location.hash === next) showSearch(q); else location.hash = next;
});
function refilter() { T.applyFilter(T.filter); }
['f-repo', 'f-status', 'f-since'].forEach(function (id) { $(id).addEventListener('change', refilter); });
['f-issue', 'f-text'].forEach(function (id) { $(id).addEventListener('input', refilter); });
// 고른 묶는 방식은 브라우저에만 남긴다. 저장한 값이 지금 선택지에 없으면 기본 세 묶음으로 둔다
try {
  var saved = localStorage.getItem(GROUP_KEY);
  if (saved !== null && Array.prototype.some.call($('f-group').options, function (o) { return o.value === saved; })) $('f-group').value = saved;
} catch (e) {}
$('orders').setAttribute('data-mode', groupMode());
$('f-group').addEventListener('change', function () {
  try { localStorage.setItem(GROUP_KEY, groupMode()); } catch (e) {}
  $('orders').setAttribute('data-mode', groupMode());
  refilter();
});
window.addEventListener('hashchange', onRoute);
refilter();
onRoute();
})();`;

/** 주문 화면만 쓰는 스크립트. 합친 페이지는 여기에 자기 갱신 스크립트를 붙여 주문 탭에 싣는다 */
export const BROWSE_APP_SCRIPTS: readonly string[] = [
  BLICK_LIST_JS,
  SCRIPT,
  BLICK_CAMERA_JS,
  STAGE_CANVAS_JS,
];

// 파일에는 갱신 스크립트를 싣지 않는다. 물을 서버가 없다
function pageScripts(live: boolean): readonly string[] {
  return [...BROWSE_APP_SCRIPTS, ...(live ? [BLICK_LIVE_JS] : []), THEME_SWITCH_JS];
}
let snapshotCspCache: string | undefined;
function snapshotCsp(): string {
  snapshotCspCache ??= buildCsp({
    'default-src': ["'none'"],
    'style-src': ["'unsafe-inline'"],
    'script-src': [THEME_BOOT_JS, ...pageScripts(false)].map(cspHash),
    'connect-src': ["'none'"],
    'img-src': ['data:'],
    'base-uri': ["'none'"],
    'form-action': ["'none'"],
  });
  return snapshotCspCache;
}
