import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { Dirent } from 'node:fs';
import { execSync } from 'node:child_process';
import { CodeGraphStore } from './storage.js';
import type { FileStatRow } from './storage.js';
import {
  detectDrift,
  hasAnyDrift,
  hasStructuralDrift,
  hashContent,
  type DriftReport,
} from './freshness.js';
import { acquireLock } from './lock.js';
import { computeBlastRadius } from './blast-radius.js';
import { computeHotSpots, type HotSpotOptions, type HotSpotReport } from './hot-spots.js';
import { selectTourFiles, type TourSelectOptions, type TourSelection } from './tour-select.js';
import { getPluginForFile } from './plugins/index.js';
import { clearAliasCache } from './plugins/typescript-alias.js';
import { classifyRepoFiles, type FileClassificationStats } from './file-classification.js';
import { syncCoChange, queryCoChange, buildCoChangeLookup } from './cochange.js';
import type { CoChangeQueryOptions } from './cochange.js';
import { EdgeKind, NodeKind } from './types.js';
import { logger } from '#core/core/logger.js';
import type {
  BuildMode,
  BuildOptions,
  BuildResult,
  FreshnessCounts,
  FreshnessReport,
  ParseResult,
  RefreshOptions,
  SkeletonEntry,
  SkeletonResult,
  BlastRadiusOptions,
  BlastRadiusResult,
  CoChangeTuning,
  DiffRadiusOptions,
  QueryPattern,
  QueryResult,
  CodeGraphStats,
  CoChangeBuildSummary,
  CoChangeResult,
  CoChangeLookup,
} from './types.js';
import type { EmbeddingProvider } from '#core/llm/embedding-provider.js';
import type { SummaryProvider } from './summary-provider.js';
import { type ScoredFile } from './rrf.js';

export interface EmbeddingBuildOptions {
  embeddingProvider?: EmbeddingProvider;
  summaryProvider?: SummaryProvider | null;
  batchSize?: number;
  mode?: 'full' | 'incremental';
}

export interface EmbeddingBuildResult {
  embeddingsBuilt: number;
  timeTakenMs: number;
}

function includeMatcher(include?: string[]): (rel: string) => boolean {
  const includeRoots = include
    ?.filter((p) => !p.startsWith('**'))
    .map((p) => p.replace(/\*\*.*$/, '').replace(/\/$/, ''));
  if (!includeRoots || includeRoots.length === 0) return () => true;
  return (rel) => includeRoots.some((r) => rel.startsWith(r));
}

function getFilesRecursively(repoRoot: string, excludePatterns: string[]): string[] {
  const excludeSegments = new Set(
    excludePatterns.filter((p) => p.endsWith('/**')).map((p) => p.slice(0, -3)),
  );
  const excludeSuffixes = excludePatterns
    .filter((p) => !p.includes('/') && p.startsWith('*.'))
    .map((p) => p.slice(1));

  // recursive 모드는 다 훑은 뒤에야 거를 수 있어 node_modules 같은 제외 디렉토리까지
  // 내려간다. 이 레포에서 목록 하나 뽑는 데 0.5초가 넘게 걸려 질의마다 돌리기엔
  // 무겁다. 그래서 직접 내려가며 제외 디렉토리는 아예 열지 않는다
  const results: string[] = [];
  const walk = (dir: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // directory doesn't exist or not readable
    }
    for (const entry of entries) {
      if (excludeSegments.has(entry.name)) continue;
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      if (excludeSuffixes.some((s) => entry.name.endsWith(s))) continue;
      results.push(fullPath);
    }
  };
  walk(repoRoot);
  return results;
}

const SCOPE_META_KEY = 'build_scope';

/**
 * 노드 주석 색인 버전. 파일이 안 바뀌면 다시 파싱하지 않으니, 색인이 생기기 전 DB나
 * 추출 규칙이 바뀐 DB는 이 값이 다를 때 한 번 전량 파싱한다.
 */
const DOC_INDEX_KEY = 'doc_index_version';
const DOC_INDEX_VERSION = '1';

/**
 * 파서가 만드는 엣지가 바뀌면 올린다. 다르면 주석 색인 버전과 똑같이 한 번 전량 파싱한다.
 * 1: 별칭 import 해석과 타입 전용 import 표시
 */
const PARSER_VERSION_KEY = 'parser_version';
const PARSER_VERSION = '1';

function indexCurrent(store: CodeGraphStore): boolean {
  return (
    store.getMeta(DOC_INDEX_KEY) === DOC_INDEX_VERSION &&
    store.getMeta(PARSER_VERSION_KEY) === PARSER_VERSION
  );
}

