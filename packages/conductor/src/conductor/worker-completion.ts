import type { OrcaWorkerCompletion } from './launcher.js';
import type { Gate, GateCompletionEvidence, OrderStatus, Worker } from './types.js';

export const CLEANUP_FAILED = 'cleanup-failed';
export const CLEANUP_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'done',
  'failed',
  'cancelled',
]);
/** 후속 Dispatch를 따라가는 최대 횟수. 넘기면 연결을 믿지 않고 보류한다 */
export const MAX_HANDOFFS = 5;

export function cleanupDispatch(gate: Gate): string | undefined {
  if (gate.payload?.dispatchId) return gate.payload.dispatchId;
  // 예전 게이트는 사람이 보던 stop 명령에만 승인 대상 dispatch를 남겼다.
  return /`orca orchestration worker-stop --dispatch=(ctx_[a-z0-9]+)`/.exec(gate.reason)?.[1];
}

type OrcaWorkerEvidence = Extract<GateCompletionEvidence, { kind: 'orca-worker' }>;

function settled(observed: OrcaWorkerCompletion): boolean {
  return (
    (observed.state === 'stopped' || observed.state === 'succeeded') &&
    (observed.liveness === 'exited' || observed.liveness === 'gone')
  );
}

function humanClear(observed: OrcaWorkerCompletion): boolean {
  return (
    observed.waitingOnHuman === undefined ||
    observed.waitingOnHuman === 'no' ||
    observed.waitingOnHuman === 'unknown'
  );
}

/**
 * Orca가 돌려준 종료 상태로 정리 증빙을 만든다.
 *
 * chain[0]은 Gestalt가 띄운 Dispatch이고 그 뒤는 handedOnTo를 따라 읽은 후속 Dispatch다.
 * 터미널 소유권이 넘어갔으면 마지막 소유자의 released만 터미널 정리 근거로 받는다.
 * 넘긴 쪽과 받은 쪽이 서로를 가리키고 실행과 워크스페이스가 같을 때만 같은 작업으로 본다
 */
export function workerCompletion(
  worker: Worker,
  chain: readonly OrcaWorkerCompletion[],
): OrcaWorkerEvidence | { reason: string } {
  const first = chain[0];
  if (!first || !worker.handle || first.dispatchId !== worker.handle || !first.runId)
    return { reason: 'Orca가 돌려준 워커 또는 실행 식별자가 맞지 않아요' };
  const seen = new Set<string>([first.dispatchId]);
  for (let i = 1; i < chain.length; i++) {
    const prev = chain[i - 1]!;
    const next = chain[i]!;
    if (!next.dispatchId || seen.has(next.dispatchId))
      return { reason: 'Orca 후속 Dispatch 연결이 순환하거나 식별자가 없어요' };
    seen.add(next.dispatchId);
    if (
      next.dispatchId !== prev.handedOnTo ||
      next.followUpOf !== prev.dispatchId ||
      next.runId !== first.runId ||
      !first.workspace ||
      next.workspace !== first.workspace
    )
      return { reason: 'Orca 후속 Dispatch가 같은 실행과 워크스페이스로 이어진다는 근거가 없어요' };
  }
  const owner = chain.at(-1)!;
  if (owner.handedOnTo)
    return {
      reason: seen.has(owner.handedOnTo)
        ? 'Orca 후속 Dispatch 연결이 순환하거나 식별자가 없어요'
        : chain.length > MAX_HANDOFFS
          ? `Orca 후속 Dispatch가 ${MAX_HANDOFFS}번 넘게 이어져 끝을 확인하지 못했어요`
          : 'Orca 후속 Dispatch 연결이 끊겼어요',
    };
  if (!chain.every(settled))
    return { reason: 'Orca에서 워커가 종료됐다는 근거를 확인하지 못했어요' };
  if (owner.terminalState !== 'released' || !chain.every(humanClear))
    return { reason: 'Orca 터미널 정리나 사람 확인이 남아 있어요' };
  const evidence: OrcaWorkerEvidence = {
    kind: 'orca-worker',
    workerId: worker.id,
    dispatchId: worker.handle,
    runId: first.runId,
    state: first.state as OrcaWorkerEvidence['state'],
    liveness: first.liveness as OrcaWorkerEvidence['liveness'],
    terminalState: 'released',
  };
  if (chain.length > 1)
    evidence.handedOnTo = chain.slice(1).map((link) => ({
      dispatchId: link.dispatchId!,
      state: link.state as OrcaWorkerEvidence['state'],
      liveness: link.liveness as OrcaWorkerEvidence['liveness'],
    }));
  return evidence;
}
