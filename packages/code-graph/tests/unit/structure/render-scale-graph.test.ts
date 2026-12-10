import { describe, expect, it } from 'vitest';
import type { StructureDocument, StructureItem } from '#code-graph/structure/types.js';
import {
  DEFAULT_RENDERER_ID,
  GRAPH_RENDERER_ID,
  defaultRendererId,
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

async function draw(model: ProjectionModel, id = DEFAULT_RENDERER_ID) {
  const renderer = findRenderer(process.cwd(), id);
  return renderScene(renderer.id, renderer.code, { ...model, theme: projectionTheme() });
}

function texts(scene: Awaited<ReturnType<typeof draw>>): string[] {
  return scene.shapes.flatMap((s) => (s.type === 'text' ? [s.text] : []));
}

describe('관계 그래프 렌더러의 큰 입력', () => {
  it('묶음 150개가 사슬로 이어져도 접고 빼서 샌드박스 시간 안에 그린다', async () => {
    const APPS = 150;
    const PAGES = 4;
    const page = (app: number, p: number) => `page:apps/app${app}#/p${p}`;
    const items: StructureItem[] = [];
    const relations: ReturnType<typeof rel>[] = [];
    for (let a = 0; a < APPS; a++) {
      for (let p = 0; p < PAGES; p++) {
        items.push(item(page(a, p), 'page'));
        if (p > 0) relations.push(rel('uses', page(a, p - 1), page(a, p)));
      }
      if (a > 0) relations.push(rel('uses', page(a - 1, 0), page(a, 0)));
    }
    const model = projectionFromDocument(docOf(items, relations), 't', 'all');
    expect(model.groups.length).toBe(APPS);
    expect(defaultRendererId(model)).toBe(GRAPH_RENDERER_ID);

    const scene = await draw(model, GRAPH_RENDERER_ID);

    expect(texts(scene).some((s) => /^그림이 커서 묶음 \d+개를 접었어요$/.test(s))).toBe(true);
    expect(scene.height).toBeLessThanOrEqual(6000);
  });
});
