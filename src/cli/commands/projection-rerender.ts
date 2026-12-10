import {
  UntrustedRendererError,
  ensureRendererTrusted,
  findRenderer,
  projectionTheme,
  renderScene,
  sceneToSvg,
  type ProjectionModel,
} from '#code-graph/structure/index.js';
import type { BlickProjection } from '#viewer/blick/projection-view.js';

function isModel(value: unknown): value is ProjectionModel {
  if (!value || typeof value !== 'object') return false;
  const m = value as Partial<ProjectionModel>;
  return Array.isArray(m.items) && Array.isArray(m.relations) && Array.isArray(m.groups);
}

/**
 * Blick 화면에서 묶음을 펼치거나 접었을 때 그림을 다시 그린다. PNG는 굽지 않는다.
 * 사용자 렌더러는 신뢰를 기억해 둔 것만 돌고 아니면 null이라 화면은 옆 목록만 바꾼다
 */
export async function rerenderProjection(
  projection: BlickProjection,
  expanded: readonly string[],
): Promise<string | null> {
  if (!isModel(projection.model)) return null;
  const renderer = findRenderer(projection.repoRoot, projection.renderer);
  try {
    await ensureRendererTrusted(projection.repoRoot, renderer, {});
  } catch (e) {
    if (e instanceof UntrustedRendererError) return null;
    throw e;
  }
  const open = new Set(expanded);
  const model: ProjectionModel = {
    ...projection.model,
    groups: projection.model.groups.map((g) => ({ ...g, collapsed: !open.has(g.id) })),
  };
  const scene = await renderScene(renderer.id, renderer.code, {
    ...model,
    theme: projectionTheme(),
  });
  return sceneToSvg(scene);
}
