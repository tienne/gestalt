import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_HOST, listenLocal, rejectLocalRequest } from '#core/utils/local-server.js';
import {
  MAX_SELECTED_ITEMS,
  ProjectionViewError,
  projectionRepoKey,
  projectionViewStore,
  type ProjectionInput,
  type ProjectionViewStore,
} from '#viewer/blick/projection-view.js';
import {
  PROJECTION_PATHS,
  PROJECTION_TOKEN_HEADER,
  projectionPagePath,
  respondProjection,
  respondProjectionSelect,
  type ProjectionRoute,
} from '#viewer/blick/server.js';

const ROOT = join(process.cwd(), '.gestalt-test', `blick-projection-${randomUUID()}`);
const REPO = join(ROOT, 'repo');

function input(over: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    repoRoot: REPO,
    extractor: 'github-actions',
    base: 'aaa',
    head: 'bbb',
    renderer: 'structure-columns',
    title: 'CI 워크플로',
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect data-item="w:ci" width="10" height="10"/><rect data-item="j:build" width="10" height="10"/></svg>',
    items: [
      { id: 'w:ci', kind: 'workflow', name: 'ci', change: 'changed' },
      { id: 'j:build', kind: 'job', name: 'build', change: 'added' },
      { id: 'j:lint', kind: 'job', name: 'lint' },
    ],
    ...over,
  };
}

const GROUPS: NonNullable<ProjectionInput['groups']> = [
  {
    id: 'w:ci',
    name: 'ci',
    kind: 'workflow',
    items: ['j:build', 'j:lint'],
    counts: { added: 1, removed: 0, changed: 1, renamed: 0, affected: 1 },
    unchanged: 0,
    collapsed: false,
  },
  {
    id: '@kind:job',
    name: 'job',
    items: [],
    counts: { added: 0, removed: 0, changed: 0, renamed: 0, affected: 0 },
    unchanged: 3,
    collapsed: true,
  },
];

function grouped(): ProjectionInput {
  return input({
    scope: 'review',
    groups: GROUPS,
    items: [
      { id: 'w:ci', kind: 'workflow', name: 'ci', change: 'changed', group: 'w:ci' },
      {
        id: 'j:build',
        kind: 'job',
        name: 'build',
        change: 'added',
        group: 'w:ci',
        fields: [{ field: 'attributes.runsOn', after: 'ubuntu-latest' }],
      },
      {
        id: 'j:lint',
        kind: 'job',
        name: 'lint',
        affected: true,
        group: 'w:ci',
        links: [{ relation: 'needs', item: 'j:build', direction: 'out', change: 'added' }],
      },
    ],
    model: { opaque: true },
  });
}

let store: ProjectionViewStore;

beforeEach(() => {
  store = projectionViewStore(join(ROOT, `views-${randomUUID()}`));
});

afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

describe('projectionViewStore', () => {
  it('열린 그림이 없으면 빈 선택을 돌려준다', () => {
    const view = store.current(REPO);
    expect(view).toEqual({
      projection: null,
      selected: [],
      selectedAt: null,
      expanded: [],
      stamp: '-',
    });
  });

  it('고른 항목을 그림 순서대로 돌려주고 그림에 없는 ID는 버린다', () => {
    const p = store.open(input());
    const key = projectionRepoKey(REPO);
    store.select(key, p.viewId, ['j:lint', 'nope', 'w:ci'], new Date('2026-12-10T00:00:00Z'));
    const view = store.current(REPO);
    expect(view.projection?.viewId).toBe(p.viewId);
    expect(view.selected.map((i) => i.id)).toEqual(['w:ci', 'j:lint']);
    expect(view.selected[0]).toEqual({
      id: 'w:ci',
      kind: 'workflow',
      name: 'ci',
      change: 'changed',
    });
    expect(view.selectedAt).toBe('2026-12-10T00:00:00.000Z');
  });

  it('새 그림을 열면 이전 선택이 지워지고 옛 viewId로는 고를 수 없다', () => {
    const first = store.open(input());
    const key = projectionRepoKey(REPO);
    store.select(key, first.viewId, ['w:ci']);
    const second = store.open(input({ title: '다른 그림' }));
    expect(store.current(REPO).selected).toEqual([]);
    expect(() => store.select(key, first.viewId, ['w:ci'])).toThrow(ProjectionViewError);
    expect(store.select(key, second.viewId, ['j:build']).selected.map((i) => i.id)).toEqual([
      'j:build',
    ]);
  });

  it('처음 펼친 묶음은 접힘 기준을 따르고 펼치고 접은 상태가 남는다', () => {
    const p = store.open(grouped());
    const key = projectionRepoKey(REPO);
    expect(store.current(REPO).expanded).toEqual(['w:ci']);
    const before = store.current(REPO).stamp;

    const opened = store.expand(key, p.viewId, '@kind:job', true);
    expect(opened.expanded).toEqual(['w:ci', '@kind:job']);
    expect(opened.stamp).not.toBe(before);
    expect(store.expand(key, p.viewId, 'w:ci', false, '<svg/>').expanded).toEqual(['@kind:job']);
    expect(store.current(REPO).projection?.svg).toBe('<svg/>');
  });

  it('없는 묶음이나 옛 그림은 펼치지 않는다', () => {
    const p = store.open(grouped());
    const key = projectionRepoKey(REPO);
    expect(() => store.expand(key, p.viewId, 'nope', true)).toThrow(ProjectionViewError);
    store.open(grouped());
    expect(() => store.expand(key, p.viewId, 'w:ci', false)).toThrow(/다른 그림/);
  });

  it('너무 많은 항목은 받지 않는다', () => {
    const p = store.open(input());
    const ids = Array.from({ length: MAX_SELECTED_ITEMS + 1 }, (_, i) => `x${i}`);
    expect(() => store.select(projectionRepoKey(REPO), p.viewId, ids)).toThrow(/까지/);
  });
});

