import { comparePaths } from './file-imports.js';
import { MAX_MATCHED_ROWS, type CodeGraphStore } from './storage.js';
import type {
  BlastRadiusResult,
  BlastRadiusNode,
  CoChangeLookup,
  RankedImpactFile,
} from './types.js';
import { NodeKind } from './types.js';
import type { RenameRecord } from './rename-detect.js';

/**
 * Computes blast-radius for a set of changed files using reverse BFS.
 * Reverse BFS: finds all nodes that depend on (import/call) the changed files.
 * Test files are prioritized in the result.
 */
export function computeBlastRadius(
  store: CodeGraphStore,
  changedFiles: string[],
  maxDepth: number = 2,
  coChange?: CoChangeLookup,
  renames: RenameRecord[] = [],
): BlastRadiusResult {
  if (changedFiles.length === 0) {
    return {
      changedFiles: [],
      renames: [],
      impactedFiles: [],
      impactedNodes: [],
      riskScore: 0,
      maxDepthUsed: maxDepth,
      depthExhausted: false,
      unexploredNodes: 0,
      rankedFiles: [],
      coChangeAvailable: coChange?.available ?? false,
      coChangeReason: coChange?.reason,
      coChangeTruncated: coChange?.truncated ?? false,
      coChangeMatchedCapped: coChange?.matchedCapped ?? false,
      coChangeTotalMatched: coChange?.totalMatched ?? 0,
      summary: 'No changed files provided.',
    };
  }

  // 1. Collect seed nodes from changed files
  // 이름 바뀐 파일은 옛 경로도 씨앗에 넣는다. 그래프가 아직 옛 경로로 색인돼 있거나
  // import를 안 고친 파일이 남아 있으면 그 파일들은 옛 경로 노드를 가리킨다.
  const seedNodeIds = new Set<string>();
  const seedFiles = [...changedFiles, ...renames.map((r) => r.oldPath)];
  for (const filePath of seedFiles) {
    const nodes = store.getNodesByFile(filePath);
    for (const node of nodes) {
      seedNodeIds.add(node.id);
    }
    // Always include the file node itself
    seedNodeIds.add(`file:${filePath}`);
  }

  // 2. BFS: find all nodes that depend on seeds (reverse direction)
  // An edge (source → target) means source depends on target.
  // So we look for edges where target is in our current frontier.
  const visited = new Set<string>(seedNodeIds);
  const impactedNodeIds = new Set<string>();
  let frontier = Array.from(seedNodeIds);

  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    const nextFrontier: string[] = [];

    for (const targetId of frontier) {
      // Find all edges where this node is the target (i.e., who imports/calls this)
      const incomingEdges = store.getEdgesByTarget(targetId);
      for (const edge of incomingEdges) {
        if (!visited.has(edge.sourceId)) {
          visited.add(edge.sourceId);
          impactedNodeIds.add(edge.sourceId);
          nextFrontier.push(edge.sourceId);
        }
      }
    }

    frontier = nextFrontier;
  }

  // 루프는 두 이유로 끝난다 — 더 갈 데가 없거나(frontier 비었음),
  // maxDepth에 걸렸거나. 후자면 아직 안 가본 노드가 frontier에 남아 있고
  // impactedFiles와 riskScore는 실제값의 하한이 된다. 그 사실을 결과에 담는다.
  const depthExhausted = frontier.length > 0;
  const unexploredNodes = frontier.length;

  // 3. Resolve impacted node details and extract file paths
  const impactedFileSet = new Set<string>(changedFiles);
  const impactedNodes: BlastRadiusNode[] = [];

  for (const nodeId of impactedNodeIds) {
    const node = store.getNodeById(nodeId);
    if (!node) continue;

    impactedFileSet.add(node.filePath);

    // Compute hop distance (approximate: BFS level)
    const hopDistance = computeHopDistance(nodeId, seedNodeIds, store, maxDepth);

    impactedNodes.push({
      nodeId: node.id,
      filePath: node.filePath,
      kind: node.kind,
      name: node.name,
      hopDistance,
      isTest: node.isTest,
    });
  }

  // 4. Sort: test files first, then by hop distance
  impactedNodes.sort((a, b) => {
    if (a.isTest && !b.isTest) return -1;
    if (!a.isTest && b.isTest) return 1;
    return a.hopDistance - b.hopDistance;
  });

  // 5. Build impactedFiles list: test files first
  const allFiles = Array.from(impactedFileSet);
  const testFiles = allFiles.filter((f) => isTestFile(f));
  const nonTestFiles = allFiles.filter((f) => !isTestFile(f));
  const impactedFiles = [...testFiles, ...nonTestFiles];

  // 6. Calculate risk score
  const stats = store.getStats('');
  const totalNodes = stats.totalNodes;
  const riskScore = totalNodes > 0 ? Math.min(1, impactedNodeIds.size / totalNodes) : 0;

  // 7. import 신호와 이력 신호를 합쳐 출처를 붙인다.
  //    impactedFiles는 건드리지 않는다 — 소비자가 vitest 인자로 직결한다.
  const rankedFiles = buildRankedFiles(changedFiles, impactedFiles, impactedNodes, coChange);
  const historyOnly = rankedFiles.filter((f) => f.origin === 'history').length;
  const both = rankedFiles.filter((f) => f.origin === 'both').length;

  // 8. Build summary
  const summary = buildSummary(
    changedFiles,
    impactedFiles,
    impactedNodes,
    riskScore,
    maxDepth,
    depthExhausted,
    unexploredNodes,
    coChange,
    historyOnly,
    both,
    renames.length,
  );

  return {
    changedFiles,
    renames,
    impactedFiles,
    impactedNodes,
    riskScore,
    maxDepthUsed: maxDepth,
    depthExhausted,
    unexploredNodes,
    rankedFiles,
    coChangeAvailable: coChange?.available ?? false,
    coChangeReason: coChange?.reason,
    coChangeTruncated: coChange?.truncated ?? false,
    coChangeMatchedCapped: coChange?.matchedCapped ?? false,
    coChangeTotalMatched: coChange?.totalMatched ?? 0,
    summary,
  };
}

