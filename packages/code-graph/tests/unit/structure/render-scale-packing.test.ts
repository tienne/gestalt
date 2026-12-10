import { describe, expect, it } from 'vitest';
import type { StructureDocument, StructureItem } from '#code-graph/structure/types.js';
import {
  MAX_SCENE_SHAPES,
  PACKING_RENDERER_ID,
  findRenderer,
  projectionFromDocument,
  projectionTheme,
  renderScene,
  type ProjectionModel,
} from '#code-graph/structure/render/index.js';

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

async function draw(model: ProjectionModel, id = PACKING_RENDERER_ID) {
  const renderer = findRenderer(process.cwd(), id);
  return renderScene(renderer.id, renderer.code, { ...model, theme: projectionTheme() });
}

function texts(scene: Awaited<ReturnType<typeof draw>>): string[] {
  return scene.shapes.flatMap((s) => (s.type === 'text' ? [s.text] : []));
}

const MAX_NODES = 3000;

describe('원 채우기 규모', () => {
  it('형제가 80개를 넘으면 나머지를 외 N개 원으로 합친다', async () => {
    const files = Array.from({ length: 81 }, (_, i) =>
      item(`file:f${String(i).padStart(2, '0')}`, 'file', { lines: 10 }),
    );
    const scene = await draw(projectionFromDocument(docOf(files, []), 'fx', 'all'));
    expect(texts(scene)).toContain('외 1개');
    const circles = scene.shapes.flatMap((s) => (s.type === 'circle' ? [s] : []));
    expect(circles.filter((c) => c.item)).toHaveLength(80);
    for (let i = 0; i < circles.length; i++) {
      for (let j = i + 1; j < circles.length; j++) {
        const a = circles[i]!,
          b = circles[j]!;
        expect(Math.hypot(a.cx - b.cx, a.cy - b.cy)).toBeGreaterThanOrEqual(a.r + b.r - 1e-6);
      }
    }
  });

  it('잎이 상한을 넘어도 장면 도형 상한 안에서 그린다', async () => {
    const dirs = Array.from({ length: 40 }, (_, d) => item(`directory:d${d}`, 'directory'));
    const files = Array.from({ length: MAX_NODES + 1 }, (_, i) =>
      item(`file:d${i % 40}/f${i}`, 'file', { lines: (i % 7) + 1 }),
    );
    const relations = files.map((f, i) => rel('contains', `directory:d${i % 40}`, f.id));
    const scene = await draw(
      projectionFromDocument(docOf([...dirs, ...files], relations), 'fx', 'all'),
    );
    expect(scene.shapes.length).toBeLessThanOrEqual(MAX_SCENE_SHAPES);
    expect(texts(scene).some((s) => /작은 항목 \d+개를 묶어 그렸어요/.test(s))).toBe(true);
  });

  it('부모가 서로 이어진 항목도 맨 위에 그린다', async () => {
    const model = projectionFromDocument(
      docOf([item('directory:a', 'directory'), item('directory:b', 'directory')], []),
      'fx',
      'all',
    );
    const looped: ProjectionModel = {
      ...model,
      items: model.items.map((i) => ({
        ...i,
        parent: i.id === 'directory:a' ? 'directory:b' : 'directory:a',
      })),
    };
    const scene = await draw(looped);
    const ids = scene.shapes.flatMap((s) => (s.type === 'circle' && s.item ? [s.item] : []));
    expect(ids).toEqual(expect.arrayContaining(['directory:a', 'directory:b']));
    expect(texts(scene)).toContain('부모가 서로 이어진 항목 2개는 맨 위에 두었어요');
  });
});
