import type {
  EvaluationResult,
  ExecuteSession,
  HumanEyeCheckState,
  Spec,
} from '#core/core/types.js';
import { findAc } from '#core/core/ac-refs.js';

const REJECTED_GAP = '사람이 확인하고 거절했다';

function humanEyeAcIds(spec: Spec, result: EvaluationResult, satisfied: boolean): string[] {
  const judged = new Set(
    result.verifications
      .filter((v) => v.satisfied === satisfied)
      .map((v) => findAc(spec, v)?.ac.id),
  );
  return spec.acceptanceCriteria
    .filter((ac) => ac.humanEye && judged.has(ac.id))
    .map((ac) => ac.id);
}

/** 채점자가 충족으로 적은 humanEye AC. 사람에게 물을 대상이다 */
export function satisfiedHumanEyeAcIds(spec: Spec, result: EvaluationResult): string[] {
  return humanEyeAcIds(spec, result, true);
}

/** 앞 회차에 사람이 거절했고 이번에도 미충족인 humanEye AC */
export function stillRejectedAcIds(
  spec: Spec,
  result: EvaluationResult,
  rejectedAcIds: readonly string[],
): string[] {
  return humanEyeAcIds(spec, result, false).filter((id) => rejectedAcIds.includes(id));
}

/** 사람이 아직 답하지 않았거나 거절해서 점수와 상관없이 성공으로 볼 수 없는지 */
export function blockedByHumanEye(session: Pick<ExecuteSession, 'humanEyeCheck'>): boolean {
  const status = session.humanEyeCheck?.status;
  return status === 'waiting' || status === 'rejected';
}

/** 평가가 끝난 채 사람 답만 기다리는 세션이면 그 대기 상태를 돌려준다. 그 뒤 패치로 다시 열렸으면 없다 */
export function waitingHumanEye(
  session: Pick<ExecuteSession, 'status' | 'humanEyeCheck'>,
): HumanEyeCheckState | undefined {
  const check = session.humanEyeCheck;
  return session.status === 'completed' && check?.status === 'waiting' ? check : undefined;
}

/** 사람이 거절한 AC를 평가 결과에서 미충족으로 바꾼다 */
export function applyHumanEyeRejection(
  spec: Spec,
  result: EvaluationResult,
  failedAcIds: readonly string[],
): EvaluationResult {
  return {
    ...result,
    verifications: result.verifications.map((v) => {
      const acId = findAc(spec, v)?.ac.id;
      if (acId === undefined || !failedAcIds.includes(acId)) return v;
      return { ...v, satisfied: false, gaps: [REJECTED_GAP, ...v.gaps] };
    }),
  };
}

/** acIds와 같은 순서로 AC 문장을 붙인다 */
export function describeHumanEyeAcs(
  spec: Spec,
  acIds: readonly string[],
): { acId: string; criterion: string }[] {
  const criteria = new Map(spec.acceptanceCriteria.map((ac) => [ac.id, ac.criterion]));
  return acIds.map((acId) => ({ acId, criterion: criteria.get(acId) ?? '' }));
}
