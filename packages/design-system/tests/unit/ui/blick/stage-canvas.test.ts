import { describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import {
  layoutChain,
  layoutSplit,
  renderStageCanvas,
  type StageCanvas,
  type StageCardInput,
} from '#design-system/ui/blick/stage-canvas.js';

const card = (id: string, extra: Partial<StageCardInput> = {}): StageCardInput => ({
  id,
  kind: 'skill',
  name: id,
  state: 'idle',
  active: false,
  ...extra,
});

function dom(html: string) {
  const window = new Window();
  window.document.body.innerHTML = html;
  return window.document;
}

const text = (doc: ReturnType<typeof dom>, sel: string) =>
  doc.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim();

describe('layoutChain', () => {
  it('카드를 받은 순서대로 가로 한 줄에 놓고 이웃끼리만 잇는다', () => {
    const c = layoutChain([card('a'), card('b'), card('c')]);
    expect(c.cards.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(new Set(c.cards.map((x) => x.y))).toEqual(new Set([0]));
    expect(c.cards[0]!.x).toBeLessThan(c.cards[1]!.x);
    expect(c.cards[1]!.x).toBeLessThan(c.cards[2]!.x);
    expect(c.edges).toEqual([
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
    ]);
  });

  it('카드가 없으면 크기도 0이다', () => {
    expect(layoutChain([])).toEqual({ cards: [], edges: [], width: 0, height: 0 });
  });
});

describe('layoutSplit', () => {
  const ship = card('ship', { kind: 'ship' });

  it('자식은 dependsOn 깊이를 열로 놓고 ship 카드는 오른쪽 끝에 하나만 둔다', () => {
    const c = layoutSplit(
      [
        { card: card('u1', { kind: 'order' }), dependsOn: [] },
        { card: card('u2', { kind: 'order' }), dependsOn: [] },
        { card: card('u3', { kind: 'order' }), dependsOn: ['u1', 'u2'] },
      ],
      ship,
    );
    const x = Object.fromEntries(c.cards.map((k) => [k.id, k.x]));
    expect(x.u1).toBe(x.u2);
    expect(x.u3).toBeGreaterThan(x.u1!);
    expect(x.ship).toBeGreaterThan(x.u3!);
    expect(c.cards.filter((k) => k.kind === 'ship')).toHaveLength(1);
    expect(c.cards.at(-1)!.id).toBe('ship');
    // 기다리는 자식이 있는 u1, u2는 ship으로 바로 잇지 않는다
    expect(c.edges).toEqual([
      { from: 'u1', to: 'u3' },
      { from: 'u2', to: 'u3' },
      { from: 'u3', to: 'ship' },
    ]);
  });

  it('순환이나 목록에 없는 id에 기댄 자식은 첫 열에 둔다', () => {
    const c = layoutSplit(
      [
        { card: card('a'), dependsOn: ['b'] },
        { card: card('b'), dependsOn: ['a'] },
        { card: card('c'), dependsOn: ['nope'] },
      ],
      ship,
    );
    const x = Object.fromEntries(c.cards.map((k) => [k.id, k.x]));
    expect(x.a).toBe(0);
    expect(x.b).toBe(0);
    expect(x.c).toBe(0);
    expect(c.edges.some((e) => e.from === 'nope')).toBe(false);
    // 같은 열에 모인 순환 자식끼리 간선을 그리면 거꾸로 가는 선이 생겨서 ship으로만 잇는다
    expect(c.edges.filter((e) => e.to !== 'ship')).toEqual([]);
    expect(c.edges.map((e) => e.from).sort()).toEqual(['a', 'b', 'c']);
  });

  it('순환 자식에 기댄 자식도 첫 열에 두고 순환 쪽과 간선을 잇지 않는다', () => {
    const c = layoutSplit(
      [
        { card: card('a'), dependsOn: ['b'] },
        { card: card('b'), dependsOn: ['a'] },
        { card: card('d'), dependsOn: ['a'] },
      ],
      ship,
    );
    expect(c.cards.find((k) => k.id === 'd')!.x).toBe(0);
    expect(c.edges).toEqual([
      { from: 'a', to: 'ship' },
      { from: 'b', to: 'ship' },
      { from: 'd', to: 'ship' },
    ]);
  });

  it('자식이 없어도 ship 카드는 그린다', () => {
    const c = layoutSplit([], ship);
    expect(c.cards.map((k) => k.id)).toEqual(['ship']);
    expect(c.edges).toEqual([]);
  });
});

describe('renderStageCanvas', () => {
  it('로컬에서 못 찾은 값은 추정하지 않고 모름으로 그린다', () => {
    const canvas: StageCanvas = layoutChain([
      card('i', { kind: 'interview', state: 'done', qa: { key: 'interview', items: null } }),
      card('e', {
        kind: 'execute',
        state: 'running',
        execute: { sessionId: null, done: null, total: null },
      }),
      card('s', { kind: 'ship', state: 'idle', ship: { rounds: null, ci: null } }),
    ]);
    const doc = dom(renderStageCanvas(canvas, { spinner: false }));
    expect(text(doc, '[data-stage-card="i"] .blick-card-meta')).toBe('질문 모름');
    expect(text(doc, '[data-stage-card="e"] .blick-card-meta')).toBe('세션 모름');
    expect(text(doc, '[data-stage-card="e"] [data-session-link]')).toBe('모름');
    expect(text(doc, '[data-stage-card="s"] .blick-card-meta')).toBe('리뷰 모름CI 모름');
    expect(doc.querySelector('[data-stage-card="s"] [data-unknown]')!.textContent).toBe(
      '리뷰 라운드 모름',
    );
    expect(text(doc, '[data-stage-card="s"] [data-ci]')).toBe('모름');
  });

  it('리뷰 라운드와 CI, 실행 진행을 카드에 싣는다', () => {
    const canvas = layoutChain([
      card('e', {
        kind: 'execute',
        state: 'done',
        execute: { sessionId: 'sess-1234567890', done: 3, total: 4, score: '0.91' },
      }),
      card('s', {
        kind: 'ship',
        state: 'gate',
        ship: {
          rounds: [
            { round: 1, verdict: 'request_changes', comments: 4 },
            { round: 2, verdict: null, comments: 0 },
          ],
          ci: 'passed',
          ciAt: '2026-12-01T00:00:00.000Z',
          prRef: 'acme/app#12',
        },
      }),
    ]);
    const doc = dom(renderStageCanvas(canvas, { spinner: false }));
    expect(text(doc, '[data-stage-card="e"] .blick-card-progress')).toBe('3/4');
    expect(doc.querySelector('[data-stage-card="e"] .blick-bar i')!.getAttribute('style')).toBe(
      'width:75%',
    );
    expect(text(doc, '[data-stage-card="s"] .blick-card-meta')).toBe('리뷰 2라운드CI 통과');
    expect(
      [...doc.querySelectorAll('[data-stage-card="s"] .blick-rounds li')].map((li) =>
        li.textContent!.trim(),
      ),
    ).toEqual(['1라운드변경 요청코멘트 4', '2라운드판정 전코멘트 0']);
    expect(text(doc, '[data-stage-card="s"] dd:last-of-type')).toBe('acme/app#12');
  });

  it('화면 밖 주소는 링크로 그리지 않는다', () => {
    const canvas = layoutChain([
      card('e', {
        kind: 'execute',
        execute: { sessionId: 's1', done: 0, total: 1, href: 'https://example.com/s1' },
      }),
      card('o', {
        kind: 'order',
        order: { id: 'ord-1', status: 'running', href: 'javascript:alert(1)', steps: [] },
      }),
      card('p', {
        kind: 'order',
        order: { id: 'ord-2', status: 'done', href: '#order/ord-2', steps: [] },
      }),
    ]);
    const doc = dom(renderStageCanvas(canvas, { spinner: false }));
    expect(doc.querySelector('[data-stage-card="e"] a')).toBeNull();
    expect(doc.querySelector('[data-stage-card="o"] a')).toBeNull();
    expect(doc.querySelector('[data-stage-card="p"] a')!.getAttribute('href')).toBe('#order/ord-2');
  });

  it('바깥 텍스트는 이스케이프한다', () => {
    const canvas = layoutChain([card('x', { name: '<img src=x onerror=alert(1)>' })]);
    const html = renderStageCanvas(canvas, { spinner: false });
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });

  it('스피너는 켰을 때 도는 카드에만 붙는다', () => {
    const canvas = layoutChain([
      card('a', { state: 'running', active: true }),
      card('b', { state: 'done' }),
    ]);
    const on = dom(renderStageCanvas(canvas, { spinner: true }));
    const off = dom(renderStageCanvas(canvas, { spinner: false }));
    expect(on.querySelectorAll('.vs-activity')).toHaveLength(1);
    expect(on.querySelector('[data-stage-card="a"] .vs-activity')).not.toBeNull();
    expect(off.querySelectorAll('.vs-activity')).toHaveLength(0);
  });

  it('카드가 없으면 빈 캔버스 안내만 그린다', () => {
    const doc = dom(renderStageCanvas(layoutChain([]), { spinner: true }));
    expect(text(doc, '.blick-stage-canvas')).toBe('아직 시작한 단계가 없어요.');
  });
});
