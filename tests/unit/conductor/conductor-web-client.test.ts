import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import { renderBrowsePage, renderBrowseSnapshot } from '#conductor/conductor-web/html.js';
import { renderOrderDetail } from '#conductor/conductor-web/detail.js';
import { renderOrderList } from '#conductor/conductor-web/list.js';
import { getOrderDetail, loadResults } from '#conductor/conductor/results.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { renderDetailTemplate } from '#design-system/ui/blick/render-detail.js';
import {
  cleanupStateDirs,
  order,
  tempStateDir,
} from '../../../packages/conductor/tests/unit/conductor/fixtures.js';
import {
  cleanupOutsideDirs,
  put,
  seed,
} from '../../../packages/conductor/tests/unit/conductor/results-fixtures.js';

// 브라우저 스크립트를 happy-dom으로 돌린다. happy-dom은 conductor 패키지 의존성이 아니라서 루트 tests에 둔다

interface BrowseApi {
  poll(): Promise<void>;
  applyFilter(f: string): void;
  current: string | null;
}

const windows: Window[] = [];
afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
  cleanupStateDirs();
  cleanupOutsideDirs();
});

const XSS = '<img src=x onerror=alert(1)>';
// 정오(UTC)로 두면 어느 시간대에서 돌려도 날짜 묶음이 같은 날로 나온다
const day = (d: number) => `2026-11-0${d}T12:00:00.000Z`;

function store() {
  const base = tempStateDir();
  const note = put(join(resolve(base), 'reports', 'final.md'), '# 최종');
  const { dir } = seed(
    [
      { order: { id: 'ord-run', status: 'running', title: '앱 진행', updatedAt: day(4) } },
      {
        order: {
          id: 'ord-gate',
          status: 'waiting-gate',
          repo: 'acme/web',
          title: '웹 대기',
          updatedAt: day(3),
        },
      },
      {
        order: {
          id: 'ord-done',
          status: 'done',
          title: '앱 완료',
          issueKey: 'ACME-1',
          description: '## 할 일\n\n설명 본문',
          updatedAt: day(2),
        },
        worker: { status: 'finished' },
        reports: [{ summary: '끝', refs: [note] }],
      },
      {
        order: { id: 'ord-xss', status: 'failed', repo: 'acme/web', title: XSS, updatedAt: day(1) },
        worker: { status: 'finished' },
      },
    ],
    base,
  );
  return dir;
}

interface Served {
  page: string;
  parts: { stamp: string; list: string; hashes: Record<string, string> };
  details: Map<string, string>;
}

/** 서버와 같은 꼴. 첫 화면에는 상세가 없고 /api/view는 목록과 상세 해시만 싣는다 */
function view(dir: string, stamp: string, hashOf: (id: string) => string = () => 'h1'): Served {
  const results = loadResults({ stateDir: dir });
  const list = renderOrderList(results);
  const hashes: Record<string, string> = {};
  const details = new Map<string, string>();
  for (const id of Object.keys(results.snapshot.orders)) {
    hashes[id] = hashOf(id);
    details.set(
      id,
      renderDetailTemplate(id, renderOrderDetail(getOrderDetail(results, id)!), hashes[id]),
    );
  }
  return {
    page: renderBrowsePage('n', '/state', { list, stamp }),
    parts: { stamp, list, hashes },
    details,
  };
}

/** 파일로 뽑은 꼴. 상세 조각을 전부 싣고 갱신 표시가 없다 */
function snapshot(dir: string, extra: string[] = []): Served {
  const served = view(dir, 's1');
  return {
    ...served,
    page: renderBrowseSnapshot('/state', {
      list: served.parts.list,
      details: [...served.details.values(), ...extra],
      at: new Date(2026, 11, 6, 9, 5),
    }),
  };
}

const OFFLINE = '파일로 뽑은 화면이라 여기서는 못 읽어요. gestalt conductor browse로 띄우면 보여요';

const WORK = {
  live: true,
  sections: [
    {
      attempt: 1,
      workerId: 'wrk-1',
      status: 'running',
      startedAt: day(2),
      source: 'transcript',
      partial: false,
      tasks: null,
      subagents: [],
      changedFiles: null,
      timeline: [{ at: day(2), tool: 'Bash', detail: 'pnpm test', ok: true, ms: 1200 }],
      texts: [{ at: day(2), text: '<b>워커 글</b>' }],
    },
  ],
};

