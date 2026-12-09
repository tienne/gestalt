import { afterEach, describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import { BLICK_CAMERA_JS, BLICK_PAN_PX } from '#design-system/ui/blick/client.js';
import {
  layoutChain,
  layoutSplit,
  renderStageCanvas,
  type StageCardInput,
} from '../../../orca-plugin/src/stage-canvas.js';
import {
  STAGE_PAN_PX,
  STAGE_ZOOM_STEP,
  StageCamera,
} from '../../../orca-plugin/src/stage-camera.js';
import { renderStageLine } from '../../../orca-plugin/src/stage-line.js';
import { describeCameraKeyboard } from '../../../packages/design-system/tests/unit/ui/blick/camera-keyboard.js';

// 오르카 터미널 상세는 Blick 카메라 스크립트를 못 싣고 stage-camera.ts로 옮겨 쓴다.
// browse와 Blick 상세에 돌리는 키보드 검사를 복사본에도 그대로 돌린다.
// 터미널이 1초마다 상세를 다시 그려도 카메라 자리와 펼친 카드, 본문 스크롤, 초점이 남는지도 본다

const card = (id: string, extra: Partial<StageCardInput> = {}): StageCardInput => ({
  id,
  kind: 'skill',
  name: id,
  state: 'idle',
  active: false,
  ...extra,
});

function chain(active = 'ex'): StageCardInput[] {
  return [
    card('iv', {
      kind: 'interview',
      state: 'done',
      qa: { key: 'interview', items: [{ question: '어느 화면인가요?', answer: '목록 화면' }] },
    }),
    card('sp', { kind: 'spec', state: 'done', qa: { key: 'spec', items: [] } }),
    card('ex', {
      kind: 'execute',
      state: active === 'ex' ? 'running' : 'done',
      active: active === 'ex',
      execute: { sessionId: 's1', done: 1, total: 3 },
    }),
    card('rv', { kind: 'skill', name: 'review', state: 'idle' }),
    card('sh', {
      kind: 'ship',
      state: active === 'sh' ? 'running' : 'idle',
      active: active === 'sh',
      ship: { rounds: null, ci: null },
    }),
    card('dn', { kind: 'skill', name: 'done', state: 'idle' }),
  ];
}

function split(): string {
  const child = (id: string) =>
    card(id, {
      kind: 'order',
      state: 'running',
      order: { id, status: 'running', href: `#order/${id}`, steps: [] },
    });
  return renderStageCanvas(
    layoutSplit(
      [
        { card: child('u1'), dependsOn: [] },
        { card: child('u2'), dependsOn: ['u1'] },
        { card: child('u3'), dependsOn: ['u2'] },
      ],
      card('ship', { kind: 'ship', state: 'idle', ship: { rounds: null, ci: null } }),
    ),
    { spinner: false },
  );
}

const box = (id: string, canvas: string, hash?: string) =>
  `<div class="stage" data-stage-order="${id}"${hash ? ` data-stage-hash="${hash}"` : ''}>${canvas}</div>`;

const windows: Window[] = [];
afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
});

/** 터미널 뷰처럼 root에 상자를 그리고 카메라를 단다. render는 terminal-view.ts의 render()와 같은 순서로 갈아 끼운다 */
function terminal(size: { width: number; height: number } = { width: 1024, height: 768 }) {
  const window = new Window({ url: 'http://127.0.0.1/', ...size });
  windows.push(window);
  const doc = window.document;
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  const camera = new StageCamera(root as unknown as HTMLElement);
  camera.mount();
  // 두 번 불러도 이벤트는 한 번만 걸린다. 아래 키보드 검사가 옮기는 간격으로 이걸 같이 본다
  camera.mount();
  let first = true;
  const render = (markup: string) => {
    const kept = first ? null : camera.keep();
    root.innerHTML = markup;
    const focused = camera.put(kept, !first);
    first = false;
    return focused;
  };
  return { window, doc, root, camera, render };
}

const chainCanvas = (active?: string) =>
  renderStageCanvas(layoutChain(chain(active)), { spinner: false });

describeCameraKeyboard(
  '오르카 터미널 단일 주문 상세',
  () => {
    const t = terminal();
    return { window: t.window, show: () => t.render(box('o1', chainCanvas())) };
  },
  { scope: '[data-stage-order="o1"]' },
);

