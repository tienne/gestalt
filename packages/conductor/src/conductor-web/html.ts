import {
  THEME_BOOT_JS,
  THEME_SWITCH_JS,
  digestThemeCss,
} from '#design-system/theme/theme-color.js';
import { THEME_POP_CSS, graphThemePicker } from '#design-system/theme/graph-theme.js';
import { escapeHtml } from '#core/utils/html-escape.js';
import { ORDER_STATUS_ROLE, type StatusRole } from '#design-system/theme/status.js';

/**
 * 컨덕터 결과 웹 뷰어의 페이지 한 장. 데이터는 페이지가 `/api/*`에서 받아 그린다.
 *
 * 주문 제목, 요약, 경로 같은 값은 워커와 바깥이 적은 글자라 textContent로만 넣는다.
 * innerHTML로 넣는 건 서버가 마크다운 렌더러로 만든 HTML(본문, 주문 설명, 보고 요약)뿐이다.
 * 스크립트는 nonce를 단 인라인(테마 부트, 본문, 테마 선택기)뿐이고 바깥 자산을 끌어오지 않는다.
 */
export function renderBrowsePage(nonce: string, stateDir: string): string {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>컨덕터 결과</title>
<style>${digestThemeCss()}${THEME_POP_CSS}${STYLE}</style>
<script nonce="${nonce}">${THEME_BOOT_JS}</script>
</head>
<body>
<header class="top">
  <strong class="brand">컨덕터 결과</strong>
  <input id="q" type="search" placeholder="요약과 refs 본문 검색 (Enter)" autocomplete="off">
  <label class="chk"><input id="q-body" type="checkbox" checked> 본문 포함</label>
  <span class="muted small path" title="상태 저장소">${escapeHtml(stateDir)}</span>
  ${graphThemePicker()}
</header>
<div class="layout">
  <aside class="side">
    <div class="filters">
      <select id="f-repo"><option value="">모든 레포</option></select>
      <select id="f-status"><option value="">모든 상태</option></select>
      <input id="f-since" type="date" title="이 날 이후 갱신">
      <input id="f-issue" type="text" placeholder="지라 키" autocomplete="off">
      <select id="f-group" title="목록 묶기">
        <option value="repo">레포별로 묶기</option>
        <option value="ticket">티켓, PR별로 묶기</option>
        <option value="date">날짜별로 묶기</option>
        <option value="status">상태별로 묶기</option>
        <option value="">묶지 않기</option>
      </select>
      <input id="f-text" type="text" placeholder="목록 안에서 거르기" autocomplete="off">
    </div>
    <div id="count" class="muted small"></div>
    <ul id="orders" class="orders"></ul>
    <a id="unlinked-link" class="unlinked" href="#unlinked">주문 없는 파일</a>
  </aside>
  <main id="main" class="main"><p class="muted">왼쪽에서 주문을 고르거나 위에서 검색하세요.</p></main>
</div>
<script nonce="${nonce}">${SCRIPT}</script>
<script nonce="${nonce}">${THEME_SWITCH_JS}</script>
</body>
</html>`;
}

// 배지 색을 손으로 적으면 주문 상태 표가 바뀔 때 Orca 패널과 결과 웹이 다르게 칠한다. 같은 표에서 뽑는다
export function badgeRoleCss(): string {
  const byRole = new Map<StatusRole, string[]>();
  for (const [status, role] of Object.entries(ORDER_STATUS_ROLE)) {
    if (role === 'neutral') continue;
    byRole.set(role, [...(byRole.get(role) ?? []), `.badge.${status}`]);
  }
  return [...byRole]
    .map(
      ([role, sels]) =>
        `${sels.join(', ')} { border-color:var(--gestalt-color-${role}-text); color:var(--gestalt-color-${role}-text); }`,
    )
    .join('\n');
}

const STYLE = `
/* 글자 역할은 배경과 표면 위에서만 대비가 보장된다. 선택과 초점은 바탕을 칠하지 않고 왼쪽 강조선으로 보인다 */
:root { --side:var(--card); --code:var(--card); --mark:inset 3px 0 0 var(--accent); }
* { box-sizing: border-box; }
body { margin:0; font: 14px/1.6 -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Segoe UI", sans-serif; background:var(--bg); color:var(--fg); }
.top { display:flex; gap:12px; align-items:center; padding:10px 16px; border-bottom:1px solid var(--line); position:sticky; top:0; background:var(--bg); z-index:1; }
.brand { white-space:nowrap; }
#q { flex:1; max-width:640px; padding:6px 10px; border:1px solid var(--line); border-radius:6px; background:var(--bg); color:var(--fg); }
.chk { white-space:nowrap; }
.layout { display:flex; height:calc(100vh - 49px); }
.side { width:340px; min-width:260px; border-right:1px solid var(--line); background:var(--side); display:flex; flex-direction:column; }
.filters { display:grid; grid-template-columns:1fr 1fr; gap:6px; padding:10px; }
.filters select, .filters input { width:100%; padding:4px 6px; border:1px solid var(--line); border-radius:4px; background:var(--bg); color:var(--fg); }
#count { padding:0 12px 6px; }
.orders { list-style:none; margin:0; padding:0; overflow:auto; flex:1; }
.orders li a { display:block; padding:8px 12px; border-bottom:1px solid var(--line); color:inherit; text-decoration:none; }
.orders li a:hover { background:var(--bg); }
.orders li a.sel { background:var(--bg); box-shadow:var(--mark); }
.orders .t { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; font-weight:500; overflow:hidden; overflow-wrap:anywhere; }
.orders .grp { position:sticky; top:0; z-index:1; display:flex; gap:6px; align-items:center; width:100%; padding:6px 12px; border:0; border-bottom:1px solid var(--line); background:var(--side); color:var(--muted); font:inherit; font-size:12px; font-weight:600; text-align:left; cursor:pointer; }
.orders .grp .n { margin-left:auto; font-weight:400; }
.orders .grp .name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.unlinked { display:block; padding:10px 12px; border-top:1px solid var(--line); color:inherit; }
.main { flex:1; overflow:auto; padding:24px 40px 80px; }
.main h1 { font-size:24px; margin:0 0 8px; }
.meta { display:flex; flex-wrap:wrap; gap:6px 16px; color:var(--muted); margin-bottom:20px; }
.badge { display:inline-block; padding:0 6px; border-radius:4px; font-size:12px; border:1px solid var(--line); color:var(--fg); }
${badgeRoleCss()}
.muted { color:var(--muted); }
.small { font-size:12px; }
section { margin:28px 0; }
section > h2 { font-size:16px; border-bottom:1px solid var(--line); padding-bottom:4px; }
.timeline { list-style:none; padding:0; margin:0; border-left:2px solid var(--line); }
.timeline > li { padding:6px 0 12px 16px; position:relative; }
/* 보고 요약 안의 목록에 점이 겹쳐 찍히지 않게 바로 아래 항목만 잡는다 */
.timeline > li::before { content:""; position:absolute; left:-6px; top:12px; width:10px; height:10px; border-radius:50%; background:var(--line); }
.timeline > li.focus { background:var(--card); box-shadow:var(--mark); }
.summary { white-space:pre-wrap; margin-top:4px; }
.md { margin-top:4px; overflow-wrap:anywhere; }
.md > :first-child { margin-top:0; }
.md > :last-child { margin-bottom:0; }
.md h1, .md h2, .md h3, .md h4 { font-size:15px; margin:12px 0 4px; border:0; padding:0; }
.md p, .md ul, .md ol { margin:4px 0; }
.card { border:1px solid var(--line); border-radius:8px; margin:8px 0; }
.card > summary { padding:8px 12px; cursor:pointer; overflow-wrap:anywhere; }
.card.focus { outline:2px solid var(--gestalt-color-focus); }
.work-box:focus { outline:none; }
.card .body { padding:4px 16px 12px; border-top:1px solid var(--line); overflow-wrap:anywhere; }
.body pre { background:var(--code); padding:10px; border-radius:6px; overflow:auto; }
.body code { background:var(--code); padding:0 3px; border-radius:3px; }
.body pre code { padding:0; }
.body table { border-collapse:collapse; }
.body th, .body td { border:1px solid var(--line); padding:4px 8px; }
.body blockquote { margin:0; padding-left:12px; border-left:3px solid var(--line); color:var(--muted); }
.raw { white-space:pre-wrap; font-family: ui-monospace, Menlo, monospace; font-size:12px; }
mark { background:var(--hl); color:inherit; }
.hits { list-style:none; padding:0; }
.hits li { padding:8px 0; border-bottom:1px solid var(--line); }
.hits a { color:inherit; }
.ex { font-size:13px; overflow-wrap:anywhere; }
.tabs { display:flex; gap:4px; border-bottom:1px solid var(--line); margin:0 0 16px; }
.tabs a { padding:6px 12px; color:var(--muted); text-decoration:none; border-bottom:2px solid transparent; }
.tabs a.sel { color:var(--fg); border-bottom-color:var(--accent); }
.work-tl { list-style:none; padding:0; margin:0; font-size:13px; }
.work-tl li { display:flex; gap:8px; padding:3px 0; border-bottom:1px solid var(--line); }
.work-tl .at { color:var(--muted); white-space:nowrap; font-family: ui-monospace, Menlo, monospace; }
.work-tl .tool { font-weight:600; white-space:nowrap; }
.work-tl .d { overflow-wrap:anywhere; font-family: ui-monospace, Menlo, monospace; }
.work-tl .bad { color:var(--gestalt-color-danger-text); }
.work-tl li.say { display:block; padding:6px 8px; background:var(--side); white-space:pre-wrap; overflow-wrap:anywhere; }
.work-lists { display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:12px; margin:8px 0 12px; }
.work-lists ul { margin:4px 0; padding-left:18px; font-size:13px; overflow-wrap:anywhere; }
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

/**
 * 브라우저 스크립트. TS 템플릿 안에 있으니 백틱과 달러-중괄호를 쓰지 않는다.
 * 바깥 값은 전부 text()와 textContent로 넣는다.
 */
const SCRIPT = `
'use strict';
var state = { orders: [], filters: {}, current: '', closed: {} };
var GROUP_KEY = 'conductor-results-group';
function $(id) { return document.getElementById(id); }
function el(tag, cls, text) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = String(text);
  return e;
}
function add(parent) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) parent.appendChild(arguments[i]); return parent; }
function stamp(iso) {
  if (!iso) return '';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  function p(n) { return n < 10 ? '0' + n : String(n); }
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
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
function safeUrl(u) { return /^https?:\\/\\//i.test(String(u || '')) ? String(u) : null; }
function prUrl(ref) {
  var m = /^([\\w.-]+)\\/([\\w.-]+)#(\\d+)$/.exec(String(ref || ''));
  if (m) return 'https://github.com/' + m[1] + '/' + m[2] + '/pull/' + m[3];
  return safeUrl(ref);
}
function link(href, text) {
  var a = el('a', '', text);
  a.href = href; a.rel = 'noreferrer noopener'; a.target = '_blank';
  return a;
}
function badge(status) { return el('span', 'badge ' + String(status).replace(/[^a-z-]/g, ''), status); }
function highlight(parent, text, start, len) {
  add(parent, document.createTextNode(text.slice(0, start)), el('mark', '', text.slice(start, start + len)), document.createTextNode(text.slice(start + len)));
  return parent;
}
function stopWorkPoll() {
  state.workGen = (state.workGen || 0) + 1;
  if (state.workTimer) { clearTimeout(state.workTimer); state.workTimer = null; }
}
function setMain(nodes) {
  stopWorkPoll();
  var main = $('main');
  main.textContent = '';
  nodes.forEach(function (n) { if (n) main.appendChild(n); });
  main.scrollTop = 0;
}
function fail(e) { setMain([el('p', 'muted', '불러오지 못했어요: ' + e.message)]); }

function filters() {
  return { repo: $('f-repo').value, status: $('f-status').value, since: $('f-since').value, issue: $('f-issue').value.trim(), q: $('f-text').value.trim() };
}
function fillSelect(sel, values) {
  var cur = sel.value;
  while (sel.options.length > 1) sel.remove(1);
  values.forEach(function (v) { var o = el('option', '', v); o.value = v; sel.appendChild(o); });
  sel.value = cur;
}
function loadOrders() {
  return getJson('/api/orders' + qs(filters())).then(function (data) {
    state.orders = data.orders;
    fillSelect($('f-repo'), data.repos);
    fillSelect($('f-status'), data.statuses);
    $('count').textContent = '주문 ' + data.orders.length + '개 / 전체 ' + data.total + '개';
    $('unlinked-link').textContent = '주문 없는 파일 (' + data.unlinkedCount + ')';
    renderOrders();
    markSelected();
  }).catch(fail);
}
function groupOf(o, mode) {
  if (mode === 'repo') return o.repo;
  if (mode === 'date') return stamp(o.updatedAt).slice(0, 10);
  if (mode === 'status') return o.status;
  if (mode === 'ticket') return o.issueKey || o.prRef || '티켓 없음';
  return '';
}
function orderItem(o, mode) {
  var a = el('a');
  a.href = '#order/' + encodeURIComponent(o.id);
  a.dataset.id = o.id;
  add(a, el('span', 't', o.title));
  var meta = el('span', 'muted small');
  var bits = [];
  if (mode !== 'repo') bits.push(o.repo);
  if (mode !== 'date') bits.push(stamp(o.updatedAt).slice(0, 10));
  if (mode !== 'ticket' && o.issueKey) bits.push(o.issueKey);
  bits.push('보고 ' + o.reportCount);
  add(meta, mode === 'status' ? null : badge(o.status), document.createTextNode(' ' + bits.join('  ')));
  add(a, meta);
  return add(el('li'), a);
}
// 목록은 갱신순이라 묶음도 가장 최근 주문이 든 묶음부터 나온다
function renderOrders() {
  var mode = $('f-group').value;
  var ul = $('orders');
  ul.textContent = '';
  if (!mode) {
    state.orders.forEach(function (o) { ul.appendChild(orderItem(o, mode)); });
    return;
  }
  var groups = [];
  var byKey = {};
  state.orders.forEach(function (o) {
    var k = groupOf(o, mode);
    if (!byKey[k]) { byKey[k] = []; groups.push(k); }
    byKey[k].push(o);
  });
  groups.forEach(function (k) {
    var id = mode + ':' + k;
    var closed = !!state.closed[id];
    var btn = el('button', 'grp');
    btn.type = 'button';
    btn.setAttribute('aria-expanded', String(!closed));
    add(btn, el('span', '', closed ? '▸' : '▾'), el('span', 'name', k), el('span', 'n', String(byKey[k].length)));
    btn.addEventListener('click', function () { state.closed[id] = !closed; renderOrders(); markSelected(); });
    ul.appendChild(add(el('li'), btn));
    if (!closed) byKey[k].forEach(function (o) { ul.appendChild(orderItem(o, mode)); });
  });
}
function markSelected() {
  var id = state.current;
  Array.prototype.forEach.call(document.querySelectorAll('.orders a'), function (a) {
    var on = a.dataset.id === id;
    a.classList.toggle('sel', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

function bodyCard(title, url, open, focus) {
  var d = el('details', 'card' + (focus ? ' focus' : ''));
  var s = el('summary');
  if (typeof title === 'string') s.textContent = title; else s.appendChild(title);
  d.appendChild(s);
  var body = el('div', 'body');
  d.appendChild(body);
  var loaded = false;
  function load() {
    if (loaded) return;
    loaded = true;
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
    }).catch(function (e) { body.textContent = '못 읽었어요: ' + e.message; });
  }
  d.addEventListener('toggle', function () { if (d.open) load(); });
  if (open) { d.open = true; load(); }
  return d;
}

var KIND = { file: '파일', dir: '디렉토리', url: '링크', outside: '허용 범위 밖', missing: '없는 파일', unsupported: '못 읽는 형식', reference: '참조' };

function showOrder(id, focus) {
  state.current = id;
  markSelected();
  getJson('/api/orders/' + encodeURIComponent(id)).then(function (d) {
    var o = d.order;
    var nodes = [];
    nodes.push(el('h1', '', o.title));
    var meta = el('div', 'meta');
    add(meta, el('span', '', o.id), badge(o.status), el('span', '', o.repo), el('span', '', '범위 ' + o.scope));
    if (o.issueKey) add(meta, el('span', '', o.issueKey));
    if (o.prRef) { var pu = prUrl(o.prRef); add(meta, pu ? link(pu, o.prRef) : el('span', '', o.prRef)); }
    add(meta, el('span', '', '생성 ' + stamp(o.createdAt)), el('span', '', '갱신 ' + stamp(o.updatedAt)));
    nodes.push(meta);
    var tabs = el('nav', 'tabs');
    tabs.setAttribute('aria-label', '주문 보기');
    var onWork = focus && focus.type === 'work';
    var t1 = el('a', '', '결과');
    var t2 = el('a', '', '작업 내용');
    t1.href = '#order/' + encodeURIComponent(o.id);
    t2.href = t1.href + '/work';
    var cur = onWork ? t2 : t1;
    cur.className = 'sel';
    cur.setAttribute('aria-current', 'page');
    add(tabs, t1, t2);
    nodes.push(tabs);
    if (onWork) {
      var box = el('div', 'work-box');
      // 다시 읽기 버튼이 지워질 때 키보드 포커스를 받을 자리다
      box.tabIndex = -1;
      box.appendChild(el('p', 'muted', '읽는 중…'));
      nodes.push(box);
      setMain(nodes);
      loadWork(o.id, box);
      return;
    }
    var desc = null;
    if (o.description) {
      // 설명은 주문 지시문이라 길다. 보고 이력이 먼저 보이게 접어 두고 보고가 없을 때만 펼친다
      desc = el('details', 'card');
      if (!d.reports.length) desc.open = true;
      var ds = el('summary', '', '설명');
      var db = el('div', 'body md');
      db.innerHTML = o.descriptionHtml || '';
      add(desc, ds, db);
      nodes.push(desc);
    }

    var tl = el('section');
    tl.appendChild(el('h2', '', '보고 이력 (' + d.reports.length + ')'));
    var ul = el('ul', 'timeline');
    d.reports.forEach(function (r) {
      var li = el('li');
      li.id = 'report-' + r.index;
      if (focus && focus.type === 'report' && focus.n === r.index) li.className = 'focus';
      var head = el('div', 'small');
      add(head, el('strong', '', '#' + r.index + ' '), badge(r.status), document.createTextNode(' ' + stamp(r.at) + '  ' + r.workerId + (r.skill ? '  ' + r.skill : '')));
      if (r.prRef) { var u = prUrl(r.prRef); head.appendChild(document.createTextNode('  ')); head.appendChild(u ? link(u, r.prRef) : el('span', '', r.prRef)); }
      if (r.need) head.appendChild(el('span', 'muted', '  필요: ' + r.need.kind + ' ' + r.need.detail));
      var sm = el('div', 'md');
      sm.innerHTML = r.summaryHtml || '';
      add(li, head, sm);
      ul.appendChild(li);
    });
    tl.appendChild(ul);
    nodes.push(tl);

    if (d.gates.length) {
      var gs = add(el('section'), el('h2', '', '사람 확인 (' + d.gates.length + ')'));
      d.gates.forEach(function (g) {
        var p = el('div', 'small');
        add(p, el('strong', '', g.type + ' '), badge(g.status), document.createTextNode(' ' + (g.decision || '') + '  ' + stamp(g.openedAt)));
        add(gs, p, el('div', 'summary', g.reason + (g.answer ? '\\n답: ' + g.answer : '')));
      });
      nodes.push(gs);
    }
    if (d.bypasses.length) {
      var bs = add(el('section'), el('h2', '', 'bypass (' + d.bypasses.length + ')'));
      var bl = el('ul');
      d.bypasses.forEach(function (b) { bl.appendChild(el('li', 'small', stamp(b.at) + '  ' + b.need + (b.step ? '/' + b.step : '') + '  ' + b.action)); });
      nodes.push(add(bs, bl));
    }

    var rs = add(el('section'), el('h2', '', '참조 (' + d.refs.length + ')'));
    d.refs.forEach(function (r) {
      var isFocus = focus && focus.type === 'ref' && focus.n === r.index;
      var label = el('span');
      add(label, el('span', 'badge', KIND[r.kind] || r.kind), document.createTextNode(' [' + r.index + '] '), el('span', '', r.display), el('span', 'muted small', '  보고 #' + r.firstReport));
      var base = '/api/orders/' + encodeURIComponent(o.id) + '/refs/' + r.index;
      if (r.kind === 'file') {
        var c = bodyCard(label, base, isFocus && focus.entry === undefined, isFocus);
        c.id = 'ref-' + r.index;
        rs.appendChild(c);
      } else if (r.kind === 'dir') {
        var box = el('div', 'card' + (isFocus ? ' focus' : ''));
        box.id = 'ref-' + r.index;
        add(box, add(el('div', 'body'), label));
        if (r.entriesTotal > (r.entries || []).length) {
          box.appendChild(el('p', 'muted small', '파일 ' + r.entriesTotal + '개 중 ' + r.entries.length + '개만 보여요'));
        }
        (r.entries || []).forEach(function (e) {
          box.appendChild(bodyCard(e.name, base + '?entry=' + e.index, isFocus && focus.entry === e.index, false));
        });
        rs.appendChild(box);
      } else if (r.kind === 'url' && safeUrl(r.display)) {
        var p = el('div', 'card');
        add(p, add(el('div', 'body'), add(label, document.createTextNode(' '), link(r.display, '열기'))));
        rs.appendChild(p);
      } else {
        rs.appendChild(add(el('div', 'card'), add(el('div', 'body'), label)));
      }
    });
    nodes.push(rs);

    if (d.related.length) {
      var rel = add(el('section'), el('h2', '', '관련 파일 (' + d.related.length + ')'), el('p', 'muted small', '보고 refs에는 없지만 이름에 이 주문 id가 있는 저장소 파일'));
      d.related.forEach(function (f) {
        var c = bodyCard(f.rel, '/api/file?id=' + encodeURIComponent(f.key), focus && focus.type === 'file' && focus.key === f.key, focus && focus.key === f.key);
        c.id = 'file-' + f.key;
        rel.appendChild(c);
      });
      nodes.push(rel);
    }
    setMain(nodes);
    if (focus) {
      var target = focus.type === 'report' ? $('report-' + focus.n) : focus.type === 'ref' ? $('ref-' + focus.n) : $('file-' + focus.key);
      if (target) target.scrollIntoView({ block: 'center' });
    }
  }).catch(fail);
}

var WORK_POLL_MS = 5000;
var WORK_POLL_RETRIES = 3;
var SOURCE_LABEL = { transcript: '트랜스크립트', summary: '저장한 요약', none: '기록 없음' };
var TASK_MARK = { completed: '✓', in_progress: '▸', pending: '·' };
function clock(iso) {
  var d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  function p(n) { return n < 10 ? '0' + n : String(n); }
  return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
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
  var rows = s.timeline.map(function (t) { return { at: t.at, tool: t }; })
    .concat(s.texts.map(function (x) { return { at: x.at, text: x.text }; }))
    .sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; });
  if (!rows.length) { sec.appendChild(el('p', 'muted', s.source === 'none' ? '트랜스크립트도 저장한 요약도 없어요' : '아직 기록이 없어요')); return sec; }
  var ul = el('ul', 'work-tl');
  rows.forEach(function (r) {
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
function loadWork(id, box) {
  stopWorkPoll();
  // 화면을 옮기면 세대가 바뀐다. 늦게 온 옛 응답은 새 화면과 새 타이머를 건드리지 않는다
  var gen = state.workGen;
  var failures = 0;
  function next() { state.workTimer = setTimeout(once, WORK_POLL_MS); }
  function once() {
    getJson('/api/orders/' + encodeURIComponent(id) + '/work').then(function (d) {
      if (gen !== state.workGen) return;
      if (state.current !== id || !box.isConnected) return stopWorkPoll();
      failures = 0;
      var main = $('main');
      var top = main.scrollTop;
      var atEnd = top + main.clientHeight >= main.scrollHeight - 40;
      box.textContent = '';
      if (!d.sections.length) box.appendChild(el('p', 'muted', '이 주문에는 워커가 없어요'));
      d.sections.forEach(function (s) { box.appendChild(workSection(s)); });
      if (d.live) box.appendChild(el('p', 'muted small live', '도는 중이라 ' + (WORK_POLL_MS / 1000) + '초마다 이어서 읽어요'));
      main.scrollTop = atEnd && d.live ? main.scrollHeight : top;
      if (d.live) next();
    }).catch(function (e) {
      if (gen !== state.workGen) return;
      failures += 1;
      var note = box.querySelector('.work-error');
      if (!note) {
        note = box.insertBefore(el('p', 'muted small work-error'), box.firstChild);
        note.setAttribute('role', 'status');
      }
      var giveUp = failures >= WORK_POLL_RETRIES;
      note.textContent = '못 읽었어요: ' + e.message + (giveUp ? ' 자동으로 다시 읽기를 멈췄어요' : ' (다시 읽는 중)');
      if (!giveUp) return next();
      // 문구 안에 두면 다음 실패 때 textContent로 덮여 사라져서 형제로 둔다
      if (!box.querySelector('.work-retry')) {
        var retry = el('button', 'work-retry', '다시 읽기');
        retry.type = 'button';
        retry.addEventListener('click', function () {
          // 요청 중에 또 누르면 폴링이 둘로 갈라져서 막아 둔다. 다시 실패하면 아래에서 새 버튼을 단다
          retry.remove();
          note.textContent = '다시 읽는 중이에요';
          box.focus();
          loadWork(id, box);
        });
        note.after(retry);
      }
    });
  }
  once();
}

function showUnlinked(focusKey) {
  state.current = '';
  markSelected();
  getJson('/api/unlinked').then(function (d) {
    var nodes = [el('h1', '', '주문 없는 파일'), el('p', 'muted', '상태 저장소에 있지만 어느 주문 보고에도 안 걸리고 이름에 주문 id도 없는 파일 ' + d.files.length + '개')];
    d.files.forEach(function (f) {
      var label = el('span');
      add(label, el('span', '', f.rel), el('span', 'muted small', '  ' + stamp(f.mtime) + '  ' + Math.max(1, Math.round(f.size / 1024)) + 'KB'));
      var c = bodyCard(label, '/api/file?id=' + encodeURIComponent(f.key), f.key === focusKey, f.key === focusKey);
      c.id = 'file-' + f.key;
      nodes.push(c);
    });
    setMain(nodes);
    if (focusKey && $('file-' + focusKey)) $('file-' + focusKey).scrollIntoView({ block: 'center' });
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
  state.current = '';
  markSelected();
  $('q').value = q;
  var f = filters();
  var params = { q: q, repo: f.repo, status: f.status, since: f.since, issue: f.issue, body: $('q-body').checked ? '' : '0' };
  setMain([el('p', 'muted', '찾는 중…')]);
  getJson('/api/search' + qs(params)).then(function (d) {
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

function route() {
  var h = location.hash.replace(/^#/, '');
  var parts = h.split('/').map(function (p) { try { return decodeURIComponent(p); } catch (e) { return ''; } });
  if (parts[0] === 'order' && parts[1]) {
    var focus = null;
    if (parts[2] === 'report') focus = { type: 'report', n: Number(parts[3]) };
    else if (parts[2] === 'ref') focus = { type: 'ref', n: Number(parts[3]), entry: parts[4] !== undefined ? Number(parts[4]) : undefined };
    else if (parts[2] === 'file') focus = { type: 'file', key: parts[3] };
    else if (parts[2] === 'work') focus = { type: 'work' };
    return showOrder(parts[1], focus);
  }
  if (parts[0] === 'unlinked') return showUnlinked(parts[1]);
  if (parts[0] === 'search' && parts[1]) return showSearch(parts[1]);
}

$('q').addEventListener('keydown', function (e) {
  if (e.key !== 'Enter') return;
  var q = $('q').value.trim();
  if (!q) return;
  var next = '#search/' + encodeURIComponent(q);
  if (location.hash === next) showSearch(q); else location.hash = next;
});
['f-repo', 'f-status', 'f-since'].forEach(function (id) { $(id).addEventListener('change', loadOrders); });
try { var savedGroup = localStorage.getItem(GROUP_KEY); if (savedGroup !== null) $('f-group').value = savedGroup; } catch (e) {}
$('f-group').addEventListener('change', function () {
  try { localStorage.setItem(GROUP_KEY, $('f-group').value); } catch (e) {}
  renderOrders();
  markSelected();
});
var timer = null;
['f-issue', 'f-text'].forEach(function (id) {
  $(id).addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(loadOrders, 200); });
});
window.addEventListener('hashchange', route);
loadOrders().then(route);
`;
