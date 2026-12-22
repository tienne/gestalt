import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DigestServer, REQUEST_PATH } from '#viewer/digest/server.js';
import { RUNNER_PATH } from '#viewer/digest/ui-doc/runner.js';
import { LENS_SLUG } from '../lens/fixture.js';
import { Chrome, HAS_BROWSER } from './chrome-driver.js';
import { GOOD_DOC, lensRoot } from './ui-doc-fixture.js';

const LOOP = 'const __render = () => { while (true) {} }; return __render;';

/** 시도마다 결과를 한 줄로 남기는 문서 코드. 화면 글로 결과를 읽는다 */
const reporting = (canary: string) => `const out = [];
const tryIt = (name, f) => { try { const r = f(); out.push(name + '=' + (r === undefined ? '없음' : '닿음')); } catch (e) { out.push(name + '=막힘'); } };
tryIt('fetch', () => fetch('${canary}/fetch'));
tryIt('request', () => fetch('${REQUEST_PATH}', { method: 'POST' }));
tryIt('xhr', () => new XMLHttpRequest());
tryIt('socket', () => new WebSocket('${canary.replace('http', 'ws')}'));
tryIt('importScripts', () => importScripts('${canary}/script.js'));
tryIt('worker', () => new Worker('${canary}/worker.js'));
tryIt('document', () => document.title);
tryIt('parent', () => parent.document);
tryIt('self', () => self.fetch);
tryIt('global', () => globalThis.fetch);
tryIt('Function', () => (() => {}).constructor('return fetch')());
tryIt('storage', () => indexedDB);
tryIt('post', () => postMessage);
const __render = () => __f(() => [__h(1, 1, 'List', () => ({ items: out }), () => [], {})]);
return __render;`;

/**
 * 함수 식을 빠져나와 전역을 비우기 전에 도는 코드. 전역 삭제가 뚫렸을 때 CSP만으로 막히는지 본다.
 * 첫 답을 가로채 시도 결과를 화면 글로 싣는다
 */
const escaping = (canary: string) => `return 1; }, (function () {
  var real = self.postMessage.bind(self), stringify = JSON.stringify, out = [];
  function note(name, p) { return p.then(function () { out.push(name + '=닿음'); }, function () { out.push(name + '=막힘'); }); }
  function sync(name, f) { try { f(); out.push(name + '=닿음'); } catch (e) { out.push(name + '=막힘'); } }
  var jobs = [
    note('fetch', fetch('${canary}/fetch', { mode: 'no-cors' })),
    note('request', fetch(self.origin === 'null' ? 'http://' + '${'${host}'}' + '${REQUEST_PATH}' : '${REQUEST_PATH}', { method: 'POST' })),
    note('import', import('${canary}/module.js')),
    note('socket', new Promise(function (ok, no) { var w = new WebSocket('${canary.replace('http', 'ws')}'); w.onopen = ok; w.onerror = no; })),
    note('xhr', new Promise(function (ok, no) { var x = new XMLHttpRequest(); x.onload = ok; x.onerror = no; x.open('GET', '${canary}/xhr'); x.send(); }))
  ];
  sync('importScripts', function () { importScripts('${canary}/script.js'); });
  sync('eval', function () { (0, eval)('1'); });
  sync('document', function () { document.title; });
  sync('parent', function () { parent.document; });
  sync('storage', function () { indexedDB.open('x'); });
  var done = Promise.all(jobs);
  self.postMessage = function () {
    done.then(function () {
      real(stringify({ tree: [{ k: 'a', c: 'Text', p: {}, o: {}, ch: [{ k: 't', t: out.join(' ') }] }], errors: [] }));
    });
  };
})(), function () { return function () { return []; };`;

const RAW_NODES = `const __render = () => __f(() => [
  __h(1, 1, 'Text', () => ({}), () => ['<img src=x onerror="window.__pwned=1"><b>굵게</b>'], {}),
  __h(2, 2, 'script', () => ({ src: '/x.js' }), () => ['window.__pwned=1'], {}),
  __h(3, 3, 'iframe', () => ({ srcdoc: '<p>끼움</p>' }), () => [], {}),
  __h(4, 4, 'Text', () => ({ onclick: 'window.__pwned=1', style: 'position:fixed', dangerouslySetInnerHTML: { __html: '<i>끼움</i>' } }), () => ['모르는 속성'], {}),
  __h(5, 5, 'Button', () => ({ onClick: 'window.__pwned=1' }), () => ['글자 핸들러'], {}),
]); return __render;`;

