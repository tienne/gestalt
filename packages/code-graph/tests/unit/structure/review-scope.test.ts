import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { StructureDocument, StructureItem } from '#code-graph/structure/types.js';
import { compileComparisonRules } from '#code-graph/structure/comparison-rules.js';
import { diffStructure } from '#code-graph/structure/diff.js';
import {
  ALL_SCOPE_RENDERER_ID,
  API_RENDERER_ID,
  BARS_RENDERER_ID,
  CHIPS_RENDERER_ID,
  DEFAULT_RENDERER_ID,
  ER_RENDERER_ID,
  GRAPH_RENDERER_ID,
  GROUP_EXPAND_LIMIT,
  PACKING_RENDERER_ID,
  POLICY_RENDERER_ID,
  TEXT_DIFF_RENDERER_ID,
  containmentOf,
  defaultRendererId,
  findRenderer,
  idScope,
  projectionFromDiff,
  projectionFromDocument,
  projectionTheme,
  renderScene,
  sceneGroupIds,
  sceneItemIds,
  type ProjectionModel,
} from '#code-graph/structure/render/index.js';

const FIXTURES = join(import.meta.dirname, '../../fixtures/structure');

function fixture(path: string): StructureDocument {
  return JSON.parse(
    readFileSync(join(FIXTURES, path, 'expected.json'), 'utf8'),
  ) as StructureDocument;
}

function item(
  id: string,
  kind: string,
  attributes: StructureItem['attributes'] = {},
): StructureItem {
  return { id, kind, name: id.split('#').pop()!, attributes };
}

function rel(kind: string, from: string, to: string) {
  return { id: `${kind}:${from}->${to}`, kind, from, to, attributes: {} };
}

function docOf(items: StructureItem[], relations: ReturnType<typeof rel>[]): StructureDocument {
  return { schemaVersion: 1, extractor: 'sample', items, relations };
}

async function draw(model: ProjectionModel, id = DEFAULT_RENDERER_ID) {
  const renderer = findRenderer(process.cwd(), id);
  return renderScene(renderer.id, renderer.code, { ...model, theme: projectionTheme() });
}

function texts(scene: Awaited<ReturnType<typeof draw>>): string[] {
  return scene.shapes.flatMap((s) => (s.type === 'text' ? [s.text] : []));
}

describe('묶기 기준', () => {
  it('포함 관계를 고른다', () => {
    expect(containmentOf('contains')).toBe('down');
    expect(containmentOf('has-field')).toBe('down');
    expect(containmentOf('child-of')).toBe('up');
    expect(containmentOf('uses')).toBeUndefined();
    expect(containmentOf('depends-on')).toBeUndefined();
  });

  it('ID 범위를 꺼내고 파일 경로면 디렉토리를 쓴다', () => {
    expect(idScope('page:apps/web#/cart')).toBe('apps/web');
    expect(idScope('component:apps/web/src/pages/Cart.tsx#Cart')).toBe('apps/web/src/pages');
    expect(idScope('workspace-package:@scope/a')).toBeUndefined();
  });

  it('추출기 여섯 가지 fixture가 포함 관계나 범위, 종류로 묶인다', () => {
    const groupsOf = (path: string) =>
      projectionFromDocument(fixture(path), path, 'all').groups.map(
        (g) => `${g.basis}:${g.name}:${g.items.length}`,
      );
    expect(groupsOf('routes/frontend-routes')).toEqual(['scope:apps/admin:4', 'scope:apps/web:14']);
    expect(groupsOf('generic/frontend-components')).toEqual([
      'scope:apps/store/src:1',
      'scope:apps/store/src/pages:3',
      'scope:apps/store/src/ui:4',
      'scope:packages/kit/src:1',
    ]);
    expect(groupsOf('ts-public-api')).toEqual([
      'item:@acme/app:1',
      'item:@acme/lib:25',
      'item:@acme/lib/math:2',
      'item:acme-root:26',
    ]);
    expect(groupsOf('workspace-deps')).toEqual(['kind:workspace-package:4']);
    expect(groupsOf('mcp-tools')).toEqual(['item:notes:7', 'item:search:7', 'item:status:1']);
    expect(groupsOf('github-actions')).toEqual([
      'item:.github/workflows/deploy.yaml:1',
      'item:CI:3',
    ]);
  });
});

