import type { AcCheckRun, ExecuteSession } from '#core/core/types.js';
import { findAc } from '#core/core/ac-refs.js';
import { waitsForPerson } from './ac-checks.js';
import { unfinishedAcs } from './task-breaker.js';

export interface UnmetAc {
  acId: string;
  gaps: string[];
  /** 현재 AC의 명령이 실패한 기록. 호스트만 미충족으로 봤거나 그 뒤 패치로 명령이 바뀌었으면 없다 */
  failedCheck?: AcCheckRun;
}

export interface UnmetAcs {
  /** 코드를 고쳐야 하는 AC */
  toFix: UnmetAc[];
  /**
   * 사람이 명령을 승인하거나 판정하거나 눈으로 확인하거나 막힌 태스크를 정해야 풀리는 AC와 사람이 건너뛴 AC.
   * 태스크를 다시 돌려도 결과가 안 바뀌거나 사람 결정을 덮는다
   */
  waitingAcIds: string[];
}

/**
 * 직전 평가에서 충족되지 않은 AC를 현재 스펙 순서로 모은다. 그 뒤 패치로 지워진 AC는 빠진다.
 * 구조 검사가 실패해 끊긴 평가는 AC를 하나도 안 보고 전부 미충족으로 적으므로 명령 검사 결과만 쓴다.
 */
export function findUnmetAcs(session: ExecuteSession): UnmetAcs {
  const runs = session.acCheckRuns ?? [];
  const failedById = new Map(runs.filter((r) => r.result === 'failed').map((r) => [r.acId, r]));
  // 채점자가 충족으로 본 AC만 사람에게 묻는다. 그래서 아래 미충족 목록과 따로 더한다
  const unseen = session.humanEyeCheck?.status === 'waiting' ? session.humanEyeCheck.acIds : [];
  const waiting = new Set([
    ...runs.filter(waitsForPerson).map((r) => r.acId),
    ...unseen,
    ...unfinishedAcs(session).map((u) => u.acId),
  ]);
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

  const unmet = session.spec.acceptanceCriteria.filter(
    (ac) => gapsById.has(ac.id) || failedById.has(ac.id) || unseen.includes(ac.id),
  );
  return {
    toFix: unmet
      .filter((ac) => !waiting.has(ac.id))
      .map((ac) => {
        const failed = failedById.get(ac.id);
        const isCurrent = ac.verifyBy === 'command' && ac.check.run === failed?.run;
        return {
          acId: ac.id,
          gaps: gapsById.get(ac.id) ?? [],
          ...(failed && isCurrent ? { failedCheck: failed } : {}),
        };
      }),
    waitingAcIds: unmet.map((ac) => ac.id).filter((id) => waiting.has(id)),
  };
}
