import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import { THEME_SWITCH_JS } from '#design-system/theme/theme-color.js';
import {
  AGO_JS,
  DIALOG_JS,
  DIALOG_JS_SHA256,
  POPOVER_JS,
  POPOVER_JS_SHA256,
} from '#design-system/ui/script.js';
import { renderDigestHtml } from '#viewer/digest/render-html.js';
import { SLIDE_VIEWER_JS } from '#viewer/digest/render-slides.js';
import { DIGEST_CSP } from '#viewer/digest/server.js';
import { VIEWER_JS } from '#viewer/digest/viewer-js.js';
import { buildTrailList } from '#viewer/trail/list-model.js';
import { phaseStrip } from '#viewer/trail/render-list.js';
import { renderTrailPage } from '#viewer/trail/page.js';
import { sampleDigest, sampleTranscript } from './fixture.js';

const sha = (js: string) => createHash('sha256').update(js, 'utf8').digest('base64');

const windows: Window[] = [];
afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
});

function page(body: string) {
  const window = new Window({
    url: 'https://viewer.example/',
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  windows.push(window);
  window.document.write(`<!doctype html><body>${body}</body>`);
  const query = (selector: string) => {
    const el = window.document.querySelector<HTMLElement>(selector);
    if (!el) throw new Error(`요소 누락: ${selector}`);
    return el;
  };
  return { window, query };
}

// MutationObserver 콜백은 마이크로태스크로 돈다
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

describe('data-state 동기화', () => {
  it('대화상자를 열고 닫으면 content의 data-state가 따라간다', async () => {
    const { window, query } = page(
      '<button id="opener">열기</button><dialog id="d" data-scope="dialog" data-part="content" data-state="closed"><button data-scope="dialog" data-part="close">닫기</button></dialog>',
    );
    window.eval(DIALOG_JS);
    const dialog = query('#d') as unknown as HTMLDialogElement;
    (
      window as unknown as { gestaltDialog: { open: (d: unknown, o: unknown) => void } }
    ).gestaltDialog.open(dialog, query('#opener'));
    await settle();
    expect(dialog.getAttribute('data-state')).toBe('open');
    query('[data-part="close"]').click();
    await settle();
    expect(dialog.getAttribute('data-state')).toBe('closed');
  });

  it('팝오버와 접기의 open이 바뀌면 root의 data-state가 따라간다', async () => {
    const { window, query } = page(
      '<details id="p" data-scope="popover" data-part="root" data-state="closed"><summary data-scope="popover" data-part="trigger">테마</summary></details>' +
        '<details id="c" data-scope="disclosure" data-part="root" data-state="open" open><summary data-scope="disclosure" data-part="trigger">더 보기</summary></details>',
    );
    window.eval(POPOVER_JS);
    query('#p').setAttribute('open', '');
    query('#c').removeAttribute('open');
    await settle();
    expect(query('#p').getAttribute('data-state')).toBe('open');
    expect(query('#c').getAttribute('data-state')).toBe('closed');
  });

  it('aria-pressed가 바뀌면 토글 item의 data-state가 on과 off로 따라간다', async () => {
    const { window, query } = page(
      '<div data-scope="toggle-group" data-part="root" role="group" aria-label="보기">' +
        '<button id="a" data-scope="toggle-group" data-part="item" data-state="on" aria-pressed="true">요약</button>' +
        '<button id="b" data-scope="toggle-group" data-part="item" data-state="off" aria-pressed="false">원문</button></div>',
    );
    window.eval(DIALOG_JS);
    query('#a').setAttribute('aria-pressed', 'false');
    query('#b').setAttribute('aria-pressed', 'true');
    await settle();
    expect(query('#a').getAttribute('data-state')).toBe('off');
    expect(query('#b').getAttribute('data-state')).toBe('on');
  });

  it('처음부터 어긋난 값과 나중에 붙은 요소도 맞춘다', async () => {
    const { window, query } = page(
      '<details id="first" data-scope="popover" data-part="root" data-state="closed" open><summary>테마</summary></details>',
    );
    window.eval(POPOVER_JS);
    expect(query('#first').getAttribute('data-state')).toBe('open');
    const wrap = window.document.createElement('div');
    wrap.innerHTML =
      '<details id="late" data-scope="disclosure" data-part="root" data-state="open"><summary>나중</summary></details>';
    window.document.body.appendChild(wrap);
    await settle();
    expect(query('#late').getAttribute('data-state')).toBe('closed');
  });

  it('data-scope가 없는 요소는 건드리지 않고 두 스크립트를 같이 실어도 한 번만 돈다', async () => {
    const { window, query } = page(
      '<details id="plain" data-state="keep" open><summary>그냥</summary></details><button id="tab" data-state="busy" aria-pressed="true">탭</button>',
    );
    window.eval(DIALOG_JS);
    window.eval(POPOVER_JS);
    window.eval(DIALOG_JS);
    query('#plain').removeAttribute('open');
    query('#tab').setAttribute('aria-pressed', 'false');
    await settle();
    expect(query('#plain').getAttribute('data-state')).toBe('keep');
    expect(query('#tab').getAttribute('data-state')).toBe('busy');
    expect((window as unknown as { __gestaltUiState: boolean }).__gestaltUiState).toBe(true);
  });
});

describe('동작 스크립트와 약속', () => {
  it('스크립트는 클래스를 읽지 않는다', () => {
    for (const [name, js] of Object.entries({ DIALOG_JS, POPOVER_JS, AGO_JS })) {
      expect(js, name).not.toMatch(/\.ui-|classList|className/);
    }
  });

  it('ES5로 해석되고 CSP 해시 상수가 본문과 맞는다', () => {
    for (const js of [DIALOG_JS, POPOVER_JS]) {
      expect(() => new Function(js)).not.toThrow();
      expect(js).not.toMatch(/=>|`|\blet\b|\bconst\b/);
    }
    expect(DIALOG_JS_SHA256).toBe(sha(DIALOG_JS));
    expect(POPOVER_JS_SHA256).toBe(sha(POPOVER_JS));
  });

  it('스크립트를 싣는 화면 묶음이 지금 문자열을 담는다', () => {
    expect(VIEWER_JS).toContain(DIALOG_JS);
    expect(SLIDE_VIEWER_JS).toContain(DIALOG_JS);
    expect(THEME_SWITCH_JS).toContain(POPOVER_JS);
  });
});

describe('동작 없는 조각', () => {
  it('단계 표시를 steps의 상태와 data-tone으로 옮긴다', () => {
    const html = phaseStrip(['done', 'active', 'gate', 'fail', '']);
    expect(html).toContain('<ol class="ui-steps trail-ms" data-scope="steps" data-part="root"');
    const items = [...html.matchAll(/<li[^>]*>/g)].map((m) => m[0]);
    expect(items.map((t) => /data-state="([^"]+)"/.exec(t)?.[1])).toEqual([
      'done',
      'current',
      'current',
      'done',
      'pending',
    ]);
    expect(items.map((t) => /data-tone="([^"]+)"/.exec(t)?.[1])).toEqual([
      undefined,
      undefined,
      'warning',
      'danger',
      undefined,
    ]);
    expect(items.filter((t) => t.includes('aria-current="step"'))).toHaveLength(2);
  });

  it('AGO_JS는 data-scope="ago"가 붙은 time만 고친다', () => {
    const { window, query } = page(
      '<time id="a" data-scope="ago" data-part="root" datetime="2000-01-01T00:00:00Z">처음</time><time id="b" class="ui-ago" datetime="2000-01-01T00:00:00Z">처음</time>',
    );
    window.eval(AGO_JS);
    expect(query('#a').textContent).toMatch(/일 전$/);
    expect(query('#b').textContent).toBe('처음');
  });
});

/** 실행되는 인라인 스크립트 본문. JSON 데이터 블록은 뺀다 */
const inlineScripts = (html: string) =>
  [...html.matchAll(/<script(?![^>]*type="application\/json")[^>]*>([\s\S]*?)<\/script>/g)].map(
    (m) => m[1]!,
  );

describe('CSP 해시', () => {
  it('영상 요약 화면의 인라인 스크립트 해시가 DIGEST_CSP에 다 있다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    const scripts = inlineScripts(html);
    expect(scripts.some((s) => s.includes(DIALOG_JS))).toBe(true);
    for (const s of scripts) expect(DIGEST_CSP).toContain(`'sha256-${sha(s)}'`);
    expect(DIGEST_CSP).toContain(`'sha256-${sha(SLIDE_VIEWER_JS)}'`);
  });

  it('작업 기록 화면의 인라인 스크립트 해시가 meta CSP에 다 있다', () => {
    const list = buildTrailList(
      { executes: [], interviews: [], specs: [], activity: {} },
      { now: Date.parse('2026-12-05T00:00:00Z') },
    );
    const html = renderTrailPage(list);
    const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)![1]!;
    const scripts = inlineScripts(html);
    expect(scripts.some((s) => s.includes(POPOVER_JS))).toBe(true);
    expect(scripts.some((s) => s.includes(AGO_JS))).toBe(true);
    for (const s of scripts) expect(csp).toContain(`'sha256-${sha(s)}'`);
  });
});