describe('리뷰 범위', () => {
  const base = docOf(
    [
      item('tool:a', 'tool'),
      item('field:a#x', 'field', { type: 'string' }),
      item('field:a#y', 'field'),
      item('tool:b', 'tool'),
      item('field:b#z', 'field'),
      item('page:web#/home', 'page'),
      item('page:web#/cart', 'page'),
      item('layout:web#Shell', 'layout', { guard: false }),
    ],
    [
      rel('has-field', 'tool:a', 'field:a#x'),
      rel('has-field', 'tool:a', 'field:a#y'),
      rel('has-field', 'tool:b', 'field:b#z'),
      rel('uses', 'page:web#/home', 'layout:web#Shell'),
    ],
  );
  const head = docOf(
    [
      item('tool:a', 'tool'),
      item('field:a#x', 'field', { type: 'number' }),
      item('field:a#y', 'field'),
      item('tool:b', 'tool'),
      item('field:b#z', 'field'),
      item('page:web#/home', 'page'),
      item('page:web#/cart', 'page'),
      item('page:web#/new', 'page'),
      item('layout:web#Shell', 'layout', { guard: true }),
    ],
    [
      rel('has-field', 'tool:a', 'field:a#x'),
      rel('has-field', 'tool:a', 'field:a#y'),
      rel('has-field', 'tool:b', 'field:b#z'),
      rel('uses', 'page:web#/home', 'layout:web#Shell'),
      rel('uses', 'page:web#/cart', 'layout:web#Shell'),
    ],
  );
  const model = projectionFromDiff(diffStructure(base, head), head, 'sample', 'review');

  it('바뀐 항목과 부모, 영향 받는 항목만 남기고 나머지는 센다', () => {
    expect(model.scope).toBe('review');
    expect(model.items.map((i) => i.id).sort()).toEqual([
      'field:a#x',
      'layout:web#Shell',
      'page:web#/cart',
      'page:web#/home',
      'page:web#/new',
      'tool:a',
    ]);
    expect(model.omitted).toEqual({ items: 3, relations: 2, groups: 1 });
  });

  it('바뀐 항목에 기대는 쪽과 관계가 바뀐 쪽을 영향으로 표시한다', () => {
    const byId = new Map(model.items.map((i) => [i.id, i]));
    expect(byId.get('page:web#/home')).toMatchObject({
      affected: true,
      links: [{ relation: 'uses', item: 'layout:web#Shell', direction: 'out' }],
    });
    expect(byId.get('page:web#/cart')).toMatchObject({
      affected: true,
      links: [{ relation: 'uses', item: 'layout:web#Shell', direction: 'out', change: 'added' }],
    });
    expect(byId.get('tool:a')?.affected).toBeUndefined();
    expect(byId.get('field:a#x')?.fields).toEqual([
      { field: 'attributes.type', before: 'string', after: 'number' },
    ]);
  });

  it('묶음에 변경 개수와 그대로 개수를 단다', () => {
    const groups = new Map(model.groups.map((g) => [g.id, g]));
    expect(groups.get('tool:a')).toMatchObject({
      basis: 'item',
      items: ['field:a#x'],
      counts: { added: 0, changed: 1, removed: 0, renamed: 0, affected: 0 },
      unchanged: 2,
      collapsed: false,
    });
    expect(groups.get('@scope:web')).toMatchObject({
      counts: { added: 1, changed: 1, affected: 2 },
      unchanged: 0,
    });
    expect(model.groups[0]!.id).toBe('@scope:web');
  });

  it('바뀐 항목이 상한을 넘는 묶음은 접은 채로 시작한다', () => {
    const fields = (n: number) =>
      Array.from({ length: n }, (_, i) => item(`field:t#f${i}`, 'field'));
    const grow = (n: number) => {
      const before = docOf([item('tool:t', 'tool')], []);
      const after = docOf(
        [item('tool:t', 'tool'), ...fields(n)],
        fields(n).map((f) => rel('has-field', 'tool:t', f.id)),
      );
      return projectionFromDiff(diffStructure(before, after), after, 't', 'review').groups[0]!;
    };
    expect(grow(GROUP_EXPAND_LIMIT).collapsed).toBe(false);
    expect(grow(GROUP_EXPAND_LIMIT + 1).collapsed).toBe(true);
  });

  it('all이면 안 바뀐 항목까지 전부 남긴다', () => {
    const all = projectionFromDiff(diffStructure(base, head), head, 'sample', 'all');
    expect(all.items).toHaveLength(head.items.length);
    expect(all.omitted).toEqual({ items: 0, relations: 0, groups: 0 });
  });

  it('비교했는데 안 바뀐 그림은 리뷰 범위에서 비어 있다', () => {
    const empty = projectionFromDocument(head, 'sample', 'review');
    expect(empty.items).toEqual([]);
    expect(empty.groups).toEqual([]);
    expect(empty.omitted?.items).toBe(head.items.length);
  });
});

