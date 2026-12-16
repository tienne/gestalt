import type { StructureChangeSummary } from '#core/core/structure-summary.js';

/** 두 시점의 구조를 비교해 달라는 요청. head를 비우면 작업 트리와 비교한다 */
export interface StructureSummaryRequest {
  base: string;
  head?: string;
}

/** 한 시점에 있는 구조 항목. 구조 판정이 이름과 종류, 선언 종류와 시그니처를 쓴다 */
export interface StructureItemRef {
  extractor: string;
  kind: string;
  name: string;
  /** 추출기가 attributes.kind로 남긴 선언 종류(TS면 function, interface, type 같은 것). 없으면 안 싣는다 */
  declaration?: string;
  /** 추출기가 attributes.signature로 남긴 시그니처 텍스트. 없으면 안 싣는다 */
  signature?: string;
}

/** 한 시점의 항목을 달라는 요청. ref를 비우면 작업 트리다 */
export interface StructureItemsRequest {
  ref?: string;
  /** 이 묶음(public-api 같은) 추출기만 돈다 */
  families: string[];
}

/** 모듈 하나가 내보내는 이름. 패키지 진입점에서 닿는지는 안 따진다 */
export interface ModuleExportRef {
  name: string;
  /** 내보낸 파일. 레포 루트 기준, `/` 구분 */
  path: string;
}

/** 고른 파일의 모듈 export를 달라는 요청. ref를 비우면 작업 트리다 */
export interface ModuleExportsRequest {
  ref?: string;
  /** 레포 루트 기준 경로를 받아 읽을 파일만 true로 답한다 */
  includes: (path: string) => boolean;
}

/**
 * execute가 코드 그래프에 묻는 질의만 모은 자리.
 * execute는 code-graph 그룹을 import하지 않으므로 앱(MCP 서버)이 구현체를 끼운다. 없으면 코드 그래프 보강을 건너뛴다.
 */
export interface ExecuteCodeGraph {
  dbExists(repoRoot: string): boolean;
  blastRadius(repoRoot: string, opts: { changedFiles: string[] }): { impactedFiles: string[] };
  searchByKeywords(repoRoot: string, keywords: string[]): string[];
  searchByHybrid(repoRoot: string, query: string, topK?: number): Promise<string[]>;
  /**
   * 구조 추출기로 두 시점을 비교한 요약. 앱이 안 끼우거나 레포에 맞는 추출기가 없으면
   * undefined이고 부르는 쪽은 구조 판정과 요약 절을 건너뛴다
   */
  structureSummary?(
    repoRoot: string,
    req: StructureSummaryRequest,
  ): Promise<StructureChangeSummary | undefined>;
  /**
   * 한 시점에 있는 항목 전부. 비교 요약은 바뀐 항목만 실어서 계획한 이름이 그 시점에 이미 있는지는 못 본다.
   * 고른 묶음의 추출기가 이 레포에 하나도 안 맞으면 빈 배열이다
   */
  structureItemsAt?(repoRoot: string, req: StructureItemsRequest): Promise<StructureItemRef[]>;
  /**
   * 고른 파일이 이름을 적어 내보내는 것 전부. 공개 API 추출은 패키지 진입점에서 닿는 것만 내서 내부 모듈의 export는 못 본다.
   * 테스트 파일과 레포 밖을 가리키는 심링크는 구현체가 뺀다
   */
  moduleExportsAt?(repoRoot: string, req: ModuleExportsRequest): Promise<ModuleExportRef[]>;
}
