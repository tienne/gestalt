/**
 * 투어 페이지 스크립트. 파일 서랍을 열고 닫는 일(목록 단추와 트리맵 타일), 시나리오 버튼으로 따라가기 화면을 켜는 일,
 * 보는 사람 토글로 `<html>`의 data-tour-side와 data-reader를 바꾸는 일, 지금 보이는 섹션의 탭에 aria-current를 다는 일만 한다. 어느 쪽을 숨길지는 CSS가 정한다.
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
    drawer.setAttribute('aria-labelledby', 'stop-title-' + i);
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
    if (e.key === 'Escape' && wrap && !wrap.hidden) { e.preventDefault(); stopWalk(); return; }
    if (e.key === 'Tab' && drawer && !drawer.hidden) { trapTab(e); return; }
    // 트리맵 타일은 button이 아니라 Enter와 Space가 click을 만들지 않는다
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var t = e.target instanceof Element ? e.target : null;
    var tile = t && t.tagName !== 'BUTTON' ? t.closest('[data-stop][role="button"]') : null;
    if (tile) { e.preventDefault(); openDrawer(tile.getAttribute('data-stop'), tile); }
  });

  // 서랍은 본문을 덮는 대화 상자라 Tab이 뒤에 가려진 본문으로 빠지지 않게 안에서 돌린다
  function trapTab(e) {
    var items = Array.prototype.filter.call(
      drawer.querySelectorAll('button, [href], [tabindex]:not([tabindex="-1"])'),
      function (el) { return !el.closest('[hidden]'); }
    );
    if (items.length === 0) return;
    var first = items[0];
    var last = items[items.length - 1];
    var active = doc.activeElement;
    if (e.shiftKey && (active === first || !drawer.contains(active))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (active === last || !drawer.contains(active))) { e.preventDefault(); first.focus(); }
  }

  var tabs = doc.querySelectorAll('[data-tab]');
  function markTab(id) {
    tabs.forEach(function (a) {
      if (a.getAttribute('data-tab') === id) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
  }
  // 화면 위쪽 1/3 띠에 걸친 섹션을 지금 섹션으로 본다
  if (tabs.length > 0 && typeof IntersectionObserver === 'function') {
    var spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) markTab(en.target.id); });
    }, { rootMargin: '-20% 0px -70% 0px' });
    doc.querySelectorAll('section[data-section]').forEach(function (s) { spy.observe(s); });
  }

  var wrap = doc.getElementById('walk-wrap');
  var frame = doc.getElementById('walk-frame');
  var walkOpener = null;
  var loaded = false;
  var filled = false;
  var pending = null;
  if (frame) frame.addEventListener('load', function () {
    // srcdoc을 넣기 전 빈 문서의 load는 따라가기 문서가 아니다
    if (!filled) return;
    loaded = true;
    if (pending !== null) { var id = pending; pending = null; goWalk(id); }
  });
  // 포커스가 iframe 안에 있으면 Escape가 이 문서 keydown에 안 온다. 안쪽 html-client가 닫을 층이 없을 때 보낸다
  if (frame) frame.addEventListener('walk-escape', function () {
    if (wrap && !wrap.hidden) stopWalk();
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
    walkOpener = from || walkOpener;
    // 드릴다운 문서는 처음 따라갈 때 싣는다. 안 누르는 독자가 첫 로드에 그 문서를 파싱하지 않게 한다
    if (!filled) {
      var src = frame.getAttribute('data-srcdoc');
      if (src !== null) { filled = true; loaded = false; frame.srcdoc = src; }
    }
    if (loaded) goWalk(id); else pending = id;
    wrap.scrollIntoView({ block: 'nearest' });
    var close = wrap.querySelector('.walk-close');
    if (close) close.focus();
  }
  function stopWalk() {
    if (!wrap) return;
    wrap.hidden = true;
    doc.querySelectorAll('[data-scenario]').forEach(function (b) { b.setAttribute('aria-pressed', 'false'); });
    if (walkOpener) walkOpener.focus();
    walkOpener = null;
  }
})();
`;