function open(
  first: Served,
  replies: Array<{ status: number; body?: unknown }> = [],
  opts: { saved?: string; details?: Map<string, string> } = {},
) {
  const window = new Window({
    url: 'http://127.0.0.1:7990/',
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  windows.push(window);
  if (opts.saved !== undefined) window.localStorage.setItem('conductor-results-group', opts.saved);
  const served = { details: opts.details ?? first.details };
  const asked: string[] = [];
  const reply = (status: number, body: unknown) =>
    Promise.resolve({
      status,
      ok: status >= 200 && status < 300,
      json: () => Promise.resolve(body),
      text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
    });
  (window as unknown as { fetch: unknown }).fetch = (url: string) => {
    asked.push(url);
    if (url.startsWith('api/detail/')) {
      const tpl = served.details.get(decodeURIComponent(url.slice('api/detail/'.length)));
      return tpl === undefined ? reply(404, 'Not Found') : reply(200, tpl);
    }
    if (/\/work$/.test(url)) return reply(200, WORK);
    if (/\/refs\/\d+$/.test(url))
      return reply(200, { text: '# 최종', html: '<h1>최종</h1>', size: 8 });
    if (url.startsWith('api/view')) {
      const r = replies.shift() ?? { status: 204 };
      return reply(r.status, r.body);
    }
    return reply(404, 'Not Found');
  };
  const scripts = [...first.page.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
  window.document.write(first.page.replace(/<script[^>]*>[\s\S]*?<\/script>/g, ''));
  // 테마 부트와 선택기는 빼고 목록 필터, 화면 본문, 카메라, 단계 캔버스, 실시간 갱신을 페이지 순서대로 돌린다
  for (const s of scripts.slice(1, -1)) window.eval(s);
  const T = (window as unknown as { gestaltBlick: BrowseApi }).gestaltBlick;
  const doc = window.document;
  const $ = <E extends Element = HTMLElement>(sel: string) =>
    doc.querySelector(sel) as unknown as E;
  const choose = (id: string, value: string) => {
    const sel = $<HTMLSelectElement>(`#${id}`);
    sel.value = value;
    sel.dispatchEvent(new window.Event('change'));
  };
  const groups = () =>
    [...doc.querySelectorAll('#blick-list tbody[data-group]')]
      .filter((g) => !(g as unknown as HTMLElement).hidden)
      .map((g) => g.getAttribute('data-group'));
  const shown = () =>
    [...doc.querySelectorAll('#blick-list tr[data-id]')]
      .filter((r) => !(r as unknown as HTMLElement).hidden)
      .map((r) => r.getAttribute('data-id'));
  return { window, doc, T, asked, served, $, choose, groups, shown };
}

// 받아 오는 fetch가 끝나고 then이 다 돌 때까지 기다린다
const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((done) => setTimeout(done, 0));
};

describe('browse 목록', () => {
  it('기본은 진행 중, 사람 판단 대기, 최근 세 묶음이고 진행 중 머리에만 도는 표시가 있다', () => {
    const { doc, $, groups } = open(view(store(), 's1'));
    expect(groups()).toEqual(['running', 'gate', 'recent']);
    expect(doc.querySelectorAll('#blick-list .vs-activity')).toHaveLength(1);
    expect($('#orders').getAttribute('data-mode')).toBe('state');
    expect($('#count').textContent).toBe('주문 4개 / 전체 4개');
    expect([...doc.querySelectorAll('#f-repo option')].map((o) => o.getAttribute('value'))).toEqual(
      ['', 'acme/app', 'acme/web'],
    );
    expect($('#unlinked-link').textContent).toBe('주문 없는 파일 (0)');
  });

  it('묶는 방식을 고르면 행을 옮겨 다시 묶고 고른 값을 브라우저에 남긴다', () => {
    const { window, doc, $, choose, groups } = open(view(store(), 's1'));
    choose('f-group', 'repo');
    expect(groups()).toEqual(['repo:acme/app', 'repo:acme/web']);
    expect($('#orders').getAttribute('data-mode')).toBe('repo');
    expect(window.localStorage.getItem('conductor-results-group')).toBe('repo');
    expect(doc.querySelector('#blick-list tbody[data-group="repo:acme/app"] th')!.textContent).toBe(
      'acme/app 2',
    );
    choose('f-group', 'ticket');
    expect(groups()).toEqual(['ticket:', 'ticket:ACME-1']);
    choose('f-group', 'date');
    expect(groups()).toEqual([
      'date:2026-11-04',
      'date:2026-11-03',
      'date:2026-11-02',
      'date:2026-11-01',
    ]);
    choose('f-group', 'status');
    expect(groups()).toEqual([
      'status:running',
      'status:waiting-gate',
      'status:done',
      'status:failed',
    ]);
    choose('f-group', '');
    expect(groups()).toEqual(['all']);
    expect(doc.querySelectorAll('#blick-list .blick-group-head')).toHaveLength(0);
    choose('f-group', 'state');
    expect(groups()).toEqual(['running', 'gate', 'recent']);
    expect(doc.querySelectorAll('#blick-list .vs-activity')).toHaveLength(1);
  });

  it('값이 없는 행은 키를 비운 채 없다고 적은 묶음에 모은다', () => {
    const { doc, choose, groups } = open(view(store(), 's1'));
    doc.querySelector('#blick-list tr[data-id="ord-run"]')!.setAttribute('data-repo', '');
    choose('f-group', 'repo');
    expect(groups()).toContain('repo:');
    expect(doc.querySelector('#blick-list tbody[data-group="repo:"] th')!.textContent).toBe(
      '레포 없음 1',
    );
    choose('f-group', 'ticket');
    expect(doc.querySelector('#blick-list tbody[data-group="ticket:"] th')!.textContent).toMatch(
      /^티켓 없음 \d+$/,
    );
    doc.querySelector('#blick-list tr[data-id="ord-run"]')!.setAttribute('data-status', '');
    choose('f-group', 'status');
    expect(doc.querySelector('#blick-list tbody[data-group="status:"] th')!.textContent).toBe(
      '모름 1',
    );
  });

  it('남겨 둔 묶는 방식으로 시작하고 모르는 값이면 기본 세 묶음으로 둔다', () => {
    const dir = store();
    expect(open(view(dir, 's1'), [], { saved: 'repo' }).groups()).toEqual([
      'repo:acme/app',
      'repo:acme/web',
    ]);
    const odd = open(view(dir, 's1'), [], { saved: 'nope' });
    expect(odd.groups()).toEqual(['running', 'gate', 'recent']);
    expect(odd.$<HTMLSelectElement>('#f-group').value).toBe('state');
  });

  it('select 필터와 글자 거르기가 칩 개수와 묶음 개수에 걸린다', () => {
    const { window, doc, $, groups, shown } = open(view(store(), 's1'));
    const text = $<HTMLInputElement>('#f-text');
    text.value = '웹';
    text.dispatchEvent(new window.Event('input'));
    expect(shown()).toEqual(['ord-gate']);
    expect(groups()).toEqual(['gate']);
    expect($('#count').textContent).toBe('주문 1개 / 전체 4개');
    const chip = (k: string) =>
      doc.querySelector(`#blick-list [data-filter="${k}"] .blick-chip-count`)!.textContent;
    expect([chip('all'), chip('running'), chip('gate'), chip('done')]).toEqual([
      '1',
      '0',
      '1',
      '0',
    ]);
  });

  it('바깥 글자는 글자로 보인다', () => {
    const { doc } = open(view(store(), 's1'));
    const link = doc.querySelector('#blick-list tr[data-id="ord-xss"] a.blick-link')!;
    expect(link.textContent).toBe(XSS);
    expect(doc.querySelector('img')).toBeNull();
  });
});

describe('browse 실시간 갱신', () => {
  it('지난 스탬프를 실어 묻고 204면 목록을 그대로 둔다', async () => {
    const { doc, T, asked } = open(view(store(), 's1'), [{ status: 204 }]);
    const before = doc.getElementById('blick-list');
    await T.poll();
    expect(asked).toEqual(['api/view?since=s1']);
    expect(doc.getElementById('blick-list')).toBe(before);
  });

  it('목록을 갈아 끼워도 고른 칩, select 필터, 묶는 방식, 초점, 스크롤을 지킨다', async () => {
    const dir = store();
    const first = view(dir, 's1');
    ConductorStore.open(dir).addOrder(
      order({ id: 'ord-new', status: 'running', title: '새 주문', updatedAt: day(5) }),
    );
    const next = view(dir, 's2');
    const { doc, T, $, choose, groups, shown, asked } = open(first, [
      { status: 200, body: next.parts },
    ]);
    T.applyFilter('running');
    choose('f-repo', 'acme/app');
    choose('f-group', 'repo');
    const link = doc.querySelector<HTMLElement>('#blick-list tr[data-id="ord-run"] a.blick-link')!;
    link.focus();
    const orders = $('#orders');
    orders.scrollTop = 30;
    const old = doc.getElementById('blick-list');

    await T.poll();
    expect(doc.getElementById('blick-list')).not.toBe(old);
    expect(shown()).toEqual(['ord-new', 'ord-run']);
    expect(groups()).toEqual(['repo:acme/app']);
    expect(
      doc.querySelector('#blick-list [data-filter="running"]')!.getAttribute('aria-pressed'),
    ).toBe('true');
    expect($<HTMLSelectElement>('#f-repo').value).toBe('acme/app');
    expect($<HTMLSelectElement>('#f-group').value).toBe('repo');
    expect($('#orders')).toBe(orders);
    expect(orders.scrollTop).toBe(30);
    const fresh = doc.querySelector('#blick-list tr[data-id="ord-run"] a.blick-link');
    expect(fresh).not.toBe(link);
    expect(doc.activeElement).toBe(fresh);
    expect($('#count').textContent).toBe('주문 2개 / 전체 5개');
    await T.poll();
    expect(asked[1]).toBe('api/view?since=s2');
  });

  it('상세는 열 때 그 주문만 받고 해시가 그대로면 다시 받지 않으며 바뀌면 다시 받는다', async () => {
    const dir = store();
    const first = view(dir, 's1');
    const sameHash = view(dir, 's2');
    ConductorStore.open(dir).updateOrder('ord-done', { title: '앱 완료 고침' });
    const changed = view(dir, 's3', (id) => (id === 'ord-done' ? 'h2' : 'h1'));
    const { window, doc, T, asked, served, $ } = open(first, [
      { status: 200, body: sameHash.parts },
      { status: 200, body: changed.parts },
    ]);
    expect(doc.querySelectorAll('template[data-detail]')).toHaveLength(0);
    window.location.hash = '#order/ord-done';
    await settle();
    const details = () => asked.filter((u) => u.startsWith('api/detail/'));
    expect(details()).toEqual(['api/detail/ord-done']);
    expect($('#main h1').textContent).toBe('앱 완료');
    expect($('#main [data-tab="result"]').getAttribute('aria-current')).toBe('page');
    const row = doc.querySelector('#blick-list tr[data-id="ord-done"]')!;
    expect(row.classList.contains('sel')).toBe(true);
    expect(row.querySelector('a.blick-link')!.getAttribute('aria-current')).toBe('page');

    await T.poll();
    await settle();
    expect(details()).toEqual(['api/detail/ord-done']);

    served.details = changed.details;
    await T.poll();
    await settle();
    expect(details()).toEqual(['api/detail/ord-done', 'api/detail/ord-done']);
    expect($('#main h1').textContent).toBe('앱 완료 고침');
    expect(T.current).toBe('ord-done');
  });

  it('보던 상세를 다시 그려도 펼친 카드, 읽어 둔 본문, 스크롤, 초점을 지킨다', async () => {
    const dir = store();
    const first = view(dir, 's1');
    const changed = view(dir, 's2', () => 'h2');
    const { window, doc, T, asked, served, $ } = open(first, [
      { status: 200, body: changed.parts },
    ]);
    window.location.hash = '#order/ord-done';
    await settle();
    const desc = $<HTMLDetailsElement>('#main details[data-keep="desc"]');
    expect(desc.open).toBe(false);
    desc.open = true;
    const ref = $<HTMLDetailsElement>('#main details[data-keep="ref-1"]');
    ref.open = true;
    ref.dispatchEvent(new window.Event('toggle'));
    await settle();
    const refs = () => asked.filter((u) => /\/refs\//.test(u));
    expect(refs()).toEqual(['/api/orders/ord-done/refs/1']);
    expect(ref.querySelector('.body h1')!.textContent).toBe('최종');
    desc.querySelector<HTMLElement>('summary')!.focus();
    $('#main').scrollTop = 50;

    served.details = changed.details;
    await T.poll();
    await settle();
    expect(asked.filter((u) => u.startsWith('api/detail/'))).toHaveLength(2);
    const desc2 = $<HTMLDetailsElement>('#main details[data-keep="desc"]');
    const ref2 = $<HTMLDetailsElement>('#main details[data-keep="ref-1"]');
    expect(desc2).not.toBe(desc);
    expect(desc2.open).toBe(true);
    expect(ref2.open).toBe(true);
    expect(ref2.querySelector('.body h1')!.textContent).toBe('최종');
    expect(refs()).toHaveLength(1);
    expect($('#main').scrollTop).toBe(50);
    expect(doc.activeElement).toBe(desc2.querySelector('summary'));
  });

  it('되돌릴 자리가 없는 초점은 그 카드의 summary나 main으로 보낸다', async () => {
    const dir = store();
    const second = view(dir, 's2', () => 'h2');
    const third = view(dir, 's3', () => 'h3');
    const { window, doc, T, served, $ } = open(view(dir, 's1'), [
      { status: 200, body: second.parts },
      { status: 200, body: third.parts },
    ]);
    window.location.hash = '#order/ord-done';
    await settle();
    const ref = $<HTMLDetailsElement>('#main details[data-keep="ref-1"]');
    ref.open = true;
    ref.dispatchEvent(new window.Event('toggle'));
    await settle();
    const link = doc.createElement('a');
    link.href = '#x';
    ref.querySelector('.body')!.appendChild(link);
    link.focus();
    expect(doc.activeElement).toBe(link);

    served.details = second.details;
    await T.poll();
    await settle();
    const ref2 = $<HTMLDetailsElement>('#main details[data-keep="ref-1"]');
    expect(ref2).not.toBe(ref);
    expect(doc.activeElement).toBe(ref2.querySelector('summary'));

    $('#main').focus();
    served.details = third.details;
    await T.poll();
    await settle();
    expect(doc.activeElement).toBe($('#main'));
    expect($('#main').getAttribute('tabindex')).toBe('-1');
  });

  it('작업 내용은 열 때 한 번 읽고 주기로 다시 묻지 않으며 상세 해시가 바뀔 때만 다시 읽는다', async () => {
    const dir = store();
    const first = view(dir, 's1');
    const same = view(dir, 's2');
    const changed = view(dir, 's3', () => 'h2');
    const { window, doc, T, asked, served, $ } = open(first, [
      { status: 200, body: same.parts },
      { status: 200, body: changed.parts },
    ]);
    window.location.hash = '#order/ord-done/work';
    await settle();
    const work = () => asked.filter((u) => u.endsWith('/work'));
    expect(work()).toEqual(['/api/orders/ord-done/work']);
    expect($('#main .order-result')).toBeNull();
    expect($('#main [data-tab="work"]').getAttribute('aria-current')).toBe('page');
    expect(doc.querySelector('#main .work-tl li.say')!.textContent).toBe('<b>워커 글</b>');
    expect(doc.querySelector('#main b')).toBeNull();
    expect($('#main .live').textContent).toBe('도는 중이에요. 트랜스크립트가 자라면 이어서 읽어요');

    await new Promise((done) => setTimeout(done, 50));
    await T.poll();
    await settle();
    expect(work()).toHaveLength(1);

    served.details = changed.details;
    await T.poll();
    await settle();
    expect(work()).toHaveLength(2);
    expect(doc.querySelectorAll('#main .work-box')).toHaveLength(1);
  });

  it('바깥 글자는 상세에서도 글자로 보인다', async () => {
    const { window, doc, $ } = open(view(store(), 's1'));
    window.location.hash = '#order/ord-xss';
    await settle();
    expect($('#main h1').textContent).toBe(XSS);
    expect(doc.querySelector('img')).toBeNull();
  });

  it('없는 주문은 안내를 띄우고 목록 해시에 나타날 때까지 다시 묻지 않는다', async () => {
    const { window, T, asked, $ } = open(view(store(), 's1'), [
      { status: 200, body: view(store(), 's2').parts },
    ]);
    window.location.hash = '#order/ghost';
    await settle();
    expect($('#main .detail-missing').textContent).toBe('이 주문을 찾을 수 없어요: ghost');
    await T.poll();
    await settle();
    expect(asked.filter((u) => u.startsWith('api/detail/'))).toEqual(['api/detail/ghost']);
  });
});

describe('browse 파일', () => {
  it('서버에 묻지 않고 실린 상세를 바로 그리고 검색 칸 없이도 돈다', async () => {
    const { window, doc, T, asked, $ } = open(snapshot(store()));
    expect($('#q')).toBeNull();
    expect($('#unlinked-link')).toBeNull();
    expect($('#main p').textContent).toBe('왼쪽에서 주문을 고르세요.');
    expect(doc.querySelectorAll('template[data-detail]')).toHaveLength(4);
    window.location.hash = '#order/ord-done';
    await settle();
    expect($('#main h1').textContent).toBe('앱 완료');
    expect(T.current).toBe('ord-done');
    expect(typeof T.poll).toBe('undefined');
    expect(asked).toEqual([]);
  });

  it('refs 본문과 작업 내용, 검색, 주문 없는 파일은 안내만 띄운다', async () => {
    const { window, asked, $ } = open(snapshot(store()));
    window.location.hash = '#order/ord-done';
    await settle();
    const ref = $<HTMLDetailsElement>('#main details[data-keep="ref-1"]');
    ref.open = true;
    ref.dispatchEvent(new window.Event('toggle'));
    await settle();
    expect(ref.querySelector('.body')!.textContent).toBe(OFFLINE);
    expect(ref.querySelector('.body [role="status"]')).not.toBeNull();
    window.location.hash = '#order/ord-done/work';
    await settle();
    expect($('#main .work-box').textContent).toBe(OFFLINE);
    expect($('#main .work-box [role="status"]').textContent).toBe(OFFLINE);
    window.location.hash = '#search/needle';
    await settle();
    expect($('#main p[role="status"]').textContent).toBe(OFFLINE);
    window.location.hash = '#unlinked';
    await settle();
    expect($('#main p[role="status"]').textContent).toBe(OFFLINE);
    expect(asked).toEqual([]);
  });

  it('관련 파일 본문도 안내만 띄운다', async () => {
    // 관련 파일은 이름에 든 16진수 주문 id로만 묶여서 위 store()의 주문으로는 안 생긴다
    const id = 'ord-0000abcd';
    const { dir } = seed(
      [{ order: { id, status: 'done', title: '관련 파일 주문', updatedAt: day(2) } }],
      tempStateDir(),
    );
    put(join(dir, 'notes', `${id}-extra.md`), '# 덧붙임');
    const { window, asked, $ } = open(snapshot(dir));
    window.location.hash = `#order/${id}`;
    await settle();
    const card = $<HTMLDetailsElement>('#main details[data-keep^="file-"]');
    card.open = true;
    card.dispatchEvent(new window.Event('toggle'));
    await settle();
    expect(card.querySelector('.body')!.textContent).toBe(OFFLINE);
    expect(card.querySelector('.body [role="status"]')).not.toBeNull();
    expect(asked).toEqual([]);
  });

  it('실린 상세는 40개를 넘어도 지우지 않는다', async () => {
    const extra = Array.from({ length: 45 }, (_, i) =>
      renderDetailTemplate(`ord-x${i}`, `<section><h1>x${i}</h1></section>`),
    );
    const { window, doc, $ } = open(snapshot(store(), extra));
    window.location.hash = '#order/ord-x44';
    await settle();
    expect($('#main h1').textContent).toBe('x44');
    window.location.hash = '#order/ord-x0';
    await settle();
    expect($('#main h1').textContent).toBe('x0');
    expect(doc.querySelectorAll('template[data-detail]')).toHaveLength(49);
  });

  it('바깥 글자는 파일에서도 글자로 보인다', async () => {
    const { window, doc, $ } = open(snapshot(store()));
    window.location.hash = '#order/ord-xss';
    await settle();
    expect($('#main h1').textContent).toBe(XSS);
    expect(doc.querySelector('img')).toBeNull();
  });
});
