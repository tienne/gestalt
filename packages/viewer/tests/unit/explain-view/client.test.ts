import { afterEach, describe, expect, it, vi } from 'vitest';
import { Window } from 'happy-dom';
import { EXPLAIN_VIEW_JS, renderExplainView } from '#viewer/explain-view/index.js';
import { INPUT } from './fixtures.js';

const windows: Window[] = [];
afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
});

function open(hash = '', width = 1280) {
  const window = new Window({
    url: `http://127.0.0.1/view.html${hash}`,
    width,
    height: 800,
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
    [...doc.querySelectorAll<HTMLElement>('[data-anchor][aria-current="true"]')].map(
      (el) => `${el.className}:${el.getAttribute('data-anchor')}`,
    );
  const line = (n: number) => doc.querySelector<HTMLElement>(`[data-line="${n}"]`)!;
  const now = () =>
    [...doc.querySelectorAll<HTMLElement>('[data-xv-now-text] span')].map((el) => [
      el.className,
      el.textContent,
    ]);
  const goto = () => doc.querySelector<HTMLElement>('[data-xv-goto]')!;
  return { window, doc, root, passage, chip, view, lit, pressed, line, now, goto };
}

describe('나란히 보기 화면 스크립트', () => {
  it('구절을 누르면 짝 코드 줄이 강조되고 다른 구절을 누르면 강조가 옮겨 간다', () => {
    const t = open();
    expect(t.lit()).toEqual([]);
    t.passage('cache').click();
    expect(t.lit()).toEqual([2, 3]);
    expect(t.root.getAttribute('data-selected')).toBe('cache');
    expect(t.pressed()).toEqual(['xv-psg:cache', 'xv-chip:cache']);
    expect(t.now()).toEqual([
      ['xv-now-psg', '먼저 캐시를 본다'],
      ['xv-now-where', 'src/user.ts 2–3줄'],
      ['xv-now-note', '캐시 키는 사용자 id'],
    ]);
    expect(t.doc.querySelector('[data-xv-now-text]')!.textContent).toBe(
      '먼저 캐시를 본다 src/user.ts 2–3줄 캐시 키는 사용자 id',
    );

    t.passage('db').click();
    expect(t.lit()).toEqual([4]);
    expect(t.pressed()).toEqual(['xv-psg:db']);
    expect(t.now().map((x) => x[0])).toEqual(['xv-now-psg', 'xv-now-where']);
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

  it('코드만 보기에서는 첫 강조 줄로 페이지를 굴린다', () => {
    const t = open('#v=code');
    const spy = vi.fn();
    t.line(2).scrollIntoView = spy;
    t.passage('cache').click();
    expect(spy).toHaveBeenCalledWith({ block: 'nearest' });
    expect(t.goto().hasAttribute('hidden')).toBe(true);
  });

  it('두 열 나란히 보기에서는 코드 칸 안쪽만 굴린다', () => {
    const t = open();
    const pane = t.doc.querySelector<HTMLElement>('[data-xv-code]')!;
    const spy = vi.fn();
    t.line(2).scrollIntoView = spy;
    pane.getBoundingClientRect = () => ({ top: 0, bottom: 100 }) as DOMRect;
    t.line(2).getBoundingClientRect = () => ({ top: 300, bottom: 320 }) as DOMRect;
    pane.scrollTop = 0;
    t.passage('cache').click();
    expect(spy).not.toHaveBeenCalled();
    expect(pane.scrollTop).toBeGreaterThan(0);
    expect(t.goto().hasAttribute('hidden')).toBe(true);
  });

  it('쉬운 말 먼저와 한 열 나란히 보기에서는 굴리지 않고 코드 보기 버튼을 띄운다', () => {
    for (const [hash, width] of [
      ['#v=plain', 1280],
      ['', 600],
    ] as const) {
      const t = open(hash, width);
      const spy = vi.fn();
      t.line(2).scrollIntoView = spy;
      t.passage('cache').click();
      expect(spy).not.toHaveBeenCalled();
      expect(t.goto().hasAttribute('hidden')).toBe(false);
      t.goto().click();
      expect(spy).toHaveBeenCalledWith({ block: 'center' });
    }
  });

  it('코드 보기를 누르면 읽기 위치도 강조 첫 줄로 옮기고 떠나면 탭 순서에서 뺀다', () => {
    const t = open('#v=plain');
    t.passage('cache').click();
    t.goto().focus();
    t.goto().click();
    expect(t.doc.activeElement).toBe(t.line(2));
    expect(t.line(2).getAttribute('tabindex')).toBe('-1');
    t.goto().focus();
    expect(t.line(2).hasAttribute('tabindex')).toBe(false);
  });

  it('고른 구절과 칩만 aria-current를 달고 토글 상태는 싣지 않는다', () => {
    const t = open();
    t.passage('cache').click();
    t.passage('cache').click();
    expect(t.pressed()).toEqual(['xv-psg:cache', 'xv-chip:cache']);
    expect(t.doc.querySelectorAll('[data-anchor][aria-pressed]')).toHaveLength(0);
  });

  it('두 열 나란히 보기에서만 코드 칸이 탭으로 닿는다', () => {
    // happy-dom의 change 이벤트 때문에 좁은 창에서 시작한다
    const t = open('', 600);
    const pane = t.doc.querySelector<HTMLElement>('[data-xv-code]')!;
    expect(pane.hasAttribute('tabindex')).toBe(false);
    t.window.happyDOM.setViewport({ width: 1280, height: 800 });
    expect(pane.getAttribute('tabindex')).toBe('0');
    t.view('plain');
    expect(pane.hasAttribute('tabindex')).toBe(false);
    t.view('side');
    expect(pane.getAttribute('tabindex')).toBe('0');
  });

  it('코드만 보기로 바꾸면 코드 보기 버튼을 숨긴다', () => {
    const t = open('#v=plain');
    t.passage('cache').click();
    expect(t.goto().hasAttribute('hidden')).toBe(false);
    t.view('code');
    expect(t.goto().hasAttribute('hidden')).toBe(true);
  });

  it('창 너비가 두 열 경계를 넘으면 코드 보기 버튼을 다시 정한다', () => {
    // happy-dom은 change 이벤트의 처음 상태를 늘 안 맞음으로 잡아서 좁은 창에서 시작한다
    const t = open('', 600);
    t.passage('cache').click();
    expect(t.goto().hasAttribute('hidden')).toBe(false);
    t.window.happyDOM.setViewport({ width: 1280, height: 800 });
    expect(t.goto().hasAttribute('hidden')).toBe(true);
    t.window.happyDOM.setViewport({ width: 600, height: 800 });
    expect(t.goto().hasAttribute('hidden')).toBe(false);
  });

  it('한 열에서 두 열로 넓어지면 코드 칸 안에서 강조 줄로 간다', () => {
    const t = open('', 600);
    const pane = t.doc.querySelector<HTMLElement>('[data-xv-code]')!;
    t.passage('cache').click();
    pane.getBoundingClientRect = () => ({ top: 0, bottom: 100 }) as DOMRect;
    t.line(2).getBoundingClientRect = () => ({ top: 300, bottom: 320 }) as DOMRect;
    pane.scrollTop = 0;
    t.window.happyDOM.setViewport({ width: 1280, height: 800 });
    expect(pane.scrollTop).toBeGreaterThan(0);
  });

  it('코드만 보기에서는 창 너비가 바뀌어도 다시 굴리지 않는다', () => {
    const t = open('#v=code', 600);
    const spy = vi.fn();
    t.line(2).scrollIntoView = spy;
    t.passage('cache').click();
    expect(spy).toHaveBeenCalledTimes(1);
    t.window.happyDOM.setViewport({ width: 1280, height: 800 });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('아래 바 문장은 넘칠 때만 탭으로 닿고 창 크기가 바뀌면 다시 정한다', () => {
    const t = open();
    const text = t.doc.querySelector<HTMLElement>('[data-xv-now-text]')!;
    let scrollHeight = 200;
    Object.defineProperty(text, 'scrollHeight', { get: () => scrollHeight });
    Object.defineProperty(text, 'clientHeight', { get: () => 80 });
    t.passage('cache').click();
    expect(text.getAttribute('tabindex')).toBe('0');
    scrollHeight = 80;
    t.window.dispatchEvent(new t.window.Event('resize'));
    expect(text.hasAttribute('tabindex')).toBe(false);
  });
});
