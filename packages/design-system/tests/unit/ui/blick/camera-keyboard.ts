import { afterEach, describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import {
  BLICK_CAMERA_JS,
  BLICK_DETAIL_JS,
  BLICK_LIST_JS,
  BLICK_PAN_PX,
} from '#design-system/ui/blick/client.js';
import { CARD_H, CARD_W, ZOOM_MAX, ZOOM_MIN } from '#design-system/ui/blick/view.js';

// 카드 캔버스를 그리는 화면이면 어디서든 같은 키보드 조작이 돌아야 한다.
// 화면마다 페이지를 여는 방법만 넘기고 검사 내용은 여기 하나만 둔다.
// 상세는 client.ts의 BLICK_DETAIL_JS와 BLICK_CAMERA_JS가 찾는 id와 클래스, data 속성대로 그려야 하고 컨테이너를 바꾸려면 그 스크립트부터 고친다.
// 카메라는 캔버스의 data-w와 data-h, 버튼의 data-cam, 배율 글자의 data-cam-zoom까지 본다. data-w가 빠지면 오류 없이 카메라가 안 돈다.
// 카메라는 상세를 연 쪽이 gestaltBlick.current에 상세 id를 넣고 gestaltBlick.onDetail(view, refresh)를 불러야 돈다.
// 카드 머리 버튼 `.blick-card-head`는 client.ts가 아니라 render-detail.ts가 그리고 이 파일의 두 검사가 찾는다

export interface CameraPage {
  window: Window;
  /** 상세 캔버스가 scope(기본 #blick-detail) 안에 보이게 만든다. 이때 쓰는 id와 클래스, data 속성은 위 머리 주석을 따른다 */
  show(): void;
}

/** html을 열고 Blick 목록, 상세, 카메라 스크립트를 돌린다. 페이지에 박힌 스크립트는 걷어낸다 */
export function openWithBlickScripts(html: string, extraScripts: string[] = []): Window {
  const window = new Window({
    url: 'http://127.0.0.1/',
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  window.document.write(html.replace(/<script>[\s\S]*?<\/script>/g, ''));
  for (const js of [BLICK_LIST_JS, BLICK_DETAIL_JS, ...extraScripts, BLICK_CAMERA_JS]) {
    window.eval(js);
  }
  return window;
}

/** Blick의 `#s/<id>` 라우터를 쓰는 화면 전용이다. 해시를 바꾸고 BLICK_DETAIL_JS의 라우터를 돌려 그 상세를 #blick-detail에 연다 */
export function showDetail(window: Window, id: string): void {
  const T = (window as unknown as { gestaltBlick: { route(): void } }).gestaltBlick;
  window.location.hash = `#s/${id}`;
  T.route();
}

export interface CameraKeyboardOptions {
  /** 캔버스를 감싸는 상자의 선택자. 오르카 터미널처럼 상세가 #blick-detail 밖에 그려지는 화면이 바꾼다 */
  scope?: string;
}

export function describeCameraKeyboard(
  label: string,
  openPage: () => CameraPage,
  opts: CameraKeyboardOptions = {},
): void {
  const windows: Window[] = [];
  const scope = opts.scope ?? '#blick-detail';

  function open() {
    const page = openPage();
    windows.push(page.window);
    page.show();
    const doc = page.window.document;
    const canvas = () => doc.querySelector<HTMLElement>(`${scope} .blick-canvas`)!;
    const world = () => doc.querySelector<HTMLElement>(`${scope} .blick-world`)!;
    const cam = () => {
      const m = /translate\(([-\d.]+)px, ?([-\d.]+)px\) scale\(([\d.]+)\)/.exec(
        world().style.transform,
      );
      return m ? { x: Number(m[1]!), y: Number(m[2]!), z: Number(m[3]!) } : null;
    };
    const press = (key: 'fit' | 'in' | 'out') =>
      doc.querySelector<HTMLElement>(`${scope} [data-cam="${key}"]`)!.click();
    const resize = (w: number, h: number) => {
      Object.defineProperty(canvas(), 'clientWidth', { configurable: true, value: w });
      Object.defineProperty(canvas(), 'clientHeight', { configurable: true, value: h });
    };
    const key = (k: string) => {
      const e = new page.window.KeyboardEvent('keydown', {
        key: k,
        bubbles: true,
        cancelable: true,
      });
      canvas().dispatchEvent(e);
      return e;
    };
    const zoomLabel = () => doc.querySelector(`${scope} [data-cam-zoom]`)!.textContent;
    return { doc, canvas, cam, press, resize, key, zoomLabel };
  }

  describe(`${label} 캔버스 키보드 조작`, () => {
    afterEach(async () => {
      await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
    });

    // happy-dom은 Tab 키로 초점을 옮기지 않아 순서 자체는 보지 않는다
    it('캔버스와 카드 머리가 Tab 순서에 들 수 있는 속성을 갖는다', () => {
      const v = open();
      const c = v.canvas();
      expect(c.getAttribute('tabindex')).toBe('0');
      expect(c.getAttribute('role')).toBe('group');
      expect(c.getAttribute('aria-label')).toBeTruthy();
      const heads = [...v.doc.querySelectorAll(`${scope} .blick-card-head`)];
      expect(heads.length).toBeGreaterThan(1);
      for (const h of heads) {
        expect(h.tagName).toBe('BUTTON');
        expect(h.getAttribute('tabindex')).not.toBe('-1');
      }
    });

    it('방향키로 옮기고 +와 -로 줌하며 다른 키는 막지 않는다', () => {
      const v = open();
      const before = v.cam()!;
      expect(v.key('ArrowRight').defaultPrevented).toBe(true);
      v.key('ArrowDown');
      const moved = v.cam()!;
      expect(moved.x).toBe(before.x - BLICK_PAN_PX);
      expect(moved.y).toBe(before.y - BLICK_PAN_PX);
      expect(v.canvas().getAttribute('data-follow')).toBe('false');
      v.key('ArrowLeft');
      v.key('ArrowUp');
      expect(v.cam()!.x).toBe(before.x);
      expect(v.cam()!.y).toBe(before.y);
      v.key('+');
      expect(v.cam()!.z).toBeCloseTo(before.z * 1.2, 5);
      v.key('-');
      expect(v.cam()!.z).toBeCloseTo(before.z, 5);
      expect(v.key('a').defaultPrevented).toBe(false);
      expect(v.key('Tab').defaultPrevented).toBe(false);
    });

    it('줌은 하한과 상한에서 멈추고 배율 글자도 따라 바뀐다', () => {
      const v = open();
      for (let i = 0; i < 20; i++) v.press('out');
      expect(v.cam()!.z).toBe(ZOOM_MIN);
      expect(v.zoomLabel()).toBe(`${Math.round(ZOOM_MIN * 100)}%`);
      for (let i = 0; i < 20; i++) v.key('+');
      expect(v.cam()!.z).toBe(ZOOM_MAX);
      expect(v.zoomLabel()).toBe(`${Math.round(ZOOM_MAX * 100)}%`);
      v.press('fit');
      expect(v.canvas().getAttribute('data-follow')).toBe('true');
    });

    it('화면 밖 카드로 초점이 가면 가운데로 옮기고 다시 초점이 와도 그 자리를 지킨다', () => {
      const v = open();
      v.resize(320, 200);
      v.press('fit');
      const inView = (head: HTMLElement) => {
        const card = head.closest<HTMLElement>('.blick-card')!;
        const c = v.cam()!;
        const l = c.x + parseFloat(card.style.left) * c.z;
        const t = c.y + parseFloat(card.style.top) * c.z;
        return l >= 0 && t >= 0 && l + CARD_W * c.z <= 320 && t + CARD_H * c.z <= 200;
      };
      const heads = [...v.doc.querySelectorAll<HTMLElement>(`${scope} .blick-card-head`)];
      const outside = heads.find((h) => !inView(h))!;
      expect(outside).toBeDefined();
      v.canvas().scrollLeft = 30;
      outside.focus();
      expect(inView(outside)).toBe(true);
      expect(v.canvas().scrollLeft).toBe(0);
      expect(v.canvas().getAttribute('data-follow')).toBe('false');

      const settled = v.cam();
      outside.blur();
      outside.focus();
      expect(v.cam()).toEqual(settled);
    });
  });
}
