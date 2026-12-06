import { afterEach, describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import { renderBrowsePage, renderBrowseSnapshot } from '#conductor/conductor-web/html.js';
import { renderOrderDetail } from '#conductor/conductor-web/detail.js';
import { renderOrderList } from '#conductor/conductor-web/list.js';
import { buildOrderStage, type StageInput } from '#conductor/conductor-web/stage.js';
import { getOrderDetail, loadResults } from '#conductor/conductor/results.js';
import type { Order } from '#conductor/conductor/types.js';
import { renderDetailTemplate } from '#design-system/ui/blick/render-detail.js';
import { describeCameraKeyboard } from '../../../packages/design-system/tests/unit/ui/blick/camera-keyboard.js';
import {
  cleanupStateDirs,
  order,
} from '../../../packages/conductor/tests/unit/conductor/fixtures.js';
import { seed } from '../../../packages/conductor/tests/unit/conductor/results-fixtures.js';

// browse 상세의 단계 캔버스를 실제 browse 페이지 스크립트로 돌린다. Blick 상세와 같은 카메라 조작이
// 돌아야 하고 갱신으로 상세를 갈아 끼워도 펼친 카드와 카메라 자리가 남아야 한다

const windows: Window[] = [];
afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
  cleanupStateDirs();
});

const stageInput = (o: Order, over: Partial<StageInput> = {}): StageInput => ({
  order: o,
  places: [],
  checkpoint: undefined,
  sessions: null,
  rounds: null,
  children: [],
  ...over,
});

const SINGLE = order({ id: 'ord-1', status: 'running', title: '배너 교체' });
const PARENT = order({
  id: 'ord-plan',
  status: 'running',
  title: '계획 분할',
  skillChain: ['execute', 'ship'],
  planSplit: { unit: 'stream', sharedBranch: 'feat/plan-abcd1234', children: 3 },
});
const child = (id: string, index: number, dependsOn: string[]) =>
  stageInput(
    order({
      id,
      status: index === 0 ? 'done' : 'queued',
      title: `단위 ${index}`,
      parentOrderId: PARENT.id,
      skillChain: ['execute'],
      planUnit: {
        index,
        taskIds: [],
        sharedBranch: 'feat/plan-abcd1234',
        dependsOn,
        retries: 0,
      },
    }),
  );

const STAGES = {
  [SINGLE.id]: buildOrderStage(stageInput(SINGLE)),
  [PARENT.id]: buildOrderStage(
    stageInput(PARENT, {
      children: [child('ord-u1', 0, []), child('ord-u2', 1, ['ord-u1']), child('ord-u3', 2, [])],
    }),
  ),
};

interface Live {
  poll(): Promise<void>;
}

