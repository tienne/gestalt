import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import type { StructureDocument } from '#code-graph/structure/types.js';
import { diffStructure } from '#code-graph/structure/diff.js';
import { memoryTrustStore } from '#code-graph/structure/trust.js';
import {
  comparePng,
  DEFAULT_RENDERER_ID,
  ensureRendererTrusted,
  findRenderer,
  listRenderers,
  projectionFromDiff,
  projectionFromDocument,
  RendererError,
  renderProjection,
  renderScene,
  rendererTrustState,
  runInSandbox,
  SceneError,
  parseScene,
  sceneToSvg,
  UntrustedRendererError,
  USER_RENDERER_DIR,
} from '#code-graph/structure/render/index.js';
import {
  cleanupTempRepos,
  commitAll,
  initGitRepo,
  makeTempRepo,
  writeFiles,
} from '../../helpers/structure-repo.js';

afterEach(cleanupTempRepos);

const TIGHT_LIMITS = {
  timeoutMs: 200,
  memoryBytes: 16 * 1024 * 1024,
  stackBytes: 512 * 1024,
  maxOutputChars: 1024,
};
/** 시간 상한 200ms가 실제로 걸렸는지 본다. 느린 러너를 생각해 넉넉히 둔다 */
const LOOP_DEADLINE_MS = 5_000;

function doc(items: [string, string][], relations: [string, string][] = []): StructureDocument {
  return {
    schemaVersion: 1,
    extractor: 'sample',
    items: items.map(([id, kind]) => ({ id, kind, name: id, attributes: {} })),
    relations: relations.map(([from, to]) => ({
      id: `${from}->${to}`,
      kind: 'depends',
      from,
      to,
      attributes: {},
    })),
  };
}

const SIMPLE_RENDERER = `
function render(input) {
  return { width: 100, height: 40, shapes: input.items.map(function (item, i) {
    return { type: 'rect', x: i * 10, y: 0, width: 8, height: 8, fill: '#000000', item: item.id };
  }) };
}`;

describe('샌드박스', () => {
  it('렌더러 안에서 require, process, fetch 같은 호스트 기능이 없다', async () => {
    const code = `
function render() {
  return {
    require: typeof require,
    process: typeof process,
    fetch: typeof fetch,
    setTimeout: typeof setTimeout,
    importMeta: typeof globalThis.Deno,
  };
}`;
    const out = await runInSandbox('probe', code, {});
    expect(out).toEqual({
      require: 'undefined',
      process: 'undefined',
      fetch: 'undefined',
      setTimeout: 'undefined',
      importMeta: 'undefined',
    });
  });

  it('파일을 읽으려 하면 렌더러 오류로 끝난다', async () => {
    const code = `function render() { return require('fs').readFileSync('/etc/hosts', 'utf8'); }`;
    await expect(runInSandbox('fs-probe', code, {})).rejects.toBeInstanceOf(RendererError);
  });

  it('끝나지 않는 렌더러는 시간 상한에서 끊긴다', async () => {
    const code = `function render() { for (;;) {} }`;
    const started = Date.now();
    await expect(runInSandbox('loop', code, {}, TIGHT_LIMITS)).rejects.toThrow(RendererError);
    expect(Date.now() - started).toBeLessThan(LOOP_DEADLINE_MS);
  });

  it('render 함수가 없으면 렌더러 오류다', async () => {
    await expect(runInSandbox('none', 'var x = 1;', {})).rejects.toBeInstanceOf(RendererError);
  });

  it('그림 형식을 어기면 렌더러 오류로 바꿔 던진다', async () => {
    const code = `function render() { return { width: 10, height: 10, shapes: [{ type: 'image', href: 'file:///etc/passwd' }] }; }`;
    await expect(renderScene('bad', code, {})).rejects.toBeInstanceOf(RendererError);
  });
});

describe('그림 형식', () => {
  it('색에 url()이나 스크립트를 넣을 수 없다', () => {
    expect(() =>
      parseScene({
        width: 10,
        height: 10,
        shapes: [{ type: 'rect', x: 0, y: 0, width: 1, height: 1, fill: 'url(#x)' }],
      }),
    ).toThrow(SceneError);
  });

  it('글자는 이스케이프하고 항목 ID를 data-item으로 단다', () => {
    const svg = sceneToSvg(
      parseScene({
        width: 50,
        height: 20,
        shapes: [{ type: 'text', x: 0, y: 10, text: '<script>a</script>', item: 'a"b' }],
      }),
    );
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
    expect(svg).toContain('data-item="a&quot;b"');
  });

  it('글자의 고정폭 글꼴과 취소선을 SVG 속성으로 옮기고 다른 값은 막는다', () => {
    const svg = sceneToSvg(
      parseScene({
        width: 50,
        height: 20,
        shapes: [
          { type: 'text', x: 0, y: 10, text: 'old', font: 'mono', strike: true },
          { type: 'text', x: 0, y: 20, text: 'plain', font: 'sans', strike: false },
        ],
      }),
    );
    expect(svg.match(/font-family="monospace"/g)).toHaveLength(1);
    expect(svg.match(/text-decoration="line-through"/g)).toHaveLength(1);
    const bad = (extra: Record<string, unknown>) => () =>
      parseScene({
        width: 10,
        height: 10,
        shapes: [{ type: 'text', x: 0, y: 5, text: 'a', ...extra }],
      });
    expect(bad({ font: 'serif' })).toThrow(SceneError);
    expect(bad({ strike: 'yes' })).toThrow(SceneError);
  });
});

