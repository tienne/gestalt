import { buildCsp, cspHash } from '#design-system/ui/csp.js';
import { UI_LIMITS } from './components.js';
import { LOCKDOWN_JS, UI_RUNTIME_JS } from './runtime-js.js';

/** 문서 코드를 돌리는 격리 페이지. 확장자가 없어 정적 파일 경로와 겹치지 않는다 */
export const RUNNER_PATH = '/__runner';

const WORKER_HEAD = `(function (build) {
var WeakSet = self.WeakSet, Error = self.Error;
var post = self.postMessage.bind(self), listen = self.addEventListener.bind(self);
${UI_RUNTIME_JS}
${LOCKDOWN_JS}
listen('message', function (ev) {
  var m = ev.data;
  post(m.fire ? runtime.fire(m.fire, m.arg) : runtime.paint());
});
lockdown(self);
var runtime = createUiRuntime(build);
})(`;

/**
 * iframe 안에서 도는 코드. 부모와는 처음에 받은 포트로만 말하고 Worker를 띄우고 끊는 일만 한다.
 * 물어보지 않았는데 온 답이나 너무 긴 답, 시간을 넘긴 답이면 Worker를 끊는다
 */
export const RUNNER_JS = `(function () {
  var HEAD = ${JSON.stringify(WORKER_HEAD).replace(/</g, '\\u003c')};
  var port = null, worker = null, timer = 0, waiting = false;
  function stop(reason) {
    clearTimeout(timer);
    if (worker) worker.terminate();
    worker = null; waiting = false;
    port.postMessage({ dead: reason });
  }
  function ask(message, ms) {
    waiting = true;
    timer = setTimeout(function () { stop('timeout'); }, ms);
    worker.postMessage(message);
  }
  function start(program) {
    var url = URL.createObjectURL(new Blob([HEAD, program, ')'], { type: 'text/javascript' }));
    worker = new Worker(url);
    worker.onerror = function (ev) { ev.preventDefault(); if (worker) stop('error'); };
    worker.onmessage = function (ev) {
      if (!worker) return;
      if (!waiting || typeof ev.data !== 'string' || ev.data.length > ${UI_LIMITS.treeChars}) return stop('error');
      waiting = false;
      clearTimeout(timer);
      port.postMessage({ tree: ev.data });
    };
    ask({}, ${UI_LIMITS.startMs});
  }
  addEventListener('message', function (ev) {
    if (port || ev.source !== parent || !ev.ports[0]) return;
    port = ev.ports[0];
    port.onmessage = function (e) {
      var m = e.data;
      if (typeof m.program === 'string' && !worker) start(m.program);
      else if (typeof m.fire === 'string' && worker && !waiting) ask({ fire: m.fire, arg: m.arg }, ${UI_LIMITS.eventMs});
    };
  });
})();`;

/**
 * runner 응답의 정책. 뷰어의 DIGEST_CSP와 따로 둔다.
 * 네트워크는 default-src 'none'이 막고 blob Worker도 이 정책을 물려받는다.
 * sandbox는 이 주소를 새 탭에서 바로 열어도 뷰어와 다른 출처로 남게 한다
 */
export const RUNNER_CSP = buildCsp({
  'default-src': ["'none'"],
  'script-src': [cspHash(RUNNER_JS)],
  'worker-src': ['blob:'],
  'base-uri': ["'none'"],
  'form-action': ["'none'"],
  'frame-ancestors': ["'self'"],
  sandbox: ['allow-scripts'],
});

export const RUNNER_HTML = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>runner</title></head><body><script>${RUNNER_JS}</script></body></html>`;
