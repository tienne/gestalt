import type { FileClassificationStats } from './file-classification.js';
import type { RenameRecord } from './rename-detect.js';

// ─── Code Graph Node Types ───────────────────────────────────────
export enum NodeKind {
  File = 'File',
  Function = 'Function',
  Class = 'Class',
  Type = 'Type',
}

export enum EdgeKind {
  CALLS = 'CALLS',
  IMPORTS_FROM = 'IMPORTS_FROM',
  INHERITS = 'INHERITS',
  CONTAINS = 'CONTAINS',
  TESTED_BY = 'TESTED_BY',
}

export interface CodeGraphNode {
  id: string; // e.g. "function:src/auth.ts:login"
  kind: NodeKind;
  name: string;
  filePath: string;
  lineStart?: number;
  lineEnd?: number;
  isTest: boolean;
  fileHash?: string; // SHA-256 for incremental update
  updatedAt: number; // Unix timestamp ms
  /**
   * 선언 앞 주석(파일 노드는 파일 머리 주석). 한글이 든 것만 길이 상한까지 담는다.
   * 한국어 프롬프트를 코드 위치에 잇는 색인의 원천이다
   */
  doc?: string;
}

export interface CodeGraphEdge {
  id?: number; // autoincrement in DB
  kind: EdgeKind;
  sourceId: string;
  targetId: string;
  line?: number;
  updatedAt: number;
  /** IMPORTS_FROM 엣지가 import type이나 type만 고른 import로만 이어졌다. 런타임에는 없는 의존이다 */
  typeOnly?: boolean;
}

// ─── Blast Radius ────────────────────────────────────────────────
export interface BlastRadiusNode {
  nodeId: string;
  filePath: string;
  kind: NodeKind;
  name: string;
  hopDistance: number;
  isTest: boolean;
}

export interface BlastRadiusResult {
  changedFiles: string[];
  /**
   * git이 이름 바뀜으로 본 파일. changedFiles에는 새 경로 하나로만 들어가고
   * 옛 경로를 쓰던 파일도 영향 범위에 들어간다. 변경 목록을 직접 넘겼으면 비어 있다
   */
  renames: RenameRecord[];
  impactedFiles: string[]; // unique file paths, test files first
  impactedNodes: BlastRadiusNode[];
  riskScore: number; // 0-1, impactedNodes / totalNodes. depthExhausted면 하한이다
  maxDepthUsed: number;
  /**
   * maxDepth에 걸려 탐색을 멈췄고 아직 갈 곳이 남아 있었다.
   * true면 impactedFiles와 riskScore는 실제값의 하한이지 전부가 아니다.
   */
  depthExhausted: boolean;
  /** depthExhausted일 때 다음 홉에서 기다리던 노드 수. 얼마나 잘렸는지 가늠용 */
  unexploredNodes: number;
  /**
   * import 신호와 git 이력 신호를 합쳐 출처를 붙인 목록.
   *
   * impactedFiles와 따로 두는 이유: impactedFiles는 소비자가 vitest 인자로
   * 그대로 넘기는 자리라(execute/orchestrators/evaluation.ts) 이력에만 걸린
   * md나 json이 섞이면 안 된다. 이력 신호는 전부 여기로만 간다.
   */
  rankedFiles: RankedImpactFile[];
  /**
   * 이력 신호가 실제로 실렸는지.
   *
   * false면 rankedFiles에 history 항목이 없는 게 "함께 바뀐 파일이 없다"가
   * 아니라 "수집이 안 됐다"는 뜻이다. 둘을 구분 못 하면 조용한 0건이 된다.
   */
  coChangeAvailable: boolean;
  /** coChangeAvailable이 false거나 이웃이 0건일 때 그 사유 */
  coChangeReason?: string;
  /**
   * 이력 이웃이 limit에 잘렸다. depthExhausted가 import 신호를 두고 하는
   * 말과 같다 — true면 rankedFiles의 history 항목이 하한이다.
   */
  coChangeTruncated: boolean;
  /**
   * 조회가 질의 단 절대 천장(MAX_MATCHED_ROWS)에 걸렸다. coChangeTruncated와
   * 사유가 다르다. 저쪽은 랭킹을 다 세운 뒤 limit이 자른 것이라 보인 것이
   * 상위 접두사다. 이쪽은 점수를 매기기도 전에 행 수로 걸린 것이라
   * 접두사가 아니고 coChangeTotalMatched도 하한이 된다.
   */
  coChangeMatchedCapped: boolean;
  /**
   * 임계를 통과한 이력 이웃 수. 얼마나 잘렸는지 가늠용이고 정확한 수다 —
   * 단 coChangeMatchedCapped가 켜졌으면 하한이다.
   */
  coChangeTotalMatched: number;
  summary: string;
}

