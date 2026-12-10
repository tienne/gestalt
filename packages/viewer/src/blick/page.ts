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
import type {
  BlickProjection,
  BlickView,
  ProjectionGroupView,
  ProjectionItemView,
} from './projection-view.js';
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

const pv = (name: string) => `var(--gestalt-color-${name})`;

const PROJECTION_CSS =
  `.proj-main{display:grid;grid-template-columns:minmax(0,1fr) minmax(240px,320px);gap:var(--gestalt-gap-stack);padding:var(--gestalt-space-4) var(--gestalt-space-6)}` +
  `.proj-canvas{overflow:auto;border:var(--gestalt-stroke-thin) solid ${pv('border')};border-radius:var(--gestalt-radius-panel);background:${pv('surface')}}` +
  `.proj-canvas svg{display:block}` +
  `.proj-canvas [data-item]{cursor:pointer}` +
  `.proj-canvas rect.is-picked{stroke:${pv('accent-fill')};stroke-width:calc(var(--gestalt-stroke-base) * 2)}` +
  `.proj-canvas text.is-picked{font-weight:var(--gestalt-weight-bold)}` +
  `.proj-side{display:flex;flex-direction:column;gap:var(--gestalt-space-2);min-width:0}` +
  `.proj-meta{margin:0;color:${pv('text-muted')};font-size:var(--gestalt-type-caption-size);font-family:var(--gestalt-font-mono);overflow-wrap:anywhere}` +
  `.proj-count{margin:0;display:flex;align-items:center;gap:var(--gestalt-gap-inline)}` +
  `.proj-items{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:var(--gestalt-space-1);overflow:auto}` +
  `.proj-items label{display:flex;align-items:flex-start;gap:var(--gestalt-space-2);cursor:pointer;overflow-wrap:anywhere}` +
  `.proj-body{display:flex;flex-direction:column;min-width:0}` +
  `.proj-sub{display:flex;flex-wrap:wrap;gap:var(--gestalt-gap-inline)}` +
  `.proj-kind,.proj-change{color:${pv('text-muted')};font-size:var(--gestalt-type-caption-size);font-family:var(--gestalt-font-mono)}` +
  `.proj-empty{padding:var(--gestalt-space-6);color:${pv('text-muted')}}` +
  `.proj-canvas [data-group]{cursor:pointer}` +
  `.proj-groups{display:flex;flex-direction:column;gap:var(--gestalt-space-2);overflow:auto}` +
  `.proj-group{border:var(--gestalt-stroke-thin) solid ${pv('border')};border-radius:var(--gestalt-radius-panel);padding:var(--gestalt-space-1) var(--gestalt-space-2)}` +
  `.proj-group>summary{cursor:pointer;display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--gestalt-gap-inline);overflow-wrap:anywhere}` +
  `.proj-group>summary b{font-weight:var(--gestalt-weight-bold)}` +
  `.proj-group .proj-items{padding-top:var(--gestalt-space-1)}` +
  `.proj-n{font-size:var(--gestalt-type-caption-size);font-family:var(--gestalt-font-mono)}` +
  `.proj-n.is-added{color:${pv('diff-added-text')}}.proj-n.is-removed{color:${pv('diff-removed-text')}}` +
  `.proj-n.is-changed{color:${pv('diff-changed-text')}}.proj-n.is-muted{color:${pv('text-muted')}}` +
  `.proj-fields{list-style:none;margin:0 0 0 var(--gestalt-space-6);padding:0;color:${pv('text-muted')};font-size:var(--gestalt-type-caption-size);font-family:var(--gestalt-font-mono);overflow-wrap:anywhere}`;

