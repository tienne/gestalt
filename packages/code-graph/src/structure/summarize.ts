import type { StructureChangeSummary } from '#core/core/structure-summary.js';
import { buildStructureChangeSummary, familiesOf } from './change-summary.js';
import { compileComparisonRules, type ComparisonRules } from './comparison-rules.js';
import type { Extractor } from './extractor.js';
import type { ExtractorError } from './report.js';
import { openRepoSource, runGit } from './repo-source.js';
import {
  DEFAULT_RULES_PATH,
  loadRulesFile,
  StructureRuleError,
  type ForbiddenRuleSpec,
  type SensitivePathRuleSpec,
} from './rules-file.js';
import { compareAt, extractAt, type CompareResult, type RunExtractorsOptions } from './runner.js';
import {
  checkStructureRules,
  newViolations,
  type StructureRuleViolation,
} from './structure-rules.js';

/** 추출기 실행에 넘기는 칸. 등록 파일의 덮어쓰기와 툴체인 신뢰까지 그대로 넘긴다 */
export type RunOptions = Pick<
  RunExtractorsOptions,
  'extractors' | 'cache' | 'overrides' | 'allowToolchain' | 'trust'
>;

function runOptions(opts: RunOptions): RunOptions {
  return {
    extractors: opts.extractors,
    cache: opts.cache,
    overrides: opts.overrides,
    allowToolchain: opts.allowToolchain,
    trust: opts.trust,
  };
}

export interface SummarizeStructureOptions extends RunOptions {
  base: string;
  /** 비우면 작업 트리와 비교한다 */
  head?: string;
  /** 규칙 파일 경로. 기본은 `.gestalt-structure/rules.yaml`이고 head 시점에서 읽는다 */
  rulesPath?: string;
  /**
   * 규칙 파일을 읽을 시점. 비우면 head다. 승인을 막는 자리는 base를 넘긴다.
   * head에서 읽으면 검사받는 변경이 자기 규칙을 지우거나 낮출 수 있다
   */
  rulesRef?: string;
}

/** 규칙 파일 오류를 요약 오류 칸에 실을 때 쓰는 ID */
export const RULES_ERROR_ID = 'rules';

interface LoadedRules {
  /** 읽은 규칙 파일 경로. 파일이 없거나 깨졌으면 undefined다 */
  source?: string;
  comparison?: ComparisonRules;
  forbidden: ForbiddenRuleSpec[];
  sensitivePaths: SensitivePathRuleSpec[];
  errors: ExtractorError[];
}

/** 규칙 파일이 없거나 risks 절이 없으면 내장 기본 위험 규칙이 붙는다 */
function loadRules(repoRoot: string, opts: SummarizeStructureOptions): LoadedRules {
  const families = familiesOf(opts.extractors);
  try {
    const file = loadRulesFile(
      openRepoSource(repoRoot, opts.rulesRef ?? opts.head),
      opts.rulesPath ?? DEFAULT_RULES_PATH,
    );
    return {
      ...(file ? { source: file.source } : {}),
      comparison: compileComparisonRules(file, families),
      forbidden: file?.forbidden ?? [],
      sensitivePaths: file?.sensitivePaths ?? [],
      errors: [],
    };
  } catch (e) {
    if (!(e instanceof StructureRuleError)) throw e;
    // 규칙 파일이 깨져도 구조 비교는 낸다. 파일 규칙 없이 기본 위험 규칙만 걸고 오류를 요약에 싣는다
    return {
      comparison: compileComparisonRules(undefined, families),
      forbidden: [],
      sensitivePaths: [],
      errors: [{ id: RULES_ERROR_ID, message: e.message }],
    };
  }
}

async function compareWithRules(
  repoRoot: string,
  opts: SummarizeStructureOptions,
  rules: LoadedRules,
): Promise<{ compare: CompareResult; errors: ExtractorError[] }> {
  const run = {
    base: opts.base,
    head: opts.head,
    ...runOptions(opts),
  };
  try {
    return { compare: await compareAt(repoRoot, { ...run, rules: rules.comparison }), errors: [] };
  } catch (e) {
    // 규칙 식이 어떤 항목에서 평가 중에 깨지면 규칙만 빼고 다시 비교한다
    if (!(e instanceof StructureRuleError) || !rules.comparison) throw e;
    return {
      compare: await compareAt(repoRoot, run),
      errors: [{ id: RULES_ERROR_ID, message: e.message }],
    };
  }
}

/** 규칙을 건 두 시점 비교. 리뷰 요약과 `structure diff`가 같이 쓴다 */
export interface RuledComparison {
  compare: CompareResult;
  /** 이번 변경으로 새로 생긴 의존 금지 규칙 위반 */
  violations: StructureRuleViolation[];
  /** 규칙 파일 경로. 파일이 없거나 깨졌으면 undefined이고 기본 위험 규칙만 걸린다 */
  rulesSource?: string;
  /** 규칙 파일이 깨졌거나 규칙 식이 평가 중에 깨진 자리. 비교는 규칙 없이 계속한다 */
  rulesErrors: ExtractorError[];
  /** 이름 바뀜, 위험, 위반을 묶은 요약 */
  summary: StructureChangeSummary;
}

/** 규칙 파일의 민감 경로까지 실은 비교. 위험 등급을 매길 때만 쓴다 */
export interface RiskComparison extends RuledComparison {
  sensitivePaths: SensitivePathRuleSpec[];
}

/**
 * 두 시점을 head 시점의 rules.yaml(없으면 기본 위험 규칙)로 비교하고 새 위반과 요약까지 낸다.
 * 규칙 파일이 깨져도 비교는 내고 오류를 rulesErrors와 요약 오류 칸에 싣는다
 */
