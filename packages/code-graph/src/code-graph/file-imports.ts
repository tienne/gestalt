import type { CodeGraphEdge } from './types.js';
import { EdgeKind } from './types.js';

const FILE_PREFIX = 'file:';

/** 파일 사이 import 엣지 하나. 경로는 절대 경로다 */
export interface FileImportEdge {
  from: string;
  to: string;
  typeOnly: boolean;
}

/** localeCompare는 ICU 설정을 따라 순서가 바뀔 수 있어 코드 단위로 비교한다 */
export function comparePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * IMPORTS_FROM 엣지 중 파일 노드끼리 잇는 것만 경로로 풀어 돌려준다.
 * import type 엣지와 자기 자신을 import하는 엣지도 그대로 남긴다. 쓰는 쪽마다 다루는 법이 달라서다.
 */
export function fileImportEdges(edges: readonly CodeGraphEdge[]): FileImportEdge[] {
  const result: FileImportEdge[] = [];
  for (const edge of edges) {
    if (edge.kind !== EdgeKind.IMPORTS_FROM) continue;
    if (!edge.sourceId.startsWith(FILE_PREFIX) || !edge.targetId.startsWith(FILE_PREFIX)) continue;
    result.push({
      from: edge.sourceId.slice(FILE_PREFIX.length),
      to: edge.targetId.slice(FILE_PREFIX.length),
      typeOnly: edge.typeOnly === true,
    });
  }
  return result;
}