describe('묶음 카드 렌더러', () => {
  it('리뷰 그림이 기본이고 전부 그리기는 열 배치다', () => {
    expect(DEFAULT_RENDERER_ID).toBe('structure-groups');
    expect(ALL_SCOPE_RENDERER_ID).toBe('structure-columns');
  });

  it('묶음 머리에 묶음 ID를, 줄에 항목 ID를 달고 이름을 자르지 않는다', async () => {
    const long = `field:a#${'veryLongFieldName'.repeat(6)}`;
    const before = docOf([item('tool:a', 'tool')], []);
    const after = docOf(
      [item('tool:a', 'tool'), item(long, 'field')],
      [rel('has-field', 'tool:a', long)],
    );
    const scene = await draw(
      projectionFromDiff(diffStructure(before, after), after, 't', 'review'),
    );
    expect(sceneGroupIds(scene)).toEqual(['tool:a']);
    expect(sceneItemIds(scene)).toEqual([long]);
    expect(texts(scene).join('')).toContain('veryLongFieldName'.repeat(6));
    expect(texts(scene).some((t) => t.includes('…'))).toBe(false);
  });

  it('접은 묶음은 대표 줄과 남은 개수만 그린다', async () => {
    const n = GROUP_EXPAND_LIMIT + 4;
    const fields = Array.from({ length: n }, (_, i) => item(`field:t#f${i}`, 'field'));
    const before = docOf([item('tool:t', 'tool')], []);
    const after = docOf(
      [item('tool:t', 'tool'), ...fields],
      fields.map((f) => rel('has-field', 'tool:t', f.id)),
    );
    const model = projectionFromDiff(diffStructure(before, after), after, 't', 'review');
    const scene = await draw(model);
    expect(sceneItemIds(scene)).toHaveLength(3);
    expect(texts(scene)).toContain(`외 ${n - 3}개`);

    const opened = await draw({
      ...model,
      groups: model.groups.map((g) => ({ ...g, collapsed: false })),
    });
    expect(sceneItemIds(opened)).toHaveLength(n);
  });

  it('바뀐 항목이 없으면 그렇다고 적는다', async () => {
    const scene = await draw(projectionFromDocument(fixture('mcp-tools'), 'm', 'review'));
    expect(texts(scene)).toContain('바뀐 항목이 없어요');
  });
});

