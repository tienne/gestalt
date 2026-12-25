import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { collectOutcomes } from '#core/memory/outcome/collect.js';
import { upsertExecutionRecord } from '#core/memory/outcome/store.js';
import { LocalPrEngine, reviewsDbPath } from '#local-pr/local-pr/index.js';
import { readLocalPrsForOutcome } from '#local-pr/local-pr/outcome-lookup.js';
import {
  DatedRepo,
  day,
  executionRecord,
} from '../../../packages/core/tests/helpers/dated-repo.js';

const SPEC_A = 'abcdefab-1111-4111-8111-abcdefabcdef';
const SPEC_B = '22222222-2222-4222-8222-222222222222';
const DEADLINE_MS = 60_000;
const REVIEWER = '리뷰어-이름';
const COMMENT = '코멘트-본문';
const SUMMARY = '판정-요약';

describe('로컬 PR 리뷰 합계', () => {
  let repo: DatedRepo;
  let engine: LocalPrEngine;

  beforeEach(() => {
    repo = new DatedRepo();
    repo.commit(day(0), 'chore: init', ['README.md']);
    engine = new LocalPrEngine(repo.root);
  });

  afterEach(() => {
    engine.dispose();
    repo.cleanup();
  });

  function openPr(branch: string, file: string, specId?: string): string {
    repo.git(['checkout', '-q', '-b', branch, 'main']);
    repo.commit(day(1), `feat(a): ${file}`, [file]);
    repo.git(['checkout', '-q', 'main']);
    const author = '작성자-이름';
    return engine.create({ title: file, author, head: branch, ...(specId ? { specId } : {}) }).id;
  }

  function comment(prId: string, path: string, replyTo?: string): string {
    const pr = engine.comment(prId, {
      author: REVIEWER,
      path,
      line: 1,
      body: COMMENT,
      ...(replyTo ? { replyTo } : {}),
    });
    return pr.comments.at(-1)!.id;
  }

  it('로컬 PR 리뷰 수치만 합치고 이름과 본문은 남기지 않는다', async () => {
    const first = openPr('one', 'src/first-file.ts', SPEC_A);
    const root = comment(first, 'src/first-file.ts');
    comment(first, 'src/first-file.ts', root);
    comment(first, 'src/first-file.ts');
    engine.review(first, { reviewer: REVIEWER, verdict: 'request_changes', summary: SUMMARY });
    engine.resolve(first, root, REVIEWER);
    engine.merge(first, REVIEWER);

    const second = openPr('two', 'src/second-file.ts', SPEC_A);
    comment(second, 'src/second-file.ts');
    engine.review(second, { reviewer: REVIEWER, verdict: 'approve', summary: SUMMARY });

    const other = openPr('three', 'src/third-file.ts', SPEC_B);
    comment(other, 'src/third-file.ts');
    openPr('four', 'src/fourth-file.ts');

    const path = join(repo.root, '.gestalt', 'outcomes.json');
    upsertExecutionRecord(path, executionRecord({ specId: SPEC_A }));
    const { outcomes } = await collectOutcomes({
      path,
      repoRoot: repo.root,
      windowDays: 14,
      localPrs: readLocalPrsForOutcome,
      now: day(3),
    });

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      specId: SPEC_A,
      link: { method: 'local_pr', confidence: 'exact' },
      // 첫 PR은 라운드 2에 스레드 2개, 둘째 PR은 라운드 1에 스레드 1개다. 답글은 스레드로 안 센다
      review: { prCount: 2, rounds: 3, threads: 3, changeRequests: 1, unresolvedAtMerge: 1 },
    });
    const written = readFileSync(path, 'utf-8') + JSON.stringify(outcomes);
    for (const hidden of [REVIEWER, '작성자-이름', COMMENT, SUMMARY, 'src/first-file.ts']) {
      expect(written).not.toContain(hidden);
    }
  });

  it('머지한 커밋은 머지한 PR에만 있다', () => {
    const merged = openPr('one', 'a.ts', SPEC_A);
    openPr('two', 'b.ts', SPEC_A);
    engine.merge(merged, REVIEWER);

    const prs = readLocalPrsForOutcome(repo.root, [SPEC_A.toUpperCase()]);

    expect(prs.map((pr) => [pr.specId, pr.mergeSha]).sort()).toEqual(
      [
        [SPEC_A.toUpperCase(), repo.head()],
        [SPEC_A.toUpperCase(), null],
      ].sort(),
    );
  });

  it('시간 상한을 넘기면 멈추고 던진다', () => {
    openPr('one', 'a.ts', SPEC_A);

    expect(() => readLocalPrsForOutcome(repo.root, [SPEC_A], { deadline: Date.now() - 1 })).toThrow(
      /시간 안에 .*gestalt outcome collect/,
    );
    expect(
      readLocalPrsForOutcome(repo.root, [SPEC_A], { deadline: Date.now() + DEADLINE_MS }),
    ).toHaveLength(1);
  });

  it('로컬 PR을 쓴 적이 없는 레포에는 저장소를 안 만든다', () => {
    const fresh = new DatedRepo();
    try {
      expect(readLocalPrsForOutcome(fresh.root, [SPEC_A])).toEqual([]);
      expect(existsSync(reviewsDbPath(fresh.root))).toBe(false);
    } finally {
      fresh.cleanup();
    }
  });
});
