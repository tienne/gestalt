import type { ReviewIssue, ContinuityVerdict } from '#core/core/types.js';
import type { Actor, Comment, PullRequest, ReviewVerdict } from './types.js';
import { isConsensusApproved } from '#engine/review/consensus.js';

export { isConsensusApproved };

/**
 * 로컬 PR의 판단 규칙.
 *
 * CLI와 MCP와 웹 셋이 이 규칙을 쓴다. 산문으로 옮겨 적는 스킬 문서도 셋 더 있다.
 * 규칙을 호출하는 쪽마다 다시 구현하면 하나가 반드시 뒤처진다 — 실제로 미해결 수를 스레드로
 * 고친 뒤에도 웹 UI만 옛 계산으로 남아 같은 PR이 CLI에서 2, 웹에서 4로 보였다.
 * 호출하는 쪽은 여기서 값을 가져다 쓰고 스스로 세지 않는다.
 */

/**
 * 아직 안 닫힌 코멘트.
 *
 * 미해결을 가르는 술어가 여기 하나뿐이다. 아래 두 함수도 이 목록에서 나온다 —
 * 호출하는 쪽이 헤아릴 때와 늘어놓을 때를 따로 계산하면 같은 화면에서 수가 갈린다.
 * 실제로 `pr show`가 머리글에 스레드 수를, 바로 아래 목록에 코멘트 수를 찍어
 * "미해결 1"이라고 해놓고 세 줄을 늘어놓았다.
 */
export function unresolvedComments(pr: PullRequest): Comment[] {
  return pr.comments.filter((c) => !c.resolved);
}

/** 스레드 하나. 닫힌 것까지 포함한다 */
export interface Thread {
  /** 이 스레드의 코멘트 전부. 붙은 순서 그대로다 */
  all: Comment[];
  /** 그중 안 닫힌 것만. 전부 닫혔으면 빈 배열이다 */
  unresolved: Comment[];
  /**
   * 한 줄로 접을 때 보여줄 코멘트. 안 닫힌 것 중 첫 번째다.
   * 전부 닫혔으면 맨 처음 코멘트가 온다.
   */
  head: Comment;
  /** 안 닫힌 코멘트가 하나라도 있는가. 스레드가 열렸는지를 이 값으로 가른다 */
  open: boolean;
}

/**
 * 코멘트를 스레드로 묶는다. 닫힌 스레드도 함께 준다.
 *
 * 스레드를 묶는 규칙과 열렸는지 가르는 규칙이 여기 하나뿐이어야 한다. 웹 상세
 * 페이지가 이걸 안 거치고 스레드를 따로 묶은 뒤 첫 코멘트의 resolved로 배지를
 * 찍던 자리가 있었다. 뿌리가 닫히고 답글이 열린 스레드에서 같은 화면의 목록은
 * "미해결 1"을, 상세는 "해결"을 찍었다.
 */
export function threadsOf(pr: PullRequest): Thread[] {
  const byThread = new Map<string, Comment[]>();
  for (const comment of pr.comments) {
    const bucket = byThread.get(comment.threadId);
    if (bucket) bucket.push(comment);
    else byThread.set(comment.threadId, [comment]);
  }

  return [...byThread.values()].map((all) => {
    const unresolved = all.filter((c) => !c.resolved);
    return { all, unresolved, head: unresolved[0] ?? all[0]!, open: unresolved.length > 0 };
  });
}

/** 안 닫힌 스레드 하나 */
export interface OpenThread {
  /**
   * 한 줄로 접을 때 보여줄 코멘트. 스레드에서 아직 안 닫힌 것 중 첫 번째다.
   * 뿌리가 닫히고 답글만 열려 있으면 그 답글이 여기 온다.
   */
  root: Comment;
  /** 이 스레드에서 안 닫힌 코멘트만. 붙은 순서 그대로다 */
  comments: Comment[];
}

export function openThreads(pr: PullRequest): OpenThread[] {
  return threadsOf(pr)
    .filter((t) => t.open)
    .map((t) => ({ root: t.head, comments: t.unresolved }));
}

/** 안 닫힌 스레드 수. 화면에 찍히는 "미해결 N"이 전부 이 값이다 */
export function unresolvedCount(pr: PullRequest): number {
  return openThreads(pr).length;
}

/**
 * 누가 했는지.
 *
 * `--author`나 MCP 인자로 준 값이 먼저다. 없으면 `GESTALT_ACTOR` 환경변수를 본다.
 * 그것도 없으면 fallback이다. CLI와 MCP, 리뷰 게시가 각자 이 규칙을 적어두면
 * 기본값을 바꿀 때 한 곳이 남는다.
 */
export function resolveActor(explicit?: string, fallback: Actor = 'human:local'): Actor {
  return explicit ?? process.env['GESTALT_ACTOR'] ?? fallback;
}

/** 합의를 PR 판정으로 옮긴다. 경계는 isConsensusApproved 하나가 정한다 */
export function consensusVerdict(
  issues: ReviewIssue[],
  continuityVerdict?: ContinuityVerdict,
): Extract<ReviewVerdict, 'approve' | 'request_changes'> {
  return isConsensusApproved(issues, continuityVerdict) ? 'approve' : 'request_changes';
}
