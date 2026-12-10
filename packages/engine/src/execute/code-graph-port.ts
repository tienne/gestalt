import type { StructureChangeSummary } from '#core/core/structure-summary.js';

/** 두 시점의 구조를 비교해 달라는 요청. head를 비우면 작업 트리와 비교한다 */
export interface StructureSummaryRequest {
  base: string;
  head?: string;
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
}
