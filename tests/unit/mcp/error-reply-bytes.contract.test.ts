import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventStore } from '#core/events/store.js';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { PassthroughReviewEngine } from '#engine/review/passthrough-engine.js';
import { handlePr } from '../../../src/mcp/tools/pr.js';
import { handleReviewPassthrough } from '../../../src/mcp/tools/review-passthrough.js';

// error-reply-bytes.test.ts에서 로컬 PR을 조회하느라 진짜 git 레포가 필요한 자리만 나눴다

describe('로컬 PR을 조회하는 도구의 실패 응답', () => {
  let repo: string;
  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'error-bytes-pr-'));
    execFileSync('git', ['init', '-q'], { cwd: repo });
  });
  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  it.each([
    ['id가 없다', { action: 'get' }, '{\n  "error": "id가 필요하다",\n  "kind": "invalid"\n}'],
    [
      '없는 PR이다',
      { action: 'get', id: 'pr-none' },
      '{\n  "error": "PR을 못 찾았다: pr-none",\n  "kind": "not_found"\n}',
    ],
  ])('ges_pr: %s', async (_case, input, expected) => {
    expect(await handlePr(input as Parameters<typeof handlePr>[0], repo)).toBe(expected);
  });

  it('ges_execute review_start: 없는 PR이면 kind를 error 뒤에 싣는다', () => {
    const store = new EventStore(join(repo, 'events.db'));
    try {
      const out = handleReviewPassthrough(
        new PassthroughReviewEngine(store),
        new PassthroughExecuteEngine(store),
        undefined,
        { action: 'review_start', prId: 'pr-none', repoRoot: repo } as Parameters<
          typeof handleReviewPassthrough
        >[3],
      );
      expect(out).toBe('{"error":"PR을 못 찾았다: pr-none","kind":"not_found"}');
    } finally {
      store.close();
    }
  });
});
