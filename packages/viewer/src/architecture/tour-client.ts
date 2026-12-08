/**
 * 투어 페이지 스크립트. 파일 서랍을 열고 닫는 일(목록 단추와 트리맵 타일), 시나리오 버튼으로 따라가기 화면을 켜는 일,
 * 보는 사람 토글로 `<html>`의 data-tour-side와 data-reader를 바꾸는 일만 한다. 어느 쪽을 숨길지는 CSS가 정한다.
 * 따라가기는 iframe 안 아키텍처 드릴다운 HTML의 html-client가 그대로 돌린다. 여기서는 그 문서의 주소를
 * 시나리오 레벨로 옮기고 순서도 띠의 walk 단추를 누를 뿐이다
 */

/** 드릴다운 HTML이 순서도 투영 레벨에 붙이는 id 앞말. html-renderer와 같아야 하고 tour-renderer 테스트가 묶어 둔다 */
export const TOUR_VIEW_LEVEL_PREFIX = 'view:';

export const TOUR_CLIENT_SCRIPT = `(function () {
  'use strict';
  var doc = document;
  var drawer = doc.getElementById('tour-drawer');
  var opener = null;
  var root = doc.documentElement;
  function pickSide(btn) {
    var side = btn.getAttribute('data-side-pick');
    var reader = btn.getAttribute('data-reader-value');
    if (!side || !reader) return;
    root.setAttribute('data-tour-side', side);
    root.setAttribute('data-reader', reader);
    doc.querySelectorAll('[data-side-pick]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b === btn));
    });
  }
  function closeDrawer() {
    if (!drawer || drawer.hidden) return;
    drawer.hidden = true;
    doc.querySelectorAll('[data-stop-detail]').forEach(function (a) { a.hidden = true; });
    doc.querySelectorAll('[data-stop][aria-expanded="true"]').forEach(function (b) { b.setAttribute('aria-expanded', 'false'); });
    if (opener) opener.focus();
    opener = null;
  }
  function openDrawer(i, from) {
    if (!drawer) return;
    var detail = doc.querySelector('[data-stop-detail="' + i + '"]');
    if (!detail) return;
    doc.querySelectorAll('[data-stop-detail]').forEach(function (a) { a.hidden = a !== detail; });
    doc.querySelectorAll('[data-stop]').forEach(function (b) {
      b.setAttribute('aria-expanded', String(b.getAttribute('data-stop') === i));
    });
    drawer.hidden = false;
    opener = from || null;
    var close = drawer.querySelector('.drawer-close');
    if (close) close.focus();
  }
  doc.addEventListener('click', function (e) {
    var t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    var pick = t.closest('[data-side-pick]');
    if (pick) { pickSide(pick); return; }
    var stop = t.closest('[data-stop]');
    if (stop) { openDrawer(stop.getAttribute('data-stop'), stop); return; }
    if (t.closest('.drawer-close')) { closeDrawer(); return; }
    var sc = t.closest('[data-scenario]');
    if (sc) { startWalk(sc.getAttribute('data-scenario'), sc); return; }
    if (t.closest('.walk-close')) stopWalk();
  });
  doc.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && drawer && !drawer.hidden) { e.preventDefault(); closeDrawer(); return; }
    // 트리맵 타일은 button이 아니라 Enter와 Space가 click을 만들지 않는다
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var t = e.target instanceof Element ? e.target : null;
    var tile = t && t.tagName !== 'BUTTON' ? t.closest('[data-stop][role="button"]') : null;
    if (tile) { e.preventDefault(); openDrawer(tile.getAttribute('data-stop'), tile); }
  });

  var wrap = doc.getElementById('walk-wrap');
  var frame = doc.getElementById('walk-frame');
  var loaded = false;
  var pending = null;
  if (frame) frame.addEventListener('load', function () {
    loaded = true;
    if (pending !== null) { var id = pending; pending = null; goWalk(id); }
  });
  function press(d) {
    var b = d.querySelector('#seq-bar [data-seq-mode="walk"]');
    if (b) b.click();
  }
  function goWalk(id) {
    var w = frame.contentWindow;
    var d = frame.contentDocument;
    if (!w || !d) return;
    var hash = '#/level/' + encodeURIComponent(${JSON.stringify(TOUR_VIEW_LEVEL_PREFIX)} + id);
    if (w.location.hash === hash) { press(d); return; }
    // 안쪽 스크립트가 먼저 단 hashchange가 레벨을 그린 다음에 walk 단추를 누른다
    w.addEventListener('hashchange', function once() {
      w.removeEventListener('hashchange', once);
      press(d);
    });
    w.location.hash = hash;
  }
  function startWalk(id, from) {
    if (!wrap || !frame) return;
    doc.querySelectorAll('[data-scenario]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b === from));
    });
    wrap.hidden = false;
    if (loaded) goWalk(id); else pending = id;
    wrap.scrollIntoView({ block: 'nearest' });
  }
  function stopWalk() {
    if (!wrap) return;
    wrap.hidden = true;
    doc.querySelectorAll('[data-scenario]').forEach(function (b) { b.setAttribute('aria-pressed', 'false'); });
  }
})();
`;
