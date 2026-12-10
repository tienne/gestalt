import { resolveColorTheme } from '#design-system/theme/color.js';
import { compareCodeUnits } from '../serialize.js';
import type { StructureDiff } from '../diff.js';
import type { StructureDocument } from '../types.js';
import { svgToPng } from './png-compare.js';
import { renderScene, type SandboxLimits } from './sandbox.js';
import { sceneItemIds, sceneToSvg, type Scene } from './scene.js';
import type { Renderer } from './renderers.js';

/**
 * 렌더러에 넘기는 입력. 문서 하나를 그리면 change가 없고 두 시점 비교를 그리면 head 문서에
 * 추가, 변경 표시를 달고 base에만 있던 항목과 관계를 removed로 더한다
 */
export type ProjectionChange = 'added' | 'removed' | 'changed';

export interface ProjectionItem {
  id: string;
  kind: string;
  name: string;
  path?: string;
  change?: ProjectionChange;
}

export interface ProjectionRelation {
  id: string;
  kind: string;
  from: string;
  to: string;
  change?: ProjectionChange;
}

export interface ProjectionModel {
  title: string;
  extractor: string;
  items: ProjectionItem[];
  relations: ProjectionRelation[];
}

export interface ProjectionTheme {
  background: string;
  surface: string;
  text: string;
  muted: string;
  border: string;
  line: string;
  added: string;
  addedBg: string;
  removed: string;
  removedBg: string;
  changed: string;
  changedBg: string;
}

/** 렌더러에 넘기는 색. 디자인 시스템 토큰에서 고른다 */
export function projectionTheme(): ProjectionTheme {
  const c = resolveColorTheme({ background: 'paper' }).colors;
  const pick = (name: string): string => {
    const value = c[name];
    if (!value) throw new Error(`색 토큰 ${name}이 없습니다`);
    return value;
  };
  return {
    background: pick('background'),
    surface: pick('surface'),
    text: pick('text'),
    muted: pick('text-muted'),
    border: pick('border'),
    line: pick('line-strong'),
    added: pick('diff-added-text'),
    addedBg: pick('diff-added-bg'),
    removed: pick('diff-removed-text'),
    removedBg: pick('diff-removed-bg'),
    changed: pick('diff-changed-text'),
    changedBg: pick('diff-changed-bg'),
  };
}

function byId<T extends { id: string }>(a: T, b: T): number {
  return compareCodeUnits(a.id, b.id);
}

export function projectionFromDocument(doc: StructureDocument, title?: string): ProjectionModel {
  return {
    title: title ?? doc.extractor,
    extractor: doc.extractor,
    items: doc.items
      .map((i) => ({ id: i.id, kind: i.kind, name: i.name, ...(i.path ? { path: i.path } : {}) }))
      .sort(byId),
    relations: doc.relations
      .map((r) => ({ id: r.id, kind: r.kind, from: r.from, to: r.to }))
      .sort(byId),
  };
}

/** head 문서에 diff를 얹는다. head 문서가 없으면(추출기가 head에서 안 맞음) 빈 문서로 본다 */
export function projectionFromDiff(
  diff: StructureDiff,
  head: StructureDocument | undefined,
  title?: string,
): ProjectionModel {
  const base = head
    ? projectionFromDocument(head, title)
    : { title: title ?? diff.extractor, extractor: diff.extractor, items: [], relations: [] };
  const added = new Set(diff.added.map((i) => i.id));
  const changed = new Set(diff.modified.map((m) => m.id));
  const items: ProjectionItem[] = base.items.map((i) => {
    if (added.has(i.id)) return { ...i, change: 'added' };
    if (changed.has(i.id)) return { ...i, change: 'changed' };
    return i;
  });
  for (const r of diff.removed) {
    items.push({
      id: r.id,
      kind: r.kind,
      name: r.name,
      ...(r.path ? { path: r.path } : {}),
      change: 'removed',
    });
  }
  const relAdded = new Set(diff.relations.added.map((r) => r.id));
  const relChanged = new Set(diff.relations.modified.map((m) => m.id));
  const relations: ProjectionRelation[] = base.relations.map((r) => {
    if (relAdded.has(r.id)) return { ...r, change: 'added' };
    if (relChanged.has(r.id)) return { ...r, change: 'changed' };
    return r;
  });
  for (const r of diff.relations.removed) {
    relations.push({ id: r.id, kind: r.kind, from: r.from, to: r.to, change: 'removed' });
  }
  return { ...base, items: items.sort(byId), relations: relations.sort(byId) };
}

export interface RenderedProjection {
  renderer: string;
  scene: Scene;
  svg: string;
  png: Buffer;
  /** 그림에서 누를 수 있는 항목 ID. 렌더러가 다 못 그린 항목은 빠진다 */
  drawnItems: string[];
}

/**
 * 모델을 렌더러로 그린다. 신뢰 판정은 여기서 하지 않는다. 부르는 쪽이 ensureRendererTrusted를 먼저 거친다
 */
export async function renderProjection(
  renderer: Renderer,
  model: ProjectionModel,
  opts: { limits?: SandboxLimits; theme?: ProjectionTheme } = {},
): Promise<RenderedProjection> {
  const input = { ...model, theme: opts.theme ?? projectionTheme() };
  const scene = await renderScene(renderer.id, renderer.code, input, opts.limits);
  const svg = sceneToSvg(scene);
  const png = await svgToPng(svg);
  return { renderer: renderer.id, scene, svg, png, drawnItems: sceneItemIds(scene) };
}
