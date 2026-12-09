import { comparePaths, fileImportEdges, type FileImportEdge } from './file-imports.js';
import type { CodeGraphEdge } from './types.js';

/** 서로 import로 이어진 파일 묶음 하나. 경로는 사전순이다 */
export interface ImportCycle {
  files: string[];
}

export interface ImportCycleReport {
  /** 값 import만으로 닫히는 고리. 런타임에 실제로 도는 순환이다 */
  cycles: ImportCycle[];
  /** import type 엣지까지 넣어 센 고리. cycles와 견주는 비교용이다 */
  cyclesIncludingTypeOnly: ImportCycle[];
}

export interface FindImportCyclesOptions {
  /** true면 import type 엣지도 고리로 센다. 기본은 false */
  includeTypeOnly?: boolean;
}

/**
 * 파일 사이 IMPORTS_FROM 엣지에서 서로 오가며 import하는 파일 묶음을 찾아 순환 import로 돌려준다.
 * 파일 둘 이상이 묶인 묶음 하나와 자기 자신을 import하는 파일 하나가 각각 고리 하나다.
 * 결과는 묶음 안 경로를 사전순으로, 묶음끼리는 첫 경로와 크기 순으로 세워 입력 순서와 무관하다.
 */
export function findImportCycles(
  edges: readonly CodeGraphEdge[],
  opts: FindImportCyclesOptions = {},
): ImportCycle[] {
  return findFileImportCycles(fileImportEdges(edges), opts);
}

/** findImportCycles와 같고 이미 거른 파일 import 엣지를 받는다. 같은 엣지로 여러 번 셀 때 거르기를 한 번만 한다 */
export function findFileImportCycles(
  fileEdges: readonly FileImportEdge[],
  opts: FindImportCyclesOptions = {},
): ImportCycle[] {
  const includeTypeOnly = opts.includeTypeOnly === true;
  const adjacency = new Map<string, Set<string>>();
  const selfLoops = new Set<string>();

  for (const { from, to, typeOnly } of fileEdges) {
    if (!includeTypeOnly && typeOnly) continue;
    if (from === to) {
      selfLoops.add(from);
      continue;
    }
    let targets = adjacency.get(from);
    if (!targets) {
      targets = new Set();
      adjacency.set(from, targets);
    }
    targets.add(to);
    if (!adjacency.has(to)) adjacency.set(to, new Set());
  }

  const cycles: ImportCycle[] = [];
  const inCycle = new Set<string>();
  for (const component of stronglyConnected(adjacency)) {
    if (component.length < 2) continue;
    cycles.push({ files: component.sort(comparePaths) });
    for (const file of component) inCycle.add(file);
  }
  for (const file of selfLoops) {
    // 자기 자신을 import하는 파일이 더 큰 고리에 이미 들어 있으면 따로 세지 않는다
    if (!inCycle.has(file)) cycles.push({ files: [file] });
  }

  return cycles.sort(
    (a, b) => comparePaths(a.files[0]!, b.files[0]!) || a.files.length - b.files.length,
  );
}

/** 값 import만 센 고리와 import type까지 센 고리를 함께 돌려준다 */
export function compareImportCycles(edges: readonly CodeGraphEdge[]): ImportCycleReport {
  return compareFileImportCycles(fileImportEdges(edges));
}

/** compareImportCycles와 같고 이미 거른 파일 import 엣지를 받는다 */
export function compareFileImportCycles(fileEdges: readonly FileImportEdge[]): ImportCycleReport {
  return {
    cycles: findFileImportCycles(fileEdges),
    cyclesIncludingTypeOnly: findFileImportCycles(fileEdges, { includeTypeOnly: true }),
  };
}

/**
 * Tarjan 알고리즘으로 서로 오가며 import하는 파일 묶음(strongly connected component)을 찾는다.
 * 큰 레포에서 import 사슬이 길어 재귀로 짜면 호출 스택이 넘칠 수 있어
 * 스택을 직접 들고 돈다. 시작 노드와 이웃은 경로순으로 돌아 같은 입력이면 같은 순서가 나온다.
 */
function stronglyConnected(adjacency: Map<string, Set<string>>): string[][] {
  const index = new Map<string, number>();
  const lowLink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  const sortedNeighbors = new Map<string, string[]>();
  let counter = 0;

  const neighborsOf = (node: string): string[] => {
    let list = sortedNeighbors.get(node);
    if (!list) {
      list = [...(adjacency.get(node) ?? [])].sort(comparePaths);
      sortedNeighbors.set(node, list);
    }
    return list;
  };

  for (const root of [...adjacency.keys()].sort(comparePaths)) {
    if (index.has(root)) continue;

    const work: { node: string; next: number }[] = [{ node: root, next: 0 }];
    index.set(root, counter);
    lowLink.set(root, counter);
    counter++;
    stack.push(root);
    onStack.add(root);

    while (work.length > 0) {
      const frame = work[work.length - 1]!;
      const neighbors = neighborsOf(frame.node);

      if (frame.next < neighbors.length) {
        const neighbor = neighbors[frame.next]!;
        frame.next++;
        if (!index.has(neighbor)) {
          index.set(neighbor, counter);
          lowLink.set(neighbor, counter);
          counter++;
          stack.push(neighbor);
          onStack.add(neighbor);
          work.push({ node: neighbor, next: 0 });
        } else if (onStack.has(neighbor)) {
          lowLink.set(frame.node, Math.min(lowLink.get(frame.node)!, index.get(neighbor)!));
        }
        continue;
      }

      work.pop();
      const parent = work[work.length - 1];
      if (parent) {
        lowLink.set(parent.node, Math.min(lowLink.get(parent.node)!, lowLink.get(frame.node)!));
      }
      if (lowLink.get(frame.node) === index.get(frame.node)) {
        const component: string[] = [];
        let member: string;
        do {
          member = stack.pop()!;
          onStack.delete(member);
          component.push(member);
        } while (member !== frame.node);
        components.push(component);
      }
    }
  }

  return components;
}
