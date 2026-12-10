import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SANDBOX_LIMITS,
  MAX_SCENE_SHAPES,
  PACKING_RENDERER_ID,
  projectionFromDocument,
  type ProjectionModel,
} from '#code-graph/structure/render/index.js';
import { docOf, draw as drawWith, item, rel, texts } from './render-scale-helpers.js';

const MAX_NODES = 3000;
// 큰 입력은 기본 5초보다 빡빡하게 돌려 규모 상한이 풀리면 여기서 걸리게 한다
const TIGHT = { ...DEFAULT_SANDBOX_LIMITS, timeoutMs: 2500 };

function draw(model: ProjectionModel, limits?: typeof TIGHT) {
  return drawWith(model, PACKING_RENDERER_ID, limits);
}

function circlesOf(scene: Awaited<ReturnType<typeof draw>>) {
  return scene.shapes.flatMap((s) => (s.type === 'circle' ? [s] : []));
}

function expectNoOverlap(circles: ReturnType<typeof circlesOf>) {
  for (let i = 0; i < circles.length; i++) {
    for (let j = i + 1; j < circles.length; j++) {
      const a = circles[i]!,
        b = circles[j]!;
      expect(Math.hypot(a.cx - b.cx, a.cy - b.cy)).toBeGreaterThanOrEqual(a.r + b.r - 1e-6);
    }
  }
}

function withParents(model: ProjectionModel, parents: Record<string, string>): ProjectionModel {
  return {
    ...model,
    items: model.items.map((i) =>
      Object.hasOwn(parents, i.id) ? { ...i, parent: parents[i.id] } : i,
    ),
  };
}

