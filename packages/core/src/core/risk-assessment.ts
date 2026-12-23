/**
 * 변경 위험 등급의 모양과 한 줄 렌더.
 *
 * 등급은 code-graph가 매기고 승인 게이트와 리뷰 리포트(engine)가 읽는다.
 * engine은 code-graph를 import하지 못하므로 둘이 같이 아는 core에 모양을 둔다.
 */

export const RISK_ASSESSMENT_LEVELS = ['high', 'medium', 'low', 'none', 'unknown'] as const;

export type RiskAssessmentLevel = (typeof RISK_ASSESSMENT_LEVELS)[number];

/** 구조 위험 규칙(risks)에 걸렸는지 민감 경로(sensitivePaths)에 걸렸는지 */
export type RiskReasonSource = 'structure' | 'sensitive-path';

/** 걸린 규칙 하나. 같은 규칙에 걸린 자리는 한 줄로 묶는다 */
export interface RiskReason {
  rule: string;
  level: Exclude<RiskAssessmentLevel, 'none' | 'unknown'>;
  source: RiskReasonSource;
  reason?: string;
  /** 걸린 파일이나 구조 항목 ID. 앞에서부터 RISK_REASON_TARGET_LIMIT개만 싣는다 */
  targets: string[];
  /** 걸린 자리 전체 수 */
  count: number;
}

export interface RiskAssessment {
  /** unknown은 등급을 못 구한 것이다. 맞는 추출기가 없거나 건너뛴 것은 여기에 안 든다 */
  level: RiskAssessmentLevel;
  /** 등급이 높은 순. unknown이어도 그때까지 걸린 규칙은 남긴다 */
  reasons: RiskReason[];
  /** 규칙을 읽은 커밋. 커밋을 못 읽었으면 요청받은 값 그대로다 */
  baseSha: string;
  /** 비교한 커밋이나 `worktree` */
  headSha: string;
  /** 이 변경이 규칙 파일을 고쳤는지. 등급은 고치기 전 규칙으로 매긴다 */
  rulesChangedInPr: boolean;
  /** level이 unknown일 때만 있다 */
  unknownCause?: string;
  /** 신뢰가 없거나 툴체인이 없어 건너뛴 추출기 */
  skippedExtractors: { id: string; reason: string; detail?: string }[];
}

export const RISK_REASON_TARGET_LIMIT = 5;

/** 한 줄에 적는 규칙 수. 넘치면 개수만 적는다 */
const RISK_LINE_RULE_LIMIT = 5;

/** 원인에는 추출기나 git이 낸 글이 그대로 들어와 길 수 있다 */
const UNKNOWN_CAUSE_LIMIT = 300;

/** 등급을 못 구한 것도 고위험처럼 사람이 봐야 한다 */
export function isApprovalBlockingRisk(level: RiskAssessmentLevel): boolean {
  return level === 'high' || level === 'unknown';
}

export function unknownRisk(
  cause: string,
  points: { baseSha?: string; headSha?: string } = {},
): RiskAssessment {
  return {
    level: 'unknown',
    reasons: [],
    baseSha: points.baseSha ?? '',
    headSha: points.headSha ?? '',
    rulesChangedInPr: false,
    unknownCause: oneLine(cause),
    skippedExtractors: [],
  };
}

/** 리포트 한 줄이나 게이트 이유에 끼워 넣을 글. 줄바꿈이 남으면 마크다운 구조가 깨진다 */
export function oneLine(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > UNKNOWN_CAUSE_LIMIT ? `${flat.slice(0, UNKNOWN_CAUSE_LIMIT)}…` : flat;
}

/** `payments(결제 흐름), public-api-removed` 꼴. 등급을 주면 그 등급의 규칙만 적는다 */
export function formatRiskRules(
  reasons: readonly RiskReason[],
  level?: RiskReason['level'],
): string {
  const picked = level ? reasons.filter((r) => r.level === level) : reasons;
  const shown = picked
    .slice(0, RISK_LINE_RULE_LIMIT)
    .map((r) => oneLine(r.reason ? `${r.rule}(${r.reason})` : r.rule));
  const hidden = picked.length - shown.length;
  return shown.join(', ') + (hidden > 0 ? ` 외 ${hidden}개` : '');
}

/** 리뷰 리포트의 판정 줄 아래에 붙이는 한 줄 */
export function formatRiskLine(risk: RiskAssessment): string {
  const parts = [`**위험 등급**: ${risk.level}.`];
  if (risk.unknownCause) parts.push(`등급을 못 구했다: ${risk.unknownCause}.`);
  if (risk.reasons.length > 0) parts.push(`걸린 규칙: ${formatRiskRules(risk.reasons)}.`);
  else if (risk.level === 'none') parts.push('걸린 규칙이 없다.');
  if (risk.rulesChangedInPr) {
    parts.push('이 변경이 규칙 파일을 고쳐서 고치기 전 규칙으로 매겼다.');
  }
  if (risk.skippedExtractors.length > 0) {
    const skipped = risk.skippedExtractors.map((s) => `${s.id}(${s.reason})`).join(', ');
    parts.push(`건너뛴 추출기: ${skipped}.`);
  }
  return parts.join(' ');
}