/** 상세 조각을 미리 #blick-templates에 넣어 두면 받아 오지 않고 바로 그린다. 갱신 응답은 replies에서 꺼낸다 */
function boot(
  replies: Array<{ status: number; body?: unknown }> = [],
  later = new Map<string, string>(),
) {
  const { dir } = seed([{ order: SINGLE }, { order: PARENT }]);
  const results = loadResults({ stateDir: dir });
  const tpl = (id: string, hash: string) =>
    renderDetailTemplate(id, renderOrderDetail(getOrderDetail(results, id)!, STAGES[id]), hash);
  const list = renderOrderList(results);
  const html = renderBrowsePage('n', '/state', { list, stamp: 's1' });
  const window = new Window({
    url: 'http://127.0.0.1:7990/',
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  windows.push(window);
  const reply = (status: number, body: unknown) =>
    Promise.resolve({
      status,
      ok: status >= 200 && status < 300,
      json: () => Promise.resolve(body),
      text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
    });
  (window as unknown as { fetch: unknown }).fetch = (url: string) => {
    if (url.startsWith('api/detail/')) {
      const t = later.get(decodeURIComponent(url.slice('api/detail/'.length)));
      return t === undefined ? reply(404, 'Not Found') : reply(200, t);
    }
    const r = replies.shift() ?? { status: 204 };
    return reply(r.status, r.body);
  };
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
  window.document.write(html.replace(/<script[^>]*>[\s\S]*?<\/script>/g, ''));
  window.document.getElementById('blick-templates')!.innerHTML =
    tpl(SINGLE.id, 'h1') + tpl(PARENT.id, 'h1');
  // 테마 부트와 선택기는 빼고 페이지 순서대로 돌린다
  for (const s of scripts.slice(1, -1)) window.eval(s);
  return { window, list, tpl };
}

/** 파일로 뽑은 화면. 상세 조각이 처음부터 셸에 실려 있고 갱신 스크립트가 없어 서버에 묻지 않는다 */
function bootFile(hash = '') {
  const { dir } = seed([{ order: SINGLE }, { order: PARENT }]);
  const results = loadResults({ stateDir: dir });
  const tpl = (id: string) =>
    renderDetailTemplate(id, renderOrderDetail(getOrderDetail(results, id)!, STAGES[id]), 'h1');
  const html = renderBrowseSnapshot('/state', {
    list: renderOrderList(results),
    details: [tpl(SINGLE.id), tpl(PARENT.id)],
    at: new Date(2026, 11, 6, 9, 5),
  });
  const window = new Window({
    url: `http://127.0.0.1:7990/${hash}`,
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  windows.push(window);
  const asked: string[] = [];
  (window as unknown as { fetch: unknown }).fetch = (url: string) => {
    asked.push(url);
    return Promise.reject(new Error('파일 화면은 서버에 묻지 않는다'));
  };
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
  window.document.write(html.replace(/<script[^>]*>[\s\S]*?<\/script>/g, ''));
  for (const s of scripts.slice(1, -1)) window.eval(s);
  return { window, asked };
}

// 카메라 공용 검사는 show 직후 바로 그려져 있기를 바란다. happy-dom은 주소가 바뀌면 hashchange를 다음 틱에
// 한 번 더 쏘므로 바로 그리려고 한 번 직접 보내고 갱신 검사는 그 늦은 이벤트까지 흘려보낸 뒤 시작한다
function show(window: Window, id: string) {
  window.location.hash = `#order/${id}`;
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
}

describeCameraKeyboard('컨덕터 browse 단일 주문 상세', () => {
  const { window } = boot();
  return { window, show: () => show(window, SINGLE.id) };
});

describeCameraKeyboard('컨덕터 browse 분할 부모 상세', () => {
  const { window } = boot();
  return { window, show: () => show(window, PARENT.id) };
});

describeCameraKeyboard('컨덕터 browse 파일의 단일 주문 상세', () => {
  const { window } = bootFile();
  return { window, show: () => show(window, SINGLE.id) };
});

describeCameraKeyboard('컨덕터 browse 파일의 분할 부모 상세', () => {
  const { window } = bootFile();
  return { window, show: () => show(window, PARENT.id) };
});

const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((done) => setTimeout(done, 0));
};

describe('컨덕터 browse 파일 첫 그리기', () => {
  it('주소에 주문을 단 채 열어도 카메라가 그 상세에 붙는다', async () => {
    const { window, asked } = bootFile(`#order/${PARENT.id}`);
    await settle();
    const doc = window.document;
    const canvas = doc.querySelector<HTMLElement>('#blick-detail .blick-canvas')!;
    expect(canvas).not.toBeNull();
    expect(canvas.getAttribute('data-follow')).toBe('true');
    expect(doc.querySelector<HTMLElement>('#blick-detail .blick-world')!.style.transform).toMatch(
      /translate\([-\d.]+px, ?[-\d.]+px\) scale\([\d.]+\)/,
    );
    expect(asked).toEqual([]);
  });
});

describe('컨덕터 browse 단계 캔버스 갱신', () => {
  it('상세를 갈아 끼워도 펼친 카드와 카메라 자리, 캔버스 초점, 파일 스크롤을 지킨다', async () => {
    const later = new Map<string, string>();
    const replies: Array<{ status: number; body?: unknown }> = [];
    const { window, list, tpl } = boot(replies, later);
    const doc = window.document;
    show(window, SINGLE.id);
    await settle();

    const head = () =>
      doc.querySelector<HTMLElement>('#blick-detail [data-stage-card="ord-1:0"] [data-toggle]')!;
    head().click();
    expect(head().getAttribute('aria-expanded')).toBe('true');

    const canvas = () => doc.querySelector<HTMLElement>('#blick-detail .blick-canvas')!;
    canvas().focus();
    canvas().dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
    );
    const world = () => doc.querySelector<HTMLElement>('#blick-detail .blick-world')!;
    const moved = world().style.transform;
    expect(canvas().getAttribute('data-follow')).toBe('false');
    const files = () => doc.querySelector<HTMLElement>('#blick-detail .blick-files')!;
    files().scrollTop = 40;

    // 해시가 바뀐 새 조각을 받으면 그 주문 상세를 다시 그린다
    later.set(
      SINGLE.id,
      tpl(SINGLE.id, 'h2').replace('</template>', '<p data-fresh>새 조각</p></template>'),
    );
    replies.push({
      status: 200,
      body: { stamp: 's2', list, hashes: { [SINGLE.id]: 'h2', [PARENT.id]: 'h1' } },
    });
    await (window as unknown as { gestaltBlick: Live }).gestaltBlick.poll();
    await settle();

    expect(doc.querySelector('#main [data-fresh]')).not.toBeNull();
    expect(head().getAttribute('aria-expanded')).toBe('true');
    expect(
      head().closest('[data-stage-card]')!.querySelector<HTMLElement>('.blick-stage-body')!.hidden,
    ).toBe(false);
    expect(world().style.transform).toBe(moved);
    expect(files().scrollTop).toBe(40);
    expect(canvas().getAttribute('data-follow')).toBe('false');
    expect(doc.activeElement).toBe(canvas());

    // 초점이 상세 바깥이어도 파일 트리 스크롤은 지킨다
    canvas().blur();
    files().scrollTop = 60;
    later.set(SINGLE.id, tpl(SINGLE.id, 'h3'));
    replies.push({
      status: 200,
      body: { stamp: 's3', list, hashes: { [SINGLE.id]: 'h3', [PARENT.id]: 'h1' } },
    });
    await (window as unknown as { gestaltBlick: Live }).gestaltBlick.poll();
    await settle();
    expect(doc.querySelector('#main [data-fresh]')).toBeNull();
    expect(files().scrollTop).toBe(60);
  });

  it('펼친 카드 안 링크에 초점이 있었으면 갈아 끼운 뒤에도 같은 링크로 돌아간다', async () => {
    const later = new Map<string, string>();
    const replies: Array<{ status: number; body?: unknown }> = [];
    const { window, list, tpl } = boot(replies, later);
    const doc = window.document;
    show(window, PARENT.id);
    await settle();

    const card = () => doc.querySelector<HTMLElement>('#blick-detail [data-stage-card="ord-u2"]')!;
    card().querySelector<HTMLElement>('[data-toggle]')!.click();
    const link = () => card().querySelector<HTMLElement>('a[data-child-order="ord-u2"]')!;
    link().focus();
    expect(doc.activeElement).toBe(link());

    later.set(
      PARENT.id,
      tpl(PARENT.id, 'h2').replace('</template>', '<p data-fresh>새 조각</p></template>'),
    );
    replies.push({
      status: 200,
      body: { stamp: 's2', list, hashes: { [SINGLE.id]: 'h1', [PARENT.id]: 'h2' } },
    });
    await (window as unknown as { gestaltBlick: Live }).gestaltBlick.poll();
    await settle();

    expect(doc.querySelector('#main [data-fresh]')).not.toBeNull();
    expect(card().querySelector<HTMLElement>('.blick-stage-body')!.hidden).toBe(false);
    expect(doc.activeElement).toBe(link());
  });

  // 링크가 사라진 조각과 카드가 닫힌 채 끼운 조각 둘 다 같은 카드 머리로 초점을 돌린다
  for (const [name, change] of [
    ['링크가 없어지면', 'drop'],
    ['카드가 닫혀 있으면', 'close'],
  ] as const) {
    it(`카드 안 링크에 초점이 있었는데 갈아 끼운 뒤 ${name} 같은 카드 머리로 돌아간다`, async () => {
      const later = new Map<string, string>();
      const replies: Array<{ status: number; body?: unknown }> = [];
      const { window, list, tpl } = boot(replies, later);
      const doc = window.document;
      show(window, PARENT.id);
      await settle();

      const card = () =>
        doc.querySelector<HTMLElement>('#blick-detail [data-stage-card="ord-u2"]')!;
      card().querySelector<HTMLElement>('[data-toggle]')!.click();
      card().querySelector<HTMLElement>('a[data-child-order="ord-u2"]')!.focus();

      let next = tpl(PARENT.id, 'h2');
      if (change === 'drop') {
        next = next.replace(
          /<a class="blick-order-link"[^>]*data-child-order="ord-u2">[^<]*<\/a>/,
          '',
        );
      } else {
        const t = window as unknown as { gestaltBlick: { stageOpen: Record<string, object> } };
        t.gestaltBlick.stageOpen[PARENT.id] = {};
      }
      later.set(PARENT.id, next);
      replies.push({
        status: 200,
        body: { stamp: 's2', list, hashes: { [SINGLE.id]: 'h1', [PARENT.id]: 'h2' } },
      });
      await (window as unknown as { gestaltBlick: Live }).gestaltBlick.poll();
      await settle();

      if (change === 'drop') {
        expect(card().querySelector('a[data-child-order="ord-u2"]')).toBeNull();
      } else {
        expect(card().querySelector<HTMLElement>('.blick-stage-body')!.hidden).toBe(true);
      }
      expect(doc.activeElement).toBe(card().querySelector('[data-toggle]'));
    });
  }
});
