// 합친 뷰어 페이지를 happy-dom에서 실제 서버에 붙여 돌린다. 탭 셸이 안 보는 탭을 묻지 않는지, 탭을 바꾸면 한 번 묻는지,
// 탭을 떠난 뒤 도착한 응답이 같은 id를 쓰는 다른 탭 요소를 건드리지 않는지 본다
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Window } from 'happy-dom';
import { afterEach, describe, expect, it } from 'vitest';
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

const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));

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
  // 이 경로로 시작하는 요청은 release를 부를 때까지 응답을 붙잡는다
  const hold: { prefix: string | null; release: (() => void) | null } = {
    prefix: null,
    release: null,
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
    // happy-dom의 AbortSignal은 Node fetch가 받지 않아서 뺀다
    const res = await fetch(new URL(url, server.url), { cache: init?.cache ?? 'no-store' });
    if (hold.prefix && path.startsWith(hold.prefix)) {
      const body = await res.text();
      await new Promise<void>((r) => (hold.release = r));
      return new Response(body, { status: res.status, headers: res.headers });
    }
    return res;
  };
  w.document.write(page);
  await wait();
  const d = w.document;
  const go = async (hash: string) => {
    w.location.hash = hash;
    await wait();
  };
  const attached = () =>
    Array.from(d.querySelectorAll('#tab-host > [data-tab-root]')).map((r) =>
      r.getAttribute('data-tab-root'),
    );
  const count = (prefix: string) => reqs.filter((p) => p.startsWith(prefix)).length;
  return { w, d, reqs, hold, go, attached, count, errs, sessionId: session.sessionId };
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
    const { w, d, go, count, errs } = await boot('s');
    d.dispatchEvent(new w.Event('visibilitychange'));
    await wait();
    expect(count('/api/session-view')).toBe(1);
    expect(count('/api/order-view')).toBe(0);

    await go('#o');
    expect(count('/api/order-view')).toBe(1);
    d.dispatchEvent(new w.Event('visibilitychange'));
    await wait();
    expect(count('/api/order-view')).toBe(2);
    expect(count('/api/session-view')).toBe(1);
    // 문서에는 보는 탭의 같은 id 요소만 붙어 있다
    expect(d.querySelectorAll('#blick-list')).toHaveLength(1);
    expect(errs).toEqual([]);
  });

  it('세션 상세 응답이 탭을 떠난 뒤 오면 주문 탭을 건드리지 않고 돌아왔을 때 다시 받아 그린다', async () => {
    const { d, go, hold, count, sessionId, errs } = await boot('s');
    hold.prefix = '/api/session-detail/';
    await go(`#s/${encodeURIComponent(sessionId)}`);
    expect(count('/api/session-detail/')).toBe(1);
    expect(d.getElementById('blick-detail')?.textContent).toContain('불러오는 중');

    await go('#o');
    const orderTemplates = d.getElementById('blick-templates')!.innerHTML;
    const orderList = d.getElementById('blick-list')!.outerHTML;
    hold.prefix = null;
    hold.release?.();
    await wait();
    expect(d.getElementById('blick-templates')!.innerHTML).toBe(orderTemplates);
    expect(d.getElementById('blick-list')!.outerHTML).toBe(orderList);
    expect(d.querySelector(`template[data-detail="${sessionId}"]`)).toBeNull();

    await go(`#s/${encodeURIComponent(sessionId)}`);
    await wait();
    const detail = d.getElementById('blick-detail')!;
    expect(detail.hidden).toBe(false);
    expect(detail.textContent).not.toContain('불러오는 중');
    expect(d.querySelector(`template[data-detail="${sessionId}"]`)).not.toBeNull();
    expect(errs).toEqual([]);
  });

  it('탭을 바꾸면 제목을 바꾸고 누른 탭 링크의 포커스를 새 탭의 같은 링크로 옮긴다', async () => {
    const { w, d, attached, errs } = await boot('s');
    expect(d.title).toBe('blick');
    const link = d.querySelector<HTMLAnchorElement>('[data-tab-root="s"] [data-tab-link="o"]')!;
    link.focus();
    link.click();
    await wait();
    expect(attached()).toEqual(['o']);
    expect(d.title).toBe('컨덕터 결과');
    expect(d.activeElement?.getAttribute('data-tab-link')).toBe('o');
    expect(d.activeElement?.closest('[data-tab-root]')?.getAttribute('data-tab-root')).toBe('o');
    expect(w.location.hash).toBe('#o');
    expect(errs).toEqual([]);
  });

  it('세션 상세에서 돌아가기를 누르면 세션 탭 링크가 닫은 상세 말고 목록을 가리킨다', async () => {
    const { w, d, go, sessionId, errs } = await boot('s');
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
      // happy-dom은 이 이벤트를 다음 차례에 낸다
      setTimeout(() => (pushing = false), 20);
    };
    w.addEventListener(
      'hashchange',
      (e) => {
        if (pushing) e.stopImmediatePropagation();
      },
      { capture: true },
    );
    d.querySelector<HTMLElement>('#blick-detail [data-back]')!.click();
    await wait();
    expect(link()).toBe('#s');
    expect(errs).toEqual([]);
  });
});
