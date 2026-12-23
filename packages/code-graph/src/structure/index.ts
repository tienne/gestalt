import { checkDeterminismAt, type DeterminismReport } from './determinism.js';
import { countChanges, isEmptyDiff, type StructureDiff } from './diff.js';
import { createBuiltinRegistry } from './extractors/index.js';
import { collectModuleExports, type ModuleExport } from './extractors/ts-public-api.js';
import type { ExtractorRegistry } from './registry.js';
import { formatTimings, type ExtractionReport } from './report.js';
import {
  compareAt,
  extractAt,
  fileStructureCache,
  structureCacheDir,
  type CompareResult,
  type ExtractionResult,
} from './runner.js';
import { gitRefSource, withoutSymlinks, workingTreeSource } from './repo-source.js';
import { storedTrust, type TrustPolicy } from './trust.js';
import { matchesAny } from './path-match.js';
import { sweepCommits, type SweepOptions, type SweepResult } from './sweep.js';
import {
  createUserExtractor,
  readStructureConfig,
  type StructureConfig,
} from './user-extractor.js';
import {
  checkStructureRulesAt,
  compareStructureWithRules,
  summarizeStructureChanges,
  type CheckRulesResult,
  type RuledComparison,
} from './summarize.js';
import { assessStructureRisk, type StructureRiskResult } from './risk-assessment.js';
import {
  shortStructureRef,
  structureSummarySections,
  structureSummaryTitleLine,
  type StructureChangeSummary,
} from '#core/core/structure-summary.js';
import { DEFAULT_RULES_PATH } from './rules-file.js';
import { formatViolation } from './structure-rules.js';
import {
  adoptSnapshots,
  checkSnapshots,
  updateSnapshots,
  type SnapshotResult,
} from './snapshot.js';

export * from './types.js';
export * from './stable-id.js';
export * from './serialize.js';
export * from './diff.js';
export * from './extractor.js';
export * from './registry.js';
export * from './report.js';
export * from './runner.js';
export * from './determinism.js';
export * from './snapshot.js';
export * from './repo-source.js';
export * from './trust.js';
export * from './trust-admin.js';
export * from './user-extractor.js';
export * from './render/index.js';
export * from './sweep.js';
export * from './bookmarks.js';
export * from './rules-file.js';
export * from './comparison-rules.js';
export * from './structure-rules.js';
export * from './change-summary.js';
export * from './summarize.js';
export * from './risk-assessment.js';
export { builtinExtractors, createBuiltinRegistry } from './extractors/index.js';
export type { ModuleExport } from './extractors/ts-public-api.js';

/** CLI와 MCP가 같이 받는 공통 인자 */
export interface StructureCommandOptions {
  /** 고를 추출기 ID. 비우면 레지스트리 전부 */
  extractors?: readonly string[];
  /** 커밋 시점 캐시를 쓰지 않는다 */
  noCache?: boolean;
  /** 기본은 내장 레지스트리에 등록 파일의 사용자 추출기를 더한 것 */
  registry?: ExtractorRegistry;
  /** 기본은 레포의 등록 파일(STRUCTURE_CONFIG_PATH) */
  config?: StructureConfig;
  /** 툴체인을 돌리는 추출기를 전부 믿는다. `--trust` */
  allowToolchain?: boolean;
  /** 기본은 기억한 신뢰만 믿는다. 사람에게 물으려면 promptingTrust를 넘긴다 */
  trust?: TrustPolicy;
}

/** 내장 추출기에 등록 파일의 사용자 추출기를 더한 레지스트리. ID가 겹치면 던진다 */
export function structureRegistry(config: StructureConfig): ExtractorRegistry {
  const registry = createBuiltinRegistry();
  for (const spec of config.userExtractors) registry.register(createUserExtractor(spec));
  return registry;
}

function prepare(repoRoot: string, opts: StructureCommandOptions) {
  const config = opts.config ?? readStructureConfig(repoRoot);
  const registry = opts.registry ?? structureRegistry(config);
  const unknown = Object.keys(config.overrides).filter((id) => !registry.get(id));
  if (unknown.length > 0) {
    throw new Error(`등록 파일의 extractors에 모르는 추출기가 있습니다: ${unknown.join(', ')}`);
  }
  const ids = opts.extractors && opts.extractors.length > 0 ? opts.extractors : undefined;
  const extractors = registry.select(ids);
  return {
    registry,
    run: {
      extractors,
      overrides: config.overrides,
      allowToolchain: opts.allowToolchain ?? false,
      trust: opts.trust ?? storedTrust(repoRoot),
    },
  };
}

function cacheFor(repoRoot: string, opts: StructureCommandOptions) {
  return opts.noCache ? undefined : fileStructureCache(structureCacheDir(repoRoot));
}

