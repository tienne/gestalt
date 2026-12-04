import { afterEach, describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import type { ExecuteSession } from '#core/core/types.js';
import { SHARED_COMPONENT_CSS, VISUAL_CSS } from '#design-system/theme/css.js';
import { UI_CSS } from '#design-system/ui/css.js';
import { CARD_H, CARD_W, ZOOM_MIN, buildTrailDetails } from '#viewer/trail/detail-model.js';
import { buildTrailList } from '#viewer/trail/list-model.js';
import { renderTrailPage } from '#viewer/trail/page.js';
import { TRAIL_CSS } from '#viewer/trail/css.js';
import { TRAIL_CAMERA_JS, TRAIL_DETAIL_JS, TRAIL_LIST_JS } from '#viewer/trail/client.js';
import type { TrailData } from '#viewer/trail/store.js';
import { NOW, REPO_A, emptyData, makeExecute, makeSpec, threeGroupPlan } from './fixtures.js';

interface Cam {
  route(): void;
  showDetail(id: string, refresh?: boolean): void;
  zoomBy(f: number): void;
  current: string | null;
}

const windows: Window[] = [];
afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
});

function execute(done: string[], next: string[], over: Partial<ExecuteSession> = {}) {
  return makeExecute('ex-1', makeSpec('sp-1'), {
    origin: REPO_A,
    executionPlan: threeGroupPlan('sp-1'),
    taskResults: done.map((taskId) => ({
      taskId,
      status: 'completed' as const,
      output: '',
      artifacts: [`src/${taskId}.ts`],
    })),
    completedTaskIds: done,
    nextTaskIds: next,
    ...(next[0] ? { nextTaskId: next[0] } : {}),
    ...over,
  });
}

function page(data: TrailData): string {
  const list = buildTrailList(data, { now: NOW });
  return renderTrailPage(list, { details: buildTrailDetails(data, list) });
}

