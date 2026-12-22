import { UI_LIMITS } from './components.js';
import { RUNNER_PATH } from './runner.js';
import { UI_TREE_JS } from './tree-js.js';

/** runner가 답을 못 줄 때 화면 쪽에서 끊는 여유 시간 */
const BACKUP_MS = 2_000;

/**
 * 뷰어 본문에서 도는 코드. 실험 소섹션이 화면 가까이 오면 runner를 띄우고 받은 트리를 DOM에 맞춘다.
 * 요소는 key로 찾아 그대로 써서 슬라이더를 끄는 동안 포커스와 값이 남는다.
 * 트리에서 온 글자는 textContent와 setAttribute로만 넣는다
 */
export const UI_MOUNT_JS = `(function () {
${UI_TREE_JS}
  var SVG = 'http://www.w3.org/2000/svg';
  var SAY = {
    timeout: '계산이 끝나지 않아서 멈췄어요. 처음 화면을 보여 드려요.',
    error: '화면을 그리다 문제가 생겨서 멈췄어요. 처음 화면을 보여 드려요.'
  };

  function mount(root) {
    var still = root.querySelector('.ud-still'), live = root.querySelector('.ud-live');
    var note = root.querySelector('.ud-note'), say = root.querySelector('.ud-note-text'), again = root.querySelector('.ud-again');
    var program = JSON.parse(root.querySelector('.ud-program').textContent);
    var slots = root.querySelectorAll('template.ud-slot');
    var frame = null, port = null, timer = 0, busy = null, queue = [];

    /** 가려진 탭은 브라우저가 차례를 늦게 줘서 멀쩡한 계산도 제한 시간을 넘긴다. 보일 때 시작한다 */
    function whenSeen() {
      if (!document.hidden) return start();
      root.setAttribute('data-ui-state', 'idle');
      document.addEventListener('visibilitychange', whenSeen, { once: true });
    }
    function die(reason) {
      clearTimeout(timer);
      if (port) port.close();
      if (frame) frame.remove();
      frame = port = busy = null;
      queue = [];
      if (reason === 'timeout' && document.hidden && live.hidden) return whenSeen();
      live.hidden = true; live.textContent = '';
      still.hidden = false; note.hidden = false; again.hidden = false;
      say.textContent = SAY[reason] || SAY.error;
      root.setAttribute('data-ui-state', 'dead');
    }
    function wait(ms) {
      clearTimeout(timer);
      timer = setTimeout(function () { die('timeout'); }, ms + ${BACKUP_MS});
    }
    function pump() {
      if (busy || !queue.length || !port) return;
      busy = queue.shift();
      wait(${UI_LIMITS.eventMs});
      port.postMessage({ fire: busy.fn, arg: busy.arg });
    }
    /** 끄는 동안 밀린 값은 마지막 것만 보낸다. 클릭은 순서대로 다 보낸다 */
    function fire(el, fn, arg, latest) {
      if (latest) queue = queue.filter(function (q) { return q.el !== el; });
      if (queue.length < 20) queue.push({ el: el, fn: fn, arg: arg });
      pump();
    }
    function heldBy(el) {
      return (busy && busy.el === el) || queue.some(function (q) { return q.el === el; });
    }
    function onEvent(ev) {
      var el = ev.currentTarget, v = el.__ui;
      var fn = v && v.on && v.on[ev.type];
      if (!fn) return;
      if (ev.type === 'input') fire(el, fn, Number(el.value), true);
      else if (ev.type === 'change') fire(el, fn, el.checked, true);
      else fire(el, fn, v.arg, false);
    }
    function attrs(el, before, after) {
      Object.keys(before).forEach(function (k) { if (!uiHas(after, k)) el.removeAttribute(k); });
      Object.keys(after).forEach(function (k) {
        var v = String(after[k]);
        if (el.getAttribute(k) !== v) el.setAttribute(k, v);
      });
    }
    function update(el, v) {
      var old = el.__ui || { a: {} };
      attrs(el, old.a, v.a);
      if (!el.__ui && v.once) attrs(el, {}, v.once);
      el.__ui = v;
      Object.keys(v.on || {}).forEach(function (t) {
        if (el['__on' + t]) return;
        el['__on' + t] = true;
        el.addEventListener(t, onEvent);
      });
      if (v.value !== undefined && !heldBy(el) && Number(el.value) !== v.value) el.value = String(v.value);
      if (v.checked !== undefined && !heldBy(el)) el.checked = v.checked;
      if (v.width !== undefined) el.style.width = v.width + '%';
      if (v.slot !== undefined) {
        if (el.__slot !== v.slot) {
          el.textContent = '';
          if (slots[v.slot]) el.appendChild(slots[v.slot].content.cloneNode(true));
          el.__slot = v.slot;
        }
      } else patch(el, v.c);
    }
    function patch(parent, nodes) {
      var old = {}, at = parent.firstChild, texts = 0;
      for (var c = parent.firstChild; c; c = c.nextSibling) if (c.__key) old[c.__key] = c;
      nodes.forEach(function (v) {
        if (v === null || v === undefined || v === '') return;
        var isText = typeof v === 'string', key = isText ? '#' + texts++ : v.k + '|' + v.t, el = old[key];
        if (el) delete old[key];
        else {
          el = isText ? document.createTextNode('') : v.t === 'svg' || parent.namespaceURI === SVG
            ? document.createElementNS(SVG, v.t) : document.createElement(v.t);
          el.__key = key;
        }
        if (isText) { if (el.nodeValue !== v) el.nodeValue = v; }
        // 옮기면 포커스가 풀리므로 자리가 다를 때만 넣는다
        if (el !== at) parent.insertBefore(el, at); else at = at.nextSibling;
        if (!isText) update(el, v);
      });
      Object.keys(old).forEach(function (k) { old[k].remove(); });
    }
    function show(raw) {
      var tree = uiCheckTree(raw);
      if (!tree) return die('error');
      busy = null;
      clearTimeout(timer);
      patch(live, uiRender(tree, slots.length));
      if (live.hidden) {
        live.hidden = false; still.hidden = true; note.hidden = true;
        root.setAttribute('data-ui-state', 'live');
      }
      pump();
    }
    function start() {
      again.hidden = true;
      root.setAttribute('data-ui-state', 'starting');
      var mine = frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute('title', '계산 실행기');
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.className = 'ud-runner';
      frame.addEventListener('load', function () {
        if (frame !== mine || port) return;
        var ch = new MessageChannel();
        port = ch.port1;
        port.onmessage = function (ev) {
          if (frame !== mine) return;
          var m = ev.data;
          if (!m || typeof m.tree !== 'string') return die(m && m.dead === 'timeout' ? 'timeout' : 'error');
          try { show(m.tree); } catch (e) { die('error'); }
        };
        // 출처가 없는 iframe이라 받는 쪽 주소를 좁힐 수 없다. 넘기는 건 이 페이지에 이미 실린 문서 코드뿐이다
        mine.contentWindow.postMessage('ui', '*', [ch.port2]);
        port.postMessage({ program: program });
      });
      frame.src = '${RUNNER_PATH}';
      root.appendChild(frame);
      wait(${UI_LIMITS.startMs});
    }
    again.addEventListener('click', function () { start(); });
    whenSeen();
  }

  if (location.protocol === 'file:') return;
  var seen = new IntersectionObserver(function (list) {
    list.forEach(function (x) {
      if (!x.isIntersecting) return;
      seen.unobserve(x.target);
      mount(x.target);
    });
  }, { rootMargin: '300px' });
  function scan() {
    document.querySelectorAll('.ud:not([data-ui-state])').forEach(function (el) {
      el.setAttribute('data-ui-state', 'idle');
      seen.observe(el);
    });
  }
  scan();
  // 리포트가 갱신되면 뷰어가 본문을 통째로 갈아 끼운다
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
})();`;
