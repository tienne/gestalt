import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { memoryTrustStore, repoBookmarkStore } from '#code-graph/structure/index.js';
import { projectionRepoKey, projectionViewStore } from '#viewer/blick/projection-view.js';
import {
  handleBlickProjection,
  projectionSummaryLine,
  type ProjectionDeps,
} from '../../../src/mcp/tools/blick-projection.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function write(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

function commit(root: string, message: string, files: Record<string, string>): string {
  write(root, files);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', message]);
  return git(root, ['rev-parse', 'HEAD']);
}

const workflow = (jobs: string[]) =>
  `name: ci\non: push\njobs:\n${jobs.map((j) => `  ${j}:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ${j}\n`).join('')}`;

function setup() {
  const root = resolve('.gestalt-test', `blick-tools-${randomUUID()}`);
  mkdirSync(root, { recursive: true });
  roots.push(root);
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['config', 'user.email', 'test@example.com']);
  git(root, ['config', 'user.name', 'test']);
  const base = commit(root, 'init', { '.github/workflows/ci.yml': workflow(['build']) });
  const head = commit(root, 'ci: lint 추가', {
    '.github/workflows/ci.yml': workflow(['build', 'lint']),
  });
  const store = projectionViewStore(join(root, '.views'));
  const deps: ProjectionDeps = {
    store,
    rendererTrust: { store: memoryTrustStore() },
    viewerUrl: () => Promise.resolve('http://127.0.0.1:7914/'),
  };
  return { root, base, head, store, deps };
}

interface Opened {
  ok: boolean;
  code?: string;
  url: string;
  viewId: string;
  pngPath: string;
  items: number;
  changes: number;
  bookmark?: string;
  renderer?: string;
  scope?: string;
  groups?: number;
}

interface Current {
  ok: boolean;
  open: boolean;
  viewId?: string;
  groups?: { id: string; expanded: boolean }[];
  expanded?: string[];
  selected: { id: string; change?: string }[];
}

