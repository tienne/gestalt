import type { AcCheckRun, ExecuteSession } from '#core/core/types.js';
import { findAc } from '#core/core/ac-refs.js';
import { waitsForPerson } from './ac-checks.js';

export interface UnmetAc {
  acId: string;
  gaps: string[];
  /** 실패로 판정된 명령 검사. 호스트만 미충족으로 봤으면 없다 */
  failedCheck?: AcCheckRun;
}

export interface UnmetAcs {
  /** 코드를 고쳐야 하는 AC */
  toFix: UnmetAc[];
  /** 사람이 명령을 승인하거나 판정해야 풀리는 AC. 태스크를 다시 돌려도 결과가 안 바뀐다 */
  waitingAcIds: string[];
}

/**
 * 직전 평가에서 충족되지 않은 AC를 현재 스펙 순서로 모은다. 그 뒤 패치로 지워진 AC는 빠진다.
 * 구조 검사가 실패해 끊긴 평가는 AC를 하나도 안 보고 전부 미충족으로 적으므로 명령 검사 결과만 쓴다.
 */
export function findUnmetAcs(
  session: Pick<ExecuteSession, 'spec' | 'evaluationResult' | 'structuralResult' | 'acCheckRuns'>,
): UnmetAcs {
  const runs = session.acCheckRuns ?? [];
  const failedById = new Map(runs.filter((r) => r.result === 'failed').map((r) => [r.acId, r]));
  const waiting = new Set(runs.filter(waitsForPerson).map((r) => r.acId));
  const verifications =
    session.structuralResult?.allPassed === false
      ? []
      : (session.evaluationResult?.verifications ?? []);
  const gapsById = new Map(
    verifications.flatMap((v) => {
      const acId = v.satisfied ? undefined : findAc(session.spec, v)?.ac.id;
      return acId === undefined ? [] : [[acId, v.gaps] as const];
    }),
  );

  const unmetIds = session.spec.acceptanceCriteria
    .map((ac) => ac.id)
    .filter((id) => gapsById.has(id) || failedById.has(id));
  return {
    toFix: unmetIds
      .filter((id) => !waiting.has(id))
      .map((acId) => {
        const failedCheck = failedById.get(acId);
        return { acId, gaps: gapsById.get(acId) ?? [], ...(failedCheck ? { failedCheck } : {}) };
      }),
    waitingAcIds: unmetIds.filter((id) => waiting.has(id)),
  };
}