describe('관계 그래프 렌더러', () => {
  const pkg = (name: string) => item(`workspace-package:${name}`, 'workspace-package');
  const dep = (a: string, b: string) =>
    rel('depends-on', `workspace-package:${a}`, `workspace-package:${b}`);
  const curves = (scene: Awaited<ReturnType<typeof draw>>) =>
    scene.shapes.filter((s) => s.type === 'path' && s.fill === 'none');

  it('포함이 아닌 관계가 있으면 그래프를 고르고 없으면 범위대로 고른다', () => {
    const linked = docOf([pkg('a'), pkg('b')], [dep('a', 'b')]);
    expect(defaultRendererId(projectionFromDocument(linked, 't', 'all'))).toBe(GRAPH_RENDERER_ID);

    const nested = docOf(
      [item('tool:a', 'tool'), item('field:a#x', 'field')],
      [rel('has-field', 'tool:a', 'field:a#x')],
    );
    const all = projectionFromDocument(nested, 't', 'all');
    expect(defaultRendererId(all)).toBe(ALL_SCOPE_RENDERER_ID);
    expect(defaultRendererId({ ...all, scope: 'review' })).toBe(DEFAULT_RENDERER_ID);
  });

  it('종류로만 묶인 항목은 카드 하나씩 그리고 관계마다 화살표를 긋는다', async () => {
    const before = docOf([pkg('a'), pkg('b'), pkg('c')], [dep('a', 'b')]);
    const after = docOf(
      [pkg('a'), pkg('b'), pkg('c')],
      [dep('a', 'b'), dep('a', 'c'), dep('b', 'c')],
    );
    const model = projectionFromDiff(diffStructure(before, after), after, 't', 'all');
    const scene = await draw(model, GRAPH_RENDERER_ID);
    expect(new Set(sceneItemIds(scene))).toEqual(
      new Set(['workspace-package:a', 'workspace-package:b', 'workspace-package:c']),
    );
    expect(curves(scene)).toHaveLength(3);
    expect(await draw(model, GRAPH_RENDERER_ID)).toEqual(scene);
  });

  it('묶음 사이 관계는 묶음 쌍마다 화살표 하나로 합치고 개수를 단다', async () => {
    const page = (app: string, p: string) => item(`page:apps/${app}#/${p}`, 'page');
    const pages = ['a', 'b', 'c'].map((p) => page('web', p));
    const layout = item('layout:apps/shell#Main', 'layout');
    const after = docOf(
      [...pages, layout],
      pages.map((p) => rel('uses', p.id, layout.id)),
    );
    const model = projectionFromDocument(after, 't', 'all');
    const folded = {
      ...model,
      groups: model.groups.map((g) => (g.items.length > 1 ? { ...g, collapsed: true } : g)),
    };
    const scene = await draw(folded, GRAPH_RENDERER_ID);
    expect(curves(scene)).toHaveLength(1);
    expect(texts(scene)).toContain('×3');
  });

  it('한 층에 카드가 많으면 여러 줄로 나눠 캔버스 안에 그린다', async () => {
    const hub = pkg('hub');
    const leaves = Array.from({ length: 70 }, (_, i) => pkg(`leaf${i}`));
    const after = docOf(
      [hub, ...leaves],
      leaves.map((l) => rel('depends-on', hub.id, l.id)),
    );
    const scene = await draw(projectionFromDocument(after, 't', 'all'), GRAPH_RENDERER_ID);
    expect(sceneItemIds(scene)).toHaveLength(71);
    expect(scene.height).toBeLessThan(2400);
    expect(scene.width).toBeGreaterThan(scene.height / 3);
  });
});

