import {
  STRUCTURE_SCHEMA_VERSION,
  type ExtractedStructure,
  type JsonValue,
  type StructureDocument,
  type StructureItem,
  type StructureRelation,
} from './types.js';

/**
 * 코드 단위 순서로 비교한다. localeCompare는 실행 환경의 로캘에 따라 순서가 달라져
 * 같은 커밋에서 뽑은 결과가 머신마다 다른 바이트가 된다
 */
export function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** 객체 키를 재귀로 정렬하고 undefined 칸을 뺀다. 배열 순서는 건드리지 않는다 */
export function canonicalize(value: unknown): JsonValue {
  if (value === null) return null;
  if (Array.isArray(value)) return value.map((v) => canonicalize(v === undefined ? null : v));
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value;
    case 'number':
      if (!Number.isFinite(value)) throw new Error(`JSON에 못 담는 숫자입니다: ${value}`);
      return value;
    case 'object': {
      const out: Record<string, JsonValue> = {};
      for (const key of Object.keys(value as object).sort(compareCodeUnits)) {
        const v = (value as Record<string, unknown>)[key];
        if (v !== undefined) out[key] = canonicalize(v);
      }
      return out;
    }
    default:
      throw new Error(`JSON에 못 담는 값입니다: ${typeof value}`);
  }
}

/** 정렬한 JSON 문자열. 같은 값이면 바이트까지 같다 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function byId<T extends { id: string }>(a: T, b: T): number {
  return compareCodeUnits(a.id, b.id);
}

function assertUniqueIds(label: string, list: { id: string }[]): void {
  for (let i = 1; i < list.length; i++) {
    if (list[i]!.id === list[i - 1]!.id) {
      throw new Error(`${label} ID가 겹칩니다: ${list[i]!.id}`);
    }
  }
}

/**
 * 추출기 결과를 공통 형식 문서로 감싼다. 항목과 관계를 ID 순으로 정렬하고
 * ID가 겹치거나 관계 끝이 없는 항목을 가리키면 던진다. 추출기 버그를 문서에 싣지 않기 위해서다
 */
export function normalizeDocument(extractor: string, raw: ExtractedStructure): StructureDocument {
  const items: StructureItem[] = raw.items
    .map((item) => {
      const out: StructureItem = {
        id: item.id,
        kind: item.kind,
        name: item.name,
        attributes: canonicalize(item.attributes ?? {}) as Record<string, JsonValue>,
      };
      if (item.path !== undefined) out.path = item.path.replace(/\\/g, '/');
      return out;
    })
    .sort(byId);
  const relations: StructureRelation[] = raw.relations
    .map((rel) => ({
      id: rel.id,
      kind: rel.kind,
      from: rel.from,
      to: rel.to,
      attributes: canonicalize(rel.attributes ?? {}) as Record<string, JsonValue>,
    }))
    .sort(byId);
  assertUniqueIds('항목', items);
  assertUniqueIds('관계', relations);
  const ids = new Set(items.map((i) => i.id));
  for (const rel of relations) {
    for (const end of [rel.from, rel.to]) {
      if (!ids.has(end)) throw new Error(`관계 ${rel.id}의 끝 ${end}가 항목에 없습니다`);
    }
  }
  return { schemaVersion: STRUCTURE_SCHEMA_VERSION, extractor, items, relations };
}

/** 빈 문서. sources 파일이 없어 안 돈 추출기를 스냅샷과 비교할 때 쓴다 */
export function emptyDocument(extractor: string): StructureDocument {
  return { schemaVersion: STRUCTURE_SCHEMA_VERSION, extractor, items: [], relations: [] };
}

/**
 * 문서를 바이트 단위로 같은 출력이 나오게 직렬화한다. 키 순서와 항목 순서를 고정하고
 * 들여쓰기 두 칸에 끝 줄바꿈 하나를 붙인다. 스냅샷과 fixture 기대 JSON이 이 출력을 그대로 담는다
 */
export function serializeDocument(doc: StructureDocument): string {
  const sorted = {
    ...doc,
    items: [...doc.items].sort(byId),
    relations: [...doc.relations].sort(byId),
  };
  return `${JSON.stringify(canonicalize(sorted), null, 2)}\n`;
}

/** 직렬화한 문서를 읽는다. 형식 버전이 다르거나 칸이 빠지면 던진다 */
export function parseDocument(text: string): StructureDocument {
  const raw = JSON.parse(text) as Partial<StructureDocument>;
  if (raw.schemaVersion !== STRUCTURE_SCHEMA_VERSION) {
    throw new Error(
      `구조 문서 형식 버전이 다릅니다: ${String(raw.schemaVersion)} (지금 ${STRUCTURE_SCHEMA_VERSION})`,
    );
  }
  if (typeof raw.extractor !== 'string' || !Array.isArray(raw.items)) {
    throw new Error('구조 문서에 extractor나 items가 없습니다');
  }
  return normalizeDocument(raw.extractor, {
    items: raw.items,
    relations: Array.isArray(raw.relations) ? raw.relations : [],
  });
}