function open(html: string) {
  const window = new Window({
    url: 'http://127.0.0.1/',
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  windows.push(window);
  window.document.write(html.replace(/<script>[\s\S]*?<\/script>/g, ''));
  window.eval(TRAIL_LIST_JS);
  window.eval(TRAIL_DETAIL_JS);
  window.eval(TRAIL_CAMERA_JS);
  const T = (window as unknown as { gestaltTrail: Cam }).gestaltTrail;
  const doc = window.document;
  const go = (hash: string) => {
    window.location.hash = hash;
    T.route();
  };
  const canvas = () => doc.querySelector<HTMLElement>('#trail-detail .trail-canvas')!;
  const world = () => doc.querySelector<HTMLElement>('#trail-detail .trail-world')!;
  const cam = () => {
    const m = /translate\(([-\d.]+)px, ?([-\d.]+)px\) scale\(([\d.]+)\)/.exec(
      world().style.transform,
    );
    return m ? { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) } : null;
  };
  const press = (key: string) =>
    doc.querySelector<HTMLElement>(`#trail-detail [data-cam="${key}"]`)!.click();
  const resize = (w: number, h: number) => {
    Object.defineProperty(canvas(), 'clientWidth', { configurable: true, value: w });
    Object.defineProperty(canvas(), 'clientHeight', { configurable: true, value: h });
  };
  return { window, doc, T, go, canvas, world, cam, press, resize };
}

describe('캔버스 카메라', () => {
  it('처음 들어오면 화면 맞춤이 눌린 채 그래프를 맞춘다', () => {
    const v = open(page({ ...emptyData(), executes: [execute(['t1', 't2'], ['t3'])] }));
    v.go('#s/ex-1');
    expect(v.canvas().getAttribute('data-follow')).toBe('true');
    expect(v.doc.querySelector('[data-cam="fit"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(v.cam()).not.toBeNull();
    expect(v.cam()!.z).toBe(1);
    expect(v.doc.querySelector('[data-cam-zoom]')!.textContent).toBe('100%');
  });

  it('40%로도 안 들어가면 줌 하한에 멈추고 지금 고치는 카드를 가운데 둔다', () => {
    const v = open(page({ ...emptyData(), executes: [execute(['t1', 't2'], ['t3'])] }));
    v.go('#s/ex-1');
    v.resize(320, 200);
    v.press('fit');
    const active = v.doc.querySelector<HTMLElement>('#trail-detail .trail-card.is-active')!;
    const cx = parseFloat(active.style.left) + CARD_W / 2;
    const cy = parseFloat(active.style.top) + CARD_H / 2;
    const c = v.cam()!;
    expect(c.z).toBe(ZOOM_MIN);
    expect(c.x + cx * c.z).toBeCloseTo(160, 0);
    expect(c.y + cy * c.z).toBeLessThanOrEqual(200);
    expect(v.doc.querySelector('[data-cam-zoom]')!.textContent).toBe('40%');
  });

  it('줌은 40% 아래로 내려가지 않는다', () => {
    const v = open(page({ ...emptyData(), executes: [execute([], ['t1'])] }));
    v.go('#s/ex-1');
    for (let i = 0; i < 20; i++) v.press('out');
    expect(v.cam()!.z).toBe(ZOOM_MIN);
    v.window.document
      .querySelector('#trail-detail .trail-canvas')!
      .dispatchEvent(new v.window.WheelEvent('wheel', { bubbles: true, deltaY: 120 }));
    expect(v.cam()!.z).toBe(ZOOM_MIN);
  });

  it('끌면 따라가기를 멈추고 갱신이 와도 그 자리를 지킨다', () => {
    const v = open(page({ ...emptyData(), executes: [execute(['t1', 't2'], ['t3'])] }));
    v.go('#s/ex-1');
    const before = v.cam()!;
    const target = v.canvas();
    target.dispatchEvent(
      new v.window.PointerEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 100 }),
    );
    v.doc.dispatchEvent(
      new v.window.PointerEvent('pointermove', { bubbles: true, clientX: 60, clientY: 90 }),
    );
    v.doc.dispatchEvent(new v.window.PointerEvent('pointerup', { bubbles: true }));
    const moved = v.cam()!;
    expect(moved.x).toBe(before.x - 40);
    expect(moved.y).toBe(before.y - 10);
    expect(v.canvas().getAttribute('data-follow')).toBe('false');
    expect(v.canvas().classList.contains('is-follow')).toBe(false);
    expect(v.doc.querySelector('[data-cam="fit"]')!.getAttribute('aria-pressed')).toBe('false');

    v.T.showDetail('ex-1', true);
    expect(v.cam()).toEqual(moved);
    expect(v.canvas().getAttribute('data-follow')).toBe('false');
  });

  it('줌 버튼도 따라가기를 멈추고 화면 맞춤을 누르면 다시 따라간다', () => {
    const v = open(page({ ...emptyData(), executes: [execute(['t1', 't2'], ['t3'])] }));
    v.go('#s/ex-1');
    v.press('in');
    expect(v.canvas().getAttribute('data-follow')).toBe('false');
    expect(v.cam()!.z).toBeCloseTo(1.2, 5);
    v.press('fit');
    expect(v.canvas().getAttribute('data-follow')).toBe('true');
    expect(v.canvas().classList.contains('is-follow')).toBe(true);
    expect(v.cam()!.z).toBe(1);
  });

  it('따라가는 동안 갱신으로 진행 중 카드가 바뀌면 이전 자리에서 그 카드로 옮겨 간다', () => {
    const v = open(page({ ...emptyData(), executes: [execute([], ['t1'])] }));
    // 갱신마다 캔버스가 새로 그려지므로 크기를 원형에 걸어 둔다
    const proto = v.window.HTMLElement.prototype;
    const size = (name: 'clientWidth' | 'clientHeight', value: number) =>
      Object.defineProperty(proto, name, {
        configurable: true,
        get(this: HTMLElement) {
          return this.classList.contains('trail-canvas') ? value : 0;
        },
      });
    size('clientWidth', 320);
    size('clientHeight', 200);
    v.go('#s/ex-1');
    const first = v.cam()!;
    expect(v.canvas().classList.contains('is-follow')).toBe(false);

    const after = page({ ...emptyData(), executes: [execute(['t1', 't2', 't3'], ['t4'])] });
    const fresh = new v.window.DOMParser().parseFromString(after, 'text/html');
    v.doc.getElementById('trail-templates')!.innerHTML =
      fresh.getElementById('trail-templates')!.innerHTML;
    v.T.showDetail('ex-1', true);
    const next = v.cam()!;
    expect(next.x).toBeLessThan(first.x);
    expect(v.canvas().getAttribute('data-follow')).toBe('true');
    expect(v.canvas().classList.contains('is-follow')).toBe(true);
  });

  it('카메라 이동은 motion-slow를 쓰고 카메라 전용 토큰은 없다', () => {
    expect(TRAIL_CSS).toContain(
      '.trail-canvas.is-follow .trail-world{transition:transform var(--gestalt-motion-slow)',
    );
    expect(TRAIL_CSS).not.toMatch(/--gestalt-motion-camera|--gestalt-camera/);
  });
});

describe('계속 도는 애니메이션', () => {
  const infiniteSelectors = () =>
    [UI_CSS, SHARED_COMPONENT_CSS, VISUAL_CSS, TRAIL_CSS]
      .join('')
      .split('}')
      .filter((rule) => /animation:[^;]*infinite/.test(rule))
      .map((rule) => rule.slice(0, rule.indexOf('{')).trim());

  it('trail이 싣는 CSS에서 계속 도는 건 vs-activity와 쓰지 않는 vs-edge-dot뿐이다', () => {
    expect(infiniteSelectors().sort()).toEqual(['.vs-activity', '.vs-edge-dot']);
  });

  function visibleSpinners(doc: Document): number {
    return [...doc.querySelectorAll('.vs-activity, .vs-edge-dot')].filter(
      (el) => !el.closest('[hidden], template'),
    ).length;
  }

  it('목록, 실행 중 상세, 평가 중 상세 화면마다 하나를 넘지 않는다. 카드를 다 펼쳐도 같다', () => {
    const data: TrailData = {
      ...emptyData(),
      executes: [
        execute(['t1', 't2'], ['t3']),
        makeExecute('ex-eval', makeSpec('sp-e'), {
          origin: REPO_A,
          executionPlan: threeGroupPlan('sp-e'),
          completedTaskIds: ['t1', 't2', 't3', 't4', 't5'],
          nextTaskIds: [],
          evaluateStage: 'structural',
        }),
      ],
    };
    const v = open(page(data));
    expect(visibleSpinners(v.doc)).toBeLessThanOrEqual(1);
    for (const id of ['ex-1', 'ex-eval']) {
      v.go(`#s/${id}`);
      for (const head of v.doc.querySelectorAll<HTMLElement>('#trail-detail [data-toggle]')) {
        head.click();
      }
      expect(visibleSpinners(v.doc)).toBe(1);
    }
  });
});