function markIndexCurrent(store: CodeGraphStore): void {
  store.setMeta(DOC_INDEX_KEY, DOC_INDEX_VERSION);
  store.setMeta(PARSER_VERSION_KEY, PARSER_VERSION);
}

export const STALE_MESSAGE = '갱신 중이라 이전 그래프 기준';
export const REINDEX_PENDING_MESSAGE =
  '다시 파싱할 파일이 많아 백그라운드로 넘기고 이전 그래프 기준';

/**
 * 질의 직전 최신화가 그 자리에서 다시 파싱할 파일 수의 상한. 넘으면 질의를 붙잡지 않고
 * 이전 그래프로 답한다. 락 대기 상한(1.5초)과 같은 시간을 넘기지 않게 잡았다.
 * 파일당 파싱 비용은 gestalt(484개, 1.6초) 약 3.4ms, 모노레포(8118개, 56초) 약 6.9ms라
 * 느린 쪽 기준 200개면 1.4초쯤이다.
 */
export const MAX_INLINE_PARSE = 200;

interface BuildScope {
  include?: string[];
  exclude?: string[];
}

interface ChangePlan {
  toParse: string[];
  removed: string[];
  touched: FileStatRow[];
}

function planFromDrift(drift: DriftReport): ChangePlan {
  return {
    toParse: [...drift.added, ...drift.modified].map((f) => f.filePath),
    removed: drift.removed,
    touched: drift.touched,
  };
}

function driftCounts(drift: DriftReport): FreshnessCounts {
  return {
    added: drift.added.length,
    modified: drift.modified.length,
    removed: drift.removed.length,
    touched: drift.touched.length,
  };
}

const DEFAULT_EXCLUDE = [
  'node_modules/**',
  '.git/**',
  '.gestalt/**',
  'dist/**',
  'build/**',
  'coverage/**',
  '*.min.js',
];

export class CodeGraphEngine {
  private storeCache = new Map<string, CodeGraphStore>();

  private getDbPath(repoRoot: string): string {
    return join(repoRoot, '.gestalt', 'code-graph.db');
  }

  private getLockPath(repoRoot: string): string {
    return join(repoRoot, '.gestalt', 'code-graph.lock');
  }

  private getStore(repoRoot: string): CodeGraphStore {
    const dbPath = this.getDbPath(repoRoot);
    if (!this.storeCache.has(dbPath)) {
      this.storeCache.set(dbPath, new CodeGraphStore(dbPath));
    }
    return this.storeCache.get(dbPath)!;
  }

  /**
   * Build or incrementally update the code graph for a repository.
   *
   * incremental은 드리프트 검사로 바뀐 파일만 고른다. stat이 그대로인 파일은 읽지 않는다.
   * 두 모드 모두 디스크에서 사라진 파일의 노드와 엣지를 지운다.
   */
  build(repoRoot: string, opts: BuildOptions = {}): BuildResult {
    const start = Date.now();
    const store = this.getStore(repoRoot);
    const { mode = 'full' } = opts;

    logger.info('code_graph.build_started', { module: 'code-graph/engine', repoRoot, mode });

    const scope = this.resolveScope(store, opts, mode);
    const { files, classification } = this.classifyScopeFiles(repoRoot, scope);
    if (classification.vendored > 0 || classification.generated > 0) {
      logger.info('code_graph.files_classified', {
        module: 'code-graph/engine',
        ...classification,
      });
    }

    let plan: ChangePlan;
    if (mode === 'incremental' && indexCurrent(store)) {
      plan = planFromDrift(detectDrift(store, files));
    } else {
      const current = new Set(files);
      const known = new Set([...store.getAllFileStats().keys(), ...store.getGraphFilePaths()]);
      plan = {
        toParse: files,
        removed: [...known].filter((f) => !current.has(f)),
        touched: [],
      };
    }
    store.setMeta(SCOPE_META_KEY, JSON.stringify(scope));

    const result = this.applyPlan(repoRoot, store, plan, mode, start);
    markIndexCurrent(store);
    return { ...result, classification };
  }

