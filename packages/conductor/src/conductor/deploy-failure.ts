import { oneLine } from './bot-needs-you.js';
import { isEarlierEnvironment, type DeploySignal, type DeploySource } from './jira.js';
import { isSafeOrderId } from './post-deploy-record.js';
import type { ConductorStore } from './store.js';
import type { Order } from './types.js';

/** 배포 신호에 남은 실패가 이번 환경의 배포를 막는지. 배포 요청과 배포 성공 기록이 같은 판정을 쓴다 */

export interface RemainingDeployFailure {
  failure: 'none' | 'earlier' | 'blocking' | 'unreadable';
  last: DeploySignal;
  /** 이번 배포를 막는 실패의 환경. 환경 없이 남은 실패는 unknown이다 */
  blocking: string[];
  /** 신호를 못 읽은 같은 환경이나 뒤 환경 */
  unreadable: string[];
  /** 신호를 못 읽은 앞 환경. 성공 기록은 안 막지만 실패가 없다고 단정할 수도 없다 */
  unreadableEarlier: string[];
}

const environmentsOf = (signals: DeploySignal[]) => [
  ...new Set(signals.map((s) => s.environment ?? 'unknown')),
];

/**
 * 대상에 남은 배포 실패가 이번 배포의 성공 기록을 막는지. 이번 배포보다 앞 환경의 실패만 남았으면
 * earlier이고 막지 않는다. 마지막 신호는 뒤에 온 다른 환경의 보고가 덮으므로 환경별 신호도 같이 본다.
 * 같은 환경이나 뒤 환경의 신호를 못 읽었으면 실패가 가려졌을 수 있어 unreadable이고 그 환경을 같이 돌려준다
 */
export async function remainingDeployFailure(
  source: DeploySource,
  target: Order,
  environment: DeploySignal['environment'],
): Promise<RemainingDeployFailure> {
  const last = await source.status(target);
  const byEnvironment =
    environment !== undefined && isSafeOrderId(target.id)
      ? ((await source.envSignals?.(target.id)) ?? [])
      : [];
  const failures = [last, ...byEnvironment].filter((s) => s.status === 'failed');
  const isEarlier = (s: DeploySignal) => isEarlierEnvironment(s.environment, environment);
  const unknown = byEnvironment.filter((s) => s.status === 'unknown');
  const found = {
    last,
    blocking: environmentsOf(failures.filter((s) => !isEarlier(s))),
    unreadable: environmentsOf(unknown.filter((s) => !isEarlier(s))),
    unreadableEarlier: environmentsOf(unknown.filter(isEarlier)),
  };
  if (found.blocking.length > 0) return { failure: 'blocking', ...found };
  if (found.unreadable.length > 0) return { failure: 'unreadable', ...found };
  return { failure: failures.length > 0 ? 'earlier' : 'none', ...found };
}

/** 게이트 사유에는 어댑터 오류가 길게 들어올 수 있다. 전문은 `bot gate <id>`로 읽는다 */
const GATE_REASON_MAX = 120;

/** 머지된 뒤 escalated인 주문의 정산을 이으려면 사람이 무엇을 해야 하는지 알리는 문장 */
export function heldOrderNext(store: ConductorStore, orderId: string): string {
  const gates = store
    .openGates(orderId)
    .map((g) => `${g.id}: ${oneLine(g.reason, GATE_REASON_MAX)}`);
  return gates.length > 0
    ? `열린 게이트의 사유를 각각 확인하고 모두 승인하면 이어서 해요 (${gates.join(', ')})`
    : `열린 게이트가 없어 자동으로는 안 이어져요. 이어서 하려면 gestalt conductor order take-over ${orderId}로 넘겨받아 주세요. tick이 PR 머지를 확인하면 지라 이동과 배포 뒤 확인을 이어서 해요`;
}
