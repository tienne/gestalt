import type { OrcaWorkerCompletion } from './launcher.js';
import type { Gate, GateCompletionEvidence, OrderStatus, Worker } from './types.js';

export const CLEANUP_FAILED = 'cleanup-failed';
export const CLEANUP_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'done',
  'failed',
  'cancelled',
]);
/**
 * 후속 Dispatch를 따라가는 최대 횟수. 넘기면 연결을 믿지 않고 보류한다.
 * 저장소가 재생할 때도 이 값으로 증빙을 거르므로 줄이면 기존 로그의 증빙이 재생 때 빠진다
 */
export const MAX_HANDOFFS = 5;
/** dispatch id로 받아들이는 꼴. 오르카가 주는 id는 `ctx_<16진수>`라 이 안에 든다 */
export const SAFE_HANDLE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function cleanupDispatch(gate: Gate): string | undefined {
  if (gate.payload?.dispatchId) return gate.payload.dispatchId;
  // 예전 게이트는 사람이 보던 stop 명령에만 승인 대상 dispatch를 남겼다.
  return /`orca orchestration worker-stop --dispatch=(ctx_[a-z0-9]+)`/.exec(gate.reason)?.[1];
}

type OrcaWorkerEvidence = Extract<GateCompletionEvidence, { kind: 'orca-worker' }>;

type Settled = OrcaWorkerCompletion & Pick<OrcaWorkerEvidence, 'state' | 'liveness'>;

function settled(observed: OrcaWorkerCompletion): observed is Settled {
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
 * 원래 Dispatch에서 handedOnTo를 따라 후속 Dispatch를 차례로 읽는다.
 * 이미 본 id가 다시 나오거나 상한에 닿거나 받은 응답이 앞 Dispatch와 이어지지 않으면 거기서 멈춘다.
 * 판정은 workerCompletion이 한다. 꼴이 이상한 id는 조회하지 않는다
 */
export async function completionChain(
  first: OrcaWorkerCompletion,
  read: (dispatchId: string) => Promise<OrcaWorkerCompletion>,
): Promise<OrcaWorkerCompletion[] | { reason: string }> {
  const chain = [first];
  const seen = new Set([first.dispatchId]);
  let prev = first;
  while (prev.handedOnTo && !seen.has(prev.handedOnTo) && chain.length <= MAX_HANDOFFS) {
    const id = prev.handedOnTo;
    if (!SAFE_HANDLE.test(id)) return { reason: 'Orca 후속 Dispatch 식별자 꼴이 맞지 않아요' };
    seen.add(id);
    let next: OrcaWorkerCompletion;
    try {
      next = await read(id);
    } catch {
      return { reason: `Orca 후속 Dispatch ${id}의 종료 증빙을 조회하지 못했어요` };
    }
    chain.push(next);
    if (
      next.dispatchId !== id ||
      next.followUpOf !== prev.dispatchId ||
      next.runId !== first.runId ||
      next.workspace !== first.workspace
    )
      break;
    prev = next;
  }
  return chain;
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
  // 소유권을 넘긴 Dispatch가 터미널 상태를 따로 들고 있으면 누가 정리했는지 갈리므로 받지 않는다
  if (
    owner.terminalState !== 'released' ||
    chain.slice(0, -1).some((link) => link.terminalState !== undefined) ||
    !chain.every(humanClear)
  )
    return { reason: 'Orca 터미널 정리나 사람 확인이 남아 있어요' };
  const [origin, ...handoffs] = chain;
  const evidence: OrcaWorkerEvidence = {
    kind: 'orca-worker',
    workerId: worker.id,
    dispatchId: worker.handle,
    runId: first.runId,
    state: origin!.state,
    liveness: origin!.liveness,
    terminalState: 'released',
  };
  if (handoffs.length > 0)
    evidence.handedOnTo = handoffs.map((link) => ({
      dispatchId: link.dispatchId!,
      state: link.state,
      liveness: link.liveness,
    }));
  return evidence;
}
