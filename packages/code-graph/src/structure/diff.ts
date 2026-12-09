import {
  evaluateRisks,
  pairRenames,
  type ComparisonRules,
  type DiffRiskLevel,
  type RiskMatch,
} from './comparison-rules.js';
import { canonicalJson, compareCodeUnits } from './serialize.js';
import { relationId } from './stable-id.js';
import type { JsonValue, StructureDocument, StructureItem, StructureRelation } from './types.js';

/** 같은 ID인데 내용이 바뀐 항목 */
export interface StructureItemChange {
  id: string;
  kind: string;
  before: StructureItem;
  after: StructureItem;
  /** 바뀐 칸 이름. `name`이나 `attributes.<키>` 꼴이다 */
  changedFields: string[];
}

/** 이름 바뀜 규칙이 같은 항목으로 본 삭제와 추가 한 쌍 */
export interface StructureItemRename {
  /** 바뀐 뒤 ID */
  id: string;
  kind: string;
  before: StructureItem;
  after: StructureItem;
  /** 짝을 지은 규칙 이름 */
  rule: string;
  /** ID 말고 바뀐 칸. 수정과 같은 꼴이다 */
  changedFields: string[];
}

/** 같은 ID인데 속성이 바뀐 관계 */
export interface StructureRelationChange {
  id: string;
  kind: string;
  before: StructureRelation;
  after: StructureRelation;
  changedFields: string[];
}

/** 추출기 하나의 두 시점 비교 결과 */
export interface StructureDiff {
  extractor: string;
  added: StructureItem[];
  removed: StructureItem[];
  modified: StructureItemChange[];
  /** 비교 규칙이 이름만 바뀐 같은 항목으로 본 쌍. 규칙이 없으면 비어 있다 */
  renamed: StructureItemRename[];
  relations: {
    added: StructureRelation[];
    removed: StructureRelation[];
    modified: StructureRelationChange[];
  };
  /** 위험 규칙에 걸린 변경 중 가장 높은 등급. 규칙이 없거나 안 걸리면 none */
  riskLevel: DiffRiskLevel;
  /** 위험 규칙에 걸린 변경. 등급이 높은 순 */
  risks: RiskMatch[];
}

function changedAttributeFields(
  before: Record<string, JsonValue>,
  after: Record<string, JsonValue>,
): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys]
    .filter((k) => canonicalJson(before[k] ?? null) !== canonicalJson(after[k] ?? null))
    .sort(compareCodeUnits)
    .map((k) => `attributes.${k}`);
}

function indexById<T extends { id: string }>(list: T[]): Map<string, T> {
  return new Map(list.map((x) => [x.id, x]));
}

function sortedById<T extends { id: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => compareCodeUnits(a.id, b.id));
}

interface Diffed<T, C> {
  added: T[];
  removed: T[];
  modified: C[];
}

function diffById<T extends { id: string; kind: string }, C>(
  before: T[],
  after: T[],
  fieldsOf: (b: T, a: T) => string[],
  toChange: (b: T, a: T, fields: string[]) => C,
): Diffed<T, C> {
  const beforeById = indexById(before);
  const afterById = indexById(after);
  const added: T[] = [];
  const modified: C[] = [];
  for (const a of sortedById(after)) {
    const b = beforeById.get(a.id);
    if (!b) {
      added.push(a);
      continue;
    }
    const fields = fieldsOf(b, a);
    if (fields.length > 0) modified.push(toChange(b, a, fields));
  }
  const removed = sortedById(before).filter((b) => !afterById.has(b.id));
  return { added, removed, modified };
}

function itemFields(b: StructureItem, a: StructureItem): string[] {
  return [
    ...(b.name !== a.name ? ['name'] : []),
    ...(b.kind !== a.kind ? ['kind'] : []),
    ...changedAttributeFields(b.attributes, a.attributes),
  ];
}

/** 이름 바뀐 항목을 가리키던 관계를 새 ID로 옮겨 적는다. 안 그러면 관계도 삭제와 추가로 나온다 */
function remapRelations(
  relations: StructureRelation[],
  renamedIds: Map<string, string>,
): StructureRelation[] {
  if (renamedIds.size === 0) return relations;
  return relations.map((r) => {
    const from = renamedIds.get(r.from) ?? r.from;
    const to = renamedIds.get(r.to) ?? r.to;
    if (from === r.from && to === r.to) return r;
    return { ...r, from, to, id: relationId(r.kind, from, to) };
  });
}