// 화면 상태는 body의 data-*에서 읽는다. 스크립트 본문이 늘 같아야 CSP 해시가 맞는다
const PROJECTION_JS = `(function(){
var b=document.body,repo=b.getAttribute('data-proj-repo'),view=b.getAttribute('data-proj-view'),
token=b.getAttribute('data-proj-token'),stamp=b.getAttribute('data-proj-stamp'),pending=0,
sel=new Set(JSON.parse(b.getAttribute('data-proj-selected')||'[]')),
exp=JSON.parse(b.getAttribute('data-proj-expanded')||'[]');
function paint(){
document.querySelectorAll('.proj-canvas [data-item]').forEach(function(el){el.classList.toggle('is-picked',sel.has(el.getAttribute('data-item')));});
document.querySelectorAll('input[data-pick]').forEach(function(cb){cb.checked=sel.has(cb.value);});
var c=document.getElementById('proj-count');if(c)c.textContent=String(sel.size);}
function save(){if(!view)return;pending++;
fetch('/api/projection-select',{method:'POST',headers:{'content-type':'application/json','x-gestalt-blick-token':token},
body:JSON.stringify({repo:repo,viewId:view,ids:Array.from(sel)})})
.then(function(r){if(r.status===409){location.reload();return null;}return r.ok?r.json():null;})
.then(function(v){if(v)stamp=v.stamp;}).catch(function(){}).finally(function(){pending--;});}
function toggle(id){if(sel.has(id))sel.delete(id);else sel.add(id);paint();save();}
var canvas=document.querySelector('.proj-canvas');
function sync(){document.querySelectorAll('details[data-group-id]').forEach(function(d){var o=exp.indexOf(d.getAttribute('data-group-id'))>=0;if(d.open!==o)d.open=o;});}
function expand(id,open){if(!view)return;pending++;
fetch('/api/projection-expand',{method:'POST',headers:{'content-type':'application/json','x-gestalt-blick-token':token},
body:JSON.stringify({repo:repo,viewId:view,group:id,open:open})})
.then(function(r){if(r.status===409){location.reload();return null;}return r.ok?r.json():null;})
.then(function(v){if(!v)return;stamp=v.stamp;exp=v.expanded;sync();if(v.svg&&canvas){canvas.innerHTML=v.svg;paint();}})
.catch(function(){}).finally(function(){pending--;});}
document.querySelectorAll('details[data-group-id]').forEach(function(d){d.addEventListener('toggle',function(){var id=d.getAttribute('data-group-id');if((exp.indexOf(id)>=0)!==d.open)expand(id,d.open);});});
if(canvas)canvas.addEventListener('click',function(e){var t=e.target&&e.target.closest?e.target.closest('[data-item],[data-group]'):null;if(!t)return;
if(t.hasAttribute('data-item'))toggle(t.getAttribute('data-item'));else{var g=t.getAttribute('data-group');expand(g,exp.indexOf(g)<0);}});
document.querySelectorAll('input[data-pick]').forEach(function(cb){cb.addEventListener('change',function(){toggle(cb.value);});});
var clear=document.getElementById('proj-clear');
if(clear)clear.addEventListener('click',function(){sel.clear();paint();save();});
function poll(){if(pending)return;
fetch('/api/projection-view?repo='+encodeURIComponent(repo)+'&since='+encodeURIComponent(stamp))
.then(function(r){return r.status===200?r.json():null;})
.then(function(v){if(!v||pending)return;if((v.viewId||'')!==(view||'')||JSON.stringify(v.expanded||[])!==JSON.stringify(exp)){location.reload();return;}
stamp=v.stamp;sel=new Set(v.selected);paint();}).catch(function(){});}
paint();setInterval(poll,1000);
})();`;

const PROJECTION_BODY_JS = [GRAPH_THEME_JS, PROJECTION_JS].join('\n');
const PROJECTION_BODY_JS_SHA256 = createHash('sha256')
  .update(PROJECTION_BODY_JS, 'utf8')
  .digest('base64');

const PROJECTION_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  `script-src 'sha256-${THEME_BOOT_JS_SHA256}' 'sha256-${PROJECTION_BODY_JS_SHA256}'`,
  "connect-src 'self'",
  'img-src data:',
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const PROJECTION_STYLE = `${digestThemeCss()}${UI_CSS}${THEME_POP_CSS}${BLICK_CSS}${PROJECTION_CSS}`;

export interface ProjectionPageOptions {
  /** 화면이 갱신을 묻고 선택을 보낼 때 쓰는 레포 키 */
  repoKey: string;
  /** 선택 POST에 싣는 서버 토큰. 다른 출처 페이지가 선택을 바꾸지 못하게 막는다 */
  token: string;
}

function projectionMeta(p: BlickProjection): string {
  const range = p.base ? `${p.base}..${p.head ?? '작업 트리'}` : (p.head ?? '작업 트리');
  const parts = [p.extractor, range, `renderer ${p.renderer}`];
  if (p.bookmark) parts.push(`bookmark ${p.bookmark}`);
  return parts.map(esc).join(' · ');
}

const CHANGE_LABEL: Record<NonNullable<ProjectionItemView['change']>, string> = {
  added: '추가',
  removed: '삭제',
  changed: '수정',
  renamed: '이름 바뀜',
};
/** 옆 목록에 적는 속성 값 하나의 길이 상한. 긴 배열이나 객체가 목록을 밀어내지 않게 자른다 */
const MAX_FIELD_TEXT = 160;

function fieldText(value: unknown): string {
  if (value === undefined) return '없음';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > MAX_FIELD_TEXT ? `${text.slice(0, MAX_FIELD_TEXT)}…` : text;
}

function projectionItemDetails(item: ProjectionItemView, names: Map<string, string>): string {
  const lines: string[] = [];
  for (const f of item.fields ?? []) {
    const field = f.field.replace(/^attributes\./, '');
    lines.push(`${esc(field)}: ${esc(fieldText(f.before))} → ${esc(fieldText(f.after))}`);
  }
  for (const l of item.links ?? []) {
    const arrow = l.direction === 'out' ? '→' : '←';
    const mark = l.change
      ? `${CHANGE_LABEL[l.change as keyof typeof CHANGE_LABEL] ?? l.change} `
      : '';
    lines.push(`${esc(mark)}${esc(l.relation)} ${arrow} ${esc(names.get(l.item) ?? l.item)}`);
  }
  return lines.length > 0
    ? `<ul class="proj-fields">${lines.map((l) => `<li>${l}</li>`).join('')}</ul>`
    : '';
}

