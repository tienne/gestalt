import { canonicalJson, compareCodeUnits } from './serialize.js';
import type {
  JsonValue,
  StructureDocument,
  StructureItem,
  StructureRelation,
} from './types.js';

/** 같은 ID인데 내용이 바뀐 항목 */
export interface StructureItemChange {
  id: string;
  kind: string;
  before: StructureItem;
  after: StructureItem;
  /** 바뀐 칸 이름. `name`이나 `attributes.<키>` 꼴이다 */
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
  relations: {
    added: StructureRelation[];
    removed: StructureRelation[];
    modified: StructureRelationChange[];
  };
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

/**
 * 두 시점의 문서를 ID로 맞대어 비교한다. ID가 같고 이름이나 속성이 다르면 수정,
 * 한쪽에만 있으면 삭제나 추가다. path는 위치 정보라 비교하지 않는다. 선언을 다른 파일로
 * 옮기기만 한 건 구조 변경이 아니어서다.
 *
 * 한쪽 문서가 없으면(추출기가 그 시점에서 안 돌았으면) 빈 문서로 본다.
 */
export function diffStructure(
  before: StructureDocument | undefined,
  after: StructureDocument | undefined,
): StructureDiff {
  const extractor = after?.extractor ?? before?.extractor;
  if (!extractor) throw new Error('비교할 문서가 둘 다 없습니다');
  if (before && after && before.extractor !== after.extractor) {
    throw new Error(`다른 추출기끼리 비교했습니다: ${before.extractor}, ${after.extractor}`);
  }
  const items = diffById<StructureItem, StructureItemChange>(
    before?.items ?? [],
    after?.items ?? [],
    (b, a) => [
      ...(b.name !== a.name ? ['name'] : []),
      ...(b.kind !== a.kind ? ['kind'] : []),
      ...changedAttributeFields(b.attributes, a.attributes),
    ],
    (b, a, changedFields) => ({ id: a.id, kind: a.kind, before: b, after: a, changedFields }),
  );
  const relations = diffById<StructureRelation, StructureRelationChange>(
    before?.relations ?? [],
    after?.relations ?? [],
    (b, a) => changedAttributeFields(b.attributes, a.attributes),
    (b, a, changedFields) => ({ id: a.id, kind: a.kind, before: b, after: a, changedFields }),
  );
  return {
    extractor,
    added: items.added,
    removed: items.removed,
    modified: items.modified,
    relations,
  };
}

/** 추출기 여럿의 문서를 추출기 ID로 짝지어 비교한다. 결과는 추출기 ID 순이다 */
export function diffStructureSets(
  before: StructureDocument[],
  after: StructureDocument[],
): StructureDiff[] {
  const b = new Map(before.map((d) => [d.extractor, d]));
  const a = new Map(after.map((d) => [d.extractor, d]));
  const ids = [...new Set([...b.keys(), ...a.keys()])].sort(compareCodeUnits);
  return ids.map((id) => diffStructure(b.get(id), a.get(id)));
}

/** 바뀐 게 하나도 없는지 */
export function isEmptyDiff(diff: StructureDiff): boolean {
  return (
    diff.added.length === 0 &&
    diff.removed.length === 0 &&
    diff.modified.length === 0 &&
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
    diff.relations.added.length +
    diff.relations.removed.length +
    diff.relations.modified.length
  );
}