// ─── Co-Change (git 이력 기반) ───────────────────────────────────
export type ImpactOrigin = 'both' | 'history' | 'import';

export interface RankedImpactFile {
  filePath: string;
  origin: ImpactOrigin;
  /** import 신호가 있을 때만 */
  hopDistance?: number;
  /** 이력 신호가 있을 때만 */
  coChangeCount?: number;
  confidence?: number;
  lift?: number;
  isTest: boolean;
}

export interface CoChangeNeighbor {
  filePath: string;
  pairCount: number;
  /** max(conf A→B, conf B→A). A가 바뀔 때 B도 바뀔 확률 중 큰 쪽 */
  confidence: number;
  /** 우연 대비 배수. package.json처럼 아무 데나 끼는 파일을 눌러준다 */
  lift: number;
}

export interface CoChangePair {
  fileA: string;
  fileB: string;
  pairCount: number;
  confidence: number;
  lift: number;
}

export interface CoChangeResult {
  target?: string;
  /** target을 준 경우의 이웃 목록 */
  neighbors: CoChangeNeighbor[];
  /** target을 생략한 경우의 상위 페어 목록 */
  pairs: CoChangePair[];
  commitsUsed: number;
  commitsScanned: number;
  /** DB에 저장된 전체 페어 수. 0건이 경로 불일치인지 수집 미실행인지 가르는 단서 */
  pairsInDb: number;
  /** 임계를 통과한 행 수. 하한이 아니라 정확한 수다 — matchedCapped면 하한이다 */
  totalMatched: number;
  /** 반환 목록이 limit에 잘렸는가. 잘려도 보인 것은 전체 순위의 상위 접두사다 */
  truncated: boolean;
  /**
   * 질의가 절대 천장(MAX_MATCHED_ROWS)에 걸렸는가. truncated와 사유가 다르니
   * 따로 읽어야 한다 — 켜지면 totalMatched가 하한이고 접두사 보장도 없다.
   * 임계를 올리면 꺼진다.
   */
  matchedCapped: boolean;
  available: boolean;
  reason?: string;
}

export interface CoChangeLookup {
  available: boolean;
  reason?: string;
  pairsInDb: number;
  neighbors: CoChangeNeighbor[];
  /**
   * 임계를 통과한 이웃 수. `neighbors`보다 클 수 있고 하한이 아닌 정확한
   * 수다 — 자르는 자리가 랭킹을 다 세운 뒤 한 곳뿐이라 셀 수 있다.
   * `matchedCapped`가 켜졌으면 그 말이 성립하지 않고 하한이 된다.
   */
  totalMatched: number;
  /**
   * neighbors가 limit에 잘렸는가. 켜지면 목록이 하한이다. 단 잘려도
   * 돌려준 목록은 전체 순위의 상위 접두사다.
   */
  truncated: boolean;
  /**
   * seed 중 하나라도 질의 천장(MAX_MATCHED_ROWS)에 걸렸는가. truncated와
   * 사유가 다르다 — 켜지면 totalMatched가 하한이고 접두사 보장도 깨진다.
   */
  matchedCapped: boolean;
}

export interface CoChangeBuildSummary {
  pairs: number;
  commitsUsed: number;
  commitsScanned: number;
  mode: 'full' | 'incremental';
}

export interface CoChangeMeta {
  headSha: string;
  commitsUsed: number;
  commitsScanned: number;
  maxFilesPerCommit: number;
  /**
   * 빌드 시점의 조회 기본 임계를 기록만 해둔 값이다. 수집은 이걸로 아무것도
   * 거르지 않는다 — 조회가 호출자 값을 받으므로 실제 질의는 다른 값일 수 있다.
   */
  defaultMinPairCount: number;
  builtAt: number;
}

// ─── Analyzer Plugin Interface ───────────────────────────────────
export interface ParseResult {
  nodes: CodeGraphNode[];
  edges: CodeGraphEdge[];
  fileHash: string;
}

export interface AnalyzerPlugin {
  language: string;
  extensions: string[]; // e.g. ['.ts', '.tsx', '.js']
  parse(filePath: string, content: string): ParseResult;
  /** 본문을 뺀 시그니처 목록. 없으면 store의 노드 이름과 줄 범위로 대신한다 */
  skeleton?(filePath: string, content: string): SkeletonEntry[];
}

// ─── Skeleton Types ──────────────────────────────────────────────
export interface SkeletonEntry {
  lineStart: number;
  lineEnd: number;
  /** 0이 최상위. 클래스 멤버는 1 */
  depth: number;
  signature: string;
}

export interface SkeletonResult {
  filePath: string;
  /** signatures: 플러그인이 시그니처를 뽑았다. graph_nodes: store의 노드 이름만 돌려준다 */
  source: 'signatures' | 'graph_nodes';
  entries: SkeletonEntry[];
  originalChars: number;
  skeletonChars: number;
  /** 첫 줄이 줄인 크기다. 그대로 응답 본문으로 쓴다 */
  text: string;
}

