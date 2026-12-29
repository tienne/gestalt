import { afterEach, describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import type { ExecuteSession } from '#core/core/types.js';
import { buildBlickDetails } from '#viewer/blick/detail-model.js';
import { buildBlickList } from '#viewer/blick/list-model.js';
import { renderBlickPage } from '#viewer/blick/page.js';
import { renderDetail, renderDetailTemplate } from '#design-system/ui/blick/render-detail.js';
import { renderListSection } from '#design-system/ui/blick/render-list.js';
import {
  BLICK_DETAIL_JS,
  BLICK_LIST_JS,
  BLICK_LIVE_JS,
  BLICK_POLL_MS,
} from '#design-system/ui/blick/client.js';
import type { BlickData } from '#viewer/blick/store.js';
import {
  NOW,
  REPO_A,
  emptyData,
  makeExecute,
  makeSpec,
  minutesAgo,
  threeGroupPlan,
} from './fixtures.js';

interface BlickApi {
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

function dataWith(executes: ExecuteSession[]): BlickData {
  return { ...emptyData(), executes };
}

interface Served {
  page: string;
  parts: { stamp: string; list: string; hashes: Record<string, string> };
  details: Map<string, string>;
}

/** 서버와 같은 꼴. 첫 화면에는 상세가 없고 /api/view는 목록과 상세 해시만 싣는다 */
function view(data: BlickData, stamp: string, repoRoot?: string): Served {
  const list = { ...buildBlickList(data, { now: NOW }), ...(repoRoot ? { repoRoot } : {}) };
  const details = new Map<string, string>();
  const hashes: Record<string, string> = {};
  for (const d of buildBlickDetails(data, list)) {
    const body = renderDetail(d);
    hashes[d.id] = `${stamp}-${body.length}`;
    details.set(d.id, renderDetailTemplate(d.id, body, hashes[d.id]));
  }
  return {
    page: renderBlickPage(list, { liveStamp: stamp }),
    parts: { stamp, list: renderListSection(list), hashes },
    details,
  };
}

function open(
  html: string,
  replies: Array<{ status: number; body?: unknown }>,
  served: { details: Map<string, string>; fail?: 'reject' | number } = { details: new Map() },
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
      if (served.fail === 'reject') return Promise.reject(new Error('network'));
      if (typeof served.fail === 'number') {
        return Promise.resolve({ status: served.fail, text: () => Promise.resolve('') });
      }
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
  window.eval(BLICK_LIST_JS);
  window.eval(BLICK_DETAIL_JS);
  window.eval(BLICK_LIVE_JS);
  const T = (window as unknown as { gestaltBlick: BlickApi }).gestaltBlick;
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
    expect(BLICK_POLL_MS).toBe(1000);
    expect(BLICK_LIVE_JS).toContain('setTimeout(tick,1000)');
  });

  it('정적 화면에서는 서버에 묻지 않는다', () => {
    const data = dataWith([running('ex-1', [])]);
    const list = buildBlickList(data, { now: NOW });
    const html = renderBlickPage(list, { details: buildBlickDetails(data, list) });
    const { T, asked } = open(html, []);
    expect(T.poll).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it('지난 스탬프를 실어 묻고 204면 아무것도 바꾸지 않는다', async () => {
    const first = view(dataWith([running('ex-1', [])]), 's1');
    const { doc, T, asked } = open(first.page, [{ status: 204 }]);
    const before = doc.getElementById('blick-list');
    await T.poll();
    expect(asked).toEqual(['api/view?since=s1']);
    expect(doc.getElementById('blick-list')).toBe(before);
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
    const rows = [...doc.querySelectorAll('#blick-list tr[data-id]')];
    expect(rows.map((r) => r.getAttribute('data-id')).sort()).toEqual(['ex-1', 'ex-2']);
    const ex2 = rows.find((r) => r.getAttribute('data-id') === 'ex-2')!;
    expect((ex2 as unknown as { hidden: boolean }).hidden).toBe(true);
    expect(
      doc.querySelector('#blick-list [data-filter="running"]')!.getAttribute('aria-pressed'),
    ).toBe('true');
    await T.poll();
    expect(asked[1]).toBe('api/view?since=s2');
  });

  it('목록을 갈아 끼워도 가로 스크롤 래퍼의 초점과 가로 위치를 유지한다', async () => {
    const first = view(dataWith([running('ex-1', [])]), 's1');
    const next = view(dataWith([running('ex-1', ['t1'])]), 's2');
    const { doc, T } = open(first.page, [{ status: 200, body: next.parts }]);
    const wrap = doc.querySelector<HTMLElement>('#blick-list .blick-table-wrap')!;
    wrap.focus();
    wrap.scrollLeft = 40;
    await T.poll();
    const fresh = doc.querySelector<HTMLElement>('#blick-list .blick-table-wrap')!;
    expect(fresh).not.toBe(wrap);
    expect(doc.activeElement).toBe(fresh);
    expect(fresh.scrollLeft).toBe(40);
  });

  it('표 위 안내 목록은 갈아 끼워도 세로 위치와 링크 초점을 유지한다', async () => {
    const notice =
      '<ul tabindex="0" data-keep="decisions"><li><a href="#s/ex-1" data-keep="decision:eye-1">확인</a></li></ul>';
    const withNotice = (html: string) =>
      html.replace('<div class="blick-table-wrap"', (m) => notice + m);
    const first = view(dataWith([running('ex-1', [])]), 's1');
    const next = view(dataWith([running('ex-1', ['t1'])]), 's2').parts;
    const last = view(dataWith([running('ex-1', ['t1', 't2'])]), 's3').parts;
    const { doc, T } = open(withNotice(first.page), [
      { status: 200, body: { ...next, list: withNotice(next.list) } },
      { status: 200, body: { ...last, list: withNotice(last.list) } },
    ]);
    const list = () => doc.querySelector<HTMLElement>('[data-keep="decisions"]')!;
    const link = () => doc.querySelector<HTMLElement>('[data-keep="decision:eye-1"]')!;

    const before = list();
    before.scrollTop = 30;
    link().focus();
    await T.poll();
    expect(list()).not.toBe(before);
    expect(list().scrollTop).toBe(30);
    expect(doc.activeElement).toBe(link());

    list().focus();
    await T.poll();
    expect(doc.activeElement).toBe(list());
  });

  it.each([
    ['접힌 안내를 펼쳐 두면 펼친 채', false],
    ['펼친 안내를 접어 두면 접힌 채', true],
  ])('%s 갈아 끼우고 여닫는 줄의 초점을 유지한다', async (_, served) => {
    const notice =
      `<details data-keep="fold"${served ? ' open' : ''}><summary data-keep="toggle">결정 1</summary>` +
      '<ul tabindex="0" data-keep="decisions"><li>확인</li></ul></details>';
    const withNotice = (html: string) =>
      html.replace('<div class="blick-table-wrap"', (m) => notice + m);
    const first = view(dataWith([running('ex-1', [])]), 's1');
    const next = view(dataWith([running('ex-1', ['t1'])]), 's2').parts;
    const { doc, T } = open(withNotice(first.page), [
      { status: 200, body: { ...next, list: withNotice(next.list) } },
    ]);
    const fold = () => doc.querySelector<HTMLDetailsElement>('[data-keep="fold"]')!;
    const before = fold();
    expect(before.open).toBe(served);
    before.open = !served;
    doc.querySelector<HTMLElement>('[data-keep="toggle"]')!.focus();
    await T.poll();
    expect(fold()).not.toBe(before);
    expect(fold().open).toBe(!served);
    expect(doc.activeElement).toBe(doc.querySelector('[data-keep="toggle"]'));
  });

  it('펼쳐 둔 안내는 안쪽 목록의 세로 위치도 유지한다', async () => {
    const withNotice = (html: string) =>
      html.replace(
        '<div class="blick-table-wrap"',
        (m) =>
          '<details data-keep="fold"><summary>결정 1</summary>' +
          `<ul tabindex="0" data-keep="decisions"><li>확인</li></ul></details>${m}`,
      );
    const first = view(dataWith([running('ex-1', [])]), 's1');
    const next = view(dataWith([running('ex-1', ['t1'])]), 's2').parts;
    const { window, doc, T } = open(withNotice(first.page), [
      { status: 200, body: { ...next, list: withNotice(next.list) } },
    ]);
    // 접힌 내용을 안 그리는 브라우저처럼 접힌 details 안의 세로 위치 변경을 막는다. 펼침을 나중에 옮기면 실패한다
    const proto = window.Element.prototype;
    const native = Object.getOwnPropertyDescriptor(proto, 'scrollTop')!;
    Object.defineProperty(proto, 'scrollTop', {
      configurable: true,
      get: native.get,
      set(this: HTMLElement, value: number) {
        if (!this.closest('details:not([open])')) native.set!.call(this, value);
      },
    });
    const list = () => doc.querySelector<HTMLElement>('[data-keep="decisions"]')!;
    doc.querySelector<HTMLDetailsElement>('[data-keep="fold"]')!.open = true;
    list().scrollTop = 30;
    const before = list();
    await T.poll();
    expect(list()).not.toBe(before);
    expect(list().scrollTop).toBe(30);
  });

  it('data-keep이 없는 접기는 새로 받은 조각 그대로 그린다', async () => {
    const withFold = (html: string) =>
      html.replace(
        '<div class="blick-table-wrap"',
        (m) => `<details id="plain"><summary>접기</summary></details>${m}`,
      );
    const first = view(dataWith([running('ex-1', [])]), 's1');
    const next = view(dataWith([running('ex-1', ['t1'])]), 's2').parts;
    const { doc, T } = open(withFold(first.page), [
      { status: 200, body: { ...next, list: withFold(next.list) } },
    ]);
    const plain = () => doc.querySelector<HTMLDetailsElement>('#plain')!;
    plain().open = true;
    await T.poll();
    expect(plain().open).toBe(false);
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
    expect(doc.querySelector('#blick-detail .blick-detail')!.getAttribute('data-id')).toBe('ex-1');
    expect(doc.activeElement).toBe(doc.querySelector('#blick-detail [data-back]'));

    go('#s/ghost');
    await settle();
    expect(doc.querySelector('#blick-detail .blick-detail-missing')).not.toBeNull();
  });

  it('레포로 좁힌 서버 화면에서만 없는 세션 안내에 --all 힌트를 붙인다', async () => {
    const data = dataWith([running('ex-1', [])]);
    const scoped = view(data, 's1', '/work/app');
    const a = open(scoped.page, [], scoped);
    a.go('#s/ghost');
    await settle();
    expect(a.doc.querySelector('#blick-detail .blick-detail-missing')!.textContent).toContain(
      'gestalt blick --all',
    );

    const all = view(data, 's1');
    const b = open(all.page, [], all);
    b.go('#s/ghost');
    await settle();
    const note = b.doc.querySelector('#blick-detail .blick-detail-missing')!.textContent;
    expect(note).toContain('ghost');
    expect(note).not.toContain('--all');
  });

  it('네트워크 오류면 없는 세션과 다른 안내를 띄운다', async () => {
    const first = view(dataWith([running('ex-1', [])]), 's1');
    const { doc, go } = open(first.page, [], { ...first, fail: 'reject' });
    go('#s/ex-1');
    await settle();
    const note = doc.querySelector('#blick-detail .blick-detail-error');
    expect(note!.textContent).toContain('불러오지 못했어요');
    expect(note!.getAttribute('role')).toBe('status');
    expect(doc.querySelector('#blick-detail .blick-detail-missing')).toBeNull();
  });

  it('보던 상세를 다시 받다 실패하면 보던 상세를 그대로 둔다', async () => {
    const first = view(dataWith([running('ex-1', [])]), 's1');
    const next = { ...first.parts, stamp: 's2', hashes: { 'ex-1': 'changed' } };
    const served: { details: Map<string, string>; fail?: 'reject' | number } = {
      details: first.details,
    };
    const { doc, T, go } = open(first.page, [{ status: 200, body: next }], served);
    go('#s/ex-1');
    await settle();
    served.fail = 500;
    await T.poll();
    await settle();
    expect(doc.querySelector('#blick-detail .blick-detail')!.getAttribute('data-id')).toBe('ex-1');
    expect(doc.querySelector('#blick-detail .blick-detail-error')).toBeNull();
  });

  it('404를 받은 세션은 목록 해시에 나타날 때까지 다시 묻지 않는다', async () => {
    const first = view(dataWith([running('ex-1', [])]), 's1');
    const later = view(dataWith([running('ex-1', []), running('ghost', [])]), 's3');
    const served = { details: first.details };
    const { doc, T, go, asked } = open(
      first.page,
      [
        { status: 200, body: { ...first.parts, stamp: 's2' } },
        { status: 200, body: later.parts },
      ],
      served,
    );
    go('#s/ghost');
    await settle();
    const note = doc.querySelector('#blick-detail .blick-detail-missing');
    expect(note).not.toBeNull();
    await T.poll();
    await settle();
    expect(asked.filter((u) => u === 'api/detail/ghost')).toHaveLength(1);
    expect(doc.querySelector('#blick-detail .blick-detail-missing')).toBe(note);

    served.details = later.details;
    await T.poll();
    await settle();
    expect(asked.filter((u) => u === 'api/detail/ghost')).toHaveLength(2);
    expect(doc.querySelector('#blick-detail .blick-detail')!.getAttribute('data-id')).toBe('ghost');
  });

  it('목록으로 나간 뒤 폴링하면 404 기록을 지워 다시 열 때 한 번 더 묻는다', async () => {
    const first = view(dataWith([running('ex-1', [])]), 's1');
    const served = { details: first.details };
    const { T, go, asked } = open(
      first.page,
      [{ status: 200, body: { ...first.parts, stamp: 's2' } }],
      served,
    );
    go('#s/ghost');
    await settle();
    go('');
    await T.poll();
    await settle();
    go('#s/ghost');
    await settle();
    expect(asked.filter((u) => u === 'api/detail/ghost')).toHaveLength(2);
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
    const section = doc.querySelector('#blick-detail .blick-detail');
    await T.poll();
    await settle();
    expect(doc.querySelector('#blick-detail .blick-detail')).toBe(section);
    expect(asked.filter((u) => u.startsWith('api/detail/'))).toEqual(['api/detail/ex-1']);
  });

  it('목록 조각이 직전과 같으면 목록은 그대로 두고 바뀐 상세만 다시 받는다', async () => {
    const first = view(dataWith([running('ex-1', [])]), 's1');
    const next = view(dataWith([running('ex-1', ['t1'])]), 's2');
    const again = { ...next.parts, stamp: 's3', hashes: { 'ex-1': 'changed' } };
    const { doc, T, go, asked } = open(
      first.page,
      [
        { status: 200, body: next.parts },
        { status: 200, body: again },
      ],
      next,
    );
    go('#s/ex-1');
    await settle();
    await T.poll();
    await settle();
    const list = doc.getElementById('blick-list');
    const detail = doc.querySelector('#blick-detail .blick-detail');
    await T.poll();
    await settle();
    expect(doc.getElementById('blick-list')).toBe(list);
    expect(doc.querySelector('#blick-detail .blick-detail')).not.toBe(detail);
    expect(asked.filter((u) => u.startsWith('api/detail/'))).toEqual([
      'api/detail/ex-1',
      'api/detail/ex-1',
    ]);
    await T.poll();
    expect(asked.at(-1)).toBe('api/view?since=s3');
  });

  it('보던 상세를 새 데이터로 다시 그리고 펼친 카드와 스크롤을 유지한다', async () => {
    const first = view(dataWith([running('ex-1', [])]), 's1');
    const next = view(dataWith([running('ex-1', ['t1', 't2'])]), 's2');
    const served = { details: first.details };
    const { doc, T, go } = open(first.page, [{ status: 200, body: next.parts }], served);
    go('#s/ex-1');
    await settle();
    const head = doc.querySelector<HTMLElement>('#blick-detail [data-group="g1"] [data-toggle]')!;
    head.click();
    head.focus();
    expect(
      doc.querySelector('#blick-detail [data-group="g1"] .blick-card-progress')!.textContent,
    ).toBe('0/2');
    doc.querySelector<HTMLElement>('#blick-detail [data-group="g1"] .blick-tasks')!.scrollTop = 24;
    doc.querySelector<HTMLElement>('#blick-detail .blick-files')!.scrollTop = 12;

    served.details = next.details;
    await T.poll();
    await settle();
    expect(T.current).toBe('ex-1');
    const card = doc.querySelector('#blick-detail [data-group="g1"]')!;
    expect(card.querySelector('.blick-card-progress')!.textContent).toBe('2/2');
    expect(card.querySelector('[data-toggle]')!.getAttribute('aria-expanded')).toBe('true');
    expect(doc.activeElement).toBe(card.querySelector('[data-toggle]'));
    expect(card.querySelector<HTMLElement>('.blick-tasks')!.scrollTop).toBe(24);
    expect(doc.querySelector<HTMLElement>('#blick-detail .blick-files')!.scrollTop).toBe(12);
    expect(doc.querySelector<HTMLElement>('#blick-list')!.hidden).toBe(true);
  });

  it('파일 목록에 초점이 있으면 상세를 다시 그려도 파일 목록에 초점을 둔다', async () => {
    const first = view(dataWith([running('ex-1', ['t1'])]), 's1');
    const next = view(dataWith([running('ex-1', ['t1', 't2'])]), 's2');
    const served = { details: first.details };
    const { doc, T, go } = open(first.page, [{ status: 200, body: next.parts }], served);
    go('#s/ex-1');
    await settle();
    const files = doc.querySelector<HTMLElement>('#blick-detail .blick-files')!;
    expect(files.getAttribute('tabindex')).toBe('0');
    files.focus();
    served.details = next.details;
    await T.poll();
    await settle();
    const fresh = doc.querySelector<HTMLElement>('#blick-detail .blick-files')!;
    expect(fresh).not.toBe(files);
    expect(doc.activeElement).toBe(fresh);
  });

  it('탭이 숨겨져 있으면 묻지 않고 다시 보이면 한 번만 묻는다', async () => {
    const first = view(dataWith([running('ex-1', [])]), 's1');
    expect(BLICK_LIVE_JS).toContain('document.hidden?Promise.resolve():T.poll()');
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
