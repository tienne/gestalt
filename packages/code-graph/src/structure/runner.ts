import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { diffStructureSets, type StructureDiff } from './diff.js';
import type { ComparisonRules } from './comparison-rules.js';
import type { Extractor, ExtractorOverride } from './extractor.js';
import { filterPaths, matchesAny } from './path-match.js';
import {
  changedFilesBetween,
  gitRefSource,
  openRepoSource,
  type RepoSource,
} from './repo-source.js';
import { emptyReport, type ExtractionReport } from './report.js';
import { canonicalJson, normalizeDocument, parseDocument, serializeDocument } from './serialize.js';
import {
  openToolchainSession,
  systemToolchainEnv,
  type ToolchainEnv,
  type ToolchainSession,
} from './toolchain.js';
import type { TrustPolicy } from './trust.js';
import type { StructureDocument } from './types.js';

/** 커밋 시점 추출 결과를 다시 쓰는 저장소 */
export interface StructureCache {
  read(key: string): StructureDocument | undefined;
  write(key: string, doc: StructureDocument): void;
}

/** 레포 안 캐시 위치. `.gestalt/`는 gitignore에 있다 */
export function structureCacheDir(repoRoot: string): string {
  return join(repoRoot, '.gestalt', 'structure', 'cache');
}

/** 파일 캐시. 키 하나가 JSON 파일 하나다. 깨진 파일은 없는 것으로 보고 다시 뽑는다 */
export function fileStructureCache(dir: string): StructureCache {
  const pathOf = (key: string) => join(dir, `${key}.json`);
  return {
    read(key) {
      try {
        return parseDocument(readFileSync(pathOf(key), 'utf-8'));
      } catch {
        // 없거나 깨졌거나 형식 버전이 다르면 다시 뽑는다
        return undefined;
      }
    },
    write(key, doc) {
      const target = pathOf(key);
      mkdirSync(dirname(target), { recursive: true });
      const tmp = `${target}.${process.pid}.tmp`;
      writeFileSync(tmp, serializeDocument(doc));
      renameSync(tmp, target);
    },
  };
}

export interface RunExtractorsOptions {
  extractors: readonly Extractor[];
  /** 추출기 ID별 sources 덮어쓰기와 옵션 */
  overrides?: Readonly<Record<string, ExtractorOverride>>;
  /** 커밋 시점에만 쓴다. 작업 트리는 캐시하지 않는다 */
  cache?: StructureCache;
  /**
   * 주면 이 파일 중 하나라도 sources에 걸린 추출기만 돈다. 나머지는 notAffected에 남는다.
   * 두 시점 비교에서 바뀐 게 없는 구조를 다시 뽑지 않으려는 것이다
   */
  changedFiles?: readonly string[];
  /**
   * 툴체인을 실제로 돌리는 추출기를 전부 믿는다. `--trust`와 같다.
   * 이것도 trust도 없으면 그런 추출기는 skipped에 untrusted로 남는다
   */
  allowToolchain?: boolean;
  /** 추출기별 신뢰 판정. 기억한 신뢰를 쓰려면 storedTrust를 넘긴다 */
  trust?: TrustPolicy;
  /** 툴체인을 찾고 돌리는 환경. 기본은 시스템 PATH */
  toolchainEnv?: ToolchainEnv;
}

export interface ExtractionResult {
  /** 돈 추출기의 문서. 추출기 ID 순 */
  documents: StructureDocument[];
  report: ExtractionReport;
}

interface ResolvedExtractor {
  extractor: Extractor;
  sources: readonly string[];
  exclude: readonly string[];
  options: Record<string, unknown>;
}

function resolveExtractor(ex: Extractor, override?: ExtractorOverride): ResolvedExtractor {
  return {
    extractor: ex,
    sources: override?.sources ?? ex.sources,
    exclude: override?.exclude ?? ex.exclude ?? [],
    options: override?.options ?? {},
  };
}

/**
 * 같은 커밋, 같은 추출기 버전, 같은 설정이면 같은 키. 추출기가 cacheInputs를 내면 그것도 같아야
 * 한다. 내장 추출기는 이 칸이 없어 예전 키가 그대로 맞는다
 */
function cacheKey(r: ResolvedExtractor, source: RepoSource, commit: string): string {
  const inputs = r.extractor.cacheInputs?.(source);
  const settings = createHash('sha256')
    .update(
      canonicalJson({
        sources: r.sources,
        exclude: r.exclude,
        options: r.options,
        ...(inputs === undefined ? {} : { inputs }),
      }),
    )
    .digest('hex')
    .slice(0, 12);
  return `${r.extractor.id}/${commit}-v${r.extractor.version}-${settings}`;
}

function elapsed(start: number): number {
  return Math.round(performance.now() - start);
}

/**
 * 한 시점에서 추출기를 돈다. 추출기 하나가 던져도 나머지는 계속 돌고 그 추출기만
 * errors에 남는다. 문서와 리포트를 함께 돌려준다
 */