describe('구조 그림 경로', () => {
  const TOKEN = 'test-token-0123456789';
  let server: Server;
  let base: string;
  let route: ProjectionRoute;

  beforeEach(async () => {
    route = { store, token: TOKEN };
    server = createServer((req, res) => {
      if (respondProjectionSelect(route, req, res)) return;
      if (rejectLocalRequest(req, res)) return;
      const url = new URL(req.url ?? '/', `http://${LOCAL_HOST}`);
      if (respondProjection(route, url, res)) return;
      res.writeHead(404).end();
    });
    const port = await listenLocal(server, 0);
    base = `http://${LOCAL_HOST}:${port}`;
    return () => new Promise<void>((done) => server.close(() => done()));
  });

  function post(
    body: unknown,
    headers: Record<string, string> = {},
    path: string = PROJECTION_PATHS.select,
  ) {
    return fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'sec-fetch-site': 'same-origin',
        [PROJECTION_TOKEN_HEADER]: TOKEN,
        ...headers,
      },
      body: JSON.stringify(body),
    });
  }

  it('화면에 그림과 토큰을 싣고 화면에서 고른 항목이 current_view로 돌아온다', async () => {
    const p = store.open(input());
    const page = await fetch(`${base}${projectionPagePath(REPO)}`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('data-item="w:ci"');
    expect(html).toContain(`data-proj-token="${TOKEN}"`);
    expect(html).toContain(`data-proj-view="${p.viewId}"`);

    const key = projectionRepoKey(REPO);
    const res = await post({ repo: key, viewId: p.viewId, ids: ['j:build'] });
    expect(res.status).toBe(200);
    const saved = (await res.json()) as { stamp: string; selected: string[] };
    expect(saved.selected).toEqual(['j:build']);
    expect(store.current(REPO).selected.map((i) => i.id)).toEqual(['j:build']);

    const same = await fetch(
      `${base}${PROJECTION_PATHS.view}?repo=${key}&since=${encodeURIComponent(saved.stamp)}`,
    );
    expect(same.status).toBe(204);
  });

  it('토큰이 틀리거나 다른 출처에서 온 POST는 막는다', async () => {
    const p = store.open(input());
    const body = { repo: projectionRepoKey(REPO), viewId: p.viewId, ids: ['w:ci'] };
    expect((await post(body, { [PROJECTION_TOKEN_HEADER]: 'wrong' })).status).toBe(403);
    expect((await post(body, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post(body, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await post(body, { 'content-type': 'text/plain' })).status).toBe(415);
    expect(store.current(REPO).selected).toEqual([]);
  });

  it('그사이 새 그림이 열렸으면 409로 알린다', async () => {
    const old = store.open(input());
    store.open(input());
    const res = await post({ repo: projectionRepoKey(REPO), viewId: old.viewId, ids: ['w:ci'] });
    expect(res.status).toBe(409);
  });

  it('repo 키가 잘못되면 400이다', async () => {
    const res = await fetch(`${base}${PROJECTION_PATHS.page}?repo=../etc`);
    expect(res.status).toBe(400);
  });

  it('head 없이 비교한 그림은 범위 끝을 작업 트리로 적는다', async () => {
    store.open(input({ head: undefined }));
    const html = await (await fetch(`${base}${projectionPagePath(REPO)}`)).text();
    expect(html).toContain('aaa..작업 트리');
    expect(html).not.toContain('aaa..HEAD');
  });

  it('옆 목록을 묶음별로 접고 펼치며 바뀐 값과 영향 까닭을 적는다', async () => {
    store.open(grouped());
    const html = await (await fetch(`${base}${projectionPagePath(REPO)}`)).text();
    expect(html).toContain('<details class="proj-group" data-group-id="w:ci" open>');
    expect(html).toContain('<details class="proj-group" data-group-id="@kind:job">');
    expect(html).toContain('runsOn: 없음 → ubuntu-latest');
    expect(html).toContain('추가 needs → build');
    expect(html).toContain('data-proj-expanded="[&quot;w:ci&quot;]"');
  });

  it('옆 목록은 묶음 이름으로 시작하는 항목 이름의 앞부분을 떼고 전체 ID는 title로 남긴다', async () => {
    store.open(
      input({
        scope: 'review',
        groups: [{ ...GROUPS[0]!, items: ['j:build', 'j:cid'] }],
        items: [
          { id: 'j:build', kind: 'job', name: 'ci#build', change: 'added', group: 'w:ci' },
          { id: 'j:cid', kind: 'job', name: 'cidr', change: 'added', group: 'w:ci' },
        ],
      }),
    );
    const html = await (await fetch(`${base}${projectionPagePath(REPO)}`)).text();
    expect(html).toContain('<span class="proj-name" title="j:build">build</span>');
    expect(html).toContain('<span class="proj-name" title="j:cid">cidr</span>');
  });

  it('묶음을 누르면 다시 그린 그림을 돌려주고 current_view에 펼친 상태가 남는다', async () => {
    const calls: string[][] = [];
    route.rerender = (_p, expanded) => {
      calls.push([...expanded]);
      return Promise.resolve(`<svg data-open="${expanded.join(',')}"></svg>`);
    };
    const p = store.open(grouped());
    const key = projectionRepoKey(REPO);
    const res = await post(
      { repo: key, viewId: p.viewId, group: '@kind:job', open: true },
      {},
      PROJECTION_PATHS.expand,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { expanded: string[]; svg?: string };
    expect(body.expanded).toEqual(['w:ci', '@kind:job']);
    expect(body.svg).toBe('<svg data-open="w:ci,@kind:job"></svg>');
    expect(calls).toEqual([['w:ci', '@kind:job']]);
    expect(store.current(REPO).projection?.svg).toBe(body.svg);
  });

  it('다시 그리기가 없거나 실패해도 펼친 상태는 저장한다', async () => {
    route.rerender = () => Promise.reject(new Error('boom'));
    const p = store.open(grouped());
    const key = projectionRepoKey(REPO);
    const res = await post(
      { repo: key, viewId: p.viewId, group: 'w:ci', open: false },
      {},
      PROJECTION_PATHS.expand,
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { svg?: string }).svg).toBeUndefined();
    expect(store.current(REPO).expanded).toEqual([]);
    expect(store.current(REPO).projection?.svg).toBe(grouped().svg);
  });

  it('펼치기 요청도 토큰과 본문을 검사한다', async () => {
    const p = store.open(grouped());
    const key = projectionRepoKey(REPO);
    const good = { repo: key, viewId: p.viewId, group: 'w:ci', open: false };
    expect(
      (await post(good, { [PROJECTION_TOKEN_HEADER]: 'wrong' }, PROJECTION_PATHS.expand)).status,
    ).toBe(403);
    expect((await post({ ...good, open: 'yes' }, {}, PROJECTION_PATHS.expand)).status).toBe(400);
    expect((await post({ ...good, group: 'nope' }, {}, PROJECTION_PATHS.expand)).status).toBe(400);
    expect(store.current(REPO).expanded).toEqual(['w:ci']);
  });

  it('그림이 없을 때도 화면이 뜬다', async () => {
    const res = await fetch(`${base}${projectionPagePath(REPO)}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('열린 구조 그림이 없어요');
  });
});
