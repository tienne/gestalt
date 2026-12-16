// 합친 뷰어 페이지를 happy-dom에서 실제 서버에 붙여 돌린다. 탭 셸이 안 보는 탭을 묻지 않는지, 탭을 바꾸면 한 번 묻는지,
// 탭을 떠난 뒤 도착한 응답이 같은 id를 쓰는 다른 탭 요소를 건드리지 않는지 본다
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Window } from 'happy-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventStore } from '#core/events/store.js';
import { SessionManager } from '#engine/interview/session.js';
import { startViewerServer, type ViewerServer } from '../../../src/cli/commands/viewer-server.js';
import { cleanupStateDirs } from '../../../packages/conductor/tests/unit/conductor/fixtures.js';
import { seed } from '../../../packages/conductor/tests/unit/conductor/results-fixtures.js';

const windows: Window[] = [];
const servers: ViewerServer[] = [];
const homes: string[] = [];

afterEach(async () => {
  for (const w of windows.splice(0)) {
    await w.happyDOM.abort();
    await w.happyDOM.close();
  }
  for (const s of servers.splice(0)) await s.close();
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true });
  cleanupStateDirs();
});

// 느린 러너에서도 기다릴 만큼 넉넉히 둔다. 조건이 맞으면 바로 넘어간다
const WAIT_FOR = { timeout: 5_000, interval: 5 };
const nextTask = () => new Promise((r) => setTimeout(r, 0));

async function boot(first: 's' | 'o') {
  const home = resolve(`.gestalt-test/viewer-tabs-${randomUUID()}`);
  homes.push(home);
  const eventsDb = join(home, 'events.db');
  const writer = new EventStore(eventsDb);
  const session = new SessionManager(writer).create('탭 셸', 'greenfield', {
    repoRoot: '/work/repo-a',
    worktreePath: '/work/repo-a',
    branch: 'main',
  });
  writer.close();
  const { dir } = seed([{ order: { title: '탭 셸 주문' } }]);
  const server = await startViewerServer({
    first,
    sessionAll: true,
    eventsDb,
    order: { stateDir: dir, minFoldMs: 0 },
    minFoldMs: 0,
    port: 0,
  });
  servers.push(server);

  const reqs: string[] = [];
  // 응답을 아직 못 돌려준 요청 수와 그중 hold로 붙잡아 둔 수
  let pending = 0;
  let holding = 0;
  const held: Array<() => void> = [];
  // 이 경로로 시작하는 요청은 release를 부를 때까지 응답을 붙잡는다. release는 붙잡힌 요청을 한 번에 모두 푼다
  const hold: { prefix: string | null; release: () => void } = {
    prefix: null,
    release: () => {
      for (const r of held.splice(0)) {
        holding -= 1;
        r();
      }
    },
  };
  const page = await (await fetch(server.url)).text();
  const w = new Window({
    url: server.url,
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  } as never);
  windows.push(w);
  const errs: string[] = [];
  w.addEventListener('error', (e) =>
    errs.push(String((e as unknown as { error?: unknown }).error)),
  );
  (w as unknown as { fetch: unknown }).fetch = async (url: string, init?: RequestInit) => {
    const path = new URL(url, server.url).pathname;
    reqs.push(path);
    pending += 1;
    try {
      // happy-dom의 AbortSignal은 Node fetch가 받지 않아서 뺀다
      const res = await fetch(new URL(url, server.url), { cache: init?.cache ?? 'no-store' });
      // 본문까지 받아 두고 돌려줘야 pending이 0일 때 화면이 읽을 것도 남지 않는다
      const body = res.status === 204 || res.status === 304 ? null : await res.text();
      if (hold.prefix && path.startsWith(hold.prefix)) {
        holding += 1;
        await new Promise<void>((r) => held.push(r));
      }
      return new Response(body, { status: res.status, headers: res.headers });
    } finally {
      pending -= 1;
    }
  };
  /**
   * 붙잡지 않은 요청이 다 돌아오고 화면이 그 응답을 처리할 때까지 기다린다.
   * 화면 스크립트는 이전 요청이 안 끝났으면 새로 묻지 않아서 다음 동작 전에 이걸 부른다
   */
  const settle = async () => {
    await vi.waitFor(() => expect(pending).toBe(holding), WAIT_FOR);
    await nextTask();
  };
  w.document.write(page);
  await settle();
  const d = w.document;
  const go = async (hash: string) => {
    let changed = false;
    w.addEventListener('hashchange', () => (changed = true), { once: true });
    w.location.hash = hash;
    // happy-dom은 hashchange를 다음 차례에 낸다. 탭 셸은 그 이벤트에서 바로 요청을 보낸다
    await vi.waitFor(() => expect(changed).toBe(true), WAIT_FOR);
    await settle();
  };
  const attached = () =>
    Array.from(d.querySelectorAll('#tab-host > [data-tab-root]')).map((r) =>
      r.getAttribute('data-tab-root'),
    );
  const count = (prefix: string) => reqs.filter((p) => p.startsWith(prefix)).length;
  const poke = async () => {
    d.dispatchEvent(new w.Event('visibilitychange'));
    await settle();
  };
  return {
    w,
    d,
    reqs,
    hold,
    go,
    settle,
    poke,
    attached,
    count,
    errs,
    sessionId: session.sessionId,
  };
}

