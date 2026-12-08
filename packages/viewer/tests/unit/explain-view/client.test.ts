import { afterEach, describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import { EXPLAIN_VIEW_JS, renderExplainView } from '#viewer/explain-view/index.js';
import { INPUT } from './fixtures.js';

const windows: Window[] = [];
afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
});

function open(hash = '') {
  const window = new Window({
    url: `http://127.0.0.1/view.html${hash}`,
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  windows.push(window);
  const html = renderExplainView(INPUT);
  window.document.write(html.replace(/<script>[\s\S]*?<\/script>/g, ''));
  window.eval(EXPLAIN_VIEW_JS);
  const doc = window.document;
  const root = doc.querySelector<HTMLElement>('[data-xv-root]')!;
  const passage = (id: string) => doc.querySelector<HTMLElement>(`.xv-psg[data-anchor="${id}"]`)!;
  const chip = (id: string) => doc.querySelector<HTMLElement>(`.xv-chip[data-anchor="${id}"]`)!;
  const view = (v: string) => doc.querySelector<HTMLElement>(`[data-view-set="${v}"]`)!.click();
  const lit = () =>
    [...doc.querySelectorAll<HTMLElement>('[data-line][data-hl]')].map((el) =>
      Number(el.getAttribute('data-line')),
    );
  const pressed = () =>
    [...doc.querySelectorAll<HTMLElement>('[data-anchor][aria-pressed="true"]')].map(
      (el) => `${el.className}:${el.getAttribute('data-anchor')}`,
    );
  return { window, doc, root, passage, chip, view, lit, pressed };
}

describe('나란히 보기 화면 스크립트', () => {
  it('구절을 누르면 짝 코드 줄이 강조되고 다른 구절을 누르면 강조가 옮겨 간다', () => {
    const t = open();
    expect(t.lit()).toEqual([]);
    t.passage('cache').click();
    expect(t.lit()).toEqual([2, 3]);
    expect(t.root.getAttribute('data-selected')).toBe('cache');
    expect(t.pressed()).toEqual(['xv-psg:cache', 'xv-chip:cache']);
    expect(t.doc.querySelector('[data-xv-now]')!.textContent).toBe('먼저 캐시를 본다');

    t.passage('db').click();
    expect(t.lit()).toEqual([4]);
    expect(t.pressed()).toEqual(['xv-psg:db']);
  });

  it('메모 칩을 누르면 그 짝을 고른다', () => {
    const t = open();
    expect(t.chip('store').textContent).toBe('<만료 없음>');
    t.chip('store').click();
    expect(t.lit()).toEqual([5]);
    expect(t.pressed()).toEqual(['xv-psg:store', 'xv-chip:store']);
  });

  it('보기 세 가지를 오가도 고른 구절과 강조가 남는다', () => {
    const t = open();
    t.passage('cache').click();
    for (const v of ['code', 'plain', 'side', 'code']) {
      t.view(v);
      expect(t.root.getAttribute('data-view')).toBe(v);
      expect(t.lit()).toEqual([2, 3]);
      expect(t.root.getAttribute('data-selected')).toBe('cache');
      const on = [...t.doc.querySelectorAll('[data-view-set][aria-pressed="true"]')].map((b) =>
        b.getAttribute('data-view-set'),
      );
      expect(on).toEqual([v]);
    }
  });

  it('주소 해시에 상태를 적고 새로 열면 같은 자리로 돌아온다', () => {
    const t = open();
    t.view('plain');
    t.passage('db').click();
    expect(t.window.location.hash).toBe('#v=plain&a=db');

    const again = open('#v=plain&a=db');
    expect(again.root.getAttribute('data-view')).toBe('plain');
    expect(again.lit()).toEqual([4]);
  });

  it('모르는 보기와 없는 구절은 무시한다', () => {
    const t = open('#v=nope&a=missing');
    expect(t.root.getAttribute('data-view')).toBe('side');
    expect(t.lit()).toEqual([]);
  });
});