function itemStatus(item: ProjectionItemView): string {
  if (item.change) return CHANGE_LABEL[item.change];
  return item.affected ? '영향' : '';
}

const GROUP_PREFIX_SEPARATORS = '#/.:';

/** 묶음 머리에 이미 보이는 이름이 줄마다 되풀이되면 긴 이름이 잘려 줄바꿈되니 앞부분을 뗀다 */
function withinGroup(name: string, group?: string): string {
  if (!group || name.length <= group.length + 1 || !name.startsWith(group)) return name;
  return GROUP_PREFIX_SEPARATORS.includes(name[group.length]!)
    ? name.slice(group.length + 1)
    : name;
}

function projectionItemRow(
  item: ProjectionItemView,
  names: Map<string, string>,
  group?: string,
): string {
  const status = itemStatus(item);
  const change = status ? `<span class="proj-change">${esc(status)}</span>` : '';
  const shown = withinGroup(item.name, group);
  const name = item.previousName ? `${withinGroup(item.previousName, group)} → ${shown}` : shown;
  return (
    `<li><label><input type="checkbox" data-pick value="${esc(item.id)}">` +
    `<span class="proj-body"><span class="proj-name" title="${esc(item.id)}">${esc(name)}</span>` +
    `<span class="proj-sub"><span class="proj-kind">${esc(item.kind)}</span>${change}</span></span></label>` +
    `${projectionItemDetails(item, names)}</li>`
  );
}

function groupCounts(g: ProjectionGroupView): string {
  const parts: [number, string, string][] = [
    [g.counts.added, '+', 'is-added'],
    [g.counts.changed + g.counts.renamed, '~', 'is-changed'],
    [g.counts.removed, '-', 'is-removed'],
    [g.counts.affected, '영향 ', 'is-muted'],
    [g.unchanged, '그대로 ', 'is-muted'],
  ];
  return parts
    .filter(([n]) => n > 0)
    .map(([n, mark, cls]) => `<span class="proj-n ${cls}">${esc(mark)}${n}</span>`)
    .join('');
}

function projectionList(p: BlickProjection, expanded: readonly string[]): string {
  const byId = new Map(p.items.map((i) => [i.id, i]));
  const names = new Map(p.items.map((i) => [i.id, i.name]));
  const groups = p.groups ?? [];
  if (groups.length === 0) {
    return `<ul class="proj-items">${p.items.map((i) => projectionItemRow(i, names)).join('')}</ul>`;
  }
  const open = new Set(expanded);
  const sections = groups.map((g) => {
    const rows = g.items
      .map((id) => byId.get(id))
      .filter((i): i is ProjectionItemView => i !== undefined)
      .map((i) => projectionItemRow(i, names, g.name))
      .join('');
    return (
      `<details class="proj-group" data-group-id="${esc(g.id)}"${open.has(g.id) ? ' open' : ''}>` +
      `<summary><b>${esc(g.name)}</b>${groupCounts(g)}</summary><ul class="proj-items">${rows}</ul></details>`
    );
  });
  return `<div class="proj-groups">${sections.join('')}</div>`;
}

/**
 * 구조 그림 한 장과 항목 목록. 그림의 도형이나 목록 칸을 누르면 고른 항목이 바뀌고 서버에 바로 저장된다.
 * 1초마다 새 그림이 열렸는지 묻고 열렸으면 다시 읽는다
 */
export function renderProjectionPage(view: BlickView, opts: ProjectionPageOptions): string {
  const p = view.projection;
  const body = p
    ? `<main class="proj-main"><section class="proj-canvas">${p.svg}</section>` +
      `<aside class="proj-side"><p class="proj-meta">${projectionMeta(p)}</p>` +
      `<p class="proj-count">고른 항목 <b id="proj-count">0</b>개<button type="button" id="proj-clear">선택 비우기</button></p>` +
      `${projectionList(p, view.expanded)}</aside></main>`
    : `<p class="proj-empty">열린 구조 그림이 없어요. 에이전트가 open_projection으로 그림을 열면 여기에 뜹니다.</p>`;
  const attrs = [
    ['data-proj-repo', opts.repoKey],
    ['data-proj-view', p?.viewId ?? ''],
    ['data-proj-token', opts.token],
    ['data-proj-stamp', view.stamp],
    ['data-proj-selected', JSON.stringify(view.selected.map((i) => i.id))],
    ['data-proj-expanded', JSON.stringify(view.expanded)],
  ]
    .map(([k, v]) => ` ${k}="${esc(v!)}"`)
    .join('');
  const title = p ? p.title : '구조 그림';
  return (
    '<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<meta http-equiv="Content-Security-Policy" content="${PROJECTION_CSP}"><meta name="referrer" content="no-referrer">` +
    `<title>blick · ${esc(title)}</title><script>${THEME_BOOT_JS}</script><style>${PROJECTION_STYLE}</style></head>` +
    `<body${attrs}><header class="blick-head"><h1>blick</h1><span class="blick-sub" title="${esc(title)}">${esc(title)}</span>${graphThemePicker()}</header>` +
    `${body}<script>${PROJECTION_BODY_JS}</script></body></html>`
  );
}
