import type { ConductorStore } from './store.js';
import type { IssueType, JiraStatus, Order } from './types.js';

/**
 * 지라 상태 전환 규칙.
 *
 * 주문을 파악하면 TODO, 실행을 시작하면 In Progress, 리뷰에 들어가면 PR로 옮긴다.
 * 머지되면 sub-task는 Done이고 bug, task, sub-bug는 배포 파이프라인이 성공한 뒤에만
 * In-QA로 간다. 사용자가 컨덕터 세션에서 상태를 직접 정했으면 그게 먼저다.
 *
 * 실제 지라 호출은 `JiraClient` 구현이 한다. 이 모듈은 어디로 옮길지만 정한다.
 */

export type OrderStage = 'identified' | 'started' | 'review' | 'merged' | 'deployed';

/**
 * 배포 신호에 실을 수 있는 환경. 채팅 배포 요청이 받는 환경(deploy-request.ts)과 달리 운영도 받는다.
 * 배포하는 순서대로 적는다. isEarlierEnvironment가 이 순서로 앞뒤를 정한다
 */
export const DEPLOY_SIGNAL_ENVIRONMENTS = ['dev', 'stage', 'prod'] as const;
export type DeploySignalEnvironment = (typeof DEPLOY_SIGNAL_ENVIRONMENTS)[number];

/** a가 b보다 먼저 배포하는 환경인지. 한쪽이라도 환경을 모르면 앞뒤를 정할 수 없어 거짓이다 */
export function isEarlierEnvironment(
  a: DeploySignalEnvironment | undefined,
  b: DeploySignalEnvironment | undefined,
): boolean {
  if (a === undefined || b === undefined) return false;
  return DEPLOY_SIGNAL_ENVIRONMENTS.indexOf(a) < DEPLOY_SIGNAL_ENVIRONMENTS.indexOf(b);
}

export interface DeploySignal {
  status: 'success' | 'failed' | 'pending' | 'unknown';
  ref?: string;
  /** 배포한 환경. 옛 신호 파일이나 환경을 안 적은 보고에는 없다 */
  environment?: DeploySignalEnvironment;
  /**
   * 배포를 구분하는 시각. 승인한 배포는 완료 보고를 반영한 시각이고 deploy report는 신호를 남긴 시각이다.
   * environment가 있을 때만 있다. 같은 신호를 두 번 처리하지 않는 데 쓴다
   */
  at?: string;
}

export interface JiraClient {
  transition(issueKey: string, to: JiraStatus): Promise<void>;
}

/** 머지 뒤 배포 파이프라인 결과를 알려 주는 어댑터 */
export interface DeploySource {
  status(order: Order): Promise<DeploySignal>;
  /** 배포 주문이 끝났을 때 대상 주문의 신호를 남긴다. `deploy report`와 같은 자리에 쓴다 */
  record?(orderId: string, signal: DeploySignal): void | Promise<void>;
  /** 이 주문에 환경별로 남은 신호. status와 달리 다른 환경의 보고가 서로 덮지 않는다 */
  envSignals?(orderId: string): Promise<DeploySignal[]>;
  /** 환경별 신호가 남은 주문 id. 끝난 주문이 쌓여도 신호가 온 주문만 읽게 한다 */
  envSignalOrders?(): Promise<string[]>;
  /** 처리한 환경별 신호를 지운다. 읽은 뒤에 새 신호가 와서 at이 다르면 남겨 둔다 */
  clearEnvSignal?(
    orderId: string,
    signal: Pick<DeploySignal, 'environment' | 'at'>,
  ): void | Promise<void>;
}

/** 배포를 기다렸다가 In-QA로 가는 유형. 엔진의 머지 뒤 정산도 이 집합으로 배포를 기다릴지 정한다 */
export const QA_TYPES: ReadonlySet<IssueType> = new Set(['bug', 'task', 'sub-bug']);

/** 머지 뒤 배포 신호를 기다렸다 끝낼 주문인가. 엔진의 머지 뒤 정산과 status 출력이 같은 기준을 쓴다 */
export function waitsForDeploy(order: Pick<Order, 'issueKey' | 'issueType'>): boolean {
  return (
    order.issueKey !== undefined && order.issueType !== undefined && QA_TYPES.has(order.issueType)
  );
}

/** 머지됐고 배포 신호를 아직 못 받은 주문. 상태는 merged 그대로라 화면이 이 값으로 배포 대기를 따로 그린다 */
export function isAwaitingDeploy(
  order: Pick<Order, 'status' | 'issueKey' | 'issueType' | 'deployedAt'>,
): boolean {
  return order.status === 'merged' && waitsForDeploy(order) && order.deployedAt === undefined;
}

// 뒤로 가는 전환을 막는 데 쓴다. Done과 In-QA는 둘 다 끝 자리라 같은 값이다
const RANK: Record<JiraStatus, number> = {
  TODO: 0,
  'In Progress': 1,
  PR: 2,
  Done: 3,
  'In-QA': 3,
};

/**
 * 단계와 이슈 유형으로 기본 규칙의 목표 상태를 낸다. 옮길 자리가 없으면 null이다.
 *
 * story와 other는 스펙에 규칙이 없어 PR에서 멈춘다. 어디로 옮길지는 사용자가 정한다.
 */
export function defaultJiraTarget(
  stage: OrderStage,
  issueType: IssueType | undefined,
  deploy?: DeploySignal,
): JiraStatus | null {
  switch (stage) {
    case 'identified':
      return 'TODO';
    case 'started':
      return 'In Progress';
    case 'review':
      return 'PR';
    case 'merged':
      return issueType === 'sub-task' ? 'Done' : null;
    case 'deployed':
      if (issueType === 'sub-task') return 'Done';
      if (issueType && QA_TYPES.has(issueType) && deploy?.status === 'success') return 'In-QA';
      return null;
  }
}

/** 이번에 옮길 상태. 이미 그 상태거나 뒤로 가는 전환이면 null이다 */
export function decideJiraTransition(
  order: Order,
  stage: OrderStage,
  deploy?: DeploySignal,
): JiraStatus | null {
  if (!order.issueKey) return null;
  if (order.explicitJiraStatus) {
    return order.explicitJiraStatus === order.jiraStatus ? null : order.explicitJiraStatus;
  }
  const target = defaultJiraTarget(stage, order.issueType, deploy);
  if (!target || target === order.jiraStatus) return null;
  if (order.jiraStatus && RANK[target] < RANK[order.jiraStatus]) return null;
  return target;
}

/** 정한 전환을 지라에 반영하고 저장소에 남긴다. 옮긴 상태를 돌려준다 */
export async function syncJira(
  store: ConductorStore,
  orderId: string,
  stage: OrderStage,
  jira: JiraClient,
  deploy?: DeploySignal,
): Promise<JiraStatus | null> {
  const order = store.order(orderId);
  if (!order?.issueKey) return null;
  const to = decideJiraTransition(order, stage, deploy);
  if (!to) return null;
  await jira.transition(order.issueKey, to);
  const at = store.timestamp();
  store.append({
    type: 'jira-transition',
    at,
    record: {
      orderId,
      issueKey: order.issueKey,
      ...(order.jiraStatus ? { from: order.jiraStatus } : {}),
      to,
      at,
    },
  });
  store.updateOrder(orderId, { jiraStatus: to });
  return to;
}
