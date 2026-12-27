import { join } from 'node:path';
import type { EngineDeps, TickReport } from './engine.js';
import type { ConductorStore } from './store.js';
import {
  isPostDeployOpen,
  type Order,
  type PostDeployEnvironment,
  type PostDeployRecord,
  type PostDeployState,
} from './types.js';

/** 배포 뒤 확인 기록을 묶고 읽고 저장하는 자리. 확인을 돌리는 쪽과 사람 답을 반영하는 쪽이 같이 쓴다 */

const LOG_DIR = 'post-deploy';
/** 저장소에서 읽은 주문 id를 파일 이름으로 쓰기 전에 본다 */
const ORDER_ID_RE = /^[\w-]+$/;

export interface PostDeployContext {
  store: ConductorStore;
  deps: EngineDeps;
  report: TickReport;
  /** 레포 경로별 기본 브랜치 커밋. 한 tick에서 주문마다 fetch하지 않게 한 번 구한 값을 같이 쓴다 */
  commits: Map<string, Promise<string | undefined>>;
}

export interface PostDeployMember {
  order: Order;
  record: PostDeployRecord;
}

/** 레포와 환경, 배포 ref가 같은 확인. 명령과 알림 게이트를 하나씩만 쓴다 */
export interface PostDeployGroup {
  repo: string;
  environment: PostDeployEnvironment;
  ref?: string;
  /**
   * postDeployGroups가 만든 묶음은 비어 있지 않고 먼저 만든 주문이 앞에 온다.
   * saveGroup이 돌려주는 묶음은 하나도 저장하지 못하면 비어 있다
   */
  members: PostDeployMember[];
}

export function postDeployContext(
  store: ConductorStore,
  deps: EngineDeps,
  report: TickReport,
): PostDeployContext {
  return { store, deps, report, commits: new Map() };
}

function recordEntries(order: Order): [PostDeployEnvironment, PostDeployRecord][] {
  return Object.entries(order.postDeploy ?? {}) as [PostDeployEnvironment, PostDeployRecord][];
}

/** 아직 안 끝난 확인이 이 주문을 merged로 붙잡고 있는지 */
export function isHeldByPostDeploy(order: Order): boolean {
  return recordEntries(order).some(([, r]) => r.holdsOrder && isPostDeployOpen(r));
}

/** 주문 id를 파일 이름에 써도 되는지. 환경별 신호 파일을 읽고 지우기 전에도 본다 */
export function isSafeOrderId(orderId: string): boolean {
  return ORDER_ID_RE.test(orderId);
}

/**
 * 확인 중이거나 알린 기록을 묶음으로 모은다. ref가 없으면 같은 배포인지 알 수 없어 주문 하나가 한 묶음이다.
 * 저장하지 않고 부를 때마다 주문 기록에서 다시 계산한다
 */
export function postDeployGroups(orders: readonly Order[]): PostDeployGroup[] {
  const groups = new Map<string, PostDeployGroup>();
  const sorted = [...orders].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const order of sorted) {
    for (const [environment, record] of recordEntries(order)) {
      if (!isPostDeployOpen(record)) continue;
      const { ref } = record;
      const key = JSON.stringify(
        ref === undefined
          ? [order.repo, environment, 'order', order.id]
          : [order.repo, environment, 'ref', ref],
      );
      const group = groups.get(key) ?? {
        repo: order.repo,
        environment,
        ...(ref === undefined ? {} : { ref }),
        members: [],
      };
      group.members.push({ order, record });
      groups.set(key, group);
    }
  }
  return [...groups.values()];
}

function sameTurn(a: PostDeployRecord | undefined, b: PostDeployRecord | undefined): boolean {
  return (
    a?.state === b?.state &&
    a?.signalAt === b?.signalAt &&
    a?.startedAt === b?.startedAt &&
    a?.lastCheckAt === b?.lastCheckAt
  );
}

/**
 * 한 환경의 기록을 바꾼다. 주문을 붙잡던 확인이 이 기록으로 다 끝나면 merged 주문을 done으로 넘긴다.
 * deployedAt이 없으면 아직 시작하지 않은 환경이 있을 수 있어 넘기지 않는다.
 * 붙잡힌 적 없는 주문은 두고 간다. 신호가 여럿이면 뒤에 시작할 환경이 붙잡을 수 있어 정산이 마지막에 끝낸다.
 * 명령을 기다리는 사이 CLI가 주문을 바꿨을 수 있어 최신 상태에 합치고 그새 이 환경의
 * state, signalAt, startedAt, lastCheckAt 중 하나라도 달라졌으면 쓰지 않는다
 */
export function saveRecord(
  { store }: PostDeployContext,
  orderId: string,
  environment: PostDeployEnvironment,
  base: PostDeployRecord | undefined,
  next: PostDeployRecord,
): boolean {
  store.reload();
  const order = store.order(orderId);
  if (!order || !sameTurn(order.postDeploy?.[environment], base)) return false;
  const postDeploy = { ...order.postDeploy, [environment]: next };
  const finished =
    order.status === 'merged' &&
    order.deployedAt !== undefined &&
    isHeldByPostDeploy(order) &&
    !isHeldByPostDeploy({ ...order, postDeploy });
  return store.appendIfCurrent(
    {
      type: 'order-updated',
      at: store.timestamp(),
      orderId,
      patch: { postDeploy, ...(finished ? { status: 'done' as const } : {}) },
    },
    () => {
      const now = store.order(orderId);
      return now?.status === order.status && sameTurn(now.postDeploy?.[environment], base);
    },
  );
}

/** 같은 묶음이 이미 확인 중이면 그 진행 값을 이어받을 기록 */
export function groupLead(group: PostDeployGroup): PostDeployMember {
  return group.members.reduce((lead, m) => {
    if (m.record.state !== lead.record.state) return m.record.state === 'alerted' ? m : lead;
    return m.record.checks > lead.record.checks ? m : lead;
  });
}

export function finishRecord(
  record: PostDeployRecord,
  state: PostDeployState,
  reason: string,
): PostDeployRecord {
  return { ...record, state, reason };
}

export function groupLabel(group: PostDeployGroup): string {
  return `${group.members.map((m) => m.order.id).join(', ')} ${group.environment}`;
}

/** 묶음의 모든 주문에 같은 진행 값을 적는다. 주문을 붙잡는지와 어느 신호에서 왔는지는 주문마다 다르다 */
export function saveGroup(
  ctx: PostDeployContext,
  group: PostDeployGroup,
  shared: PostDeployRecord,
): PostDeployGroup {
  const members: PostDeployMember[] = [];
  for (const { order, record } of group.members) {
    const { holdsOrder, signalAt } = record;
    const next: PostDeployRecord = { ...shared, holdsOrder, signalAt };
    if (saveRecord(ctx, order.id, group.environment, record, next))
      members.push({ order, record: next });
  }
  return { ...group, members };
}

export function logPath(
  store: ConductorStore,
  orderId: string,
  environment: PostDeployEnvironment,
) {
  return join(store.dir, LOG_DIR, `${orderId}.${environment}.log`);
}