  /**
   * 질의 직전에 그래프를 디스크에 맞춘다. 그래프 DB가 없으면 아무것도 안 한다
   * (처음부터 빌드하는 건 build 액션의 몫이다).
   *
   * 여러 워크트리와 MCP 서버, CLI가 같은 DB를 갱신할 수 있어서 락을 잡고 고친다.
   * 락을 못 잡으면 기다렸다가 그래도 안 되면 이전 그래프로 답하게 stale을 돌려준다.
   *
   * maxInlineParse를 주면 다시 파싱할 파일이 그보다 많을 때 손대지 않고 reindex_pending을
   * 돌려준다. 색인 버전이 다른 옛 DB는 전량이 대상이다. 재색인은 호출한 쪽이 다른 프로세스로 넘긴다.
   */
  async refresh(repoRoot: string, opts: RefreshOptions = {}): Promise<FreshnessReport> {
    const start = Date.now();
    if (!this.dbExists(repoRoot)) {
      return { status: 'skipped', reason: 'no_graph', durationMs: 0 };
    }
    const store = this.getStore(repoRoot);
    const scope = this.resolveScope(store, {}, 'incremental');
    const maxInlineParse = opts.maxInlineParse ?? Infinity;

    const files = this.listScopeFiles(repoRoot, scope);
    const reindex = !indexCurrent(store);
    // 옛 DB는 stat 행이 없어 드리프트 검사가 파일을 전부 읽는다. 어차피 넘길 거면 그것도 건너뛴다
    if (reindex && files.length > maxInlineParse) {
      return this.reindexPending(files.length, undefined, start);
    }
    const drift = detectDrift(store, files);
    if (!hasAnyDrift(drift) && !reindex) {
      return { status: 'fresh', checkedFiles: drift.unchanged, durationMs: Date.now() - start };
    }
    const toParse = drift.added.length + drift.modified.length;
    if (toParse > maxInlineParse) {
      return this.reindexPending(toParse, driftCounts(drift), start);
    }

    const lock = await acquireLock(this.getLockPath(repoRoot), {
      timeoutMs: opts.lockTimeoutMs,
    });
    if (!lock) {
      logger.warn('code_graph.refresh_locked', { module: 'code-graph/engine', repoRoot });
      return {
        status: 'stale',
        reason: 'locked',
        message: STALE_MESSAGE,
        pending: driftCounts(drift),
        durationMs: Date.now() - start,
      };
    }

    try {
      if (!indexCurrent(store)) {
        const files = this.listScopeFiles(repoRoot, scope);
        const current = new Set(files);
        const known = new Set([...store.getAllFileStats().keys(), ...store.getGraphFilePaths()]);
        const result = this.applyPlan(
          repoRoot,
          store,
          { toParse: files, removed: [...known].filter((f) => !current.has(f)), touched: [] },
          'incremental',
          Date.now(),
        );
        markIndexCurrent(store);
        return {
          status: 'refreshed',
          changed: driftCounts(drift),
          skippedCount: result.skippedFiles.length,
          durationMs: Date.now() - start,
        };
      }
      // 기다리는 사이 다른 프로세스가 같은 변경을 반영했을 수 있다
      const recheck = detectDrift(store, this.listScopeFiles(repoRoot, scope));
      if (!hasAnyDrift(recheck)) {
        return {
          status: 'fresh',
          checkedFiles: recheck.unchanged,
          durationMs: Date.now() - start,
        };
      }
      const changed = driftCounts(recheck);
      if (!hasStructuralDrift(recheck)) {
        store.transaction(() => {
          for (const row of recheck.touched) store.upsertFileStat(row);
        });
        return { status: 'refreshed', changed, durationMs: Date.now() - start };
      }
      const result = this.applyPlan(
        repoRoot,
        store,
        planFromDrift(recheck),
        'incremental',
        Date.now(),
      );
      return {
        status: 'refreshed',
        changed,
        skippedCount: result.skippedFiles.length,
        durationMs: Date.now() - start,
      };
    } finally {
      lock.release();
    }
  }

  private reindexPending(
    toParse: number,
    pending: FreshnessCounts | undefined,
    start: number,
  ): FreshnessReport {
    return {
      status: 'stale',
      reason: 'reindex_pending',
      message: REINDEX_PENDING_MESSAGE,
      toParse,
      ...(pending && { pending }),
      durationMs: Date.now() - start,
    };
  }

  private resolveScope(store: CodeGraphStore, opts: BuildOptions, mode: BuildMode): BuildScope {
    if (opts.include !== undefined || opts.exclude !== undefined) {
      return { include: opts.include, exclude: opts.exclude ?? [] };
    }
    // 범위를 안 준 증분 빌드는 직전 빌드 범위를 이어받는다. 기본 범위로 돌리면
    // include로 좁혀 만든 그래프에 범위 밖 파일이 전부 added로 쏟아진다
    if (mode === 'incremental') {
      const saved = store.getMeta(SCOPE_META_KEY);
      if (saved) {
        try {
          return JSON.parse(saved) as BuildScope;
        } catch {
          // 깨진 메타는 기본 범위로 간다
        }
      }
    }
    return { exclude: [] };
  }

  private listScopeFiles(repoRoot: string, scope: BuildScope): string[] {
    return this.classifyScopeFiles(repoRoot, scope).files;
  }