export async function compareStructureWithRules(
  repoRoot: string,
  opts: SummarizeStructureOptions,
): Promise<RuledComparison> {
  const { sensitivePaths: _sensitivePaths, ...result } = await compareForRisk(repoRoot, opts);
  return result;
}

/** compareStructureWithRules와 같은 비교에 민감 경로 규칙을 함께 돌려준다 */
export async function compareForRisk(
  repoRoot: string,
  opts: SummarizeStructureOptions,
): Promise<RiskComparison> {
  const rules = loadRules(repoRoot, opts);
  const { compare, errors } = await compareWithRules(repoRoot, opts, rules);
  const violations =
    rules.forbidden.length > 0
      ? newViolations(
          checkStructureRules(compare.base.documents, rules.forbidden),
          checkStructureRules(compare.head.documents, rules.forbidden),
        )
      : [];
  const summary = buildStructureChangeSummary({
    base: compare.base.report.point,
    head: compare.head.report.point,
    diffs: compare.diffs,
    families: familiesOf(opts.extractors),
    reports: [compare.base.report, compare.head.report],
    violations,
    documents: [...compare.base.documents, ...compare.head.documents],
  });
  const rulesErrors = [...rules.errors, ...errors];
  summary.errors.push(...rulesErrors);
  return {
    compare,
    violations,
    ...(rules.source ? { rulesSource: rules.source } : {}),
    rulesErrors,
    summary,
    sensitivePaths: rules.sensitivePaths,
  };
}

/** 고른 추출기가 두 시점 모두에서 이 레포에 하나도 안 맞는지 */
export function noExtractorApplies(
  compare: CompareResult,
  extractors: readonly Extractor[],
): boolean {
  const headNotApplicable = new Set(compare.head.report.notApplicable);
  const notApplicable = new Set(
    compare.base.report.notApplicable.filter((id) => headNotApplicable.has(id)),
  );
  return extractors.every((ex) => notApplicable.has(ex.id));
}

/**
 * 두 시점을 비교해 리뷰와 Evaluate가 맨 위에 그릴 구조 변경 요약을 만든다.
 * 고른 추출기가 이 레포에 하나도 안 맞으면 undefined다. 그리지 않을 요약이라서다
 */
export async function summarizeStructureChanges(
  repoRoot: string,
  opts: SummarizeStructureOptions,
): Promise<StructureChangeSummary | undefined> {
  const { compare, summary } = await compareStructureWithRules(repoRoot, opts);
  return noExtractorApplies(compare, opts.extractors) ? undefined : summary;
}

export interface CheckRulesOptions extends RunOptions {
  /** 검사할 커밋이나 브랜치. 비우면 작업 트리를 검사하고 규칙 파일도 같은 자리에서 읽는다 */
  ref?: string;
  /** 주면 이 시점에 이미 있던 위반을 빼고 새 위반만 낸다 */
  base?: string;
  rulesPath?: string;
}

export interface CheckRulesResult {
  /** 규칙 파일 경로. 파일이 없으면 undefined다 */
  source?: string;
  /** 검사한 의존 금지 규칙 수 */
  ruleCount: number;
  point: string;
  base?: string;
  violations: StructureRuleViolation[];
  errors: ExtractorError[];
}

/**
 * 한 시점의 구조에 의존 금지 규칙을 건다. 규칙 파일이 깨졌으면 StructureRuleError를 그대로 던진다.
 * 규칙 검사 명령은 요약과 달리 규칙이 본론이라 규칙 없이 넘어갈 수 없다
 */
export async function checkStructureRulesAt(
  repoRoot: string,
  opts: CheckRulesOptions,
): Promise<CheckRulesResult> {
  const file = loadRulesFile(
    openRepoSource(repoRoot, opts.ref),
    opts.rulesPath ?? DEFAULT_RULES_PATH,
  );
  const forbidden = file?.forbidden ?? [];
  const run = runOptions(opts);
  const head = await extractAt(repoRoot, { ...run, ref: opts.ref });
  const result: CheckRulesResult = {
    ...(file ? { source: file.source } : {}),
    ruleCount: forbidden.length,
    point: head.report.point,
    violations: [],
    errors: [...head.report.errors],
  };
  if (forbidden.length === 0) return result;
  const headViolations = checkStructureRules(head.documents, forbidden);
  if (opts.base === undefined) return { ...result, violations: headViolations };
  const base = await extractAt(repoRoot, { ...run, ref: opts.base });
  return {
    ...result,
    base: base.report.point,
    violations: newViolations(checkStructureRules(base.documents, forbidden), headViolations),
    errors: [...result.errors, ...base.report.errors],
  };
}

const DEFAULT_BRANCH_CANDIDATES = ['origin/main', 'origin/master', 'main', 'master'];

function tryGit(repoRoot: string, args: string[]): string | undefined {
  try {
    return runGit(repoRoot, args).trim() || undefined;
  } catch {
    // 없는 ref면 다음 후보로 넘어간다
    return undefined;
  }
}

/**
 * 리뷰의 구조 비교 base. 기본 브랜치와 head의 merge-base다. 기본 브랜치 끝을 base로 쓰면
 * 브랜치를 딴 뒤 기본 브랜치에 들어온 변경이 이 브랜치가 지운 것처럼 보인다.
 * 기본 브랜치를 못 찾으면 undefined다
 */
export function reviewMergeBase(repoRoot: string, head = 'HEAD'): string | undefined {
  const originHead = tryGit(repoRoot, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  const candidates = originHead
    ? [originHead, ...DEFAULT_BRANCH_CANDIDATES]
    : DEFAULT_BRANCH_CANDIDATES;
  for (const ref of candidates) {
    if (!tryGit(repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])) continue;
    const base = tryGit(repoRoot, ['merge-base', ref, head]);
    if (base) return base;
  }
  return undefined;
}