export interface ExtractorInfo {
  id: string;
  family: string;
  riskTier: string;
  description: string;
  sources: readonly string[];
  version: number;
}

export function listStructureExtractors(registry = createBuiltinRegistry()): ExtractorInfo[] {
  return registry.list().map((ex) => ({
    id: ex.id,
    family: ex.family,
    riskTier: ex.riskTier,
    description: ex.description,
    sources: ex.sources,
    version: ex.version,
  }));
}

export function structureExtract(
  repoRoot: string,
  opts: StructureCommandOptions & { ref?: string },
): Promise<ExtractionResult> {
  return extractAt(repoRoot, {
    ...prepare(repoRoot, opts).run,
    ref: opts.ref,
    cache: cacheFor(repoRoot, opts),
  });
}

/**
 * includes가 고른 TS, JS 파일이 내보내는 이름. 공개 API 추출은 패키지 진입점에서 닿는 것만 내서
 * 내부 모듈의 export는 이걸로 본다. ref를 비우면 작업 트리다
 */
export function structureModuleExports(
  repoRoot: string,
  opts: { ref?: string; includes: (path: string) => boolean },
): ModuleExport[] {
  const source = opts.ref
    ? gitRefSource(repoRoot, opts.ref)
    : withoutSymlinks(workingTreeSource(repoRoot), repoRoot);
  return collectModuleExports(source, opts.includes);
}

/** 규칙 없이 ID로만 비교한다. 커밋을 하나씩 훑는 sweep과 한 추출기만 그리는 그림 투영이 쓴다 */
export function structureCompare(
  repoRoot: string,
  opts: StructureCommandOptions & { base: string; head?: string },
): Promise<CompareResult> {
  return compareAt(repoRoot, {
    ...prepare(repoRoot, opts).run,
    base: opts.base,
    head: opts.head,
    cache: cacheFor(repoRoot, opts),
  });
}

/**
 * `structure diff`. 리뷰 요약과 같은 길로 head 시점의 rules.yaml(없으면 기본 위험 규칙)을 걸어
 * 비교하고 요약과 새 의존 금지 위반을 같이 낸다
 */
export function structureDiff(
  repoRoot: string,
  opts: StructureCommandOptions & { base: string; head?: string; rulesPath?: string },
): Promise<RuledComparison> {
  return compareStructureWithRules(repoRoot, {
    base: opts.base,
    head: opts.head,
    rulesPath: opts.rulesPath,
    ...prepare(repoRoot, opts).run,
    cache: cacheFor(repoRoot, opts),
  });
}

export interface StructureSourceMatcher {
  id: string;
  family: string;
  description: string;
  /** 레포 루트 기준 경로가 이 추출기의 sources에 걸리고 exclude에 안 걸리면 true */
  matches(path: string): boolean;
}

/**
 * 등록 파일 설정을 반영한 추출기별 경로 판정. 옵션이 필요한데 안 채운 추출기(isConfigured가 false)는 뺀다.
 * 그림 후보 추천처럼 "이 파일이 어느 구조를 건드리나"만 볼 때 쓴다
 */
export function structureSourceMatchers(
  repoRoot: string,
  opts: Pick<StructureCommandOptions, 'config' | 'registry' | 'extractors'> = {},
): StructureSourceMatcher[] {
  const config = opts.config ?? readStructureConfig(repoRoot);
  const registry = opts.registry ?? structureRegistry(config);
  const ids = opts.extractors && opts.extractors.length > 0 ? opts.extractors : undefined;
  const out: StructureSourceMatcher[] = [];
  for (const ex of registry.select(ids)) {
    const override = config.overrides[ex.id];
    const sources = override?.sources ?? ex.sources;
    const exclude = override?.exclude ?? ex.exclude ?? [];
    if (ex.isConfigured && !ex.isConfigured(override?.options ?? {})) continue;
    out.push({
      id: ex.id,
      family: ex.family,
      description: ex.description,
      matches: (path) => matchesAny(path, sources) && !matchesAny(path, exclude),
    });
  }
  return out;
}

/** 커밋 범위를 한 커밋씩 첫 부모와 비교해 구조 변경이 큰 순으로 낸다 */
export function structureSweep(
  repoRoot: string,
  opts: StructureCommandOptions & SweepOptions,
): Promise<SweepResult> {
  return sweepCommits(repoRoot, opts, (base, head) =>
    structureCompare(repoRoot, { ...opts, base, head }),
  );
}