export async function runExtractors(
  source: RepoSource,
  opts: RunExtractorsOptions,
): Promise<ExtractionResult> {
  const report = emptyReport(source.point);
  const documents: StructureDocument[] = [];
  const totalStart = performance.now();
  const allFiles = source.listFiles();
  const env = opts.toolchainEnv ?? systemToolchainEnv;
  let session: ToolchainSession | undefined;

  try {
    for (const ex of opts.extractors) {
      const r = resolveExtractor(ex, opts.overrides?.[ex.id]);
      const files = filterPaths(allFiles, r.sources, r.exclude);
      if (files.length === 0 || (ex.isConfigured && !ex.isConfigured(r.options))) {
        report.notApplicable.push(ex.id);
        continue;
      }
      if (
        opts.changedFiles &&
        !opts.changedFiles.some((p) => matchesAny(p, r.sources) && !matchesAny(p, r.exclude))
      ) {
        report.notAffected.push(ex.id);
        continue;
      }
      const executes = ex.riskTier === 'toolchain' && (ex.executesToolchain?.(r.options) ?? true);
      if (executes) {
        const command = ex.toolchainCommand?.(r.options) ?? ex.toolchain ?? ex.id;
        if (!opts.allowToolchain && !((await opts.trust?.(ex, r.options, source)) ?? false)) {
          report.skipped.push({ id: ex.id, reason: 'untrusted', detail: command });
          continue;
        }
        if (!env.available(command, source.root)) {
          report.warnings.push({ id: ex.id, message: `${command}를 찾을 수 없어 건너뜁니다` });
          report.skipped.push({ id: ex.id, reason: 'toolchain-missing', detail: command });
          continue;
        }
        session ??= openToolchainSession(source, env);
      }

      const start = performance.now();
      const key = source.commit && opts.cache ? cacheKey(r, source, source.commit) : undefined;
      const cached = key ? opts.cache!.read(key) : undefined;
      if (cached && cached.extractor === ex.id) {
        documents.push(cached);
        report.ran.push({
          id: ex.id,
          durationMs: elapsed(start),
          cacheHit: true,
          itemCount: cached.items.length,
          relationCount: cached.relations.length,
        });
        continue;
      }

      try {
        source.prefetch?.(files);
        const raw = await ex.extract({
          source,
          files,
          options: r.options,
          ...(executes && session ? { toolchain: session.context } : {}),
        });
        const doc = normalizeDocument(ex.id, raw);
        if (key) opts.cache!.write(key, doc);
        documents.push(doc);
        report.ran.push({
          id: ex.id,
          durationMs: elapsed(start),
          cacheHit: false,
          itemCount: doc.items.length,
          relationCount: doc.relations.length,
        });
      } catch (e) {
        report.errors.push({ id: ex.id, message: e instanceof Error ? e.message : String(e) });
      }
    }
  } finally {
    session?.dispose();
  }

  report.totalDurationMs = elapsed(totalStart);
  return { documents, report };
}

export interface ExtractAtOptions extends Omit<RunExtractorsOptions, 'changedFiles'> {
  /** 비우면 작업 트리 */
  ref?: string;
}

/** 한 시점에서 sources가 맞는 추출기를 전부 돈다 */
export function extractAt(repoRoot: string, opts: ExtractAtOptions): Promise<ExtractionResult> {
  return runExtractors(openRepoSource(repoRoot, opts.ref), opts);
}

export interface CompareOptions extends Omit<RunExtractorsOptions, 'changedFiles'> {
  base: string;
  /** 비우면 작업 트리와 비교한다 */
  head?: string;
  /** 이름 바뀜과 위험 변경 규칙. 비우면 ID로만 비교한다 */
  rules?: ComparisonRules;
}

export interface CompareResult {
  base: ExtractionResult;
  head: ExtractionResult;
  /** 바뀐 파일이 sources에 걸린 추출기의 비교 결과. 추출기 ID 순 */
  diffs: StructureDiff[];
  changedFiles: string[];
}

/**
 * 두 시점을 비교한다. 바뀐 파일이 sources에 걸린 추출기만 양쪽에서 돌고
 * base 커밋 결과는 캐시를 다시 쓴다. 한쪽에서만 맞는 추출기는 다른 쪽을 빈 문서로 본다
 */
export async function compareAt(repoRoot: string, opts: CompareOptions): Promise<CompareResult> {
  const changedFiles = changedFilesBetween(repoRoot, opts.base, opts.head);
  const run = { ...opts, changedFiles };
  const base = await runExtractors(gitRefSource(repoRoot, opts.base), run);
  const head = await runExtractors(openRepoSource(repoRoot, opts.head), run);
  // 한쪽에서 오류가 난 추출기는 비교하면 전부 추가나 삭제로 보이므로 뺀다
  const failed = new Set([...base.report.errors, ...head.report.errors].map((e) => e.id));
  const diffs = diffStructureSets(
    base.documents.filter((d) => !failed.has(d.extractor)),
    head.documents.filter((d) => !failed.has(d.extractor)),
    opts.rules,
  );
  return { base, head, diffs, changedFiles };
}