  /**
   * 범위 안 코드 파일을 모으고 복사해 온 코드(vendored)와 생성 코드를 뺀다.
   * 빌드와 refresh가 같은 목록을 봐야 드리프트 검사가 뺀 파일을 added로 잡지 않는다.
   */
  private classifyScopeFiles(
    repoRoot: string,
    scope: BuildScope,
  ): { files: string[]; classification: FileClassificationStats } {
    const excludePatterns = [...DEFAULT_EXCLUDE, ...(scope.exclude ?? [])];
    // 절반 경계와 주 언어는 레포 전체로 정한다. include로 좁힌 목록으로 세면 third_party/만
    // 넣은 빌드에서 후보가 전부라 표시가 꺼지고 그 파일이 own으로 들어간다
    const candidates = getFilesRecursively(repoRoot, excludePatterns).filter(
      (f) => getPluginForFile(f) !== null,
    );
    const rels = candidates.map((f) => f.slice(repoRoot.length + 1));
    const { files: verdicts, stats } = classifyRepoFiles(rels);
    const inScope = includeMatcher(scope.include);
    return {
      files: candidates.filter(
        (_, i) => verdicts.get(rels[i]!)?.origin === 'own' && inScope(rels[i]!),
      ),
      classification: stats,
    };
  }

  private applyPlan(
    repoRoot: string,
    store: CodeGraphStore,
    plan: ChangePlan,
    mode: BuildMode,
    start: number,
  ): BuildResult {
    const parseSet = new Set(plan.toParse);
    const removedSet = new Set(plan.removed);
    clearAliasCache(repoRoot);

    if (mode === 'incremental') {
      // 바뀌거나 지워진 파일(F)을 참조하던 파일(A)들도 함께 재파싱 대상에 포함한다.
      // F 재파싱 시 deleteByFile(F)이 "A→F" 엣지까지 지우는데 A는 변경되지 않아
      // 재파싱 대상에서 빠지면 그 엣지가 영영 복원되지 않기 때문이다(1-hop만 전파).
      // 반드시 deleteByFile 호출 전에 조회해야 한다 — 지운 뒤에는 이미 늦다.
      for (const filePath of [...plan.toParse, ...plan.removed]) {
        for (const refFile of store.getReferencingFiles(filePath)) {
          if (!removedSet.has(refFile)) parseSet.add(refFile);
        }
      }
    }

    let nodesBuilt = 0;
    let edgesBuilt = 0;
    const skippedFiles: { filePath: string; reason: string }[] = [];
    const parsed: { filePath: string; result: ParseResult; stat: FileStatRow }[] = [];

    for (const filePath of parseSet) {
      const plugin = getPluginForFile(filePath);
      if (!plugin) continue;
      try {
        // stat을 먼저 뜬다. 읽은 뒤에 뜨면 그 사이 바뀐 내용이 옛 해시와 짝지어져
        // 다음 검사에서 stat이 같다고 넘어간다
        const st = statSync(filePath);
        const content = readFileSync(filePath, 'utf-8');
        parsed.push({
          filePath,
          result: plugin.parse(filePath, content),
          stat: {
            filePath,
            size: st.size,
            mtimeMs: st.mtimeMs,
            fileHash: hashContent(content),
            checkedAt: Date.now(),
          },
        });
      } catch (e) {
        // 건너뛰되 조용히 넘어가지 않는다. 여기 빠진 파일은 그래프에 없으므로
        // 이후 blast-radius가 영향 범위에서 영영 누락한다.
        skippedFiles.push({
          filePath,
          reason: e instanceof Error ? e.message : String(e),
        });
      }
    }

    // 지우기를 다 끝낸 뒤에 넣는다. deleteByFile(F)는 F로 들어오는 엣지까지 지우므로
    // 파일마다 지우고 넣기를 번갈아 하면 먼저 넣은 A→F 엣지가 F 차례에 사라진다
    store.transaction(() => {
      for (const filePath of plan.removed) {
        store.deleteByFile(filePath);
        store.deleteFileStat(filePath);
        store.deleteEmbeddingsByFile(filePath);
      }
      for (const row of plan.touched) store.upsertFileStat(row);
      for (const { filePath } of parsed) store.deleteByFile(filePath);
      for (const { result, stat } of parsed) {
        for (const node of result.nodes) {
          store.upsertNode(node);
          nodesBuilt++;
        }
        for (const edge of result.edges) {
          store.upsertEdge(edge);
          edgesBuilt++;
        }
        store.upsertFileStat(stat);
      }
    });

    if (skippedFiles.length > 0) {
      logger.warn('code_graph.files_skipped', {
        module: 'code-graph/engine',
        count: skippedFiles.length,
        files: skippedFiles.slice(0, 10).map((f) => f.filePath),
      });
    }

    // git 이력 신호는 노드나 엣지와 독립이다. 실패해도 그래프 빌드까지
    // 무너뜨리면 안 되므로 여기서 가둔다.
    let coChange: CoChangeBuildSummary | undefined;
    try {
      coChange = syncCoChange(store, repoRoot, { mode });
    } catch (e) {
      logger.warn('code_graph.cochange_failed', {
        module: 'code-graph/engine',
        repoRoot,
        reason: e instanceof Error ? e.message : String(e),
      });
    }
    store.refreshTextIndexStats();

    const timeTakenMs = Date.now() - start;
    logger.info('code_graph.build_completed', {
      module: 'code-graph/engine',
      repoRoot,
      mode,
      parsedFiles: parseSet.size,
      removedFiles: plan.removed.length,
      nodesBuilt,
      edgesBuilt,
      skippedCount: skippedFiles.length,
      coChangePairs: coChange?.pairs,
      durationMs: timeTakenMs,
    });

    return {
      nodesBuilt,
      edgesBuilt,
      timeTakenMs,
      installedHook: false, // Hook installation handled separately via GitHookManager
      skippedFiles,
      coChange,
    };
  }