/**
 * both(두 신호 모두) → history(이력 전용) → import(import 전용) 순으로 세운다.
 * 두 신호에 함께 걸린 파일이 가장 먼저 읽혀야 할 파일이다.
 */
function buildRankedFiles(
  changedFiles: string[],
  impactedFiles: string[],
  impactedNodes: BlastRadiusNode[],
  coChange?: CoChangeLookup,
): RankedImpactFile[] {
  const hopByFile = new Map<string, number>();
  for (const f of changedFiles) hopByFile.set(f, 0);
  for (const node of impactedNodes) {
    const prev = hopByFile.get(node.filePath);
    if (prev === undefined || node.hopDistance < prev)
      hopByFile.set(node.filePath, node.hopDistance);
  }

  const importSet = new Set(impactedFiles);
  const neighbors = coChange?.neighbors ?? [];

  const both: RankedImpactFile[] = [];
  const history: RankedImpactFile[] = [];
  const seenFromHistory = new Set<string>();

  for (const n of neighbors) {
    seenFromHistory.add(n.filePath);
    const entry: RankedImpactFile = {
      filePath: n.filePath,
      origin: importSet.has(n.filePath) ? 'both' : 'history',
      coChangeCount: n.pairCount,
      confidence: n.confidence,
      lift: n.lift,
      isTest: isTestFile(n.filePath),
    };
    if (entry.origin === 'both') {
      entry.hopDistance = hopByFile.get(n.filePath);
      both.push(entry);
    } else {
      history.push(entry);
    }
  }

  // 경로까지 열쇠로 둔다. 점수와 카운트가 같은 행이 흔해 거기서 멈추면
  // 순서가 입력 순서에 걸린다.
  const byScore = (a: RankedImpactFile, b: RankedImpactFile): number =>
    (b.confidence ?? 0) * (b.lift ?? 0) - (a.confidence ?? 0) * (a.lift ?? 0) ||
    (b.coChangeCount ?? 0) - (a.coChangeCount ?? 0) ||
    a.filePath.localeCompare(b.filePath);
  both.sort(byScore);
  history.sort(byScore);

  const importOnly: RankedImpactFile[] = impactedFiles
    .filter((f) => !seenFromHistory.has(f))
    .map((f) => ({
      filePath: f,
      origin: 'import' as const,
      hopDistance: hopByFile.get(f) ?? 0,
      isTest: isTestFile(f),
    }));
  importOnly.sort((a, b) => {
    if (a.isTest !== b.isTest) return a.isTest ? -1 : 1;
    return (a.hopDistance ?? 0) - (b.hopDistance ?? 0) || a.filePath.localeCompare(b.filePath);
  });

  return [...both, ...history, ...importOnly];
}