describeCameraKeyboard(
  '오르카 터미널 분할 부모 상세',
  () => {
    const t = terminal();
    return { window: t.window, show: () => t.render(box('o1', split())) };
  },
  { scope: '[data-stage-order="o1"]' },
);

describe('오르카 터미널 단계 캔버스 카메라', () => {
  const transform = (doc: Window['document'], id: string) =>
    doc.querySelector<HTMLElement>(`[data-stage-order="${id}"] .blick-world`)!.style.transform;
  const key = (t: ReturnType<typeof terminal>, id: string, k: string) =>
    t.doc
      .querySelector(`[data-stage-order="${id}"] .blick-canvas`)!
      .dispatchEvent(
        new t.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }),
      );

  it('옮기는 간격과 줌 배율이 Blick 카메라와 같다', () => {
    expect(STAGE_PAN_PX).toBe(BLICK_PAN_PX);
    expect(STAGE_ZOOM_STEP).toBe(Number(/STEP=([\d.]+)/.exec(BLICK_CAMERA_JS)![1]!));
  });

  it('다시 그려도 옮긴 카메라와 펼친 카드, 본문 스크롤, 초점이 남는다', () => {
    const t = terminal();
    t.render(box('o1', chainCanvas()));
    key(t, 'o1', 'ArrowRight');
    key(t, 'o1', '+');
    const head = t.doc.querySelector<HTMLElement>('[data-stage-card="iv"] [data-toggle]')!;
    head.click();
    const body = t.doc.querySelector<HTMLElement>('[data-stage-card="iv"] .blick-stage-body')!;
    expect(body.hidden).toBe(false);
    body.scrollTop = 48;
    // 화면 밖 카드라 초점을 주면 카메라가 가운데로 옮긴다. 그 자리가 다시 그린 뒤에도 남아야 한다
    head.focus();
    const moved = transform(t.doc, 'o1');

    t.render(box('o1', chainCanvas()));
    const head2 = t.doc.querySelector<HTMLElement>('[data-stage-card="iv"] [data-toggle]')!;
    expect(head2).not.toBe(head);
    expect(transform(t.doc, 'o1')).toBe(moved);
    expect(
      t.doc.querySelector('[data-stage-order="o1"] .blick-canvas')!.getAttribute('data-follow'),
    ).toBe('false');
    expect(head2.getAttribute('aria-expanded')).toBe('true');
    expect(
      t.doc.querySelector<HTMLElement>('[data-stage-card="iv"] .blick-stage-body')!.scrollTop,
    ).toBe(48);
    expect(t.doc.activeElement).toBe(head2);
  });

  it('따라가기 중이면 다시 그릴 때 새로 도는 카드로 옮겨 간다', () => {
    const t = terminal();
    t.render(box('o1', chainCanvas('ex')));
    const canvas = () => t.doc.querySelector<HTMLElement>('[data-stage-order="o1"] .blick-canvas')!;
    Object.defineProperty(canvas(), 'clientWidth', { configurable: true, value: 320 });
    Object.defineProperty(canvas(), 'clientHeight', { configurable: true, value: 200 });
    t.doc.querySelector<HTMLElement>('[data-stage-order="o1"] [data-cam="fit"]')!.click();
    const atExecute = transform(t.doc, 'o1');

    // 다시 그린 캔버스도 같은 크기로 보이게 한다. 실제 화면에서는 CSS가 크기를 정한다
    const proto = Object.getPrototypeOf(canvas()) as object;
    const restore = Object.getOwnPropertyDescriptors(proto);
    Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 320 });
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 200 });
    try {
      t.render(box('o1', chainCanvas('sh')));
      expect(canvas().getAttribute('data-follow')).toBe('true');
      expect(transform(t.doc, 'o1')).not.toBe(atExecute);
      expect(canvas().classList.contains('is-follow')).toBe(true);
    } finally {
      for (const k of ['clientWidth', 'clientHeight'] as const) {
        if (restore[k]) Object.defineProperty(proto, k, restore[k]);
        else delete (proto as Record<string, unknown>)[k];
      }
    }
  });

  it('따라가기 중인 자리가 그대로면 다시 그려도 옮겨 가는 모습을 켜지 않고 레이아웃도 읽지 않는다', () => {
    const t = terminal();
    const both = () => box('o1', chainCanvas(), 'h1') + box('o2', chainCanvas(), 'h2');
    t.render(both());
    const proto = t.window.HTMLElement.prototype as unknown as {
      getBoundingClientRect: () => unknown;
    };
    const original = proto.getBoundingClientRect;
    let reads = 0;
    proto.getBoundingClientRect = function (this: unknown) {
      reads++;
      return original.call(this);
    };
    try {
      t.render(both());
      t.render(both());
    } finally {
      proto.getBoundingClientRect = original;
    }
    expect(reads).toBe(0);
    for (const id of ['o1', 'o2']) {
      const canvas = t.doc.querySelector(`[data-stage-order="${id}"] .blick-canvas`)!;
      expect(canvas.getAttribute('data-follow')).toBe('true');
      expect(canvas.classList.contains('is-follow')).toBe(false);
    }
  });

  it('주문마다 카메라를 따로 기억하고 접은 주문은 잊는다', () => {
    const t = terminal();
    const both = () => box('o1', chainCanvas()) + box('o2', chainCanvas());
    t.render(both());
    const fresh = transform(t.doc, 'o2');
    key(t, 'o1', 'ArrowDown');
    const moved = transform(t.doc, 'o1');
    t.render(both());
    expect(transform(t.doc, 'o1')).toBe(moved);
    expect(transform(t.doc, 'o2')).toBe(fresh);

    t.camera.forget(new Set(['o2']));
    t.render(both());
    expect(transform(t.doc, 'o1')).toBe(fresh);
  });

  it('단계 해시가 그대로면 전 상자를 다시 끼우고 바뀌면 새로 그린다', () => {
    const t = terminal();
    t.render(box('o1', chainCanvas(), 'h1'));
    const canvas = () => t.doc.querySelector('[data-stage-order="o1"] .blick-canvas')!;
    const first = canvas();
    const head = t.doc.querySelector<HTMLElement>('[data-stage-card="iv"] [data-toggle]')!;
    head.focus();
    expect(t.render(box('o1', chainCanvas(), 'h1'))).toBe(true);
    expect(canvas()).toBe(first);
    expect(t.doc.activeElement).toBe(head);
    t.render(box('o1', chainCanvas('sh'), 'h2'));
    expect(canvas()).not.toBe(first);
  });
});