// ─── Query Types ─────────────────────────────────────────────────
export type QueryPattern = 'callers_of' | 'callees_of' | 'tests_for' | 'imports_of';

export interface QueryResult {
  nodes: CodeGraphNode[];
  edges: CodeGraphEdge[];
}

// ─── Stats ───────────────────────────────────────────────────────
export interface CodeGraphStats {
  totalFiles: number;
  totalNodes: number;
  totalEdges: number;
  lastBuiltAt: number | null; // Unix timestamp ms
  dbSizeBytes: number;
}

// ─── Build Options ───────────────────────────────────────────────
export type BuildMode = 'full' | 'incremental';

export interface BuildOptions {
  include?: string[]; // glob patterns
  exclude?: string[];
  mode?: BuildMode;
}

export interface RefreshOptions {
  /** 락을 기다리는 최대 시간. 기본 1500ms */
  lockTimeoutMs?: number;
  /** 그 자리에서 다시 파싱할 파일 수 상한. 넘으면 reindex_pending으로 끝낸다. 기본은 상한 없음 */
  maxInlineParse?: number;
}

export interface FreshnessCounts {
  added: number;
  modified: number;
  removed: number;
  touched: number;
}

/**
 * 질의 직전 최신화 결과. 질의 응답에 그대로 실린다.
 * - fresh: 바뀐 게 없었다
 * - refreshed: 바뀐 걸 반영하고 답했다
 * - stale: 다른 프로세스가 갱신 중이거나 다시 파싱할 게 많아 이전 그래프로 답했다
 * - skipped: 그래프 DB가 없거나 최신화를 껐다
 */
export type FreshnessReport =
  | { status: 'fresh'; checkedFiles: number; durationMs: number }
  | {
      status: 'refreshed';
      changed: FreshnessCounts;
      skippedCount?: number;
      durationMs: number;
    }
  | {
      status: 'stale';
      reason: 'locked' | 'refresh_failed' | 'reindex_pending';
      message: string;
      /** 반영하지 못한 변경. 락 대기나 드리프트가 많아 넘긴 경우에만 있다 */
      pending?: FreshnessCounts;
      /** reindex_pending일 때 다시 파싱해야 하는 파일 수 */
      toParse?: number;
      durationMs: number;
    }
  | { status: 'skipped'; reason: 'no_graph' | 'disabled'; durationMs: number };

export interface BuildResult {
  nodesBuilt: number;
  edgesBuilt: number;
  timeTakenMs: number;
  installedHook: boolean;
  /**
   * 읽거나 파싱하지 못해 그래프에 안 들어간 파일들.
   *
   * 세지 않으면 nodesBuilt만 보고 전부 처리됐다고 읽는다. 여기 빠진 파일은
   * 이후 blast-radius의 영향 범위에서 영영 누락되고, 그 누락은 깊이 상한과
   * 달리 어떤 파라미터로도 되살릴 수 없다.
   */
  skippedFiles: { filePath: string; reason: string }[];
  /**
   * git 이력 co-change 동기화 결과. git 레포가 아니거나 repoRoot가 레포
   * 최상위가 아니면 수집을 건너뛰므로 undefined다 — 필수 필드로 만들면
   * 수집 안 된 자리에서 0을 "함께 바뀐 게 없다"로 읽게 된다.
   */
  coChange?: CoChangeBuildSummary;
  /**
   * 파일 수집 단계에서 자기 코드와 복사해 온 코드(vendored), 생성 코드를 가른 통계.
   * vendored와 생성 코드는 그래프에 안 들어간다. include와 상관없이 레포 전체 코드 파일로 센다.
   * exclude로 뺀 파일은 세지 않는다.
   * build 결과에만 싣는다
   */
  classification?: FileClassificationStats;
}

// ─── Blast Radius Options ────────────────────────────────────────
/**
 * co-change 조회 임계. co_change 액션이랑 blast-radius, diff-radius가 같은
 * 면을 쓴다. 여기서 갈라지면 튜닝한 값이 조회에만 먹는다.
 */
export interface CoChangeTuning {
  limit?: number;
  minPairCount?: number;
  minConfidence?: number;
}

export interface BlastRadiusOptions {
  changedFiles?: string[]; // explicit list, overrides git diff
  base?: string; // git base ref, default 'HEAD~1'
  maxDepth?: number; // BFS max depth, default 2
  coChange?: CoChangeTuning;
}

// ─── Diff Radius ─────────────────────────────────────────────────
export type DiffMode = 'staged' | 'unstaged' | 'all';

export interface DiffRadiusOptions {
  mode?: DiffMode; // default 'all'
  maxDepth?: number;
  coChange?: CoChangeTuning;
}
