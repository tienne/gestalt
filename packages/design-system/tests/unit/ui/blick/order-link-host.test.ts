import { afterEach, describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import { ORDER_LINK_HOST_JS } from '#design-system/ui/blick/client.js';

const windows: Window[] = [];
afterEach(async () => {
  for (const w of windows.splice(0)) await w.happyDOM.close();
});

function open(pageUrl: string, links: string): Window {
  const window = new Window({
    url: pageUrl,
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  windows.push(window);
  window.document.write(`<!doctype html><body>${links}</body>`);
  window.eval(ORDER_LINK_HOST_JS);
  // 시험에서는 실제로 다른 주소로 넘어가지 않게 버블 단계에서 막는다. 스크립트는 캡처 단계라 먼저 돈다
  window.document.addEventListener('click', (e) => e.preventDefault());
  return window;
}

function fire(window: Window, kind: string, selector = 'a'): string {
  const target = window.document.querySelector(selector)!;
  target.dispatchEvent(new window.Event(kind, { bubbles: true }));
  return target.closest('a')!.getAttribute('href')!;
}

describe('ORDER_LINK_HOST_JS', () => {
  it('localhost로 연 페이지에서는 127.0.0.1 링크를 누르기 직전에 localhost로 바꾼다', () => {
    const w = open(
      'http://localhost:7914/',
      '<a class="blick-order-link" href="http://127.0.0.1:7915/#s/ex-1">ex-1</a>',
    );
    expect(fire(w, 'click')).toBe('http://localhost:7915/#s/ex-1');
  });

  it('127.0.0.1로 연 페이지에서는 localhost 링크를 127.0.0.1로 바꾼다', () => {
    const w = open(
      'http://127.0.0.1:7915/',
      '<a class="blick-order-link" href="http://localhost:7914/#order/ord-1">주문 보기</a>',
    );
    expect(fire(w, 'click')).toBe('http://127.0.0.1:7914/#order/ord-1');
  });

  it.each(['pointerover', 'focusin', 'auxclick', 'contextmenu'])(
    '%s에서도 바꿔 새 탭 열기와 주소 복사가 같은 주소를 쓴다',
    (kind) => {
      const w = open(
        'http://localhost:7914/',
        '<a class="blick-order-link" href="http://127.0.0.1:7915/#s/ex-1"><span>ex-1</span></a>',
      );
      expect(fire(w, kind, 'a span')).toBe('http://localhost:7915/#s/ex-1');
    },
  );

  it('호스트가 이미 같으면 그대로 둔다', () => {
    const w = open(
      'http://127.0.0.1:7914/',
      '<a class="blick-order-link" href="http://127.0.0.1:7915/#s/ex-1">ex-1</a>',
    );
    expect(fire(w, 'click')).toBe('http://127.0.0.1:7915/#s/ex-1');
  });

  it('blick-order-link가 아닌 링크와 루프백 밖 호스트는 건드리지 않는다', () => {
    const w = open(
      'http://localhost:7914/',
      '<a id="plain" href="http://127.0.0.1:7915/">plain</a>' +
        '<a id="far" class="blick-order-link" href="http://example.com:7915/">far</a>',
    );
    expect(fire(w, 'click', '#plain')).toBe('http://127.0.0.1:7915/');
    expect(fire(w, 'click', '#far')).toBe('http://example.com:7915/');
  });

  it('file://로 연 페이지는 호스트가 비어 있어 그대로 둔다', () => {
    const w = open(
      'file:///tmp/browse.html',
      '<a class="blick-order-link" href="http://127.0.0.1:7915/#s/ex-1">ex-1</a>',
    );
    expect(fire(w, 'click')).toBe('http://127.0.0.1:7915/#s/ex-1');
  });

  it('두 번 실어도 리스너를 한 번만 건다', () => {
    const w = open(
      'http://localhost:7914/',
      '<a class="blick-order-link" href="http://127.0.0.1:7915/#s/ex-1">ex-1</a>',
    );
    w.eval(ORDER_LINK_HOST_JS);
    expect((w as unknown as { __gestaltOrderLinkHost: boolean }).__gestaltOrderLinkHost).toBe(true);
    expect(fire(w, 'click')).toBe('http://localhost:7915/#s/ex-1');
  });
});