describe('ges_blick', () => {
  it('열린 그림이 없으면 current_view가 빈 선택을 돌려준다', async () => {
    const { root, deps } = setup();
    const view = (await handleBlickProjection(
      { action: 'current_view', repoRoot: root },
      root,
      deps,
    )) as Current;
    expect(view).toEqual({ ok: true, open: false, expanded: [], selected: [], selectedAt: null });
  });

  it('open_projection이 비교 그림을 PNG로 저장해 열고 화면 선택이 current_view로 돌아온다', async () => {
    const { root, base, head, store, deps } = setup();
    const opened = (await handleBlickProjection(
      { action: 'open_projection', repoRoot: root, extractor: 'github-actions', base, head },
      root,
      deps,
    )) as Opened;
    expect(opened.ok).toBe(true);
    expect(opened.url).toBe(`http://127.0.0.1:7914/projection?repo=${projectionRepoKey(root)}`);
    expect(existsSync(opened.pngPath)).toBe(true);
    expect(opened.changes).toBeGreaterThan(0);
    expect(opened).toMatchObject({ scope: 'review', renderer: 'structure-groups' });
    expect(opened.groups).toBeGreaterThan(0);

    const items = store.current(root).projection!.items;
    const added = items.filter((i) => i.change === 'added');
    expect(added.length).toBeGreaterThan(0);
    // 사용자가 화면에서 고른 것과 같은 자리
    store.select(projectionRepoKey(root), opened.viewId, [added[0]!.id]);

    const view = (await handleBlickProjection(
      { action: 'current_view', repoRoot: root },
      root,
      deps,
    )) as Current;
    expect(view.open).toBe(true);
    expect(view.viewId).toBe(opened.viewId);
    expect(view.selected.map((i) => i.id)).toEqual([added[0]!.id]);
    expect(view.selected[0]!.change).toBe('added');
    expect(view.groups?.map((g) => g.expanded)).toEqual(
      view.groups?.map((g) => view.expanded?.includes(g.id)),
    );
  });

  it('all을 주면 안 바뀐 항목까지 전부 그리고 structure-columns를 쓴다', async () => {
    const { root, base, head, deps } = setup();
    const opened = (await handleBlickProjection(
      {
        action: 'open_projection',
        repoRoot: root,
        extractor: 'github-actions',
        base,
        head,
        all: true,
      },
      root,
      deps,
    )) as Opened;
    expect(opened).toMatchObject({ ok: true, scope: 'all', renderer: 'structure-columns' });
    const review = (await handleBlickProjection(
      { action: 'open_projection', repoRoot: root, extractor: 'github-actions', base, head },
      root,
      deps,
    )) as Opened;
    expect(opened.items).toBeGreaterThan(review.items);
  });

  it('잡 사이 needs 관계가 생기면 관계 그래프로 그린다', async () => {
    const { root, head, deps } = setup();
    const needs = commit(root, 'ci: lint가 build를 기다림', {
      '.github/workflows/ci.yml': workflow(['build', 'lint']).replace(
        '  lint:\n',
        '  lint:\n    needs: build\n',
      ),
    });
    const opened = (await handleBlickProjection(
      {
        action: 'open_projection',
        repoRoot: root,
        extractor: 'github-actions',
        base: head,
        head: needs,
      },
      root,
      deps,
    )) as Opened;
    expect(opened).toMatchObject({ ok: true, renderer: 'structure-graph' });
  });

  it('북마크 이름으로 같은 비교 지점을 다시 연다', async () => {
    const { root, base, head, deps } = setup();
    repoBookmarkStore(root).save({ name: 'lint-added', base, head, extractor: 'github-actions' });
    const opened = (await handleBlickProjection(
      { action: 'open_projection', repoRoot: root, bookmark: 'lint-added' },
      root,
      deps,
    )) as Opened;
    expect(opened.ok).toBe(true);
    expect(opened.bookmark).toBe('lint-added');
    expect(opened.changes).toBeGreaterThan(0);

    const missing = (await handleBlickProjection(
      { action: 'open_projection', repoRoot: root, bookmark: 'nope' },
      root,
      deps,
    )) as Opened;
    expect(missing.code).toBe('BOOKMARK_NOT_FOUND');
  });

  it('기본 브랜치에 없는 사용자 렌더러는 신뢰를 기억하기 전까지 돌지 않는다', async () => {
    const { root, head, deps } = setup();
    write(root, {
      '.gestalt-structure/renderers/mine.js':
        'function render(input){return {width:10,height:10,shapes:[]};}',
    });
    const opened = (await handleBlickProjection(
      {
        action: 'open_projection',
        repoRoot: root,
        extractor: 'github-actions',
        head,
        renderer: 'mine',
      },
      root,
      deps,
    )) as Opened;
    expect(opened.ok).toBe(false);
    expect(opened.code).toBe('RENDERER_UNTRUSTED');
  });

  it('extractor도 bookmark도 없으면 알려준다', async () => {
    const { root, deps } = setup();
    const res = (await handleBlickProjection(
      { action: 'open_projection', repoRoot: root },
      root,
      deps,
    )) as Opened;
    expect(res.code).toBe('EXTRACTOR_REQUIRED');
  });
});

describe('projectionSummaryLine', () => {
  const base = { title: 't', extractor: 'x', relations: [], groups: [] };
  it('리뷰 범위는 바뀐 항목과 영향 받는 항목, 뺀 항목 수를 적는다', () => {
    const line = projectionSummaryLine(
      {
        ...base,
        scope: 'review',
        items: [
          { id: 'a', kind: 'k', name: 'a', change: 'added' },
          { id: 'b', kind: 'k', name: 'b', affected: true },
        ],
        groups: [
          {
            id: 'g',
            name: 'g',
            basis: 'kind',
            items: ['a', 'b'],
            counts: { added: 1, removed: 0, changed: 0, renamed: 0, affected: 1 },
            unchanged: 0,
            collapsed: false,
          },
        ],
        omitted: { items: 4, relations: 0, groups: 0 },
      },
      2,
    );
    expect(line).toBe(
      '바뀐 항목 1개와 영향 받는 항목 1개를 묶음 1개로 그렸어요. 안 바뀐 항목 4개는 뺐어요(전부 보려면 --all).',
    );
  });

  it('바뀐 항목이 없으면 개수 대신 그 사실을 적는다', () => {
    const line = projectionSummaryLine(
      { ...base, scope: 'review', items: [], omitted: { items: 3, relations: 0, groups: 1 } },
      0,
    );
    expect(line).toBe('바뀐 항목이 없어요. 안 바뀐 항목 3개는 뺐어요(전부 보려면 --all).');
  });
});