describe('공개 API 렌더러와 위험 표시', () => {
  const rules = compileComparisonRules(undefined, { 'ts-public-api': 'public-api' });
  const entry = item('ts-entry:lib', 'ts-entry');
  const exp = (name: string, signature: string) =>
    item(`ts-export:lib#${name}`, 'ts-export', { signature });
  const has = (name: string) => rel('exports', 'ts-entry:lib', `ts-export:lib#${name}`);
  const api = (items: StructureItem[]): StructureDocument => ({
    schemaVersion: 1,
    extractor: 'ts-public-api',
    items: [entry, ...items],
    relations: items.map((i) => has(i.name)),
  });
  const before = api([exp('add', 'add(a: number): number'), exp('gone', 'gone(): void')]);
  const after = api([exp('add', 'add(a: number, b?: number): number')]);
  const model = () =>
    projectionFromDiff(diffStructure(before, after, rules), after, 'lib', 'review');

  it('위험 규칙 결과를 항목에 등급과 이유로 싣는다', () => {
    const byId = new Map(model().items.map((i) => [i.id, i]));
    expect(byId.get('ts-export:lib#gone')?.risks).toEqual([
      expect.objectContaining({ rule: 'public-api-removed', level: 'high' }),
    ]);
    expect(byId.get('ts-export:lib#add')?.risks).toEqual([
      expect.objectContaining({ rule: 'public-api-signature-changed', level: 'medium' }),
    ]);
    expect(byId.get('ts-export:lib#gone')?.risks?.[0]?.reason).toBeTruthy();
    expect(byId.get('ts-entry:lib')?.risks).toBeUndefined();
  });

  it('공개 API와 라우트 추출기는 범위와 상관없이 API 그림을 고르고 사용자 추출기는 모델로 고른다', () => {
    expect(defaultRendererId(model())).toBe(API_RENDERER_ID);
    expect(defaultRendererId({ ...model(), scope: 'all' })).toBe(API_RENDERER_ID);
    expect(defaultRendererId({ ...model(), extractor: 'rails-routes', scope: 'all' })).toBe(
      API_RENDERER_ID,
    );
    expect(defaultRendererId({ ...model(), extractor: 'sample', scope: 'all' })).toBe(
      ALL_SCOPE_RENDERER_ID,
    );
    expect(defaultRendererId({ ...model(), extractor: 'sample' })).toBe(API_RENDERER_ID);
  });

  it('API 그림은 행마다 상태와 위험 칩을 달고 시그니처 전후를 알약으로 적는다', async () => {
    const scene = await draw(model(), API_RENDERER_ID);
    const all = texts(scene);
    const reason = model().items.find((i) => i.id === 'ts-export:lib#gone')!.risks![0]!.reason!;
    expect(all).toContain('- add(a: number): number');
    expect(all).toContain('+ add(a: number, b?: number): number');
    expect(all).toEqual(expect.arrayContaining(['위험 높음', '위험 중간', '- 삭제', '~ 수정']));
    expect(all.some((t) => t.includes(reason))).toBe(true);
    // 왼쪽 칸(이름)을 오른쪽 칸(시그니처)보다 먼저 그린다
    expect(all.indexOf('add')).toBeLessThan(all.indexOf('- add(a: number): number'));
    expect(new Set(sceneItemIds(scene))).toEqual(
      new Set(['ts-export:lib#add', 'ts-export:lib#gone']),
    );
    expect(sceneGroupIds(scene)).toEqual(['ts-entry:lib']);
    expect(await draw(model(), API_RENDERER_ID)).toEqual(scene);
  });

  it('전부 그리기에서 안 바뀐 행은 지금 시그니처를 평문으로 적는다', async () => {
    const scene = await draw(projectionFromDocument(after, 'lib', 'all'), API_RENDERER_ID);
    expect(texts(scene)).toContain('add(a: number, b?: number): number');
  });

  it('묶음 카드와 관계 그래프에도 위험 등급과 이유를 적는다', async () => {
    for (const id of [DEFAULT_RENDERER_ID, GRAPH_RENDERER_ID]) {
      const all = texts(await draw(model(), id));
      expect(all.some((t) => t.startsWith('위험 높음'))).toBe(true);
      expect(all.some((t) => t.startsWith('위험 중간'))).toBe(true);
    }
  });
});