describe('원 채우기 규모', () => {
  it('형제가 80개를 넘으면 나머지를 외 N개 원으로 합친다', async () => {
    const files = Array.from({ length: 81 }, (_, i) =>
      item(`file:f${String(i).padStart(2, '0')}`, 'file', { lines: 10 }),
    );
    const scene = await draw(projectionFromDocument(docOf(files, []), 'fx', 'all'));
    expect(texts(scene)).toContain('외 1개');
    const circles = circlesOf(scene);
    expect(circles.filter((c) => c.item)).toHaveLength(80);
    expectNoOverlap(circles);
  });

  it('크기가 제각각인 형제 원도 서로 겹치지 않는다', async () => {
    const files = Array.from({ length: 200 }, (_, i) =>
      item(`file:f${String(i).padStart(3, '0')}`, 'file', { lines: ((i * 7919) % 500) + 1 }),
    );
    const scene = await draw(projectionFromDocument(docOf(files, []), 'fx', 'all'));
    const circles = circlesOf(scene);
    expect(circles).toHaveLength(81);
    expectNoOverlap(circles);
  });

  it('잎이 상한을 넘어도 장면 도형 상한 안에서 그린다', async () => {
    const dirs = Array.from({ length: 40 }, (_, d) => item(`directory:d${d}`, 'directory'));
    const files = Array.from({ length: MAX_NODES + 1 }, (_, i) =>
      item(`file:d${i % 40}/f${i}`, 'file', { lines: (i % 7) + 1 }),
    );
    const relations = files.map((f, i) => rel('contains', `directory:d${i % 40}`, f.id));
    const scene = await draw(
      projectionFromDocument(docOf([...dirs, ...files], relations), 'fx', 'all'),
      TIGHT,
    );
    expect(scene.shapes.length).toBeLessThanOrEqual(MAX_SCENE_SHAPES);
    expect(texts(scene).some((s) => /작은 항목 \d+개를 묶어 그렸어요/.test(s))).toBe(true);
  });

  it('파일 하나짜리 디렉토리가 많으면 합쳐도 줄지 않아 묶었다고 적지 않는다', async () => {
    const N = 6000;
    const dirs = Array.from({ length: N }, (_, d) => item(`directory:d${d}`, 'directory'));
    const files = Array.from({ length: N }, (_, i) =>
      item(`file:d${i}/f`, 'file', { lines: (i % 7) + 1 }),
    );
    const relations = files.map((f, i) => rel('contains', `directory:d${i}`, f.id));
    const scene = await draw(
      projectionFromDocument(docOf([...dirs, ...files], relations), 'fx', 'all'),
      TIGHT,
    );
    expect(scene.shapes.length).toBeLessThanOrEqual(MAX_SCENE_SHAPES);
    expect(texts(scene).some((s) => s.includes('작은 항목'))).toBe(false);
  });

  it('파일 하나짜리 하위 디렉토리가 넓고 얕게 쌓여도 장면 도형 상한 안에서 그린다', async () => {
    const TOP = 80;
    const tops = Array.from({ length: TOP }, (_, d) => item(`directory:d${d}`, 'directory'));
    const subs = Array.from({ length: TOP * TOP }, (_, i) =>
      item(`directory:d${Math.floor(i / TOP)}/s${i % TOP}`, 'directory'),
    );
    const files = subs.map((s, i) =>
      item(`file:${s.id.slice('directory:'.length)}/f`, 'file', { lines: (i % 7) + 1 }),
    );
    const relations = [
      ...subs.map((s, i) => rel('contains', `directory:d${Math.floor(i / TOP)}`, s.id)),
      ...files.map((f, i) => rel('contains', subs[i]!.id, f.id)),
    ];
    const scene = await draw(
      projectionFromDocument(docOf([...tops, ...subs, ...files], relations), 'fx', 'all'),
      TIGHT,
    );
    expect(scene.shapes.length).toBeLessThanOrEqual(MAX_SCENE_SHAPES);
    expect(circlesOf(scene).length).toBeGreaterThan(TOP);
  });

  it('부모 사슬이 아주 깊어도 상한 아래를 합쳐 그린다', async () => {
    const DEPTH = 1500;
    const dirs = Array.from({ length: DEPTH }, (_, d) => item(`directory:d${d}`, 'directory'));
    const model = projectionFromDocument(docOf(dirs, []), 'fx', 'all');
    const parents: Record<string, string> = {};
    for (let d = 1; d < DEPTH; d++) parents[`directory:d${d}`] = `directory:d${d - 1}`;
    const scene = await draw(withParents(model, parents), TIGHT);
    expect(
      texts(scene).some((s) => /^깊이가 120단을 넘는 항목 \d+개는 묶어 그렸어요$/.test(s)),
    ).toBe(true);
  });

  it('부모가 서로 이어진 항목도 맨 위에 그린다', async () => {
    const model = projectionFromDocument(
      docOf([item('directory:a', 'directory'), item('directory:b', 'directory')], []),
      'fx',
      'all',
    );
    const scene = await draw(
      withParents(model, { 'directory:a': 'directory:b', 'directory:b': 'directory:a' }),
    );
    const ids = scene.shapes.flatMap((s) => (s.type === 'circle' && s.item ? [s.item] : []));
    expect(ids).toEqual(expect.arrayContaining(['directory:a', 'directory:b']));
    expect(texts(scene)).toContain('부모가 서로 이어진 항목 2개는 맨 위에 두었어요');
  });

  it('세 항목 순환은 순환에 든 항목만 세고 순환으로 이어지는 항목은 부모 밑에 둔다', async () => {
    const ids = ['a', 'b', 'c', 'tail'].map((n) => item(`directory:${n}`, 'directory'));
    const model = projectionFromDocument(docOf(ids, []), 'fx', 'all');
    const scene = await draw(
      withParents(model, {
        'directory:a': 'directory:b',
        'directory:b': 'directory:c',
        'directory:c': 'directory:a',
        'directory:tail': 'directory:a',
      }),
    );
    expect(texts(scene)).toContain('부모가 서로 이어진 항목 3개는 맨 위에 두었어요');
  });

  it('자기 자신을 부모로 둔 항목도 순환으로 센다', async () => {
    const model = projectionFromDocument(
      docOf([item('directory:a', 'directory')], []),
      'fx',
      'all',
    );
    const scene = await draw(withParents(model, { 'directory:a': 'directory:a' }));
    expect(texts(scene)).toContain('부모가 서로 이어진 항목 1개는 맨 위에 두었어요');
  });

  it('id가 Object.prototype의 이름이어도 그린다', async () => {
    const model = projectionFromDocument(
      docOf([item('constructor', 'directory'), item('__proto__', 'file', { lines: 3 })], []),
      'fx',
      'all',
    );
    const scene = await draw(
      withParents(model, Object.fromEntries([['__proto__', 'constructor']])),
    );
    const ids = circlesOf(scene).flatMap((c) => (c.item ? [c.item] : []));
    expect(ids).toEqual(expect.arrayContaining(['constructor', '__proto__']));
  });
});