  /**
   * Compute blast-radius for changed files.
   * Auto-detects changed files from git diff if not provided.
   */
  blastRadius(repoRoot: string, opts: BlastRadiusOptions = {}): BlastRadiusResult {
    const store = this.getStore(repoRoot);
    const { changedFiles, base = 'HEAD~1', maxDepth = 2, coChange } = opts;

    let files = changedFiles;
    if (!files || files.length === 0) {
      files = this.getGitChangedFiles(repoRoot, base);
    }

    // Convert to absolute paths
    const absoluteFiles = files.map((f) => (f.startsWith('/') ? f : resolve(repoRoot, f)));

    const lookup = this.safeCoChangeLookup(store, repoRoot, absoluteFiles, coChange);
    const result = computeBlastRadius(store, absoluteFiles, maxDepth, lookup);
    logger.info('code_graph.blast_radius_completed', {
      module: 'code-graph/engine',
      repoRoot,
      base,
      changedFiles: absoluteFiles.length,
      riskScore: result.riskScore,
      coChangeAvailable: result.coChangeAvailable,
    });
    return result;
  }

  /**
   * Compute blast-radius for uncommitted changes (staged / unstaged / all).
   * - staged: git diff --cached --name-only
   * - unstaged: git diff --name-only
   * - all (default): git diff HEAD --name-only
   */
  diffRadius(repoRoot: string, opts: DiffRadiusOptions = {}): BlastRadiusResult {
    const { mode = 'all', maxDepth = 2, coChange } = opts;
    const store = this.getStore(repoRoot);

    const gitCmd =
      mode === 'staged'
        ? 'git diff --cached --name-only'
        : mode === 'unstaged'
          ? 'git diff --name-only'
          : 'git diff HEAD --name-only';

    let files: string[];
    try {
      const output = execSync(gitCmd, {
        cwd: repoRoot,
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      files = output
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((f) => resolve(repoRoot, f));
    } catch {
      files = [];
    }

    const lookup = this.safeCoChangeLookup(store, repoRoot, files, coChange);
    return computeBlastRadius(store, files, maxDepth, lookup);
  }

  /**
   * git 이력에서 함께 바뀐 파일을 조회한다.
   * target을 주면 그 파일의 이웃, 생략하면 상위 페어 전역 목록.
   */
  coChange(repoRoot: string, opts: CoChangeQueryOptions = {}): CoChangeResult {
    const store = this.getStore(repoRoot);
    return queryCoChange(store, repoRoot, opts);
  }

  /**
   * co-change 조회 실패가 blast-radius 전체를 막지 않게 가둔다.
   * 실패는 undefined가 아니라 available:false로 내려보내 "수집 안 됨"이
   * "함께 바뀐 게 없음"으로 읽히지 않게 한다.
   */
  private safeCoChangeLookup(
    store: CodeGraphStore,
    repoRoot: string,
    seeds: string[],
    tuning: CoChangeTuning = {},
  ): CoChangeLookup {
    try {
      return buildCoChangeLookup(store, repoRoot, seeds, tuning);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      logger.warn('code_graph.cochange_lookup_failed', {
        module: 'code-graph/engine',
        repoRoot,
        reason,
      });
      return {
        available: false,
        reason,
        pairsInDb: 0,
        neighbors: [],
        totalMatched: 0,
        truncated: false,
        matchedCapped: false,
      };
    }
  }

  /**
   * Query the graph with a specific pattern.
   */
  query(repoRoot: string, pattern: QueryPattern, target: string): QueryResult {
    const store = this.getStore(repoRoot);
    const nodes = [];
    const edges = [];

    switch (pattern) {
      case 'callers_of': {
        // Find all nodes that call the target
        const targetEdges = store.getEdgesByTarget(`function:${repoRoot}:${target}`);
        for (const edge of targetEdges) {
          if (edge.kind === 'CALLS') {
            const node = store.getNodeById(edge.sourceId);
            if (node) nodes.push(node);
            edges.push(edge);
          }
        }
        break;
      }
      case 'callees_of': {
        // Find all nodes called by the target
        const outEdges = store.getEdgesBySource(`function:${repoRoot}:${target}`);
        for (const edge of outEdges) {
          if (edge.kind === 'CALLS') {
            const node = store.getNodeById(edge.targetId);
            if (node) nodes.push(node);
            edges.push(edge);
          }
        }
        break;
      }
      case 'tests_for': {
        // Find test nodes that depend on the target file
        const targetFileId = `file:${target.startsWith('/') ? target : resolve(repoRoot, target)}`;
        const incomingEdges = store.getEdgesByTarget(targetFileId);
        for (const edge of incomingEdges) {
          const node = store.getNodeById(edge.sourceId);
          if (node?.isTest) {
            nodes.push(node);
            edges.push(edge);
          }
        }
        break;
      }
      case 'imports_of': {
        // Find files that import the target
        const targetFileId = `file:${target.startsWith('/') ? target : resolve(repoRoot, target)}`;
        const incomingEdges = store.getEdgesByTarget(targetFileId);
        for (const edge of incomingEdges) {
          if (edge.kind === 'IMPORTS_FROM') {
            const node = store.getNodeById(edge.sourceId);
            if (node) nodes.push(node);
            edges.push(edge);
          }
        }
        break;
      }
    }

    return { nodes, edges };
  }

  /**
   * 파일의 시그니처와 줄 번호만 돌려준다. 본문은 뺀다.
   * 플러그인이 skeleton을 지원하면 디스크의 현재 내용에서 뽑고 아니면 store의
   * 노드 이름과 줄 범위로 대신한다. filePath는 repoRoot 안이어야 한다.
   */
  skeleton(repoRoot: string, filePath: string): SkeletonResult {
    const root = resolve(repoRoot);
    const abs = resolve(root, filePath);
    if (abs !== root && !abs.startsWith(root + sep)) {
      throw new Error(`filePath is outside repoRoot: ${filePath}`);
    }
    const content = readFileSync(abs, 'utf-8');
    const plugin = getPluginForFile(abs);

    let source: SkeletonResult['source'];
    let entries: SkeletonEntry[];
    if (plugin?.skeleton) {
      source = 'signatures';
      entries = plugin.skeleton(abs, content);
    } else {
      source = 'graph_nodes';
      entries = this.getStore(repoRoot)
        .getNodesByFile(abs)
        .filter((n) => n.kind !== NodeKind.File)
        .sort((a, b) => (a.lineStart ?? 0) - (b.lineStart ?? 0))
        .map((n) => ({
          lineStart: n.lineStart ?? 0,
          lineEnd: n.lineEnd ?? n.lineStart ?? 0,
          depth: 0,
          signature: `${n.kind.toLowerCase()} ${n.name}`,
        }));
    }

    const body = entries
      .map((e) => {
        const lines = e.lineEnd > e.lineStart ? `${e.lineStart}-${e.lineEnd}` : `${e.lineStart}`;
        return `${'  '.repeat(e.depth)}L${lines} ${e.signature}`;
      })
      .join('\n');
    const originalChars = content.length;
    const skeletonChars = body.length;
    const saved =
      originalChars > 0
        ? (((originalChars - skeletonChars) / originalChars) * 100).toFixed(1)
        : '0';
    const rel = abs.slice(root.length + 1);
    const header =
      `원본 ${originalChars.toLocaleString('en-US')}자 → ${skeletonChars.toLocaleString('en-US')}자 ` +
      `(${saved}% 줄임) — ${rel}` +
      (source === 'graph_nodes' ? ' [시그니처 미지원 언어라 그래프 노드 이름만]' : '');
    const text = entries.length > 0 ? `${header}\n${body}` : `${header}\n(선언 없음)`;

    return { filePath: abs, source, entries, originalChars, skeletonChars, text };
  }

  /**
   * Returns statistics about the code graph.
   */
  stats(repoRoot: string): CodeGraphStats {
    const dbPath = this.getDbPath(repoRoot);
    const store = this.getStore(repoRoot);
    return store.getStats(dbPath);
  }

  /** 그래프의 노드와 엣지로 hot spot을 판정한다. 문장의 경로는 repoRoot 기준 상대 경로다 */
  hotSpots(repoRoot: string, opts: Omit<HotSpotOptions, 'repoRoot'> = {}): HotSpotReport {
    const store = this.getStore(repoRoot);
    return computeHotSpots(
      store.getNodesByKind(NodeKind.File),
      store.getEdgesByKind(EdgeKind.IMPORTS_FROM),
      { ...opts, repoRoot },
    );
  }

  /** 투어 파일을 고른다. 허브와 위험한 곳은 같은 노드와 엣지로 판정한 hot spot 결과를 그대로 쓴다 */
  tourFiles(
    repoRoot: string,
    opts: Omit<TourSelectOptions, 'repoRoot'> & {
      hotSpots?: Omit<HotSpotOptions, 'repoRoot'>;
    } = {},
  ): { selection: TourSelection; hotSpots: HotSpotReport } {
    const store = this.getStore(repoRoot);
    const nodes = store.getNodesByKind(NodeKind.File);
    const edges = store.getEdgesByKind(EdgeKind.IMPORTS_FROM);
    const { hotSpots: hotSpotOpts, ...selectOpts } = opts;
    const hotSpots = computeHotSpots(nodes, edges, { ...hotSpotOpts, repoRoot });
    return {
      selection: selectTourFiles(nodes, edges, hotSpots, { ...selectOpts, repoRoot }),
      hotSpots,
    };
  }

  /**
   * Checks if a code-graph.db exists for the given repo root.
   */
  dbExists(repoRoot: string): boolean {
    return existsSync(this.getDbPath(repoRoot));
  }

  /**
   * Returns all unique file paths present in the code graph, sorted alphabetically.
   * Use this instead of the `searchByKeywords(repoRoot, [''])` anti-pattern.
   */
  listAllFiles(repoRoot: string): string[] {
    const store = this.getStore(repoRoot);
    const files = new Set<string>();
    for (const node of store.getAllNodes()) {
      files.add(node.filePath);
    }
    return [...files].sort();
  }

  /**
   * Search for files whose paths or node names contain any of the given keywords.
   * Returns unique file paths sorted by match count descending.
   */
  searchByKeywords(repoRoot: string, keywords: string[]): string[] {
    const cleaned = keywords.map((k) => k.trim()).filter((k) => k.length > 0);
    if (cleaned.length === 0) return [];
    const store = this.getStore(repoRoot);
    const nodes = store.getAllNodes();
    const lower = cleaned.map((k) => k.toLowerCase());

    const scoreMap = new Map<string, number>();
    for (const node of nodes) {
      const fileLower = node.filePath.toLowerCase();
      const nameLower = node.name.toLowerCase();
      let score = 0;
      for (const kw of lower) {
        if (fileLower.includes(kw) || nameLower.includes(kw)) {
          score++;
        }
      }
      if (score > 0) {
        const prev = scoreMap.get(node.filePath) ?? 0;
        scoreMap.set(node.filePath, Math.max(prev, score));
      }
    }

    return [...scoreMap.entries()].sort((a, b) => b[1] - a[1]).map(([filePath]) => filePath);
  }

  /**
   * Semantic search: embed query, compute cosine similarity against stored embeddings.
   * Returns file paths sorted by similarity descending.
   */
  async searchBySemantic(repoRoot: string, query: string, topK = 10): Promise<ScoredFile[]> {
    const store = this.getStore(repoRoot);
    const allEmbeddings = store.getAllEmbeddings();
    if (allEmbeddings.length === 0) return [];

    // Lazy-load LocalEmbeddingProvider
    const { LocalEmbeddingProvider } = await import('#core/llm/local-embedding.js');
    const provider = new LocalEmbeddingProvider();

    // Embed the query
    const queryVectors = await provider.embed([query]);
    const queryVector = queryVectors[0];
    if (!queryVector) return [];

    // Compute cosine similarity for each stored embedding
    const scored: ScoredFile[] = [];
    for (const stored of allEmbeddings) {
      const storedVec = new Float32Array(
        stored.embedding.buffer,
        stored.embedding.byteOffset,
        stored.embedding.byteLength / 4,
      );
      const score = cosineSimilarity(queryVector, Array.from(storedVec));
      scored.push({ filePath: stored.filePath, score });
    }

    // Deduplicate by filePath (keep max score), sort descending
    const dedupMap = new Map<string, number>();
    for (const s of scored) {
      const prev = dedupMap.get(s.filePath) ?? -Infinity;
      if (s.score > prev) dedupMap.set(s.filePath, s.score);
    }

    return [...dedupMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, topK)
      .map(([filePath, score]) => ({ filePath, score }));
  }

  /**
   * Hybrid search: parallel keyword + semantic search, merged with RRF.
   * Falls back to keyword-only if semantic fails or no embeddings exist.
   */
  async searchByHybrid(repoRoot: string, query: string, topK = 10): Promise<string[]> {
    const { reciprocalRankFusion } = await import('./rrf.js');

    const keywords = query
      .split(/\s+/)
      .filter((w) => w.length > 2)
      .slice(0, 5);

    const keywordResults = this.searchByKeywords(repoRoot, keywords).map((filePath, idx) => ({
      filePath,
      score: 1 / (idx + 1),
    }));

    let semanticResults: ScoredFile[] = [];
    try {
      semanticResults = await this.searchBySemantic(repoRoot, query, topK * 2);
    } catch {
      // fallback: keyword only
    }

    if (semanticResults.length === 0) {
      return keywordResults.slice(0, topK).map((r) => r.filePath);
    }

    const merged = reciprocalRankFusion([keywordResults, semanticResults]);
    return merged.slice(0, topK).map((r) => r.filePath);
  }

  /**
   * Build embeddings for all file nodes in the code graph.
   * Runs after build() to generate semantic search vectors.
   */
  async buildEmbeddings(
    repoRoot: string,
    opts: EmbeddingBuildOptions = {},
  ): Promise<EmbeddingBuildResult> {
    const start = Date.now();
    const store = this.getStore(repoRoot);
    const { summaryProvider = null, batchSize = 32, mode = 'full' } = opts;

    // Lazy-load LocalEmbeddingProvider only when needed
    let embeddingProvider = opts.embeddingProvider;
    if (!embeddingProvider) {
      const { LocalEmbeddingProvider } = await import('#core/llm/local-embedding.js');
      embeddingProvider = new LocalEmbeddingProvider();
    }

    // Collect File nodes only (one embedding per file)
    const fileNodes = store.getAllNodes().filter((n) => n.kind === NodeKind.File);

    // Build list of nodes that need (re-)embedding
    const toEmbed: { nodeId: string; filePath: string; text: string }[] = [];

    for (const node of fileNodes) {
      if (mode === 'incremental') {
        const existing = store.getEmbedding(node.id);
        if (existing && existing.modelId === embeddingProvider.modelId) continue;
      }

      let text: string;
      if (summaryProvider) {
        try {
          const code = readFileSync(node.filePath, 'utf-8');
          const summary = await summaryProvider.summarize(node.filePath, code);
          text = summary ?? `${node.name} ${node.filePath}`;
        } catch {
          text = `${node.name} ${node.filePath}`;
        }
      } else {
        text = `${node.name} ${node.filePath}`;
      }

      toEmbed.push({ nodeId: node.id, filePath: node.filePath, text });
    }

    // Batch embed
    let embeddingsBuilt = 0;
    for (let i = 0; i < toEmbed.length; i += batchSize) {
      const batch = toEmbed.slice(i, i + batchSize);
      const texts = batch.map((e) => e.text);

      try {
        const vectors = await embeddingProvider.embed(texts);
        const now = Date.now();

        for (let j = 0; j < batch.length; j++) {
          const entry = batch[j];
          const vector = vectors[j];
          if (!entry || !vector) continue;

          const float32 = new Float32Array(vector);
          store.upsertEmbedding({
            nodeId: entry.nodeId,
            filePath: entry.filePath,
            embedding: Buffer.from(float32.buffer),
            modelId: embeddingProvider.modelId,
            createdAt: now,
          });
          embeddingsBuilt++;
        }
      } catch {
        // Skip failed batch, continue with next
      }
    }

    return { embeddingsBuilt, timeTakenMs: Date.now() - start };
  }

  /**
   * Close all open database connections.
   */
  close(): void {
    for (const store of this.storeCache.values()) {
      store.close();
    }
    this.storeCache.clear();
  }

  private getGitChangedFiles(repoRoot: string, base: string): string[] {
    try {
      const output = execSync(`git diff --name-only ${base}`, {
        cwd: repoRoot,
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      return output
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((f) => resolve(repoRoot, f));
    } catch {
      // Not a git repo or no changes — return empty
      return [];
    }
  }

  /** 그래프에 노드가 있는 파일 수. stats()는 노드와 엣지 수, DB 크기까지 읽어서 파일 수만 필요하면 이쪽을 쓴다 */
  fileCount(repoRoot: string): number {
    return this.getStore(repoRoot).countFiles();
  }
}

// Singleton for shared use across MCP tools
export const codeGraphEngine = new CodeGraphEngine();

// ─── Helpers ─────────────────────────────────────────────────────

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const ai = a[i] ?? 0;
    const bi = b[i] ?? 0;
    dot += ai * bi;
    normA += ai * ai;
    normB += bi * bi;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
