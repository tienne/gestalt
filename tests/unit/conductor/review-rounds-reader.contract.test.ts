import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventStore } from '#core/events/store.js';
import { LocalPrEngine } from '#local-pr/local-pr/engine.js';
import { reviewsDbPath } from '#local-pr/local-pr/git.js';
import { localPrReviewRounds } from '../../../src/cli/commands/conductor-results.js';

// 컨덕터 상세의 ship 카드는 레포의 reviews.db를 읽기 전용으로 연다. 실제 git 레포와 로컬 PR
// 엔진이 쓴 db를 그대로 읽어야 라운드 번호와 판정이 화면과 어긋나지 않는다
function run(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf-8' }).trim();
}

describe('로컬 PR 리뷰 라운드 reader', () => {
  let repo: string;
  let engine: LocalPrEngine;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'gestalt-rounds-'));
    run(repo, ['init', '-q']);
    run(repo, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    run(repo, ['config', 'user.email', 't@e.st']);
    run(repo, ['config', 'user.name', 'test']);
    writeFileSync(join(repo, 'a.txt'), 'line1\n');
    run(repo, ['add', '-A']);
    run(repo, ['commit', '-q', '-m', 'init']);
    run(repo, ['checkout', '-q', '-b', 'feat/x']);
    writeFileSync(join(repo, 'a.txt'), 'line1\nline2\n');
    run(repo, ['commit', '-q', '-am', '두 번째 줄']);

    const db = reviewsDbPath(repo);
    mkdirSync(join(db, '..'), { recursive: true });
    engine = new LocalPrEngine(repo, new EventStore(db));
  });

  afterEach(() => {
    engine.dispose();
    rmSync(repo, { recursive: true, force: true });
  });

  it('브랜치의 로컬 PR 라운드와 판정, 코멘트 수를 읽는다', () => {
    const pr = engine.create({ title: 't', author: 'codex:worker-1' });
    engine.comment(pr.id, { author: 'gestalt:review', path: 'a.txt', line: 2, body: '확인' });
    engine.comment(pr.id, { author: 'gestalt:review', path: 'a.txt', body: '하나 더' });
    engine.review(pr.id, {
      reviewer: 'gestalt:review',
      verdict: 'request_changes',
      summary: '고칠 게 있어요',
    });

    const reader = localPrReviewRounds();
    expect(reader.rounds(repo, 'feat/x')).toEqual([
      { round: 1, verdict: 'request_changes', comments: 2 },
      { round: 2, verdict: null, comments: 0 },
    ]);
    expect(reader.rounds(repo, 'feat/other')).toBeNull();
  });

  it('리뷰 이벤트가 쌓이면 스탬프가 바뀐다', () => {
    const pr = engine.create({ title: 't', author: 'codex:worker-1' });
    const reader = localPrReviewRounds();
    const before = reader.stamp(repo);
    engine.review(pr.id, { reviewer: 'gestalt:review', verdict: 'approve', summary: '좋아요' });
    expect(reader.stamp(repo)).not.toBe(before);
  });

  it('git 레포가 아닌 경로는 모름으로 두고 db를 만들지 않는다', () => {
    const plain = mkdtempSync(join(tmpdir(), 'gestalt-rounds-plain-'));
    try {
      const reader = localPrReviewRounds();
      expect(reader.stamp(plain)).toBe('-');
      expect(reader.rounds(plain, 'feat/x')).toBeNull();
      expect(existsSync(join(plain, '.gestalt'))).toBe(false);
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });
});
