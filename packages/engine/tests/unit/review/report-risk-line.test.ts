import { describe, expect, it } from 'vitest';
import { formatRiskLine, unknownRisk, type RiskAssessment } from '#core/core/risk-assessment.js';
import type { ReviewConsensusResult } from '#core/core/types.js';
import { ReviewReportGenerator } from '#engine/review/report-generator.js';

const consensus: ReviewConsensusResult = {
  mergedIssues: [],
  approvedBy: ['quality-reviewer'],
  blockedBy: [],
  summary: '요약',
  overallApproved: true,
};

function risk(over: Partial<RiskAssessment> = {}): RiskAssessment {
  return {
    level: 'high',
    reasons: [
      {
        rule: 'payments',
        level: 'high',
        source: 'sensitive-path',
        reason: '결제 흐름',
        targets: ['src/pay/charge.ts'],
        count: 1,
      },
    ],
    baseSha: 'b',
    headSha: 'h',
    rulesChangedInPr: false,
    skippedExtractors: [],
    ...over,
  };
}

const reportLines = (r?: RiskAssessment) =>
  new ReviewReportGenerator()
    .generate(consensus, 1, undefined, undefined, undefined, r)
    .markdown.split('\n')
    .filter((line) => line.trim() !== '');

describe('리뷰 리포트의 위험 등급 줄', () => {
  it('판정 줄 바로 아래에 등급과 이유를 한 줄로 적는다', () => {
    const lines = reportLines(risk());
    const at = lines.findIndex((line) => line.startsWith('**Status**'));
    expect(lines[at + 1]).toContain('**위험 등급**: high. 걸린 규칙: payments(결제 흐름).');
  });

  it('등급이 판정을 바꾸지 않는다', () => {
    const status = (lines: string[]) => lines.find((line) => line.startsWith('**Status**'));
    expect(status(reportLines(risk()))).toBe(status(reportLines()));
  });

  it('등급 없이 시작한 세션의 리포트에는 줄이 없다', () => {
    expect(reportLines().join('\n')).not.toContain('위험 등급');
  });
});

describe('formatRiskLine', () => {
  it('못 구했으면 원인을 한 줄로 접어 적는다', () => {
    const line = formatRiskLine(unknownRisk('git 실패\n\n# 제목\n두 번째 줄'));
    expect(line).toBe('**위험 등급**: unknown. 등급을 못 구했다: git 실패 # 제목 두 번째 줄.');
  });

  it('규칙 파일을 고친 변경과 건너뛴 추출기를 알린다', () => {
    const line = formatRiskLine(
      risk({
        level: 'none',
        reasons: [],
        rulesChangedInPr: true,
        skippedExtractors: [{ id: 'go-api', reason: 'untrusted' }],
      }),
    );
    expect(line).toContain('걸린 규칙이 없다.');
    expect(line).toContain('고치기 전 규칙');
    expect(line).toContain('go-api(untrusted)');
  });
});
