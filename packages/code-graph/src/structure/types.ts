/**
 * 구조 추출의 공통 형식. 추출기 종류와 상관없이 결과를 항목과 관계 두 가지로만 담는다.
 * 비교기와 스냅샷, 뒤에 붙는 리뷰 요약은 이 형식만 읽고 추출기를 모른다.
 */

/** 형식이 바뀌면 올린다. 다른 버전끼리는 비교하지 않는다 */
export const STRUCTURE_SCHEMA_VERSION = 1;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

/** 구조의 한 단위. 패키지, 공개 심볼, CI 잡, MCP 도구처럼 이름으로 가리킬 수 있는 것 */
export interface StructureItem {
  /** stableId로 만든다. 같은 대상이면 시점이 달라도 같다 */
  id: string;
  /** 추출기가 정하는 종류 이름. 예: workspace-package, ts-export, gha-job */
  kind: string;
  /** 사람이 읽는 이름 */
  name: string;
  /** 대상이 있는 파일(레포 루트 기준, `/` 구분). 위치 정보라 비교하지 않는다 */
  path?: string;
  /** 비교 대상 내용. 이 값이 바뀌면 같은 ID의 수정으로 나온다 */
  attributes: Record<string, JsonValue>;
}

/** 두 항목 사이의 방향 있는 관계. 의존, needs 순서, 참조 같은 것 */
export interface StructureRelation {
  /** relationId로 만든다. 종류와 양 끝이 같으면 같다 */
  id: string;
  kind: string;
  /** 출발 항목 ID */
  from: string;
  /** 도착 항목 ID */
  to: string;
  attributes: Record<string, JsonValue>;
}

/** 추출기 하나가 한 시점에서 낸 결과 */
export interface StructureDocument {
  schemaVersion: typeof STRUCTURE_SCHEMA_VERSION;
  /** 낸 추출기 ID */
  extractor: string;
  items: StructureItem[];
  relations: StructureRelation[];
}

/** 추출기가 돌려주는 날것. 실행기가 정렬하고 검사해 StructureDocument로 감싼다 */
export interface ExtractedStructure {
  items: StructureItem[];
  relations: StructureRelation[];
}
