export { CodeGraphEngine, codeGraphEngine, MAX_INLINE_PARSE } from './engine.js';
export { CodeGraphStore, MAX_MATCHED_ROWS } from './storage.js';
export type { CoChangeScan, CoChangeNeighborRow, CoChangePairRow } from './storage.js';
export { computeBlastRadius } from './blast-radius.js';
export { parseNameStatus, gitChangeSet } from './rename-detect.js';
export type { RenameRecord, GitChangeSet } from './rename-detect.js';
export {
  syncCoChange,
  queryCoChange,
  buildCoChangeLookup,
  parseGitLog,
  countPairs,
  scoreNeighbor,
  MAX_FILES_PER_COMMIT,
  MIN_FILES_PER_COMMIT,
  MIN_PAIR_COUNT,
  DEFAULT_MIN_CONFIDENCE,
  DEFAULT_NEIGHBOR_LIMIT,
  DEFAULT_PAIR_LIMIT,
  CONFIDENCE_DECIMALS,
  LIFT_DECIMALS,
} from './cochange.js';
export type { CoChangeQueryOptions, CoChangeSyncOptions, CommitRecord } from './cochange.js';
export { getPluginForFile, pluginRegistry } from './plugins/index.js';
export type {
  CodeGraphNode,
  CodeGraphEdge,
  BlastRadiusResult,
  BlastRadiusNode,
  BlastRadiusOptions,
  BuildOptions,
  BuildResult,
  QueryPattern,
  QueryResult,
  CodeGraphStats,
  AnalyzerPlugin,
  ParseResult,
  ImpactOrigin,
  RankedImpactFile,
  CoChangeNeighbor,
  CoChangePair,
  CoChangeResult,
  CoChangeLookup,
  CoChangeBuildSummary,
  CoChangeMeta,
  CoChangeTuning,
  FreshnessCounts,
  FreshnessReport,
  RefreshOptions,
  SkeletonEntry,
  SkeletonResult,
} from './types.js';
export { detectDrift, RACY_WINDOW_MS } from './freshness.js';
export type { DriftReport, FileStamp } from './freshness.js';
export { acquireLock, tryAcquireLock, LOCK_STALE_MS } from './lock.js';
export type { LockHandle, LockOptions } from './lock.js';
export { NodeKind, EdgeKind } from './types.js';
export { classifyPath, classifyRepoFiles } from './file-classification.js';
export type {
  FileOrigin,
  ClassificationRule,
  FileClassification,
  FileClassificationStats,
  RepoClassification,
} from './file-classification.js';
export { findImportCycles, compareImportCycles } from './cycles.js';
export { comparePaths, fileImportEdges } from './file-imports.js';
export type { FileImportEdge } from './file-imports.js';
export type { ImportCycle, ImportCycleReport, FindImportCyclesOptions } from './cycles.js';
export {
  computeHotSpots,
  repoRelativePath,
  countLines,
  HUB_LIMIT,
  HUB_MIN_FAN_IN,
  LARGE_FILE_LINES,
  HOT_SPOT_LIST_LIMIT,
} from './hot-spots.js';
export type {
  HotSpot,
  HotSpotKind,
  HotSpotCounts,
  HotSpotReport,
  HotSpotOptions,
} from './hot-spots.js';
export { summarizeBlastRing } from './blast-radius.js';
export type { BlastRingSummary } from './blast-radius.js';
export {
  selectTourFiles,
  TOUR_MIN_FILES,
  TOUR_MAX_FILES,
  TOUR_ENTRY_LIMIT,
} from './tour-select.js';
export type {
  TourFile,
  TourFileRole,
  TourEntrySource,
  TourSelection,
  TourSelectOptions,
} from './tour-select.js';
