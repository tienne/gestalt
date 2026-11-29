/**
 * execute가 코드 그래프에 묻는 질의만 모은 자리.
 * execute는 code-graph 그룹을 import하지 않으므로 앱(MCP 서버)이 구현체를 끼운다. 없으면 코드 그래프 보강을 건너뛴다.
 */
export interface ExecuteCodeGraph {
  dbExists(repoRoot: string): boolean;
  blastRadius(repoRoot: string, opts: { changedFiles: string[] }): { impactedFiles: string[] };
  searchByKeywords(repoRoot: string, keywords: string[]): string[];
  searchByHybrid(repoRoot: string, query: string, topK?: number): Promise<string[]>;
}