/**
 * 두 시점의 문서를 ID로 맞대어 비교한다. ID가 같고 이름이나 속성이 다르면 수정,
 * 한쪽에만 있으면 삭제나 추가다. path는 위치 정보라 비교하지 않는다. 선언을 다른 파일로
 * 옮기기만 한 건 구조 변경이 아니어서다.
 *
 * 비교 규칙을 주면 삭제와 추가 중 이름 바뀜 규칙에 맞는 쌍을 renamed 하나로 묶고
 * 위험 규칙에 걸린 변경을 risks에 단다.
 *
 * 한쪽 문서가 없으면(추출기가 그 시점에서 안 돌았으면) 빈 문서로 본다.
 */
export function diffStructure(
  before: StructureDocument | undefined,
  after: StructureDocument | undefined,
  rules?: ComparisonRules,
): StructureDiff {
  const extractor = after?.extractor ?? before?.extractor;
  if (!extractor) throw new Error('비교할 문서가 둘 다 없습니다');
  if (before && after && before.extractor !== after.extractor) {
    throw new Error(`다른 추출기끼리 비교했습니다: ${before.extractor}, ${after.extractor}`);
  }
  const items = diffById<StructureItem, StructureItemChange>(
    before?.items ?? [],
    after?.items ?? [],
    itemFields,
    (b, a, changedFields) => ({ id: a.id, kind: a.kind, before: b, after: a, changedFields }),
  );
  const paired = pairRenames(extractor, items.removed, items.added, rules);
  const renamed: StructureItemRename[] = paired.pairs.map((p) => ({
    id: p.after.id,
    kind: p.after.kind,
    before: p.before,
    after: p.after,
    rule: p.rule,
    changedFields: itemFields(p.before, p.after),
  }));
  const renamedIds = new Map(paired.pairs.map((p) => [p.before.id, p.after.id]));
  const relations = diffById<StructureRelation, StructureRelationChange>(
    remapRelations(before?.relations ?? [], renamedIds),
    after?.relations ?? [],
    (b, a) => changedAttributeFields(b.attributes, a.attributes),
    (b, a, changedFields) => ({ id: a.id, kind: a.kind, before: b, after: a, changedFields }),
  );
  const diff: StructureDiff = {
    extractor,
    added: paired.added,
    removed: paired.removed,
    modified: items.modified,
    renamed,
    relations,
    riskLevel: 'none',
    risks: [],
  };
  return { ...diff, ...evaluateRisks(diff, rules) };
}

/** 추출기 여럿의 문서를 추출기 ID로 짝지어 비교한다. 결과는 추출기 ID 순이다 */
export function diffStructureSets(
  before: StructureDocument[],
  after: StructureDocument[],
  rules?: ComparisonRules,
): StructureDiff[] {
  const b = new Map(before.map((d) => [d.extractor, d]));
  const a = new Map(after.map((d) => [d.extractor, d]));
  const ids = [...new Set([...b.keys(), ...a.keys()])].sort(compareCodeUnits);
  return ids.map((id) => diffStructure(b.get(id), a.get(id), rules));
}

/** 바뀐 게 하나도 없는지 */
export function isEmptyDiff(diff: StructureDiff): boolean {
  return (
    diff.added.length === 0 &&
    diff.removed.length === 0 &&
    diff.modified.length === 0 &&
    diff.renamed.length === 0 &&
    diff.relations.added.length === 0 &&
    diff.relations.removed.length === 0 &&
    diff.relations.modified.length === 0
  );
}

/** 항목과 관계를 합친 바뀐 개수. 출력과 정렬에 쓴다 */
export function countChanges(diff: StructureDiff): number {
  return (
    diff.added.length +
    diff.removed.length +
    diff.modified.length +
    diff.renamed.length +
    diff.relations.added.length +
    diff.relations.removed.length +
    diff.relations.modified.length
  );
}