describe('오르카 사이드바 폭의 단계 타임라인', () => {
  // terminal-markup.ts의 stageBlock처럼 캔버스와 타임라인을 같이 싣는다. 폭에 따라 CSS가 한쪽만 보인다
  const both = (active?: string) => {
    const canvas = layoutChain(chain(active));
    return box('o1', renderStageCanvas(canvas, { spinner: false }) + renderStageLine(canvas));
  };
  const narrow = () => terminal({ width: 400, height: 800 });

  function spyScroll(t: ReturnType<typeof terminal>) {
    const calls: string[] = [];
    const proto = t.window.HTMLElement.prototype as unknown as {
      scrollIntoView: (this: Element) => void;
    };
    proto.scrollIntoView = function (this: Element) {
      calls.push(this.getAttribute('data-line-card') ?? '');
    };
    return calls;
  }

  it('happy-dom이 창 폭으로 사이드바 미디어 쿼리를 가른다', () => {
    expect(narrow().window.matchMedia('(max-width: 480px)').matches).toBe(true);
    expect(terminal().window.matchMedia('(max-width: 480px)').matches).toBe(false);
  });

  it('지금 도는 카드가 바뀔 때만 그 줄로 스크롤한다', () => {
    const t = narrow();
    const calls = spyScroll(t);
    t.render(both('ex'));
    expect(calls).toEqual(['ex']);
    t.render(both('ex'));
    t.render(both('ex'));
    expect(calls).toEqual(['ex']);
    t.render(both('sh'));
    expect(calls).toEqual(['ex', 'sh']);
  });

  it('접었다 다시 펼친 주문은 도는 카드로 다시 스크롤한다', () => {
    const t = narrow();
    const calls = spyScroll(t);
    t.render(both('ex'));
    t.camera.forget(new Set());
    t.render(both('ex'));
    expect(calls).toEqual(['ex', 'ex']);
  });

  it('넓은 화면에서는 카메라가 맡으니 타임라인으로 스크롤하지 않는다', () => {
    const t = terminal();
    const calls = spyScroll(t);
    t.render(both('ex'));
    t.render(both('sh'));
    expect(calls).toEqual([]);
  });

  it('펼친 질문 답변은 다시 그려도 펼친 채로 남고 주문마다 따로 기억한다', () => {
    const t = narrow();
    spyScroll(t);
    const two = () =>
      both('ex') + both('ex').replace('data-stage-order="o1"', 'data-stage-order="o2"');
    t.render(two());
    const qa = (id: string) =>
      t.doc.querySelector<HTMLDetailsElement>(
        `[data-stage-order="${id}"] details[data-line-key="iv"]`,
      )!;
    qa('o1').open = true;
    t.render(two());
    expect(qa('o1').open).toBe(true);
    expect(qa('o2').open).toBe(false);
    qa('o1').open = false;
    t.render(two());
    expect(qa('o1').open).toBe(false);
  });

  it('질문 답변 머리와 실행 세션 링크에 있던 초점은 다시 그려도 그 자리로 돌아온다', () => {
    const t = narrow();
    spyScroll(t);
    const cards = chain('ex').map((c) =>
      c.id === 'ex' ? { ...c, execute: { ...c.execute!, href: '#session/s1' } } : c,
    );
    const markup = () => {
      const canvas = layoutChain(cards);
      return box('o1', renderStageCanvas(canvas, { spinner: false }) + renderStageLine(canvas));
    };
    t.render(markup());
    const summary = () =>
      t.doc.querySelector<HTMLElement>(
        '[data-stage-order="o1"] details[data-line-key="iv"] > summary',
      )!;
    const first = summary();
    first.focus();
    expect(t.render(markup())).toBe(true);
    expect(summary()).not.toBe(first);
    expect(t.doc.activeElement).toBe(summary());

    const link = () =>
      t.doc.querySelector<HTMLElement>(
        '[data-stage-order="o1"] [data-line-card="ex"] a[href="#session/s1"]',
      )!;
    link().focus();
    t.render(markup());
    expect(t.doc.activeElement).toBe(link());
  });

  it('사이드바 폭에서 넓어지면 숨어 있던 캔버스를 넓어진 폭에 맞춘다', () => {
    const transform = (t: ReturnType<typeof terminal>) =>
      t.doc.querySelector<HTMLElement>('[data-stage-order="o1"] .blick-world')!.style.transform;
    // 실제 화면에서는 CSS가 캔버스 크기를 정한다. happy-dom은 늘 0이라 보이는 폭을 직접 준다
    const sized = (t: ReturnType<typeof terminal>) => {
      const proto = t.window.HTMLElement.prototype as object;
      // 원형에 원래 getter가 있어서 지우지 않고 되돌린다. 지우면 같은 워커에서 뒤에 도는 파일의 clientHeight가 undefined가 된다
      const restore = Object.getOwnPropertyDescriptors(proto);
      Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 320 });
      Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 200 });
      return () => {
        for (const k of ['clientWidth', 'clientHeight'] as const) {
          if (restore[k]) Object.defineProperty(proto, k, restore[k]);
          else delete (proto as Record<string, unknown>)[k];
        }
      };
    };
    const wide = terminal();
    const undoWide = sized(wide);
    const t = narrow();
    spyScroll(t);
    const undo = sized(t);
    try {
      wide.render(both('ex'));
      const fitted = transform(wide);
      t.render(both('ex'));
      expect(transform(t)).not.toBe(fitted);
      // happy-dom은 change를 처음에 좁지 않은 상태에서 출발한 것으로 셈해서 좁은 폭에서 시작하면 첫 넓힘을 알리지 않는다.
      // 한 번 더 좁혀 그 셈을 맞춘 뒤 넓힌다. 브라우저는 처음부터 알린다
      t.window.happyDOM.setViewport({ width: 360, height: 800 });
      t.window.happyDOM.setViewport({ width: 1024, height: 768 });
      expect(transform(t)).toBe(fitted);
      expect(
        t.doc.querySelector('[data-stage-order="o1"] .blick-canvas')!.getAttribute('data-follow'),
      ).toBe('true');
    } finally {
      undo();
      undoWide();
    }
  });
});
