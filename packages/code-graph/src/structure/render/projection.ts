import { resolveColorTheme } from '#design-system/theme/color.js';
import { compareCodeUnits } from '../serialize.js';
import type { StructureDiff } from '../diff.js';
import type { RiskLevel } from '../rules-file.js';
import type { JsonValue, StructureDocument, StructureItem } from '../types.js';
import { svgToPng } from './png-compare.js';
import { renderScene, type SandboxLimits } from './sandbox.js';
import { sceneItemIds, sceneToSvg, type Scene } from './scene.js';
import type { Renderer } from './renderers.js';
import { scopeProjection } from './review-scope.js';

/**
 * 렌더러에 넘기는 입력. 문서 하나를 그리면 change가 없고 두 시점 비교를 그리면 head 문서에
 * 추가, 변경, 이름 바뀜 표시를 달고 base에만 있던 항목과 관계를 removed로 더한다
 */
export type ProjectionChange = 'added' | 'removed' | 'changed' | 'renamed';

/** 바뀐 칸 하나의 전후 값. 추가면 after만, 삭제면 before만 있다 */
export interface ProjectionFieldChange {
  /** `name`이나 `attributes.<키>` */
  field: string;
  before?: JsonValue;
  after?: JsonValue;
}

/** 영향을 설명하는 관계. out이면 이 항목이 출발이고 in이면 도착이다. 관계가 바뀌었으면 change가 있다 */
export interface ProjectionLink {
  relation: string;
  item: string;
  direction: 'out' | 'in';
  change?: ProjectionChange;
}

/** 위험 규칙에 걸린 변경 하나. 렌더러가 등급과 이유를 그린다 */
export interface ProjectionRisk {
  rule: string;
  level: RiskLevel;
  reason?: string;
}

export interface ProjectionItem {
  id: string;
  kind: string;
  name: string;
  path?: string;
  change?: ProjectionChange;
  /** 이름 바뀜이면 바뀌기 전 이름 */
  previousName?: string;
  /** 바뀐 칸의 전후 값. 추가와 삭제는 속성 전부다 */
  fields?: ProjectionFieldChange[];
  /** 안 바뀌었지만 바뀐 항목에 기대거나 바뀐 관계에 걸린 항목 */
  affected?: boolean;
  /** 영향과 관계 변화를 설명하는 관계 */
  links?: ProjectionLink[];
  /** 묶음 ID. groups의 id다 */
  group?: string;
  /** 묶음 맨 위 항목에서 포함 관계로 몇 단계 아래인지. 맨 위 항목이 0이다 */
  depth?: number;
  /** 포함 관계의 부모 항목 ID */
  parent?: string;
  /** 걸린 위험 규칙. 등급이 높은 순이다 */
  risks?: ProjectionRisk[];
  /** 지금 속성. 삭제면 지우기 전 속성이다. 표나 막대처럼 안 바뀐 항목도 값을 그려야 하는 렌더러가 쓴다 */
  attributes?: Record<string, JsonValue>;
}

export interface ProjectionRelation {
  id: string;
  kind: string;
  from: string;
  to: string;
  change?: ProjectionChange;
  /** 걸린 위험 규칙. 등급이 높은 순이다 */
  risks?: ProjectionRisk[];
  /** 지금 속성. 삭제면 지우기 전 속성이다 */
  attributes?: Record<string, JsonValue>;
}

/**
 * 항목 묶음. 포함 관계의 맨 위 항목(도구, 진입점, 워크플로)이 있으면 basis가 item이고
 * 없으면 ID 범위(앱, 파일)나 종류로 묶는다
 */
export interface ProjectionGroup {
  id: string;
  name: string;
  basis: 'item' | 'scope' | 'kind';
  /** basis가 item이면 맨 위 항목의 종류 */
  kind?: string;
  /** basis가 item이면 맨 위 항목 ID */
  item?: string;
  /** 맨 위 항목 자체의 변경 */
  change?: ProjectionChange;
  affected?: boolean;
  /** 그릴 줄. 맨 위 항목은 빼고 포함 순서대로다 */
  items: string[];
  /** 그린 항목의 변경 수. 맨 위 항목도 센다 */
  counts: { added: number; removed: number; changed: number; renamed: number; affected: number };
  /** 그리지 않은 안 바뀐 항목 수 */
  unchanged: number;
  /** 접은 채로 그린다. 줄이 GROUP_EXPAND_LIMIT를 넘으면 접는다. Blick 화면에서 바꿀 수 있다 */
  collapsed: boolean;
}

