import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { structureRisk } from '#code-graph/structure/index.js';
import { EventStore } from '#core/events/store.js';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { PassthroughReviewEngine } from '#engine/review/passthrough-engine.js';
import type { RiskAssessment } from '#core/core/risk-assessment.js';
import type { ExecuteInput } from '../../../src/mcp/schemas.js';
import {
  handleReviewPassthrough,
  prepareReviewStructure,
  type ReviewRiskAssessor,
} from '../../../src/mcp/tools/review-passthrough.js';
import {
  cleanupTempRepos,
  commitAll,
  git,
  initGitRepo,
  makeTempRepo,
  removeFiles,
  writeFiles,
} from '../../../packages/code-graph/tests/helpers/structure-repo.js';

const RULES = '.gestalt-structure/rules.yaml';

interface Reply {
  reviewSessionId: string;
  risk?: RiskAssessment;
  riskLine?: string;
  report?: string;
  error?: string;
}

let store: EventStore | undefined;
let dbPath = '';

afterEach(() => {
  cleanupTempRepos();
  store?.close();
  store = undefined;
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix);
  }
});

/** 이슈 없는 리뷰를 review_start부터 review_consensus까지 돌린다 */
async function review(root: string, assess: ReviewRiskAssessor) {
  dbPath = `.gestalt-test/review-risk-${randomUUID()}.db`;
  store = new EventStore(dbPath);
  const executeEngine = new PassthroughExecuteEngine(store);
  const reviewEngine = new PassthroughReviewEngine(store);
  const call = async (input: Record<string, unknown>): Promise<Reply> => {
    const typed = input as unknown as ExecuteInput;
    const prepared = await prepareReviewStructure(executeEngine, typed, assess);
    return JSON.parse(
      handleReviewPassthrough(reviewEngine, executeEngine, undefined, typed, prepared),
    ) as Reply;
  };
  const start = await call({
    action: 'review_start',
    changedFiles: ['src/pay/charge.txt'],
    repoRoot: root,
  });
  const { reviewSessionId } = start;
  await call({
    action: 'review_submit',
    reviewSessionId,
    reviewAgentName: 'quality-reviewer',
    reviewResult: { issues: [], approved: true, summary: 'ok' },
  });
  const done = await call({
    action: 'review_consensus',
    reviewSessionId,
    reviewConsensus: {
      mergedIssues: [],
      approvedBy: ['quality-reviewer'],
      blockedBy: [],
      summary: 'ok',
      overallApproved: true,
    },
  });
  return { start, done };
}

function lineAfterStatus(report: string): string {
  const lines = report.split('\n').filter((line) => line.trim() !== '');
  return lines[lines.findIndex((line) => line.startsWith('**Status**')) + 1]!;
}

function featureRepo(): string {
  const root = makeTempRepo({
    'src/pay/charge.txt': 'charge',
    [RULES]: "sensitivePaths:\n  - { name: payments, paths: ['src/pay/**'], level: high }\n",
  });
  initGitRepo(root);
  git(root, ['checkout', '-q', '-b', 'feature']);
  return root;
}

describe('review_start의 위험 등급', () => {
  it('브랜치가 규칙을 지웠어도 갈라진 지점의 규칙으로 매겨 응답과 리포트에 싣는다', async () => {
    const root = featureRepo();
    writeFiles(root, { 'src/pay/charge.txt': 'changed' });
    removeFiles(root, [RULES]);
    commitAll(root, 'change');

    const { start, done } = await review(root, structureRisk);

    expect(start.risk).toMatchObject({ level: 'high', rulesChangedInPr: true });
    expect(start.riskLine).toContain('payments');
    expect(done.error).toBeUndefined();
    expect(lineAfterStatus(done.report!)).toContain(start.riskLine!);
  });

  it('비교가 실패해도 리뷰는 돌고 응답과 리포트에 못 구한 원인이 남는다', async () => {
    const { start, done } = await review(featureRepo(), () =>
      Promise.reject(new Error('extractor crashed')),
    );

    expect(start.reviewSessionId).toBeTruthy();
    expect(start.risk).toMatchObject({ level: 'unknown' });
    expect(start.risk?.unknownCause).toContain('extractor crashed');
    expect(lineAfterStatus(done.report!)).toMatch(/위험 등급.*unknown.*extractor crashed/);
  });
});
