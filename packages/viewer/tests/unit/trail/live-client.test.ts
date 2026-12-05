import { afterEach, describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import type { ExecuteSession } from '#core/core/types.js';
import { buildTrailDetails } from '#viewer/trail/detail-model.js';
import { buildTrailList } from '#viewer/trail/list-model.js';
import { renderTrailPage } from '#viewer/trail/page.js';
import { renderDetail, renderDetailTemplate } from '#viewer/trail/render-detail.js';
import { renderListSection } from '#viewer/trail/render-list.js';
import {
  TRAIL_DETAIL_JS,
  TRAIL_LIST_JS,
  TRAIL_LIVE_JS,
  TRAIL_POLL_MS,
} from '#viewer/trail/client.js';
import type { TrailData } from '#viewer/trail/store.js';
import {
  NOW,
  REPO_A,
  emptyData,
  makeExecute,
  makeSpec,
  minutesAgo,
  threeGroupPlan,
} from './fixtures.js';

interface TrailApi {
  route(): void;
  poll(): Promise<void>;
  applyFilter(f: string): void;
  current: string | null;
}

const windows: Window[] = [];
afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
});

function running(id: string, done: string[], over: Partial<ExecuteSession> = {}): ExecuteSession {
  const spec = makeSpec(`sp-${id}`);
  return makeExecute(id, spec, {
    origin: REPO_A,
    executionPlan: threeGroupPlan(`sp-${id}`),
    taskResults: done.map((taskId) => ({
      taskId,
      status: 'completed' as const,
      output: '',
      artifacts: [`src/${taskId}.ts`],
    })),
    completedTaskIds: done,
    ...over,
  });
}

function dataWith(executes: ExecuteSession[]): TrailData {
  return { ...emptyData(), executes };
}

interface Served {
  page: string;
  parts: { stamp: string; list: string; hashes: Record<string, string> };
  details: Map<string, string>;
}

/** 서버와 같은 꼴. 첫 화면에는 상세가 없고 /api/view는 목록과 상세 해시만 싣는다 */
function view(data: TrailData, stamp: string): Served {
  const list = buildTrailList(data, { now: NOW });
  const details = new Map<string, string>();
  const hashes: Record<string, string> = {};
  for (const d of buildTrailDetails(data, list)) {
    const body = renderDetail(d);
    hashes[d.id] = `${stamp}-${body.length}`;
    details.set(d.id, renderDetailTemplate(d.id, body, hashes[d.id]));
  }
  return {
    page: renderTrailPage(list, { liveStamp: stamp }),
    parts: { stamp, list: renderListSection(list), hashes },
    details,
  };
}