describe('합친 뷰어 탭 셸', () => {
  it('빈 해시는 띄운 명령의 탭을 열고 #s와 #s/<id>는 세션, 그 밖의 해시는 주문 탭이다', async () => {
    const { go, attached, errs } = await boot('o');
    expect(attached()).toEqual(['o']);
    await go('#s');
    expect(attached()).toEqual(['s']);
    await go('#order/ord-x');
    expect(attached()).toEqual(['o']);
    await go('#s/abc');
    expect(attached()).toEqual(['s']);
    await go('#search/q');
    expect(attached()).toEqual(['o']);
    await go('#unlinked');
    expect(attached()).toEqual(['o']);
    expect(errs).toEqual([]);
  });

  it('보는 탭만 묻고 탭을 바꾸면 새 탭을 한 번 묻는다', async () => {
    const { d, go, poke, count, errs } = await boot('s');
    await poke();
    expect(count('/api/session-view')).toBe(1);
    expect(count('/api/order-view')).toBe(0);

    await go('#o');
    expect(count('/api/order-view')).toBe(1);
    await poke();
    expect(count('/api/order-view')).toBe(2);
    expect(count('/api/session-view')).toBe(1);
    // 문서에는 보는 탭의 같은 id 요소만 붙어 있다
    expect(d.querySelectorAll('#blick-list')).toHaveLength(1);
    expect(errs).toEqual([]);
  });

  it('세션 상세 응답이 탭을 떠난 뒤 오면 주문 탭을 건드리지 않고 돌아왔을 때 다시 받아 그린다', async () => {
    const { d, go, settle, hold, count, sessionId, errs } = await boot('s');
    hold.prefix = '/api/session-detail/';
    await go(`#s/${encodeURIComponent(sessionId)}`);
    expect(count('/api/session-detail/')).toBe(1);
    expect(d.getElementById('blick-detail')?.textContent).toContain('불러오는 중');

    await go('#o');
    const orderTemplates = d.getElementById('blick-templates')!.innerHTML;
    const orderList = d.getElementById('blick-list')!.outerHTML;
    hold.prefix = null;
    hold.release();
    await settle();
    expect(d.getElementById('blick-templates')!.innerHTML).toBe(orderTemplates);
    expect(d.getElementById('blick-list')!.outerHTML).toBe(orderList);
    expect(d.querySelector(`template[data-detail="${sessionId}"]`)).toBeNull();

    await go(`#s/${encodeURIComponent(sessionId)}`);
    const detail = d.getElementById('blick-detail')!;
    expect(detail.hidden).toBe(false);
    expect(detail.textContent).not.toContain('불러오는 중');
    expect(d.querySelector(`template[data-detail="${sessionId}"]`)).not.toBeNull();
    expect(errs).toEqual([]);
  });

  it('탭을 바꾸면 제목을 바꾸고 누른 탭 링크의 포커스를 새 탭의 같은 링크로 옮긴다', async () => {
    const { w, d, settle, attached, errs } = await boot('s');
    expect(d.title).toBe('blick');
    const link = d.querySelector<HTMLAnchorElement>('[data-tab-root="s"] [data-tab-link="o"]')!;
    link.focus();
    link.click();
    await vi.waitFor(() => expect(attached()).toEqual(['o']), WAIT_FOR);
    await settle();
    expect(d.title).toBe('컨덕터 결과');
    expect(d.activeElement?.getAttribute('data-tab-link')).toBe('o');
    expect(d.activeElement?.closest('[data-tab-root]')?.getAttribute('data-tab-root')).toBe('o');
    expect(w.location.hash).toBe('#o');
    expect(errs).toEqual([]);
  });

  it('세션 상세에서 돌아가기를 누르면 세션 탭 링크가 닫은 상세 말고 목록을 가리킨다', async () => {
    const { w, d, go, settle, sessionId, errs } = await boot('s');
    await go(`#s/${encodeURIComponent(sessionId)}`);
    const link = () =>
      d.querySelector('[data-tab-root="s"] [data-tab-link="s"]')!.getAttribute('href');
    expect(link()).toBe(`#s/${encodeURIComponent(sessionId)}`);
    // 브라우저는 pushState에 hashchange를 안 내는데 happy-dom은 낸다. 브라우저처럼 그 이벤트를 막는다
    let pushing = false;
    const push = w.history.pushState.bind(w.history);
    w.history.pushState = (...a: Parameters<typeof push>) => {
      pushing = true;
      push(...a);
    };
    w.addEventListener(
      'hashchange',
      (e) => {
        // happy-dom은 이 이벤트를 다음 차례에 낸다. 시간을 재지 않고 pushState 뒤 처음 오는 것 하나만 막는다
        if (!pushing) return;
        pushing = false;
        e.stopImmediatePropagation();
      },
      { capture: true },
    );
    d.querySelector<HTMLElement>('#blick-detail [data-back]')!.click();
    await vi.waitFor(() => expect(link()).toBe('#s'), WAIT_FOR);
    // 막은 hashchange가 실제로 왔고 그 뒤에도 링크가 목록을 가리키는지 본다
    await settle();
    expect(pushing).toBe(false);
    expect(link()).toBe('#s');
    expect(errs).toEqual([]);
  });
});