/**
 * Approximates the minimum hop distance from a node to the seed set.
 * Uses a simple BFS from the node backward toward the seeds.
 */
function computeHopDistance(
  nodeId: string,
  seedNodeIds: Set<string>,
  store: CodeGraphStore,
  maxDepth: number,
): number {
  if (seedNodeIds.has(nodeId)) return 0;

  const visited = new Set<string>([nodeId]);
  let frontier = [nodeId];

  for (let depth = 1; depth <= maxDepth; depth++) {
    const nextFrontier: string[] = [];
    for (const id of frontier) {
      // Check outgoing edges (what this node depends on)
      const outgoingEdges = store.getEdgesBySource(id);
      for (const edge of outgoingEdges) {
        if (seedNodeIds.has(edge.targetId)) return depth;
        if (!visited.has(edge.targetId)) {
          visited.add(edge.targetId);
          nextFrontier.push(edge.targetId);
        }
      }
    }
    frontier = nextFrontier;
  }

  return maxDepth; // fallback
}

function isTestFile(filePath: string): boolean {
  return (
    filePath.includes('.test.') ||
    filePath.includes('.spec.') ||
    filePath.includes('__tests__') ||
    filePath.includes('/tests/') ||
    filePath.includes('_test.') ||
    filePath.includes('test_')
  );
}

function buildSummary(
  changedFiles: string[],
  impactedFiles: string[],
  impactedNodes: BlastRadiusNode[],
  riskScore: number,
  maxDepth: number,
  depthExhausted: boolean,
  unexploredNodes: number,
  coChange: CoChangeLookup | undefined,
  historyOnly: number,
  both: number,
  renameCount: number,
): string {
  const testFileCount = impactedFiles.filter(isTestFile).length;
  const riskLabel = riskScore > 0.6 ? 'HIGH' : riskScore > 0.3 ? 'MEDIUM' : 'LOW';
  const testNodes = impactedNodes.filter((n) => n.kind === NodeKind.Function && n.isTest).length;

  const moved = renameCount > 0 ? ` ${renameCount} of them moved or renamed.` : '';
  const base =
    `Changed ${changedFiles.length} file(s) impact ${impactedFiles.length} file(s) ` +
    `(${testFileCount} test files, ${testNodes} test functions).${moved} ` +
    `Risk: ${riskLabel} (${(riskScore * 100).toFixed(1)}%).`;

  // 이력 신호가 안 실린 것과 함께 바뀐 파일이 없는 것은 다르다. summary만 읽는
  // 자리가 있으므로 여기서도 둘을 갈라 말한다.
  //
  // 잘린 사실도 같이 싣는다. depthExhausted가 import 쪽을 하한이라고 말하는
  // 것과 같은 이유다 — 목록만 보면 40개 중 30개를 전부로 읽는다.
  //
  // "top N of M"이라고 단정할 수 있는 건 자르는 자리가 랭킹을 다 세운 뒤
  // 한 곳뿐이어서다. 질의가 점수와 다른 키로 먼저 자르면 이 문장이 거짓이 된다.
  //
  // 질의 천장에 걸린 경우가 정확히 그 자리라 문장을 갈라 쓴다. 같은 "lower
  // bound"로 뭉뜽그리면 고칠 손잡이가 limit이라고 잘못 읽게 되는데, 천장을
  // 푸는 건 limit이 아니라 임계다.
  let capped = '';
  if (coChange?.matchedCapped === true) {
    capped =
      ` History neighbors hit the ${MAX_MATCHED_ROWS}-row query ceiling: showing ` +
      `${coChange.neighbors.length} of at least ${coChange.totalMatched} match(es), ` +
      `and the list is not a ranked prefix. ` +
      `Raise minPairCount or minConfidence to get an exact ranking.`;
  } else if (coChange?.truncated === true) {
    capped =
      ` History neighbors are a lower bound: showing the top ${coChange.neighbors.length} ` +
      `of ${coChange.totalMatched} match(es). Raise limit to see more.`;
  }
  const history = !coChange?.available
    ? ' Git history signal unavailable (import graph only).'
    : ` Git history adds ${historyOnly} file(s) imports cannot see, ${both} confirmed by both signals.` +
      capped;

  // 잘렸으면 요약에서 먼저 말한다. 사람은 summary만 읽고 판단하는 일이 잦은데
  // "영향 12개, 위험 낮음"만 보면 그게 전부인 줄 안다.
  if (!depthExhausted) return `${base}${history}`;

  return (
    `${base} INCOMPLETE: search stopped at depth ${maxDepth} with ${unexploredNodes} node(s) ` +
    `still unexplored, so the impact list and risk are lower bounds, not totals. ` +
    `Re-run with a higher maxDepth to see the rest.${history}`
  );
}

