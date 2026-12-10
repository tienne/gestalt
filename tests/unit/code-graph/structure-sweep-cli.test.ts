import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  structureBookmarkListCommand,
  structureBookmarkRemoveCommand,
  structureBookmarkSaveCommand,
  structureOpenCommand,
  renderOpenRequest,
  structureRenderCommand,
  structureSweepCommand,
  type TrustTerminal,
} from '../../../src/cli/commands/structure.js';
import { handleCodeGraphPassthrough } from '../../../src/mcp/tools/code-graph-passthrough.js';
import { projectionViewStore } from '#viewer/blick/projection-view.js';
import {
  cleanupTempRepos,
  commitAll,
  initGitRepo,
  makeTempRepo,
  writeFiles,
} from '../../../packages/code-graph/tests/helpers/structure-repo.js';

afterEach(cleanupTempRepos);

const NO_TTY: TrustTerminal = { interactive: false, prompt: () => Promise.resolve(false) };

const workflow = (jobs: string[]) =>
  `on: push\njobs:\n${jobs.map((j) => `  ${j}:\n    runs-on: x\n`).join('')}`;

/** 커밋 셋. 두 번째가 잡 둘을 더해 구조를 가장 많이 바꾼다 */
function sweepRepo() {
  const root = makeTempRepo({ '.github/workflows/ci.yml': workflow(['a']) });
  initGitRepo(root);
  const base = commitAll(root, 'base');
  writeFiles(root, { 'README.md': '문서만\n' });
  const docs = commitAll(root, 'docs: 문서만');
  writeFiles(root, { '.github/workflows/ci.yml': workflow(['a', 'b', 'c']) });
  const big = commitAll(root, 'ci: 잡 둘 추가');
  writeFiles(root, { '.github/workflows/ci.yml': workflow(['a', 'b', 'c', 'd']) });
  const small = commitAll(root, 'ci: 잡 하나 추가');
  return { root, base, docs, big, small };
}

