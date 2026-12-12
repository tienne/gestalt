import { isoFromNodeGraph, type IsoSceneData } from '#design-system/visual/iso-scene/index.js';
import type { OnboardingVisual } from './schema.js';

export type IsoSceneVisualData = Extract<OnboardingVisual, { catalogId: 'iso-scene' }>['data'];

/**
 * 온보딩 입체 장면 데이터를 장면으로 바꾼다. 변환기는 도형을 사람이면 인물, 아니면 상자로 고정하므로
 * 노드에 적힌 도형과 아이콘만 그 위에 덮어쓴다. 그리기와 lint가 같은 장면을 보도록 한 곳에 둔다
 */
export function onboardingIsoScene(d: IsoSceneVisualData): IsoSceneData {
  const scene = isoFromNodeGraph(d, d.flavor ?? 'dts');
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  return {
    ...scene,
    ...(d.caption ? { caption: d.caption } : {}),
    nodes: scene.nodes.map((n) => {
      const src = byId.get(n.id);
      return {
        ...n,
        ...(src?.shape ? { shape: src.shape } : {}),
        ...(src?.glyph ? { glyph: src.glyph } : {}),
      };
    }),
  };
}