export interface ProjectionModel {
  title: string;
  extractor: string;
  /** review면 바뀐 항목과 영향 받는 항목만, all이면 전부다 */
  scope: 'review' | 'all';
  items: ProjectionItem[];
  relations: ProjectionRelation[];
  groups: ProjectionGroup[];
  /** review 범위에서 그리지 않은 항목, 관계, 묶음 수 */
  omitted?: { items: number; relations: number; groups: number };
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

type BareModel = Omit<ProjectionModel, 'groups' | 'scope' | 'omitted'>;

function withAttributes<T extends object>(
  target: T,
  attributes: Record<string, JsonValue> | undefined,
): T & { attributes?: Record<string, JsonValue> } {
  return attributes && Object.keys(attributes).length > 0 ? { ...target, attributes } : target;
}

function bareFromDocument(doc: StructureDocument, title?: string): BareModel {
  return {
    title: title ?? doc.extractor,
    extractor: doc.extractor,
    items: doc.items
      .map((i) =>
        withAttributes(
          { id: i.id, kind: i.kind, name: i.name, ...(i.path ? { path: i.path } : {}) },
          i.attributes,
        ),
      )
      .sort(byId),
    relations: doc.relations
      .map((r) => withAttributes({ id: r.id, kind: r.kind, from: r.from, to: r.to }, r.attributes))
      .sort(byId),
  };
}

/**
 * 바뀐 항목이 없는 그림. 한 시점 그림은 all로 전부 그린다. 비교했는데 안 바뀐 경우를 review로 부르면
 * 그릴 항목 없이 묶음 수만 센 모델이 된다
 */
export function projectionFromDocument(
  doc: StructureDocument,
  title?: string,
  scope: ProjectionModel['scope'] = 'all',
): ProjectionModel {
  return scopeProjection(bareFromDocument(doc, title), scope);
}

function fieldValue(item: StructureItem, field: string): JsonValue | undefined {
  if (field === 'name') return item.name;
  if (field.startsWith('attributes.')) return item.attributes[field.slice('attributes.'.length)];
  return undefined;
}

function changedFields(
  before: StructureItem,
  after: StructureItem,
  fields: readonly string[],
): ProjectionFieldChange[] {
  return fields.map((field) => {
    const b = fieldValue(before, field);
    const a = fieldValue(after, field);
    return {
      field,
      ...(b !== undefined ? { before: b } : {}),
      ...(a !== undefined ? { after: a } : {}),
    };
  });
}

function attributeFields(item: StructureItem, side: 'before' | 'after'): ProjectionFieldChange[] {
  return Object.keys(item.attributes)
    .sort(compareCodeUnits)
    .map((k) => ({ field: `attributes.${k}`, [side]: item.attributes[k]! }));
}

function withFields<T extends ProjectionItem>(item: T, fields: ProjectionFieldChange[]): T {
  return fields.length > 0 ? { ...item, fields } : item;
}

/**
 * head 문서에 diff를 얹는다. head 문서가 없으면(추출기가 head에서 안 맞음) 빈 문서로 본다.
 * scope가 review면 바뀐 항목과 영향 받는 항목만 남긴다(scopeProjection)
 */
export function projectionFromDiff(
  diff: StructureDiff,
  head: StructureDocument | undefined,
  title?: string,
  scope: ProjectionModel['scope'] = 'all',
): ProjectionModel {
  const base = head
    ? bareFromDocument(head, title)
    : { title: title ?? diff.extractor, extractor: diff.extractor, items: [], relations: [] };
  const added = new Map(diff.added.map((i) => [i.id, i]));
  const changed = new Map(diff.modified.map((m) => [m.id, m]));
  const renamed = new Map(diff.renamed.map((m) => [m.id, m]));
  const risky = risksByTarget(diff);
  const itemChange = (i: ProjectionItem): ProjectionItem => {
    const add = added.get(i.id);
    if (add) return withFields({ ...i, change: 'added' as const }, attributeFields(add, 'after'));
    const mod = changed.get(i.id);
    if (mod) {
      return withFields(
        { ...i, change: 'changed' as const },
        changedFields(mod.before, mod.after, mod.changedFields),
      );
    }
    const ren = renamed.get(i.id);
    if (ren) {
      return withFields(
        { ...i, change: 'renamed' as const, previousName: ren.before.name },
        changedFields(ren.before, ren.after, ren.changedFields),
      );
    }
    return i;
  };
  const items: ProjectionItem[] = base.items.map((i) =>
    withRisks<ProjectionItem>(itemChange(i), risky.item.get(i.id)),
  );
  for (const r of diff.removed) {
    items.push(
      withRisks<ProjectionItem>(
        withFields(
          withAttributes(
            {
              id: r.id,
              kind: r.kind,
              name: r.name,
              ...(r.path ? { path: r.path } : {}),
              change: 'removed' as const,
            },
            r.attributes,
          ),
          attributeFields(r, 'before'),
        ),
        risky.item.get(r.id),
      ),
    );
  }
  const relAdded = new Set(diff.relations.added.map((r) => r.id));
  const relChanged = new Set(diff.relations.modified.map((m) => m.id));
  const relations: ProjectionRelation[] = base.relations.map((r) => {
    const own = risky.relation.get(r.id);
    if (relAdded.has(r.id)) return withRisks<ProjectionRelation>({ ...r, change: 'added' }, own);
    if (relChanged.has(r.id))
      return withRisks<ProjectionRelation>({ ...r, change: 'changed' }, own);
    return r;
  });
  for (const r of diff.relations.removed) {
    relations.push(
      withRisks<ProjectionRelation>(
        withAttributes(
          { id: r.id, kind: r.kind, from: r.from, to: r.to, change: 'removed' as const },
          r.attributes,
        ),
        risky.relation.get(r.id),
      ),
    );
  }
  return scopeProjection(
    { ...base, items: items.sort(byId), relations: relations.sort(byId) },
    scope,
  );
}

/** diff.risks는 등급이 높은 순이라 그 순서를 그대로 둔다 */
function risksByTarget(diff: StructureDiff): {
  item: Map<string, ProjectionRisk[]>;
  relation: Map<string, ProjectionRisk[]>;
} {
  const item = new Map<string, ProjectionRisk[]>();
  const relation = new Map<string, ProjectionRisk[]>();
  for (const r of diff.risks) {
    const map = r.target === 'item' ? item : relation;
    const list = map.get(r.id) ?? [];
    if (!list.some((x) => x.rule === r.rule)) {
      list.push({ rule: r.rule, level: r.level, ...(r.reason ? { reason: r.reason } : {}) });
    }
    map.set(r.id, list);
  }
  return { item, relation };
}

function withRisks<T extends { risks?: ProjectionRisk[] }>(
  target: T,
  risks: ProjectionRisk[] | undefined,
): T {
  return risks && risks.length > 0 ? { ...target, risks } : target;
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