describe('gestalt structure sweep과 bookmark', () => {
  it('sweep은 구조를 많이 바꾼 커밋부터 세우고 --bookmark-top으로 북마크를 저장한다', async () => {
    const { root, base, big, small } = sweepRepo();
    const res = await structureSweepCommand(
      base,
      undefined,
      { repoRoot: root, json: true, bookmarkTop: '1' },
      NO_TTY,
    );
    expect(res.exitCode).toBe(0);
    const out = JSON.parse(res.output) as {
      commits: { sha: string; changes: number }[];
      bookmarks: { saved: { name: string; base: string; head: string; extractor: string }[] };
    };
    expect(out.commits[0]!.sha).toBe(big);
    expect(out.commits[1]!.sha).toBe(small);
    expect(out.bookmarks.saved).toEqual([
      expect.objectContaining({
        name: `sweep-${big.slice(0, 7)}`,
        head: big,
        extractor: 'github-actions',
      }),
    ]);

    const list = structureBookmarkListCommand({ repoRoot: root });
    expect(list.output).toContain(`sweep-${big.slice(0, 7)}  github-actions`);

    const text = await structureSweepCommand(
      base,
      undefined,
      { repoRoot: root, bookmarkTop: '1' },
      NO_TTY,
    );
    expect(text.output).toContain('1. ' + big.slice(0, 7));
    expect(text.output).toContain('이미 있어서 건너뛴 북마크');
  });

  it('--limit이 정수가 아니면 던진다', async () => {
    const { root, base } = sweepRepo();
    await expect(
      structureSweepCommand(base, undefined, { repoRoot: root, limit: 'abc' }, NO_TTY),
    ).rejects.toThrow(/--limit/);
  });

  it('bookmark save, list, remove', () => {
    const { root, base, big } = sweepRepo();
    expect(structureBookmarkSaveCommand('jobs', { repoRoot: root, base }).exitCode).toBe(1);
    const saved = structureBookmarkSaveCommand('jobs', {
      repoRoot: root,
      base,
      head: big,
      extractor: 'github-actions',
      note: '잡 추가',
    });
    expect(saved.exitCode).toBe(0);
    const dup = structureBookmarkSaveCommand('jobs', {
      repoRoot: root,
      base,
      extractor: 'github-actions',
    });
    expect(dup.exitCode).toBe(1);
    expect(dup.output).toContain('같은 이름');
    expect(
      JSON.parse(structureBookmarkListCommand({ repoRoot: root, json: true }).output),
    ).toHaveLength(1);
    expect(structureBookmarkRemoveCommand('jobs', { repoRoot: root }).exitCode).toBe(0);
    expect(structureBookmarkRemoveCommand('jobs', { repoRoot: root }).exitCode).toBe(1);
  });

  it('render는 PNG를 쓰고 bookmark를 열면 Blick 화면 상태에 그림이 들어간다', async () => {
    const { root, base, big } = sweepRepo();
    const out = join(root, 'out', 'jobs.png');
    const rendered = await structureRenderCommand(
      'github-actions',
      { repoRoot: root, base, head: big, out, json: true },
      NO_TTY,
    );
    expect(rendered.exitCode).toBe(0);
    expect(existsSync(out)).toBe(true);
    expect(JSON.parse(rendered.output)).toMatchObject({
      pngPath: out,
      changes: expect.any(Number),
    });

    structureBookmarkSaveCommand('jobs', {
      repoRoot: root,
      base,
      head: big,
      extractor: 'github-actions',
    });
    const store = projectionViewStore(join(root, '.views'));
    const opened = await structureOpenCommand(
      { repoRoot: root, bookmark: 'jobs' },
      { repoRoot: root },
      { store, viewerUrl: () => Promise.resolve('http://127.0.0.1:7914/') },
      NO_TTY,
    );
    expect(opened.exitCode).toBe(0);
    expect(opened.output).toContain('Blick: http://127.0.0.1:7914/projection?repo=');
    expect(store.current(root).projection?.bookmark).toBe('jobs');
  });

  it('render --open도 --out 경로에 PNG를 쓰고 화면 상태에 그 경로를 싣는다', async () => {
    const { root, base, big } = sweepRepo();
    const out = join(root, 'out', 'open.png');
    const store = projectionViewStore(join(root, '.views'));
    const opened = await structureOpenCommand(
      renderOpenRequest('github-actions', { repoRoot: root, base, head: big, out }),
      { repoRoot: root, json: true },
      { store, viewerUrl: () => Promise.resolve('http://127.0.0.1:7914/') },
      NO_TTY,
    );
    expect(opened.exitCode).toBe(0);
    expect(JSON.parse(opened.output)).toMatchObject({ pngPath: out });
    expect(existsSync(out)).toBe(true);
    expect(store.current(root).projection?.pngPath).toBe(out);
    expect(existsSync(join(root, '.gestalt', 'structure', 'renders'))).toBe(false);
  });

  it('render는 없는 렌더러를 알린다', async () => {
    const { root } = sweepRepo();
    const res = await structureRenderCommand(
      'github-actions',
      { repoRoot: root, renderer: 'nope' },
      NO_TTY,
    );
    expect(res.exitCode).toBe(1);
  });
});

describe('ges_code_graph structure_sweep과 structure_bookmark_*', () => {
  it('sweep 결과를 북마크로 저장하고 목록과 삭제가 된다', async () => {
    const { root, base, big } = sweepRepo();
    const swept = (await handleCodeGraphPassthrough({
      action: 'structure_sweep',
      repoRoot: root,
      base,
      bookmarkTop: 2,
    })) as { commits: { sha: string }[]; bookmarks: { saved: { name: string }[] } };
    expect(swept.commits[0]!.sha).toBe(big);
    expect(swept.bookmarks.saved).toHaveLength(2);

    const saved = (await handleCodeGraphPassthrough({
      action: 'structure_bookmark_save',
      repoRoot: root,
      name: 'manual',
      base,
      extractor: 'github-actions',
    })) as { saved: { name: string } };
    expect(saved.saved.name).toBe('manual');

    const listed = (await handleCodeGraphPassthrough({
      action: 'structure_bookmark_list',
      repoRoot: root,
    })) as { bookmarks: { name: string }[] };
    expect(listed.bookmarks.map((b) => b.name)).toContain('manual');

    const removed = (await handleCodeGraphPassthrough({
      action: 'structure_bookmark_remove',
      repoRoot: root,
      name: 'manual',
    })) as { removed: boolean };
    expect(removed.removed).toBe(true);

    const bad = (await handleCodeGraphPassthrough({
      action: 'structure_bookmark_save',
      repoRoot: root,
      name: 'x',
    })) as { error: string };
    expect(bad.error).toMatch(/base and extractor/);
  });
});