/** blast-radius 결과를 동심원 링으로 그릴 때 쓰는 값. 전부 BlastRadiusResult에서 그대로 센다 */
export interface BlastRingSummary {
  /** 바뀐 파일 수. 같은 경로를 여러 번 줘도 한 번만 센다. 링 가운데 */
  changedCount: number;
  /** impactedFiles 길이. 바뀐 파일도 들어 있다 */
  impactedCount: number;
  /** 그래프의 전체 파일 수 */
  totalCount: number;
  /** impactedCount / totalCount. 0~1, 전체 파일이 0이면 0 */
  ratio: number;
  /** 직접 사용처. 바뀐 파일을 바로 쓰는 파일(hopDistance 1) */
  directFiles: string[];
  /** 두 단계 건너 파일. 직접 사용처를 쓰는 파일(hopDistance 2) */
  twoHopFiles: string[];
  /** 세 단계 이상 건너 파일(hopDistance 3 이상). maxDepth를 3 이상으로 돌렸을 때만 찬다 */
  fartherFiles: string[];
  /** 탐색이 maxDepth에서 끊겼다. true면 위 개수가 모두 하한이다 */
  depthExhausted: boolean;
}

/**
 * blast-radius 결과를 링 그림의 값으로 줄인다. 파일마다 가장 가까운 단계 하나에만 센다.
 * 파일 목록은 경로순이다.
 */
export function summarizeBlastRing(
  result: BlastRadiusResult,
  totalFiles: number,
): BlastRingSummary {
  const changed = new Set(result.changedFiles);
  const hopByFile = new Map<string, number>();
  for (const node of result.impactedNodes) {
    if (changed.has(node.filePath)) continue;
    const prev = hopByFile.get(node.filePath);
    if (prev === undefined || node.hopDistance < prev)
      hopByFile.set(node.filePath, node.hopDistance);
  }
  const byHop = (match: (hop: number) => boolean): string[] =>
    [...hopByFile.entries()]
      .filter(([, hop]) => match(hop))
      .map(([filePath]) => filePath)
      .sort(comparePaths);

  return {
    changedCount: changed.size,
    impactedCount: result.impactedFiles.length,
    totalCount: totalFiles,
    ratio: totalFiles > 0 ? Math.min(1, result.impactedFiles.length / totalFiles) : 0,
    directFiles: byHop((hop) => hop <= 1),
    twoHopFiles: byHop((hop) => hop === 2),
    fartherFiles: byHop((hop) => hop > 2),
    depthExhausted: result.depthExhausted,
  };
}