describe('ER 렌더러', () => {
  const after = fixture('db-schema/prisma-schema');
  const before: StructureDocument = {
    ...after,
    items: [
      ...after.items.map((i) =>
        i.id === 'db-enum:Role' ? { ...i, attributes: { values: ['USER', 'ADMIN', 'GUEST'] } } : i,
      ),
      item('db-column:posts#legacy', 'db-column', { type: 'String', nullable: true }),
    ],
    relations: [...after.relations, rel('has-column', 'db-table:posts', 'db-column:posts#legacy')],
  };
  const rules = compileComparisonRules(undefined, { 'prisma-schema': 'db-schema' });
  const review = () =>
    projectionFromDiff(diffStructure(before, after, rules), after, 'db', 'review');

  it('DB 스키마 추출기는 범위와 상관없이 ER 그림을 고른다', () => {
    expect(defaultRendererId(review())).toBe(ER_RENDERER_ID);
    expect(defaultRendererId(projectionFromDocument(after, 'db', 'all'))).toBe(ER_RENDERER_ID);
  });

  it('칸에 PK, FK, UK를 달고 FK 칸에서 대상 테이블로 선을, enum 타입 칸에서 점선을 긋는다', async () => {
    const scene = await draw(projectionFromDocument(after, 'db', 'all'), ER_RENDERER_ID);
    const all = texts(scene);
    expect(all).toEqual(expect.arrayContaining(['PK', 'FK', 'UK', 'author_id', 'users', 'Role']));
    const paths = scene.shapes.filter((s) => s.type === 'path');
    expect(
      paths.some((p) => p.item === 'references(db-column:posts#author_id -> db-table:users)'),
    ).toBe(true);
    expect(paths.some((p) => p.dash === '3 3')).toBe(true);
    expect(new Set(sceneGroupIds(scene))).toEqual(
      new Set(['db-table:ActiveUser', 'db-table:Tagging', 'db-table:posts', 'db-table:users']),
    );
    expect(await draw(projectionFromDocument(after, 'db', 'all'), ER_RENDERER_ID)).toEqual(scene);
  });

  it('리뷰 그림은 지운 칸과 enum 값에 취소선을 긋고 안 그린 칸 수를 적는다', async () => {
    const scene = await draw(review(), ER_RENDERER_ID);
    const struck = scene.shapes.flatMap((s) => (s.type === 'text' && s.strike ? [s.text] : []));
    expect(struck).toEqual(expect.arrayContaining(['legacy', 'GUEST']));
    expect(texts(scene)).toContain('그대로 3개');
  });
});