describe('내장 렌더러와 PNG 비교', () => {
  it('내장 렌더러가 하나 이상 있고 기본값을 찾는다', () => {
    const repo = makeTempRepo();
    expect(listRenderers(repo).some((r) => r.origin === 'builtin')).toBe(true);
    expect(findRenderer(repo).id).toBe(DEFAULT_RENDERER_ID);
  });

  it('같은 입력이면 PNG가 같고 구조가 바뀌면 다르다', async () => {
    const repo = makeTempRepo();
    const renderer = findRenderer(repo);
    const before = doc(
      [
        ['a', 'pkg'],
        ['b', 'pkg'],
      ],
      [['a', 'b']],
    );
    const after = doc(
      [
        ['a', 'pkg'],
        ['b', 'pkg'],
        ['c', 'pkg'],
      ],
      [
        ['a', 'b'],
        ['c', 'a'],
      ],
    );

    const first = await renderProjection(renderer, projectionFromDocument(before));
    const again = await renderProjection(renderer, projectionFromDocument(before));
    expect(first.svg).toBe(again.svg);
    expect((await comparePng(first.png, again.png)).same).toBe(true);

    const changed = await renderProjection(
      renderer,
      projectionFromDiff(diffStructure(before, after), after),
    );
    const cmp = await comparePng(first.png, changed.png);
    expect(cmp.same).toBe(false);
    expect(cmp.ratio).toBeGreaterThan(0);
    expect([...changed.drawnItems].sort()).toEqual(['a', 'b', 'c']);
  });

  it('diff 투영은 base에만 있던 항목을 removed로 넣는다', () => {
    const before = doc([
      ['a', 'pkg'],
      ['gone', 'pkg'],
    ]);
    const after = doc([
      ['a', 'pkg'],
      ['new', 'pkg'],
    ]);
    const model = projectionFromDiff(diffStructure(before, after), after);
    expect(model.items.map((i) => [i.id, i.change])).toEqual([
      ['a', undefined],
      ['gone', 'removed'],
      ['new', 'added'],
    ]);
  });
});

describe('사용자 렌더러 신뢰', () => {
  const path = `${USER_RENDERER_DIR}/mine.js`;

  function repoWithRenderer(): string {
    const repo = makeTempRepo({ [path]: SIMPLE_RENDERER });
    initGitRepo(repo);
    return repo;
  }

  it('기본 브랜치와 내용이 같으면 신뢰 기록 없이 돈다', async () => {
    const repo = repoWithRenderer();
    const renderer = findRenderer(repo, 'mine');
    expect(renderer.origin).toBe('user');
    expect(rendererTrustState(repo, renderer, memoryTrustStore())).toBe('default-branch');
    const out = await renderProjection(renderer, projectionFromDocument(doc([['x', 'k']])));
    expect(out.drawnItems).toEqual(['x']);
  });

  it('기본 브랜치와 다르면 신뢰 기록이 없을 때 막힌다', async () => {
    const repo = repoWithRenderer();
    execFileSync('git', ['checkout', '-q', '-b', 'feature'], { cwd: repo });
    writeFiles(repo, { [path]: SIMPLE_RENDERER.replace('#000000', '#111111') });
    commitAll(repo, 'change renderer');
    const store = memoryTrustStore();
    const renderer = findRenderer(repo, 'mine');

    expect(rendererTrustState(repo, renderer, store)).toBe('untrusted');
    await expect(ensureRendererTrusted(repo, renderer, { store })).rejects.toBeInstanceOf(
      UntrustedRendererError,
    );

    // 이번만 믿으면 돌지만 기억하지 않는다
    expect(await ensureRendererTrusted(repo, renderer, { store, trustAll: true })).toBe('trusted');
    expect(rendererTrustState(repo, renderer, store)).toBe('untrusted');

    // 물어서 승인하면 기억한다. 코드가 다시 바뀌면 다시 막힌다
    expect(await ensureRendererTrusted(repo, renderer, { store, prompt: async () => true })).toBe(
      'trusted',
    );
    expect(rendererTrustState(repo, renderer, store)).toBe('trusted');
    writeFiles(repo, { [path]: SIMPLE_RENDERER.replace('#000000', '#222222') });
    expect(rendererTrustState(repo, findRenderer(repo, 'mine'), store)).toBe('untrusted');
  });

  it('기본 브랜치가 없는 레포에서도 신뢰가 있어야 돈다', async () => {
    const repo = makeTempRepo({ [path]: SIMPLE_RENDERER });
    const store = memoryTrustStore();
    await expect(
      ensureRendererTrusted(repo, findRenderer(repo, 'mine'), { store, prompt: async () => false }),
    ).rejects.toBeInstanceOf(UntrustedRendererError);
  });

  it('내장 렌더러와 이름이 겹치면 던진다', () => {
    const repo = makeTempRepo({
      [`${USER_RENDERER_DIR}/${DEFAULT_RENDERER_ID}.js`]: SIMPLE_RENDERER,
    });
    expect(() => listRenderers(repo)).toThrow(/겹칩니다/);
  });
});