/** 리뷰와 Evaluate가 그리는 구조 변경 요약. rules.yaml이 있으면 이름 바뀜, 위험, 의존 금지 규칙을 건다 */
export function structureSummary(
  repoRoot: string,
  opts: StructureCommandOptions & { base: string; head?: string; rulesPath?: string },
): Promise<StructureChangeSummary | undefined> {
  return summarizeStructureChanges(repoRoot, {
    base: opts.base,
    head: opts.head,
    rulesPath: opts.rulesPath,
    ...prepare(repoRoot, opts).run,
    cache: cacheFor(repoRoot, opts),
  });
}

/**
 * 승인 게이트와 리뷰 리포트가 쓰는 위험 등급. `structure diff`와 달리 규칙과 추출기 등록을 base에서
 * 읽는다. 추출기 신뢰는 다른 명령과 같이 기억한 것만 믿는다. 실패하면 던지지 않고 unknown을 낸다
 */
export function structureRisk(
  repoRoot: string,
  opts: StructureCommandOptions & { base: string; head?: string },
): Promise<StructureRiskResult> {
  return assessStructureRisk(repoRoot, {
    base: opts.base,
    head: opts.head,
    run: (config) => ({
      ...prepare(repoRoot, { ...opts, config: opts.config ?? config }).run,
      cache: cacheFor(repoRoot, opts),
    }),
  });
}

/** 규칙 검사 명령. base를 주면 그 시점에 이미 있던 위반은 뺀다 */
export function structureRules(
  repoRoot: string,
  opts: StructureCommandOptions & { ref?: string; base?: string; rulesPath?: string },
): Promise<CheckRulesResult> {
  return checkStructureRulesAt(repoRoot, {
    ref: opts.ref,
    base: opts.base,
    rulesPath: opts.rulesPath,
    ...prepare(repoRoot, opts).run,
    cache: cacheFor(repoRoot, opts),
  });
}

/** 규칙 검사 결과. 위반마다 금지된 의존이 지나간 경로를 한 줄로 적는다 */
export function formatRulesCheck(result: CheckRulesResult): string {
  if (!result.source) return `규칙 파일이 없다 (${DEFAULT_RULES_PATH})`;
  const scope = result.base
    ? `${shortStructureRef(result.base)} → ${shortStructureRef(result.point)}에서 새로 생긴`
    : `${shortStructureRef(result.point)}의`;
  const head = `${result.source}: 의존 금지 규칙 ${result.ruleCount}개, ${scope} 위반 ${result.violations.length}개`;
  const lines = [head, ...result.violations.map((v) => `- ${formatViolation(v)}`)];
  for (const e of result.errors) lines.push(`오류 ${e.id}: ${e.message}`);
  return lines.join('\n');
}

export function structureDeterminism(
  repoRoot: string,
  opts: StructureCommandOptions & { ref?: string },
): Promise<DeterminismReport> {
  return checkDeterminismAt(repoRoot, { ...prepare(repoRoot, opts).run, ref: opts.ref });
}

export type SnapshotMode = 'adopt' | 'check' | 'update';

export function structureSnapshot(
  repoRoot: string,
  mode: SnapshotMode,
  opts: StructureCommandOptions & { dir?: string },
): Promise<SnapshotResult> {
  const { registry, run } = prepare(repoRoot, opts);
  const base = { ...run, dir: opts.dir, cache: cacheFor(repoRoot, opts) };
  if (mode === 'adopt') return adoptSnapshots(repoRoot, base);
  if (mode === 'check') return checkSnapshots(repoRoot, base);
  return updateSnapshots(repoRoot, { ...base, knownIds: registry.list().map((ex) => ex.id) });
}

// ── 사람이 읽는 출력 ──

/** 추출기별 시간 줄. 시간으로 통과와 실패를 가르지 않고 기록만 한다 */
export function formatReport(report: ExtractionReport): string {
  const lines = [`시점 ${report.point}  전체 ${report.totalDurationMs}ms`];
  lines.push(...formatTimings(report).map((l) => `  ${l}`));
  if (report.notApplicable.length > 0) {
    lines.push(`  해당 파일 없음: ${report.notApplicable.join(', ')}`);
  }
  if (report.notAffected.length > 0) {
    lines.push(`  바뀐 파일과 무관: ${report.notAffected.join(', ')}`);
  }
  return lines.join('\n');
}