describe('추출기에 맞춘 렌더러', () => {
  // 고칠 항목 하나의 속성을 바꾼 이전 문서. 지금 문서와 비교하면 그 항목이 수정으로 잡힌다
  function changedFrom(
    after: StructureDocument,
    id: string,
    attributes: StructureItem['attributes'],
  ): StructureDocument {
    return {
      ...after,
      items: after.items.map((i) =>
        i.id === id ? { ...i, attributes: { ...i.attributes, ...attributes } } : i,
      ),
    };
  }
  function reviewOf(before: StructureDocument, after: StructureDocument, family: string) {
    const rules = compileComparisonRules(undefined, { [after.extractor]: family as never });
    return projectionFromDiff(diffStructure(before, after, rules), after, 'fx', 'review');
  }

  it('추출기마다 정해 둔 렌더러를 범위와 상관없이 고른다', () => {
    const cases: [string, string][] = [
      ['infra-ci/tetragon-policies', POLICY_RENDERER_ID],
      ['infra-ci/github-agentic-workflows', CHIPS_RENDERER_ID],
      ['generic/code-statistics', BARS_RENDERER_ID],
      ['generic/command-output', TEXT_DIFF_RENDERER_ID],
      ['generic/repository-map', PACKING_RENDERER_ID],
    ];
    for (const [path, id] of cases) {
      expect(defaultRendererId(projectionFromDocument(fixture(path), 'fx', 'all'))).toBe(id);
    }
  });

  it('정책 표는 훅을 행으로 두고 바뀐 효과를 칩으로 표시한다', async () => {
    const after = fixture('infra-ci/tetragon-policies');
    const all = await draw(projectionFromDocument(after, 'fx', 'all'), POLICY_RENDERER_ID);
    expect(texts(all)).toEqual(
      expect.arrayContaining([
        'block-shell',
        'sys_execve',
        'Sigkill',
        'matchBinaries',
        '적용 대상',
      ]),
    );
    const hook = 'hook:shop#block-shell#kprobe#sys_execve';
    const before = changedFrom(after, hook, { actions: ['Post'] });
    const scene = await draw(reviewOf(before, after, 'infra-ci'), POLICY_RENDERER_ID);
    expect(texts(scene)).toContain('+ Sigkill');
    expect(scene.shapes.some((s) => s.type === 'text' && s.strike && s.text === 'Post')).toBe(true);
    expect(sceneItemIds(scene)).toContain(hook);
  });

  it('칩 카드는 목록 속성을 소제목 아래 칩으로, 바뀐 한 값 속성은 앞뒤로 적는다', async () => {
    const after = fixture('infra-ci/github-agentic-workflows');
    const all = await draw(projectionFromDocument(after, 'fx', 'all'), CHIPS_RENDERER_ID);
    expect(texts(all)).toEqual(expect.arrayContaining(['Triggers', 'Imports', 'issue-triage']));
    const before = changedFrom(after, 'workflow:issue-triage', { engine: 'copilot' });
    const scene = await draw(reviewOf(before, after, 'infra-ci'), CHIPS_RENDERER_ID);
    expect(texts(scene)).toContain('engine copilot → claude');
  });

  it('막대는 큰 값부터 세우고 바뀐 값의 차이를 적는다', async () => {
    const after = fixture('generic/code-statistics');
    const all = await draw(projectionFromDocument(after, 'fx', 'all'), BARS_RENDERER_ID);
    const names = texts(all).filter((x) =>
      ['TypeScript', 'Python', 'YAML', 'Markdown'].includes(x),
    );
    expect(names).toEqual(['TypeScript', 'Python', 'YAML', 'Markdown']);
    const before = changedFrom(after, 'language:TypeScript', { code: 7 });
    const scene = await draw(reviewOf(before, after, 'generic'), BARS_RENDERER_ID);
    expect(texts(scene)).toEqual(expect.arrayContaining(['+4', '합계 변화 +4']));
  });

  it('텍스트 diff는 바뀐 줄만 지운 줄과 든 줄로 나누고 같은 줄은 접는다', async () => {
    const after = fixture('generic/command-output');
    const long = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
    const doc = changedFrom(after, 'command:summary', { output: long.join('\n') });
    const old = long.map((l, i) => (i === 9 ? 'old row' : l));
    const before = changedFrom(doc, 'command:summary', { output: old.join('\n') });
    const scene = await draw(reviewOf(before, doc, 'generic'), TEXT_DIFF_RENDERER_ID);
    const all = texts(scene);
    expect(all).toEqual(
      expect.arrayContaining(['old row', 'line 10', '… 같은 줄 7개', '… 같은 줄 8개']),
    );
    expect(all).not.toContain('line 1');
    expect(all.indexOf('old row')).toBeLessThan(all.indexOf('line 10'));
  });

  it('원 채우기는 부모 원 안에 자식 원을 담고 바뀐 파일을 목록에 적는다', async () => {
    const after = fixture('generic/repository-map');
    const all = await draw(projectionFromDocument(after, 'fx', 'all'), PACKING_RENDERER_ID);
    const circle = (id: string) => all.shapes.find((s) => s.type === 'circle' && s.item === id);
    const src = circle('directory:src'),
      lib = circle('directory:src/lib'),
      file = circle('file:src/lib/math.ts');
    for (const [outer, inner] of [
      [src, lib],
      [lib, file],
    ]) {
      if (outer?.type !== 'circle' || inner?.type !== 'circle') throw new Error('원이 없어요');
      expect(Math.hypot(outer.cx - inner.cx, outer.cy - inner.cy) + inner.r).toBeLessThanOrEqual(
        outer.r,
      );
    }
    const before = changedFrom(after, 'file:src/lib/math.ts', { lines: 1 });
    const scene = await draw(reviewOf(before, after, 'generic'), PACKING_RENDERER_ID);
    expect(texts(scene)).toEqual(expect.arrayContaining(['바뀐 항목 1개', 'src/lib/math.ts']));
  });
});
