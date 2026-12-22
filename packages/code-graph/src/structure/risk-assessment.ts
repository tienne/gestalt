import { errorMessage } from '#core/core/errors.js';
import {
  oneLine,
  RISK_REASON_TARGET_LIMIT,
  unknownRisk,
  type RiskAssessment,
  type RiskReason,
} from '#core/core/risk-assessment.js';
import type { StructureChangeSummary } from '#core/core/structure-summary.js';
import { compareRiskLevel, maxRiskLevel } from './comparison-rules.js';
import { matchesAny } from './path-match.js';
import { gitRefSource, resolveCommit, WORKTREE_POINT } from './repo-source.js';
import { DEFAULT_RULES_PATH, type SensitivePathRuleSpec } from './rules-file.js';
import type { CompareResult } from './runner.js';
import { compareForRisk, noExtractorApplies, type RunOptions } from './summarize.js';
import {
  parseStructureConfig,
  STRUCTURE_CONFIG_PATH,
  type StructureConfig,
} from './user-extractor.js';

export interface AssessStructureRiskOptions {
  /** 두 시점의 merge-base. 규칙 파일과 추출기 등록 파일도 이 커밋에서 읽는다 */
  base: string;
  /** 비우면 작업 트리와 비교한다 */
  head?: string;
  /** base의 등록 파일로 추출기 실행 칸을 만든다. 신뢰 판정은 부르는 쪽 기본값을 그대로 쓴다 */
  run: (config: StructureConfig) => RunOptions;
}

export interface StructureRiskResult {
  risk: RiskAssessment;
  /** 같은 비교로 만든 구조 변경 요약. 맞는 추출기가 없거나 비교하지 못했으면 없다 */
  summary?: StructureChangeSummary;
}

function readBaseConfig(repoRoot: string, base: string): StructureConfig {
  const text = gitRefSource(repoRoot, base).readFile(STRUCTURE_CONFIG_PATH);
  return text === undefined ? { overrides: {}, userExtractors: [] } : parseStructureConfig(text);
}

function structureReasons(compare: CompareResult): RiskReason[] {
  const byRule = new Map<string, RiskReason>();
  for (const match of compare.diffs.flatMap((d) => d.risks)) {
    const hit = byRule.get(match.rule);
    if (hit) {
      hit.count += 1;
      if (hit.targets.length < RISK_REASON_TARGET_LIMIT) hit.targets.push(match.id);
      continue;
    }
    byRule.set(match.rule, {
      rule: match.rule,
      level: match.level,
      source: 'structure',
      ...(match.reason ? { reason: match.reason } : {}),
      targets: [match.id],
      count: 1,
    });
  }
  return [...byRule.values()];
}

/** changedFiles는 rename을 삭제와 추가로 풀어서 옛 경로와 새 경로가 둘 다 들어 있다 */
export function sensitivePathReasons(
  changedFiles: readonly string[],
  rules: readonly SensitivePathRuleSpec[],
): RiskReason[] {
  return rules.flatMap((rule): RiskReason[] => {
    const hits = changedFiles.filter((path) => matchesAny(path, rule.paths));
    if (hits.length === 0) return [];
    return [
      {
        rule: rule.name,
        level: rule.level,
        source: 'sensitive-path',
        ...(rule.reason ? { reason: rule.reason } : {}),
        targets: hits.slice(0, RISK_REASON_TARGET_LIMIT),
        count: hits.length,
      },
    ];
  });
}

function skippedExtractors(compare: CompareResult): RiskAssessment['skippedExtractors'] {
  const byId = new Map(
    [...compare.base.report.skipped, ...compare.head.report.skipped].map((s) => [s.id, s]),
  );
  return [...byId.values()];
}

/**
 * 변경의 위험 등급을 매긴다. 구조 위험 규칙과 민감 경로 중 높은 쪽이 등급이다.
 *
 * 던지지 않는다. 커밋을 못 읽었거나 추출이 실패했거나 base의 규칙 파일이 깨졌으면 unknown과 원인을 낸다.
 * 규칙과 추출기 등록은 base에서 읽어서 검사받는 변경이 자기 등급을 낮추지 못한다
 */
export async function assessStructureRisk(
  repoRoot: string,
  opts: AssessStructureRiskOptions,
): Promise<StructureRiskResult> {
  const points = { baseSha: opts.base, headSha: opts.head ?? WORKTREE_POINT };
  try {
    points.baseSha = resolveCommit(repoRoot, opts.base);
  } catch (e) {
    return { risk: unknownRisk(`base 커밋을 못 읽었다: ${errorMessage(e)}`, points) };
  }
  try {
    if (opts.head) points.headSha = resolveCommit(repoRoot, opts.head);
  } catch (e) {
    return { risk: unknownRisk(`head 커밋을 못 읽었다: ${errorMessage(e)}`, points) };
  }
  try {
    return await assessBetween(repoRoot, points, opts);
  } catch (e) {
    return { risk: unknownRisk(`구조 비교가 실패했다: ${errorMessage(e)}`, points) };
  }
}

async function assessBetween(
  repoRoot: string,
  points: { baseSha: string; headSha: string },
  opts: AssessStructureRiskOptions,
): Promise<StructureRiskResult> {
  const run = opts.run(readBaseConfig(repoRoot, points.baseSha));
  const result = await compareForRisk(repoRoot, {
    ...run,
    base: points.baseSha,
    head: opts.head ? points.headSha : undefined,
    rulesRef: points.baseSha,
  });
  const { compare, summary } = result;
  const reasons = [
    ...structureReasons(compare),
    ...sensitivePathReasons(compare.changedFiles, result.sensitivePaths),
  ].sort((a, b) => compareRiskLevel(a.level, b.level));
  // summary.errors에는 규칙 오류와 두 시점의 추출 오류가 다 들어 있다
  const errors = summary.errors.map((e) => `${e.id}: ${e.message}`);
  const risk: RiskAssessment = {
    level: errors.length > 0 ? 'unknown' : maxRiskLevel(reasons.map((r) => r.level)),
    reasons,
    ...points,
    rulesChangedInPr: compare.changedFiles.includes(DEFAULT_RULES_PATH),
    ...(errors.length > 0 ? { unknownCause: oneLine(errors.join(', ')) } : {}),
    skippedExtractors: skippedExtractors(compare),
  };
  return noExtractorApplies(compare, run.extractors) ? { risk } : { risk, summary };
}