export function formatDiff(diff: StructureDiff): string {
  const r = diff.relations;
  const lines = [
    `${diff.extractor}  추가 ${diff.added.length}  삭제 ${diff.removed.length}  수정 ${diff.modified.length}  이름 바뀜 ${diff.renamed.length}  관계 +${r.added.length} -${r.removed.length} ~${r.modified.length}${diff.riskLevel === 'none' ? '' : `  위험 ${diff.riskLevel}`}`,
  ];
  for (const risk of diff.risks) {
    lines.push(
      `  ! [${risk.level}] ${risk.rule}: ${risk.type} ${risk.id}${risk.reason ? ` (${risk.reason})` : ''}`,
    );
  }
  for (const rename of diff.renamed) {
    lines.push(`  > ${rename.before.id} -> ${rename.after.id} (${rename.rule})`);
  }
  for (const item of diff.added) lines.push(`  + ${item.id}`);
  for (const item of diff.removed) lines.push(`  - ${item.id}`);
  for (const change of diff.modified) {
    lines.push(`  ~ ${change.id} (${change.changedFields.join(', ')})`);
  }
  for (const rel of r.added) lines.push(`  + ${rel.id}`);
  for (const rel of r.removed) lines.push(`  - ${rel.id}`);
  for (const change of r.modified) {
    lines.push(`  ~ ${change.id} (${change.changedFields.join(', ')})`);
  }
  return lines.join('\n');
}

export function formatCompare(result: CompareResult | RuledComparison): string {
  const ruled = 'compare' in result ? result : undefined;
  const compare = ruled ? ruled.compare : (result as CompareResult);
  const changed = compare.diffs.filter((d) => !isEmptyDiff(d));
  const total = changed.reduce((n, d) => n + countChanges(d), 0);
  const lines = [`바뀐 파일 ${compare.changedFiles.length}개, 구조 변경 ${total}개`];
  if (ruled) lines.push(...formatRuledHead(ruled));
  for (const d of changed) lines.push(formatDiff(d));
  lines.push(
    '',
    '[base]',
    formatReport(compare.base.report),
    '[head]',
    formatReport(compare.head.report),
  );
  return lines.join('\n');
}

/**
 * 규칙을 건 비교의 머리. 어떤 규칙을 걸었는지, 요약 한 줄, 공개 API 깨짐과 의존 방향 변화,
 * 규칙 위반 절, 규칙 오류를 적는다. 나머지 변경은 아래 추출기별 줄에 이미 나온다
 */
function formatRuledHead(ruled: RuledComparison): string[] {
  const rules = ruled.rulesSource
    ? `규칙 ${ruled.rulesSource}`
    : `규칙 파일 없음, 기본 위험 규칙만 건다 (${DEFAULT_RULES_PATH})`;
  const lines = [rules, `요약 ${structureSummaryTitleLine(ruled.summary)}`];
  for (const sec of structureSummarySections(ruled.summary)) {
    if (sec.title === '나머지') continue;
    lines.push(`[${sec.title}]`, ...sec.lines.map((l) => `  - ${l}`));
    if (sec.hidden > 0) lines.push(`  - 외 ${sec.hidden}개`);
  }
  for (const e of ruled.rulesErrors) lines.push(`오류 ${e.id}: ${e.message}`);
  return lines;
}

export function formatDeterminism(result: DeterminismReport): string {
  const lines = [`determinism ${result.ok ? '통과' : '실패'} (${result.point})`];
  for (const r of result.results) {
    if (r.ok) {
      lines.push(`  ${r.extractor}  같음  ${r.bytes}바이트`);
      continue;
    }
    lines.push(`  ${r.extractor}  다름${r.error ? `: ${r.error}` : ''}`);
    if (r.firstDifference) {
      lines.push(`    ${r.firstDifference.offset}번째 글자부터 어긋남`);
      lines.push(`    1차: ${JSON.stringify(r.firstDifference.first)}`);
      lines.push(`    2차: ${JSON.stringify(r.firstDifference.second)}`);
    }
  }
  lines.push(formatReport(result.report));
  return lines.join('\n');
}

const SNAPSHOT_LABEL: Record<string, string> = {
  match: '같음',
  changed: '바뀜',
  unadopted: '스냅샷 없음',
  error: '오류',
  skipped: '건너뜀',
};

export function formatSnapshot(mode: SnapshotMode, result: SnapshotResult): string {
  const lines = [`snapshot ${mode} ${result.ok ? '통과' : '실패'}`];
  for (const e of result.entries) {
    lines.push(`  ${e.extractor}  ${SNAPSHOT_LABEL[e.status] ?? e.status}  ${e.path}`);
    if (e.error) lines.push(`    ${e.error}`);
    if (e.diff && mode === 'check') {
      lines.push(
        ...formatDiff(e.diff)
          .split('\n')
          .map((l) => `    ${l}`),
      );
    }
  }
  for (const w of result.written) lines.push(`  썼음 ${w}`);
  for (const r of result.removed) lines.push(`  지움 ${r}`);
  if (mode === 'check' && !result.ok) {
    lines.push('  의도한 변경이면 `gestalt structure snapshot update`로 스냅샷을 갱신한다');
  }
  lines.push(formatReport(result.report));
  return lines.join('\n');
}
