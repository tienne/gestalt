import { describe, expect, it } from 'vitest';
import type { ReviewConsensusResult } from '#core/core/types.js';
import {
  structureProjectionLinks,
  type StructureChangeSummary,
} from '#core/core/structure-summary.js';
import { PassthroughReviewEngine } from '#engine/review/passthrough-engine.js';
import { ReviewReportGenerator } from '#engine/review/report-generator.js';

const generator = new ReviewReportGenerator();

const consensus: ReviewConsensusResult = {
  mergedIssues: [],
  approvedBy: ['quality-reviewer'],
  blockedBy: [],
  summary: '요약',
  overallApproved: true,
};

function summary(overrides: Partial<StructureChangeSummary> = {}): StructureChangeSummary {
  return {
    status: 'changed',
    base: 'abc1234',
    head: 'worktree',
    riskLevel: 'high',
    publicApi: [
      {
        category: 'public-api',
        extractor: 'ts-public-api',
        change: 'removed',
        target: 'item',
        id: 'ts-export:lib#legacy',
        kind: 'ts-export',
        name: 'legacy',
        changedFields: [],
        risk: 'high',
        riskRules: ['export-removed'],
      },
    ],
    dependency: [],
    other: [],
    violations: [],
    extractors: ['ts-public-api'],
    skipped: [{ id: 'go-api', reason: 'untrusted' }],
    warnings: [],
    errors: [],
    ...overrides,
  };
}

describe('리뷰 리포트의 구조 변경 요약', () => {
  it('바뀐 추출기마다 그림 명령과 Blick 호출을 절보다 위에 적는다', () => {
    const { markdown } = generator.generate(consensus, 1, undefined, undefined, summary());

    const at = markdown.indexOf('그림으로 보기');
    expect(at).toBeGreaterThan(markdown.indexOf('## 구조 변경 요약'));
    expect(at).toBeLessThan(markdown.indexOf('### 공개 API 깨짐'));
    expect(markdown).toContain('- `gestalt structure render ts-public-api --base abc1234`');
    expect(markdown).toContain(
      '  - `ges_blick {"action":"open_projection","extractor":"ts-public-api","base":"abc1234"}`',
    );
  });

  it('그림 줄은 바뀐 추출기만 싣고 커밋 head는 짧게 붙인다', () => {
    const head = 'f'.repeat(40);
    const links = structureProjectionLinks(
      summary({ head, extractors: ['mcp-tools', 'ts-public-api'] }),
    );
    expect(links).toEqual([
      {
        extractor: 'ts-public-api',
        render: 'gestalt structure render ts-public-api --base abc1234 --head ffffffffff',
        open: 'ges_blick {"action":"open_projection","extractor":"ts-public-api","base":"abc1234","head":"ffffffffff"}',
      },
    ]);
    expect(structureProjectionLinks(summary({ status: 'unchanged', publicApi: [] }))).toEqual([]);
  });

  it('요약이 있으면 상태 줄 바로 아래, 이슈 요약보다 위에 적는다', () => {
    const { markdown } = generator.generate(consensus, 1, undefined, undefined, summary());

    const at = markdown.indexOf('## 구조 변경 요약');
    expect(at).toBeGreaterThan(markdown.indexOf('**Status**'));
    expect(at).toBeLessThan(markdown.indexOf('## Summary'));
    expect(markdown).toContain('위험 high, 공개 API 깨짐 1, 의존 방향 변화 0, 나머지 0');
    expect(markdown).toContain(
      '- [high] 삭제 `legacy` (ts-public-api, ts-export) 규칙 export-removed',
    );
    expect(markdown).toContain('> 건너뛴 추출기: go-api(untrusted)');
  });

  it('바뀐 구조가 없으면 변경 없음 한 줄만 적는다', () => {
    const { markdown } = generator.generate(
      consensus,
      1,
      undefined,
      undefined,
      summary({ status: 'unchanged', riskLevel: 'none', publicApi: [], skipped: [] }),
    );

    expect(markdown).toContain('## 구조 변경 요약\n\n변경 없음 (abc1234 → worktree)');
    expect(markdown).not.toContain('### 공개 API 깨짐');
  });

  it('요약을 못 받으면 절을 통째로 뺀다', () => {
    const { markdown } = generator.generate(consensus, 1);

    expect(markdown).not.toContain('구조 변경 요약');
  });

  it('review_start에 넘긴 요약을 세션에 둔다. 합의와 재시도 리포트가 이 값을 그린다', () => {
    const engine = new PassthroughReviewEngine();
    const started = engine.startReview({ changedFiles: ['a.ts'], repoRoot: '/repo' }, [], [], {
      structureSummary: summary(),
    });
    if (!started.ok) throw started.error;

    expect(engine.getSession(started.value.sessionId).structureSummary?.publicApi).toHaveLength(1);
  });
});
