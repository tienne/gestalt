import type { ArchitectureDecision, ProjectMemory } from '../core/types.js';

// 예전 review_consensus가 리뷰 요약과 critical 이슈를 결정으로 쌓아 둔 기억 파일이 남아 있다.
// 리뷰 한 번의 기록이라 다음 인터뷰나 스펙의 근거가 되지 않는다
const REVIEW_RECORD_PREFIXES = ['[Review] ', '[Review:critical] '];

/** 프로젝트 기억에서 프롬프트에 실을 결정만 고른다. 파일은 그대로 두고 읽을 때 거른다 */
export function decisionsForPrompt(memory: ProjectMemory): ArchitectureDecision[] {
  return memory.architectureDecisions.filter((d) => {
    // memory.json은 사람이 합치기도 하는 파일이라 문자열이 아닌 값이 올 수 있다
    const decision = String(d.decision ?? '');
    return !REVIEW_RECORD_PREFIXES.some((prefix) => decision.startsWith(prefix));
  });
}
