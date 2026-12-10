import type { StructureDocument, StructureItem } from '#code-graph/structure/types.js';
import {
  DEFAULT_RENDERER_ID,
  findRenderer,
  projectionTheme,
  renderScene,
  type ProjectionModel,
  type SandboxLimits,
} from '#code-graph/structure/render/index.js';

export function item(
  id: string,
  kind: string,
  attributes: StructureItem['attributes'] = {},
): StructureItem {
  return { id, kind, name: id.split('#').pop()!, attributes };
}

export function rel(kind: string, from: string, to: string) {
  return { id: `${kind}:${from}->${to}`, kind, from, to, attributes: {} };
}

export function docOf(
  items: StructureItem[],
  relations: ReturnType<typeof rel>[],
  extractor = 'sample',
): StructureDocument {
  return { schemaVersion: 1, extractor, items, relations };
}

export async function draw(
  model: ProjectionModel,
  id = DEFAULT_RENDERER_ID,
  limits?: SandboxLimits,
) {
  const renderer = findRenderer(process.cwd(), id);
  return renderScene(renderer.id, renderer.code, { ...model, theme: projectionTheme() }, limits);
}

export function texts(scene: Awaited<ReturnType<typeof draw>>): string[] {
  return scene.shapes.flatMap((s) => (s.type === 'text' ? [s.text] : []));
}