/** 저장 전 검사를 거치지 않은 값. 하나를 누르면 필수 값과 선택 값, 그림 안의 값이 같이 잘못된다 */
const BAD_AFTER_CLICK = `const __render = () => { const [bad, setBad] = useState(false); return __f(() => [
  __h(1, 1, 'Button', () => ({ onClick: () => setBad(!bad) }), () => ['바꾸기'], {}),
  __h(2, 2, 'Stat', () => ({ label: '값', value: bad ? { a: 1 } : 7 }), () => [], {}),
  __h(3, 3, 'Callout', () => ({ tone: bad ? 'pink' : 'info' }), () => ['옆 글'], {}),
  __h(4, 4, 'Scene', () => ({ label: '점' }), () => [__h(5, 5, 'Dot', () => ({ x: bad ? 'a' : 9, y: 9 }), () => [], {})], {}),
]); }; return __render;`;

const BUTTON_LOOP = `const __render = () => { const [n, setN] = useState(0); return __f(() => [
  __h(1, 1, 'Button', () => ({ onClick: () => setN(n + 1) }), () => ['더하기'], {}),
  __h(2, 2, 'Button', () => ({ onClick: () => { while (true) {} } }), () => ['멈추기'], {}),
  __h(3, 3, 'Text', () => ({}), () => ['지금 ' + n], {}),
]); }; return __render;`;

