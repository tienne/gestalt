import type { ReviewIssue, ContinuityVerdict } from '#core/core/types.js';

/**
 * 리뷰 합의가 통과인가.
 *
 * 결함 심급은 critical과 high가 하나도 없어야 통과다. 정합 심급은 판정이 있고
 * `coherent: false`면 결함이 없어도 막는다.
 *
 * 리뷰 파이프라인의 `approved`와 PR에 남길 판정이 이 함수 하나에서 나온다. 두 곳이
 * 따로 세면 파이프라인은 통과인데 PR은 request_changes인 상태가 생긴다. 그때 어느
 * 쪽을 믿어야 하는지 알 방법이 없다.
 */
export function isConsensusApproved(
  issues: ReviewIssue[],
  continuityVerdict?: ContinuityVerdict,
): boolean {
  const hasDefect = issues.some((i) => i.severity === 'critical' || i.severity === 'high');
  const continuityBlocks = continuityVerdict ? !continuityVerdict.coherent : false;
  return !hasDefect && !continuityBlocks;
}