function open(
  html: string,
  replies: Array<{ status: number; body?: unknown }>,
  served: { details: Map<string, string> } = { details: new Map() },
) {
  const window = new Window({
    url: 'http://127.0.0.1:7931/',
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  windows.push(window);
  const asked: string[] = [];
  (window as unknown as { fetch: unknown }).fetch = (url: string) => {
    asked.push(url);
    if (url.startsWith('api/detail/')) {
      const tpl = served.details.get(decodeURIComponent(url.slice('api/detail/'.length)));
      return Promise.resolve({
        status: tpl === undefined ? 404 : 200,
        text: () => Promise.resolve(tpl),
      });
    }
    const r = replies.shift() ?? { status: 204 };
    return Promise.resolve({ status: r.status, json: () => Promise.resolve(r.body) });
  };
  window.document.write(html.replace(/<script>[\s\S]*?<\/script>/g, ''));
  window.eval(TRAIL_LIST_JS);
  window.eval(TRAIL_DETAIL_JS);
  window.eval(TRAIL_LIVE_JS);
  const T = (window as unknown as { gestaltTrail: TrailApi }).gestaltTrail;
  const go = (hash: string) => {
    window.location.hash = hash;
    T.route();
  };
  return { window, doc: window.document, T, go, asked, served };
}

// 상세를 받아 오는 fetch가 끝나고 then이 다 돌 때까지 기다린다
const settle = () => new Promise((done) => setTimeout(done, 0));

describe('실시간 갱신 클라이언트', () => {
  it('폴링 주기는 1초다', () => {
    expect(TRAIL_POLL_MS).toBe(1000);
    expect(TRAIL_LIVE_JS).toContain('setTimeout(tick,1000)');
  });

  it('정적 화면에서는 서버에 묻지 않는다', () => {
    const data = dataWith([running('ex-1', [])]);
    const list = buildTrailList(data, { now: NOW });
    const html = renderTrailPage(list, { details: buildTrailDetails(data, list) });
    const { T, asked } = open(html, []);
    expect(T.poll).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it('지난 스탬프를 실어 묻고 204면 아무것도 바꾸지 않는다', async () => {
    const first = view(dataWith([running('ex-1', [])]), 's1');
    const { doc, T, asked } = open(first.page, [{ status: 204 }]);
    const before = doc.getElementById('trail-list');
    await T.poll();
    expect(asked).toEqual(['api/view?since=s1']);
    expect(doc.getElementById('trail-list')).toBe(before);
  });

  it('바뀐 조각으로 목록을 갈아 끼우고 고른 필터를 이어 쓴다', async () => {
    const first = view(dataWith([running('ex-1', [])]), 's1');
    const done = running('ex-2', ['t1', 't2', 't3', 't4', 't5'], {
      status: 'completed',
      terminationReason: 'success',
      updatedAt: minutesAgo(1),
    });
    const next = view(dataWith([running('ex-1', ['t1']), done]), 's2');
    const { doc, T, asked } = open(first.page, [{ status: 200, body: next.parts }]);
    T.applyFilter('running');
    await T.poll();
    const rows = [...doc.querySelectorAll('#trail-list tr[data-id]')];
    expect(rows.map((r) => r.getAttribute('data-id')).sort()).toEqual(['ex-1', 'ex-2']);
    const ex2 = rows.find((r) => r.getAttribute('data-id') === 'ex-2')!;
    expect((ex2 as unknown as { hidden: boolean }).hidden).toBe(true);
    expect(
      doc.querySelector('#trail-list [data-filter="running"]')!.getAttribute('aria-pressed'),
    ).toBe('true');
    await T.poll();
    expect(asked[1]).toBe('api/view?since=s2');
  });

  it('첫 화면에는 상세가 없고 열 때 그 세션 상세만 받아 온다', async () => {
    const first = view(dataWith([running('ex-1', []), running('ex-2', [])]), 's1');
    const { window, doc, go, asked } = open(first.page, [], first);
    expect(doc.querySelectorAll('template[data-detail]')).toHaveLength(0);
    // 브라우저처럼 hashchange 한 번으로 라우팅한다. go()는 라우팅을 한 번 더 불러 초점을 다시 그린다
    window.location.hash = '#s/ex-1';
    await settle();
    await settle();
    expect(asked).toEqual(['api/detail/ex-1']);
    expect(doc.querySelector('#trail-detail .trail-detail')!.getAttribute('data-id')).toBe('ex-1');
    expect(doc.activeElement).toBe(doc.querySelector('#trail-detail [data-back]'));

    go('#s/ghost');
    await settle();
    expect(doc.querySelector('#trail-detail .trail-detail-missing')).not.toBeNull();
  });

  it('보던 상세의 해시가 그대로면 다시 그리지 않는다', async () => {
    const first = view(dataWith([running('ex-1', []), running('ex-2', [])]), 's1');
    const next = {
      ...first.parts,
      stamp: 's2',
      hashes: { ...first.parts.hashes, 'ex-2': 'changed' },
    };
    const { doc, T, go, asked } = open(first.page, [{ status: 200, body: next }], first);
    go('#s/ex-1');
    await settle();
    const section = doc.querySelector('#trail-detail .trail-detail');
    await T.poll();
    await settle();
    expect(doc.querySelector('#trail-detail .trail-detail')).toBe(section);
    expect(asked.filter((u) => u.startsWith('api/detail/'))).toEqual(['api/detail/ex-1']);
  });

  it('보던 상세를 새 데이터로 다시 그리고 펼친 카드와 스크롤을 유지한다', async () => {
    const first = view(dataWith([running('ex-1', [])]), 's1');
    const next = view(dataWith([running('ex-1', ['t1', 't2'])]), 's2');
    const served = { details: first.details };
    const { doc, T, go } = open(first.page, [{ status: 200, body: next.parts }], served);
    go('#s/ex-1');
    await settle();
    const head = doc.querySelector<HTMLElement>('#trail-detail [data-group="g1"] [data-toggle]')!;
    head.click();
    head.focus();
    expect(
      doc.querySelector('#trail-detail [data-group="g1"] .trail-card-progress')!.textContent,
    ).toBe('0/2');
    doc.querySelector<HTMLElement>('#trail-detail [data-group="g1"] .trail-tasks')!.scrollTop = 24;
    doc.querySelector<HTMLElement>('#trail-detail .trail-files')!.scrollTop = 12;

    served.details = next.details;
    await T.poll();
    await settle();
    expect(T.current).toBe('ex-1');
    const card = doc.querySelector('#trail-detail [data-group="g1"]')!;
    expect(card.querySelector('.trail-card-progress')!.textContent).toBe('2/2');
    expect(card.querySelector('[data-toggle]')!.getAttribute('aria-expanded')).toBe('true');
    expect(doc.activeElement).toBe(card.querySelector('[data-toggle]'));
    expect(card.querySelector<HTMLElement>('.trail-tasks')!.scrollTop).toBe(24);
    expect(doc.querySelector<HTMLElement>('#trail-detail .trail-files')!.scrollTop).toBe(12);
    expect(doc.querySelector<HTMLElement>('#trail-list')!.hidden).toBe(true);
  });

  it('탭이 숨겨져 있으면 묻지 않고 다시 보이면 한 번만 묻는다', async () => {
    const first = view(dataWith([running('ex-1', [])]), 's1');
    expect(TRAIL_LIVE_JS).toContain('document.hidden?Promise.resolve():T.poll()');
    const { window, doc, asked } = open(first.page, []);
    Object.defineProperty(doc, 'hidden', { configurable: true, get: () => false });
    doc.dispatchEvent(new window.Event('visibilitychange'));
    await settle();
    expect(asked).toEqual(['api/view?since=s1']);
    Object.defineProperty(doc, 'hidden', { configurable: true, get: () => true });
    doc.dispatchEvent(new window.Event('visibilitychange'));
    await settle();
    expect(asked).toHaveLength(1);
  });
});