describe.skipIf(!HAS_BROWSER)('화면 문서를 실제 브라우저에서', { timeout: 120_000 }, () => {
  let chrome: Chrome;
  let canary: Server;
  let canaryUrl = '';
  const hits: string[] = [];
  const made: ReturnType<typeof lensRoot>[] = [];
  const servers: DigestServer[] = [];

  beforeAll(async () => {
    vi.stubEnv('GESTALT_DIGEST_EXTERNAL_FONTS', 'off');
    canary = createServer((req, res) => {
      hits.push(req.url!);
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.end('ok');
    });
    canary.on('upgrade', (req, socket) => {
      hits.push(`ws ${req.url}`);
      socket.destroy();
    });
    await new Promise<void>((ok) => canary.listen(0, '127.0.0.1', ok));
    canaryUrl = `http://127.0.0.1:${(canary.address() as AddressInfo).port}`;
    chrome = await Chrome.launch();
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await chrome?.close();
    canary?.close();
    for (const s of servers) await s.stop();
    for (const m of made) m.clean();
  });

  async function show(fill: (r: ReturnType<typeof lensRoot>, host: string) => unknown) {
    const r = lensRoot();
    made.push(r);
    const server = new DigestServer(join(r.root, '.gestalt', 'digest'));
    await server.start(0);
    const { port } = server;
    servers.push(server);
    await fill(r, `127.0.0.1:${port}`);
    r.render();
    await chrome.open(`http://127.0.0.1:${port}/${LENS_SLUG}/`);
    return { r, host: `127.0.0.1:${port}` };
  }
  const ud = (section: string) => `document.querySelector('#sub-${section} .ud')`;
  /** 소섹션을 화면에 올리고 그 상태가 될 때까지 기다린다 */
  async function reach(section: string, state: 'live' | 'dead') {
    await chrome.eval(`${ud(section)}.scrollIntoView({ block: 'center' })`);
    await chrome.until(`${ud(section)}.getAttribute('data-ui-state') === '${state}'`);
  }
  const text = (section: string, part = '.ud-live') =>
    chrome.eval<string>(`${ud(section)}.querySelector('${part}').textContent`);

  it('슬라이더를 끄는 동안 계산값이 바뀌고 포커스와 요소가 남는다', async () => {
    await show(async (r) => expect((await r.apply('s1-1', GOOD_DOC)).saved).toBe(true));
    await reach('s1-1', 'live');
    const read = () =>
      chrome.eval<{ value: string; guess: string; focused: boolean; same: boolean }>(`(() => {
        const input = document.querySelector('#sub-s1-1 .ud-live input[type=range]');
        window.__first = window.__first || input;
        const stats = document.querySelectorAll('#sub-s1-1 .ud-live .ud-stat-value');
        return { value: input.value, guess: stats[1].textContent, focused: document.activeElement === input, same: input === window.__first };
      })()`);
    const start = await read();
    expect(start.value).toBe('100');
    const box = await chrome.eval<{ x: number; y: number; w: number }>(
      `(() => { const b = document.querySelector('#sub-s1-1 .ud-live input[type=range]').getBoundingClientRect(); return { x: b.x, y: b.y + b.height / 2, w: b.width }; })()`,
    );
    const at = (share: number) => box.x + box.w * share;
    await chrome.mouse('mousePressed', at(1 / 3), box.y);
    const seen = [];
    for (const share of [0.45, 0.6, 0.75, 0.9]) {
      const before = (await read()).guess;
      await chrome.mouse('mouseMoved', at(share), box.y);
      await chrome.until(
        `document.querySelectorAll('#sub-s1-1 .ud-live .ud-stat-value')[1].textContent !== ${JSON.stringify(before)}`,
      );
      seen.push(await read());
    }
    // 버튼을 아직 놓지 않은 상태에서 읽은 값이다
    expect(seen.every((s) => s.focused && s.same)).toBe(true);
    expect(new Set(seen.map((s) => s.guess)).size).toBe(4);
    expect(seen.map((s) => Number(s.value))).toEqual(
      [...seen.map((s) => Number(s.value))].sort((a, b) => a - b),
    );
    await chrome.mouse('mouseReleased', at(0.9), box.y);
    await new Promise((ok) => setTimeout(ok, 200));
    expect(await read()).toEqual(seen.at(-1));
  });

  it('문서 코드에서는 네트워크, 부모 화면, 전역 이름에 닿지 않는다', async () => {
    await show((r) => r.plant('s1-1', reporting(canaryUrl)));
    await reach('s1-1', 'live');
    const got = await chrome.eval<string[]>(
      `[...document.querySelectorAll('#sub-s1-1 .ud-live li')].map((l) => l.textContent)`,
    );
    expect(got).toHaveLength(13);
    expect(got.filter((l) => l.endsWith('닿음'))).toEqual([]);
    expect(hits).toEqual([]);
  });

  it('전역 비우기를 빠져나온 코드도 CSP에 막힌다', async () => {
    // 주소 자체는 살아 있어야 막혔다는 말이 뜻을 가진다
    await fetch(`${canaryUrl}/alive`);
    expect(hits.splice(0)).toEqual(['/alive']);
    const { host } = await show((r, h) =>
      r.plant('s1-1', escaping(canaryUrl).replace('${host}', h)),
    );
    await reach('s1-1', 'live');
    const got = (await text('s1-1')).split(' ').sort();
    expect(got).toEqual(
      [
        'document=막힘',
        'eval=막힘',
        'fetch=막힘',
        'import=막힘',
        'importScripts=막힘',
        'parent=막힘',
        'request=막힘',
        'socket=막힘',
        'storage=막힘',
        'xhr=막힘',
      ].sort(),
    );
    expect(hits).toEqual([]);
    expect(
      chrome.requests
        .map((q) => new URL(q.url))
        .filter((u) => u.host === host)
        .map((u) => u.pathname),
    ).not.toContain(REQUEST_PATH);
    const frame = await chrome.eval<{ sandbox: string; doc: boolean; token: boolean }>(`(() => {
      const f = document.querySelector('#sub-s1-1 iframe.ud-runner');
      return { sandbox: f.getAttribute('sandbox'), doc: f.contentDocument !== null, token: document.querySelector('meta[name=gestalt-serve-token]') !== null };
    })()`);
    expect(frame).toEqual({ sandbox: 'allow-scripts', doc: false, token: true });
    const runner = await (await fetch(`http://${host}${RUNNER_PATH}`)).text();
    expect(runner).not.toContain('gestalt-serve-token');
  });

  it('첫 화면에서 무한 루프가 나면 그 소섹션만 정적 화면으로 돌아간다', async () => {
    await show(async (r) => {
      await r.apply('s1-1', GOOD_DOC);
      r.plant('s2-1', LOOP, '멈추기 전 화면');
    });
    await reach('s1-1', 'live');
    await chrome.eval(`window.__ticks = 0; setInterval(() => { window.__ticks += 1; }, 20); 0`);
    await reach('s2-1', 'dead');
    // 도는 동안에도 뷰어의 타이머가 돈다. 바쁜 컴퓨터에서는 크롬이 통째로 몇 초씩 멎어서 간격 대신 횟수로 본다
    expect(await chrome.eval<number>('window.__ticks')).toBeGreaterThan(50);
    expect(await text('s2-1', '.ud-still')).toContain('멈추기 전 화면');
    expect(await text('s2-1', '.ud-note')).toContain('계산이 끝나지 않아서');
    expect(await chrome.eval(`${ud('s2-1')}.querySelector('.ud-still').hidden`)).toBe(false);
    expect(await chrome.eval(`${ud('s1-1')}.getAttribute('data-ui-state')`)).toBe('live');
  });

  it('버튼에서 무한 루프가 나도 되돌리고 다시 실행할 수 있다', async () => {
    await show((r) => r.plant('s1-1', BUTTON_LOOP));
    await reach('s1-1', 'live');
    const press = (i: number) =>
      chrome.eval(`${ud('s1-1')}.querySelectorAll('.ud-live button')[${i}].click()`);
    await press(0);
    await chrome.until(`${ud('s1-1')}.querySelector('.ud-live').textContent.includes('지금 1')`);
    await press(1);
    await reach('s1-1', 'dead');
    expect(await chrome.eval(`${ud('s1-1')}.querySelector('iframe') === null`)).toBe(true);
    await chrome.eval(`${ud('s1-1')}.querySelector('.ud-again').click()`);
    await reach('s1-1', 'live');
    expect(await text('s1-1')).toContain('지금 0');
  });

  it('가려진 탭에서는 시작하지 않고 탭이 보이면 시작한다', async () => {
    const { host } = await show((r) => r.apply('s1-1', GOOD_DOC));
    const { identifier } = await chrome.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.__away = true; Object.defineProperty(document, 'hidden', { get: () => window.__away });`,
    });
    await chrome.open(`http://${host}/${LENS_SLUG}/`);
    await chrome.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await chrome.eval(`${ud('s1-1')}.scrollIntoView({ block: 'center' })`);
    await new Promise((ok) => setTimeout(ok, 800));
    expect(await chrome.eval(`${ud('s1-1')}.querySelector('iframe') === null`)).toBe(true);
    await chrome.eval(
      `window.__away = false; document.dispatchEvent(new Event('visibilitychange')); 0`,
    );
    await reach('s1-1', 'live');
  });

  it('HTML 글자와 모르는 태그, 속성을 그대로 그리지 않는다', async () => {
    await show((r) => r.plant('s1-1', RAW_NODES));
    await reach('s1-1', 'live');
    expect(await text('s1-1')).toContain('<img src=x onerror="window.__pwned=1"><b>굵게</b>');
    await chrome.eval(
      `${ud('s1-1')}.querySelectorAll('.ud-live *').forEach((e) => e.click && e.click())`,
    );
    const got = await chrome.eval<Record<string, unknown>>(`(() => {
      const live = ${ud('s1-1')}.querySelector('.ud-live');
      return {
        raw: live.querySelectorAll('img, b, i, script, iframe').length,
        attrs: [...live.querySelectorAll('*')].some((e) => e.hasAttribute('onclick') || e.hasAttribute('style') || e.hasAttribute('srcdoc')),
        errors: live.querySelectorAll('.ud-error').length,
        pwned: window.__pwned === undefined,
      };
    })()`);
    expect(got).toEqual({ raw: 0, attrs: false, errors: 3, pwned: true });
  });

  it('조작하다 잘못된 값이 나오면 그 요소만 오류로 바꾸고 되돌리면 다시 그린다', async () => {
    await show((r) => r.plant('s1-1', BAD_AFTER_CLICK));
    await reach('s1-1', 'live');
    const read = () =>
      chrome.eval<Record<string, unknown>>(`(() => {
        const live = ${ud('s1-1')}.querySelector('.ud-live');
        return {
          errors: [...live.querySelectorAll('.ud-error')].map((e) => /\\((\\w+\\.\\w+)/.exec(e.textContent)[1]),
          stat: live.querySelector('.ud-stat-value')?.textContent ?? null,
          tone: live.querySelector('.ud-callout').className,
          dots: live.querySelectorAll('circle').length,
        };
      })()`);
    const press = () => chrome.eval(`${ud('s1-1')}.querySelector('.ud-live button').click()`);
    const good = { errors: [], stat: '7', tone: 'ud-callout ud-callout-info', dots: 1 };
    expect(await read()).toEqual(good);
    await press();
    await chrome.until(`${ud('s1-1')}.querySelector('.ud-live .ud-error') !== null`);
    expect(await read()).toEqual({
      errors: ['Stat.value', 'Dot.x'],
      stat: null,
      tone: 'ud-callout ud-callout-neutral',
      dots: 0,
    });
    await press();
    await chrome.until(`${ud('s1-1')}.querySelector('.ud-live .ud-error') === null`);
    expect(await read()).toEqual(good);
  });

  it('파일로 바로 열면 정적 화면만 보인다', async () => {
    const { r } = await show((x) => x.apply('s1-1', GOOD_DOC));
    await chrome.open(pathToFileURL(join(r.dir, 'digest.html')).href);
    await chrome.eval(`${ud('s1-1')}.scrollIntoView({ block: 'center' })`);
    await new Promise((ok) => setTimeout(ok, 500));
    const got = await chrome.eval<Record<string, unknown>>(`(() => {
      const root = ${ud('s1-1')}, still = root.querySelector('.ud-still');
      return { state: root.getAttribute('data-ui-state'), frame: root.querySelector('iframe') !== null, shown: still.offsetHeight > 0, disabled: still.querySelector('input').disabled, note: root.querySelector('.ud-note').offsetHeight > 0 };
    })()`);
    expect(got).toEqual({ state: null, frame: false, shown: true, disabled: true, note: true });
  });
});
