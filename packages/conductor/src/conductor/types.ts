/**
 * 컨덕터 도메인 타입.
 *
 * 컨덕터는 주문을 받아 워커에 나눠 주고 정해진 끝 자리까지 끌고 간다. 상태는 대화 밖
 * 저장소(`store.ts`)에 이벤트로 쌓는다. 여기 타입은 그 이벤트와 스냅샷의 꼴이다.
 */

import type { PreparedPlan } from './prepared-plan.js';
import type { WorkClass } from './work-class.js';
import { AGENT_ID_RE, ORDER_SCOPES } from '#core/core/constants.js';

export { AGENT_ID_RE, ORDER_SCOPES };
/** 주문 하나가 사람 손을 어디서 거치는지. merge-through는 머지까지 무승인이다 */
export type OrderScope = (typeof ORDER_SCOPES)[number];

export const INTAKE_KINDS = ['spoken', 'jira', 'external-queue', 'pr-watch'] as const;
export type IntakeKind = (typeof INTAKE_KINDS)[number];

export const ISSUE_TYPES = ['sub-task', 'task', 'bug', 'sub-bug', 'story', 'other'] as const;
export type IssueType = (typeof ISSUE_TYPES)[number];

export const WORKER_KINDS = ['subagent', 'orca-worktree', 'git-worktree'] as const;
export type WorkerKind = (typeof WORKER_KINDS)[number];

/** 주문이 고를 수 있는 effort. `agent-model.md`의 표가 쓰는 네 값이다 */
export const ORDER_EFFORTS = ['low', 'medium', 'high', 'xhigh'] as const;
export type OrderEffort = (typeof ORDER_EFFORTS)[number];

export const MODEL_REQUEST_SOURCES = ['user', 'recommended'] as const;
export type ModelRequestSource = (typeof MODEL_REQUEST_SOURCES)[number];

/** 주문이 워커에 요청한 모델. 워커가 실제로 이 모델로 도는지는 확인하지 않은 값이다 */
export interface ModelRequest {
  model: string;
  effort?: OrderEffort;
  /** 사용자가 정했는지 컨덕터 세션이 추천했는지 */
  source: ModelRequestSource;
  /** 고른 이유 한 줄. 추천이면 늘 있다 */
  reason?: string;
}

export const ORDER_STATUSES = [
  'queued',
  'running',
  'waiting-gate',
  'merged',
  'done',
  'failed',
  'escalated',
  'cancelled',
  'human-owned',
  'parked',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * 끝난 주문. tick이 더 손대지 않는다.
 * escalated는 여기 없다. 사람 결정을 기다리며 슬롯만 비운 상태라 게이트 승인으로 다시 움직인다.
 * 그동안 PR 감시가 같은 PR에 주문을 또 만들면 안 된다.
 * human-owned도 여기 없다. tick이 PR 머지를 지켜봐야 한다. parked는 끝 상태지만 PR이 열려 있을 수 있어
 * PR 감시는 따로 막는다(HUMAN_PR_STATUSES)
 */
export const TERMINAL_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'done',
  'failed',
  'cancelled',
  'parked',
]);

/**
 * `--after`로 기다리는 뒤 주문을 풀어 줘도 되는 앞 주문인지. 뒤 주문은 기본 브랜치에서 시작하므로 머지만
 * 됐으면 된다. 머지 뒤 배포 신호를 기다리는 merged도 풀어 준다. 리뷰만 하는 주문처럼 머지 없이 done으로
 * 끝나는 주문도 푼다
 */
export function afterSatisfied(order: Order): boolean {
  return order.status === 'done' || order.mergedAt !== undefined;
}

/**
 * `--after` 앞 주문을 아직 기다리는 queued 주문인지. 워커를 한 번 띄운 주문은 앞 주문이 풀린 뒤에 떴다.
 * 재개로 queued에 돌아와도 기다리는 주문으로 치지 않는다. 그래서 그사이 앞 주문을 지우거나 보관해도 뒤 주문은
 * 앞 주문을 다시 기다리지 않고 취소되지도 않는다.
 * workerId는 착수에 성공해 주문을 running으로 바꿀 때만 붙는다(engine의 launchQueued)
 */
export function awaitsAfter(order: Order): order is Order & { after: string[] } {
  return order.status === 'queued' && !!order.after?.length && !order.workerId;
}

/**
 * 아직 안 풀린 `--after` 앞 주문 id. 저장소에서 빠진 앞 주문도 안 풀린 것으로 센다.
 * 워커를 한 번 띄운 주문은 빈 배열이다(이유는 awaitsAfter). status는 보지 않는다. 취소한 주문의 안내를 정할 때도
 * 이 함수를 부르기 때문이다
 */
export function pendingAfterIds(order: Order, find: (id: string) => Order | undefined): string[] {
  if (order.workerId) return [];
  return (order.after ?? []).filter((id) => {
    const prev = find(id);
    return !prev || !afterSatisfied(prev);
  });
}

/** 사람이 PR을 넘겨받은 주문. PR 감시가 이 PR로 답글이나 재리뷰 주문을 새로 만들지 않는다 */
export const HUMAN_PR_STATUSES: ReadonlySet<OrderStatus> = new Set(['human-owned', 'parked']);

export const JIRA_STATUSES = ['TODO', 'In Progress', 'PR', 'Done', 'In-QA'] as const;
export type JiraStatus = (typeof JIRA_STATUSES)[number];

export interface Order {
  id: string;
  source: IntakeKind;
  /** 같은 주문이 두 번 들어오는지 가리는 키. 지라 키, 큐 메시지 id, PR 주소 같은 값이다 */
  sourceRef: string;
  /** `owner/name` 꼴 */
  repo: string;
  title: string;
  description?: string;
  preparedPlan?: PreparedPlan;
  scope: OrderScope;
  issueKey?: string;
  issueType?: IssueType;
  /** 워커가 차례로 돌릴 스킬 이름 */
  skillChain: string[];
  /** 사용자가 워커 종류를 직접 정했을 때. 비우면 런처가 handoff 표로 고른다 */
  workerKind?: WorkerKind;
  agent?: string;
  /** 비우면 모델 인자 없이 띄운다. 이 칸이 생기기 전 주문과 코드가 만드는 주문은 비어 있다 */
  modelRequest?: ModelRequest;
  /**
   * 동시 실행 슬롯을 셀 작업 유형. 접수 때 남긴다. 이 칸이 생기기 전 주문은 비어 있고
   * `orderWorkClass`가 스킬 체인으로 다시 고른다
   */
  workClass?: WorkClass;
  /**
   * 오르카 워커를 이 워크트리 아래 하위 워크트리로 띄운다. 접수 때 레포와 맞는지 확인하고 절대 경로로 풀어 둔다.
   * git 워크트리 워커는 이 값을 무시하고 경고만 남긴다
   */
  parentWorktree?: string;
  /** 워커 워크트리를 갈라낼 기준 브랜치나 ref. 비우면 런처 기본값을 따른다 */
  baseBranch?: string;
  status: OrderStatus;
  createdAt: string;
  updatedAt: string;
  workerId?: string;
  prRef?: string;
  /** 단일 리뷰에서 review의 postVerdict 입력을 끈다 */
  reviewCommentOnly?: boolean;
  jiraStatus?: JiraStatus;
  /** 사용자가 컨덕터 세션에서 직접 정한 지라 상태. 기본 규칙보다 먼저 본다 */
  explicitJiraStatus?: JiraStatus;
  mergedAt?: string;
  deployedAt?: string;
  /** 사람이 넘겨받은 시각. 이 시각부터 parkAfter를 센다 */
  humanOwnedAt?: string;
  /** PR 상태를 gh로 마지막에 확인한 시각. human-owned와 컨덕터가 쥔 주문이 같이 쓴다 */
  prCheckedAt?: string;
  /** order cancel에 적은 이유 */
  cancelReason?: string;
  /**
   * 워커의 spawnRequest로 생긴 주문이나 계획을 쪼갠 자식 주문이면 그 부모 주문. 이 주문의 워커는 더 못 늘린다
   */
  parentOrderId?: string;
  /** 확정 계획을 쪼개 접수한 부모 주문이면 쪼갠 방식. 자식이 다 끝난 뒤에야 이 주문의 워커가 뜬다 */
  planSplit?: PlanSplit;
  /** 계획을 쪼갠 자식 주문이면 맡은 단위. 계획은 부모의 preparedPlan에 있다 */
  planUnit?: PlanUnit;
  /**
   * 배포 주문이면 이 배포에 들어가는 주문 id. 워커가 done으로 끝나면 tick이 대상 주문마다 배포 성공 신호를 남긴다.
   * 접수 때 같은 레포의 있는 주문인지 확인했다
   */
  deploys?: string[];
  /**
   * `order add --after`로 건 앞 주문 id. 앞 주문이 다 머지되거나 done으로 끝나야 이 주문의 워커가 뜬다
   * (afterSatisfied). 앞 주문 하나라도 머지 없이 끝나면 tick이 이 주문을 취소한다. 워커를 한 번 띄운 뒤에는 재개로 queued에
   * 돌아와도 앞 주문을 더 기다리지 않아서 취소하지 않는다(awaitsAfter). 이 칸이 없는 옛 주문은 기다리지 않는다
   */
  after?: string[];
  /** 배포 주문의 워커가 done으로 보고한 시각과 배포 실행 주소. 실패나 취소로 끝나면 남지 않는다 */
  deployResult?: { at: string; ref?: string };
  /** 대상 주문에 배포 신호를 남긴 시각. 한 번만 남긴다 */
  deploysRecordedAt?: string;
  /**
   * 배포 신호를 이미 남긴 대상 주문 id. 다른 대상 때문에 다시 돌 때 이 대상의 신호는 다시 쓰지 않는다.
   * 옛 주문에는 없고 없으면 아직 아무 대상에도 안 남긴 것으로 본다
   */
  deploysRecordedTargets?: string[];
  /**
   * 승인한 배포 주문에서 배포 실패가 남았거나 환경별 신호를 못 읽어 성공을 안 남기기로 정한 대상 주문 id.
   * 다른 대상 때문에 다시 돌 때 판정하지 않는다. 판정에 쓴 환경별 신호 파일이 그 사이 지워질 수 있다
   */
  deploysRejectedTargets?: string[];
  /** 운영 채팅에서 승인한 배포 요청으로 만든 배포 주문이면 그 승인 범위. 워커가 이 범위의 배포를 다시 묻지 않는다 */
  deployApproval?: DeployApproval;
  /** 환경별 배포 뒤 확인 기록. 환경을 안 적은 배포 신호는 unknown에 남는다. 명령 문자열과 출력은 담지 않는다 */
  postDeploy?: Partial<Record<PostDeployEnvironment, PostDeployRecord>>;
  /**
   * 머지 뒤 배포 전에 배포 뒤 확인 명령을 판정하고 승인 대기 목록에 올린 시각. 한 번만 한다.
   * 확인 명령이 없거나 형식이 틀린 레포여도 적고 커밋을 못 읽었으면 적지 않는다. 옛 주문에는 없다
   */
  postDeployPreparedAt?: string;
}

export type PostDeployEnvironment = 'dev' | 'stage' | 'prod' | 'unknown';

/**
 * watching은 확인 중, alerted는 연속 실패를 알리고 사람 답을 기다리는 중이다.
 * superseded는 같은 환경에 새 배포가 와서, skipped는 사람이 답했거나 주문을 넘겨받아서 끝난 것이다.
 * reverting과 fixing은 사람이 고른 후속 주문이 이어받은 상태다
 */
export type PostDeployState =
  | 'watching'
  | 'alerted'
  | 'passed'
  | 'not-checked'
  | 'superseded'
  | 'reverting'
  | 'fixing'
  | 'skipped';

export interface PostDeployRecord {
  state: PostDeployState;
  /** 참이면 이 확인이 끝날 때까지 주문을 merged로 붙잡는다. 이미 끝난 주문의 확인은 거짓이다 */
  holdsOrder: boolean;
  /** 배포를 가리키는 주소. 레포와 환경, ref가 같은 기록은 명령을 한 번만 돌린다 */
  ref?: string;
  /** 배포 신호의 at. 같은 신호를 다시 만나도 확인을 새로 시작하지 않는 데 쓴다 */
  signalAt: string;
  /** 설정과 명령을 읽을 커밋. 확인하는 동안 기본 브랜치가 바뀌어도 이 커밋만 본다 */
  commit?: string;
  durationSec?: number;
  intervalSec?: number;
  failureThreshold?: number;
  timeoutSec?: number;
  startedAt: string;
  /**
   * durationSec을 세기 시작하는 시각. 명령을 한 번도 안 돌린 채 승인을 기다린 확인에만 있다. 기다리는 차례마다
   * 옮기고 명령을 처음 돌린 시각에서 멈춘다. 승인된 뒤에도 다른 이유로 막혀 있는 동안은 처음 막힌 시각이다.
   * 없으면 startedAt부터 센다
   */
  durationFrom?: string;
  /** 마지막 차례의 시각. 명령이 막혀 못 돌린 차례도 센다 */
  lastCheckAt?: string;
  /** 명령을 실제로 돌린 횟수 */
  checks: number;
  consecutiveFailures: number;
  /** 시간 초과나 실행 실패로 종료 코드를 못 받았으면 없다 */
  lastExitCode?: number;
  lastTimedOut?: boolean;
  lastDurationMs?: number;
  /** 확인하지 않았거나 못 돌린 이유, 중간에 끝난 이유 */
  reason?: string;
  gateId?: string;
  followUpOrderId?: string;
}

/** 확인 중이거나 알림의 답을 기다리는 기록인지. 후속 주문이 이어받은 reverting과 fixing은 뺀다 */
export function isPostDeployOpen({ state }: Pick<PostDeployRecord, 'state'>): boolean {
  return state === 'watching' || state === 'alerted';
}

/** 계획 자식 주문의 sourceRef 접두어. 뒤에 `<planId>:<index>`가 붙는다 */
export const PLAN_UNIT_SOURCE_PREFIX = 'plan-unit:';

export function planUnitSourceRef(planId: string, index: number): string {
  return `${PLAN_UNIT_SOURCE_PREFIX}${planId}:${index}`;
}

/** 쪼갠 자식이 결과를 모으는 원격 브랜치. 계획 id 앞 8자로 짓는다 */
export function sharedBranchName(planId: string): string {
  return `feat/plan-${planId.replace(/[^A-Za-z0-9-]/g, '').slice(0, 8)}`;
}

/** sharedBranchName이 만드는 꼴인지. 저장소에서 읽은 값을 지시서의 셸 명령에 넣기 전에 본다 */
export function isSharedBranchName(branch: string): boolean {
  return /^feat\/plan-[A-Za-z0-9-]{1,8}$/.test(branch);
}

/** 다시 돌려도 실패한 계획 자식에 여는 no-procedure 게이트의 payload kind */
export const PLAN_CHILD_FAILED = 'plan-child-failed';

/** 배포 뒤 확인이 연달아 실패했을 때 여는 no-procedure 게이트의 payload kind */
export const POST_DEPLOY_HEALTH = 'post-deploy-health';

/** 계획 자식은 실패하면 사람에게 묻기 전에 이만큼 다시 띄운다 */
export const PLAN_CHILD_MAX_RETRIES = 1;

/** 줄기(서로 의존이 없는 태스크 덩어리) 단위와 층 안 태스크 단위 */
export type PlanSplitUnit = 'stream' | 'layer-task';

export interface PlanSplit {
  unit: PlanSplitUnit;
  /** 자식 워커들이 결과를 모으는 원격 브랜치. 부모 워커가 이 브랜치로 PR 하나를 만든다 */
  sharedBranch: string;
  /** 접수 때 만든 자식 주문 수 */
  children: number;
}

export interface PlanUnit {
  /** 계획 안에서 몇 번째 단위인지. 0부터 센다 */
  index: number;
  taskIds: string[];
  /** 결과를 올릴 원격 브랜치. 부모의 planSplit.sharedBranch와 같고 지시서가 부모를 안 찾아도 되게 같이 둔다 */
  sharedBranch: string;
  /** 먼저 공용 브랜치에 올라가야 착수할 수 있는 자식 주문 id */
  dependsOn: string[];
  /** 실패해서 다시 띄운 횟수. 자식당 1번까지다 */
  retries: number;
}

/** 배포 요청 게이트가 고정한 범위. 승인 대상 해시에 그대로 들어간다 */
export interface DeployApproval {
  gateId: string;
  decisionId?: string;
  repo: string;
  target: string;
  app: string;
  environment: 'dev' | 'stage';
  prRef: string;
  commit: string;
  issueKey?: string;
}

export const WORKER_STATUSES = [
  'starting',
  'running',
  'stopped',
  'finished',
  'failed',
  'released',
] as const;
export type WorkerStatus = (typeof WORKER_STATUSES)[number];

/** 슬롯을 차지하는 워커 상태 */
export const ACTIVE_WORKER_STATUSES: ReadonlySet<WorkerStatus> = new Set(['starting', 'running']);

export const STOP_REASONS = [
  'rate-limit',
  'account-changed',
  'orca-issue',
  'disconnected',
  'error',
  'unknown',
] as const;
export type StopReason = (typeof STOP_REASONS)[number];

/** 워커 id는 inbox 파일 이름에 들어가므로 경로 문자가 없는 꼴만 받는다 */
export const WORKER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function isWorkerId(v: string): boolean {
  return WORKER_ID_PATTERN.test(v);
}

export interface Worker {
  id: string;
  orderId: string;
  kind: WorkerKind;
  agent?: string;
  /** 이 워커가 차지한 슬롯 유형. 띄울 때 주문 유형을 그대로 남긴다. 옛 워커는 비어 있다 */
  workClass?: WorkClass;
  /** 워커는 하위 워커를 못 띄운다. 이 값이 conductor가 아니면 저장소가 거절한다 */
  spawnedBy: 'conductor';
  /** 같은 주문에서 몇 번째로 띄운 워커인지. 1부터 센다 */
  attempt: number;
  status: WorkerStatus;
  /** 런처가 워커를 다시 찾는 식별자. 오르카 dispatch id, 워크트리 경로, 서브에이전트 이름 중 하나다 */
  handle?: string;
  /**
   * 런처가 워커 워크트리에 쓴 브랜치. 재개로 새 워크트리를 만들 때 이 브랜치를 이어받는다.
   * 오르카 워커는 워크트리를 먼저 만드는 길(지라 주문, 하위 워크트리)로 띄웠을 때만 남는다. git 워크트리
   * 워커는 체크아웃한 브랜치를 읽을 수 있을 때 남는다. 런처가 브랜치를 확인하지 못하면 앞 워커 값으로 채우지
   * 않고 비워 둔다. 다음 재개는 앞 워크트리의 실제 체크아웃을 다시 읽는다
   */
  branch?: string;
  /** 워커 세션의 Claude Code 세션 id. 런처가 띄울 때 응답에서 받았을 때만 있다. 트랜스크립트를 바로 찾는 데 쓴다 */
  sessionId?: string;
  account?: string;
  startedAt: string;
  lastSeenAt: string;
  stopReason?: StopReason;
  /** 살아 있는 오르카 워커의 release를 처음 거절당한 시각 */
  releaseRefusedAt?: string;
  /** 컨덕터가 오르카 터미널에서 한도 표시를 처음 본 시각. 오래 안 풀리면 사람에게 올리는 기준이다 */
  rateLimitedAt?: string;
  /** 오르카가 알려 준 한도가 풀리는 시각 */
  rateLimitResetsAt?: string;
  /** 한도를 오르카 표식(failure)으로 알았는지 출력 문구(text)로 알았는지 */
  rateLimitSource?: 'failure' | 'text';
  /** 워커가 status waiting으로 알린 대기. 다른 보고나 체크포인트가 오면 지운다 */
  waiting?: WorkerWaiting;
}

export interface WorkerWaiting {
  /** 무엇을 기다리는지 한 줄 */
  reason: string;
  /** 대기 보고를 받은 시각. 대기가 너무 길어졌는지 이 시각부터 센다 */
  since: string;
  /** 워커가 적은 대기 기한. 지나면 기한까지 기다린 뒤에도 소식이 없는 것으로 본다 */
  until?: string;
}

export interface Checkpoint {
  orderId: string;
  workerId: string;
  /** 지금 돌던 스킬 */
  skill: string;
  /** ship이면 SHIP_PHASES 중 하나, 다른 스킬은 스킬이 정한 단계 이름 */
  phase?: string;
  round?: number | null;
  /** 다음에 할 일 한 줄 */
  next: string;
  completedSkills: string[];
  /** ship 체크포인트 디렉토리. 있으면 재개 때 `checkCheckpoint`로 git, PR 상태와 맞춰 본다 */
  shipDir?: string;
  /** 워커가 남긴 파일 경로나 PR 주소. 재개 프롬프트에는 본문이 아니라 이 참조만 싣는다 */
  refs: string[];
  /**
   * 워커가 마지막으로 본 PR CI 결과와 그 시각. none은 CI가 없는 레포다. 화면 서버가 gh를 부르지 않고
   * CI를 그리는 출처라 비어 있으면 화면은 '모름'으로 그린다.
   * prRef는 그 결과를 남길 때 주문의 PR이다. 주문 PR과 다르면 화면은 그 값을 버린다.
   * PR이 없을 때 남긴 값도 주문에 PR이 붙으면 버린다
   */
  ci?: { state: CiState; at: string; prRef?: string };
  savedAt: string;
}

export const CI_STATES = ['passed', 'failed', 'pending', 'none'] as const;
export type CiState = (typeof CI_STATES)[number];

export function isCiState(v: string): v is CiState {
  return (CI_STATES as readonly string[]).includes(v);
}

/** CI 값이 주문의 지금 PR에서 남긴 것인지. 둘 다 PR이 없으면 같은 PR로 본다 */
export function ciBelongsTo(
  ci: Checkpoint['ci'],
  prRef: string | undefined,
): ci is NonNullable<Checkpoint['ci']> {
  return ci !== undefined && ci.prRef === prRef;
}

export const GATE_TYPES = [
  'merge',
  'slack-post',
  'interview',
  'review-manual-switch',
  'no-procedure',
  'file-overlap',
  'deploy-request',
] as const;
/**
 * 사람 확인이 필요한 자리. no-procedure는 컨덕터가 처리 절차를 못 세운 경우고 file-overlap은 같은 레포 두 주문이 같은 파일을 많이 고친 경우다.
 * deploy-request는 운영 채팅이 머지된 주문의 dev, stage 배포를 요청한 자리다. 승인하면 tick이 배포 주문을 만든다
 */
export type GateType = (typeof GATE_TYPES)[number];
/** 봇 채팅에서 승인을 받아 닫는 게이트. 머지 외에는 워커를 멈춰 세우는 확인 자리와 슬랙 게시 승인만 넣었다 */
export const BOT_GATE_TYPES: readonly GateType[] = [
  'merge',
  'file-overlap',
  'review-manual-switch',
  'deploy-request',
  'slack-post',
];
/**
 * 봇 채팅에서 Orca 항목 답 본문으로 닫는 게이트. 승인 판정이 아니라 사람이 고르거나 처리했다고 알리는 자리라
 * BOT_GATE_TYPES와 따로 둔다. 서명, 채팅 문구 승인, 영수증 재확인 같은 승인 규칙을 섞지 않는다
 */
export const BOT_ANSWER_GATE_TYPES: readonly GateType[] = ['no-procedure', 'interview'];

/**
 * taken-over는 사람이 PR을 넘겨받거나 주문을 취소하면서 같이 종료한 게이트다.
 * superseded는 사람이 답하지 않았는데 물을 거리가 없어져 컨덕터가 닫은 게이트다(PR이 이미 머지됐거나 주문이 끝남)
 */
export type GateDecision = 'approved' | 'rejected' | 'taken-over' | 'superseded';

export type GateDeliveryOutcome =
  | 'delivered'
  | 'failed'
  | 'host-action'
  | 'no-worker'
  | 'unknown'
  | 'superseded';

export interface DecisionReceipt {
  id: string;
  deliveryId: string;
  target: string;
  repo: string;
  workerId?: string;
  prRef?: string;
  head?: string;
  base?: string;
}

export interface SlackPublicationEvidence {
  deliveryId: string;
  channel: string;
  ts: string;
  threadTs?: string;
}

export interface SlackDraftReplacement {
  replacementGateId: string;
  approvedDeliveryId: string;
  previousDigest: string;
  replacementDigest: string;
}

export interface ApprovedDeployment {
  repo: string;
  ref: string;
  sha: string;
  environment: string;
  runId: number;
  attempt: number;
  deploymentId: number;
}

export type GateCompletionEvidence =
  | { kind: 'github-deployment'; target: ApprovedDeployment; statusId: number; jobId: number }
  | {
      kind: 'orca-worker';
      workerId: string;
      dispatchId: string;
      runId: string;
      state: 'stopped' | 'succeeded';
      liveness: 'exited' | 'gone';
      /** 터미널을 마지막으로 가진 Dispatch가 해제했다. handedOnTo가 있으면 그 마지막 항목이 소유자다 */
      terminalState: 'released';
      /** 터미널 소유권을 넘겨받은 후속 Dispatch를 넘긴 순서대로 적는다 */
      handedOnTo?: {
        dispatchId: string;
        state: 'stopped' | 'succeeded';
        liveness: 'exited' | 'gone';
      }[];
      removedWorkspace?: string;
    };

export interface Gate {
  id: string;
  orderId?: string;
  type: GateType;
  status: 'open' | 'resolved';
  reason: string;
  refs: string[];
  /** 슬랙 초안의 채널과 본문 경로처럼 승인 뒤 다시 쓸 값 */
  payload?: Record<string, string>;
  approvedDeployment?: ApprovedDeployment;
  completion?: { at: string; evidence: GateCompletionEvidence };
  openedAt: string;
  resolvedAt?: string;
  decision?: GateDecision;
  /** interview 게이트에 사람이 적은 답 */
  answer?: string;
  /** 종료한 쪽이 hostActions를 못 돌려 결정을 아직 워커에 못 전했다. 다음 tick이 전한다 */
  deliveryPending?: boolean;
  /** send가 던져서 다시 전하려고 한 횟수. 대기가 걷히면 지운다 */
  deliveryAttempts?: number;
  deliveryOutcome?: GateDeliveryOutcome;
  deliveryDetail?: string;
  hostOfferedAt?: string;
  workerReport?: { at: string; workerId: string; ref: string };
  decisionBy?: string;
  receipt?: DecisionReceipt;
  /** Orca 항목의 사람 답으로 닫았을 때 그 답의 위치. 같은 답이 다시 와도 결정을 새로 쓰지 않는 근거다 */
  decisionSource?: OrcaItemSource;
  /** 승인 경로 감사 기록. webauthn은 이전 결정 재생에만 쓴다 */
  decisionVia?: DecisionVia;
  chatApprovalOffer?: ChatApprovalOffer;
  /** 운영 봇이 이 게이트를 묻는 데 쓴 Orca 항목. 채팅 안내 없이 질문만 단 항목과 인계 뒤 다시 단 항목이 여기 남는다 */
  items?: GateItemRef[];
  /** 정리한 항목. 게이트가 닫힌 뒤의 항목과 인계 뒤 닫은 옛 채팅 항목이 남는다. 키는 `<botId>:<항목 번호>`다 */
  itemCleanup?: Record<string, GateItemCleanup>;
  /**
   * 재개 게이트 승인 답으로 이미 멈춘 앞 워커. 멈춘 뒤 잠금 안 확인에서 닫지 못하면 게이트가 열린 채 남는데,
   * 다음 답이 같은 dispatch를 다시 멈추지 않게 한다. 결정 대상 해시에 안 들어가게 payload 밖에 둔다
   */
  stoppedWorker?: GateStoppedWorker;
  /** 결정이 전달을 기다리는 동안 워커가 다시 올린 보고. 승인 대상이 아니라 사유와 refs는 안 바꾸고 대신할 게이트를 열 때만 쓴다 */
  latestReport?: { at: string; reason: string; refs: string[] };
}

export interface GateItemRef {
  botId: string;
  chatId: string;
  item: number;
  uid?: string;
  at: string;
}

export interface GateStoppedWorker {
  workerId: string;
  dispatch: string;
  at: string;
}

/**
 * done은 Orca가 항목을 닫았고 refused는 다시 시도하지 않는 거절이다. retry는 Orca가 거절했지만 시도 횟수(attempts)가
 * 상한에 안 닿아 다음 정리가 다시 부른다
 */
export interface GateItemCleanup {
  at: string;
  outcome: 'done' | 'refused' | 'retry';
  detail?: string;
  attempts?: number;
}

export interface ChatApprovalOffer {
  id: string;
  botId: string;
  chatId: string;
  target: string;
  /** PR이 걸린 게이트만 있다. 파일 중첩 게이트는 PR 없이 게이트 범위만 고정한다 */
  prRef?: string;
  head?: string;
  base?: string;
  offeredAt: string;
  item?: { number: number; uid: string };
  /** 안내할 때 보인 사유와 refs. 해시에서 빠진 값이라 PR 없는 게이트는 결정할 때 바뀐 문구를 함께 돌려준다 */
  shown?: { reason: string; refs: string[] };
}

export type DecisionVia =
  | { kind: 'webauthn'; credentialId: string; signCount: number } // 이전 로그 재생 전용
  | { kind: 'trusted-chat'; offerId: string; botId: string; chatId: string }
  /** trusted-chat 레포에서 운영 봇 항목의 한 줄 답이나 버튼 답으로 닫았다. 서명이나 공식 증빙 없이 운영 채팅의 신뢰를 항목 답까지 넓힌 경로다 */
  | {
      kind: 'trusted-item';
      botId: string;
      chatId: string;
      item: number;
      question: string;
      answer: string;
    };

export interface OrcaItemSource {
  kind: 'orca-item';
  botId: string;
  chatId: string;
  item: number;
  itemUid: string;
  question: string;
  answer: string;
  attestation?: { issuer: string };
}

export const NEED_KINDS = [
  'merge-approval',
  'slack-post',
  'interview-answer',
  'review-manual-switch',
  'simple-approval',
  'manual-verification',
  'cleanup',
  'auth',
  'account-switch',
  'other',
] as const;
/** 워커가 혼자 못 넘는 자리. 컨덕터가 게이트로 올릴지 bypass로 처리할지 가른다 */
export type NeedKind = (typeof NEED_KINDS)[number];

/**
 * simple-approval을 컨덕터가 혼자 넘겨도 되는 ship 단계. ⓐ draft PR 올리기, ⓑ Copilot 반영 계획, ⓒ ready 전환이다.
 * 자유 문장인 need.detail로 가르지 않고 워커가 이 값을 따로 싣게 한다
 */
export const SHIP_APPROVAL_STEPS = ['ship-draft', 'ship-plan', 'ship-ready'] as const;
export type ShipApprovalStep = (typeof SHIP_APPROVAL_STEPS)[number];

export function isShipApprovalStep(v: string): v is ShipApprovalStep {
  return (SHIP_APPROVAL_STEPS as readonly string[]).includes(v);
}

/** 승인한 배포 요청으로 만든 배포 주문의 워커가 그 범위의 배포를 시작하며 남기는 단계 값 */
export const DEPLOY_APPROVED_STEP = 'deploy-approved';
export type ApprovalStep = ShipApprovalStep | typeof DEPLOY_APPROVED_STEP;

export function isApprovalStep(v: string): v is ApprovalStep {
  return isShipApprovalStep(v) || v === DEPLOY_APPROVED_STEP;
}

export const REPORT_STATUSES = [
  'progress',
  'waiting',
  'done',
  'failed',
  'stopped',
  'needs',
] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/** 워커가 컨덕터에 돌려주는 결과. 원문 로그나 diff는 담지 않고 요약과 참조만 담는다 */
export interface WorkerReport {
  workerId: string;
  status: ReportStatus;
  summary: string;
  refs: string[];
  skill?: string;
  prRef?: string;
  merged?: boolean;
  stopReason?: StopReason;
  need?: { kind: NeedKind; detail: string; step?: ApprovalStep };
  /** status waiting일 때 무엇을 언제까지 기다리는지 */
  wait?: { reason: string; until?: string };
  /** 워커가 하위 워커가 필요하다고 판단했을 때. 컨덕터가 새 주문으로 받는다 */
  spawnRequest?: { title: string; detail: string };
  /** 배포 주문의 워커가 실은 배포 실행 주소. 대상 주문의 배포 신호 ref로 쓴다 */
  deployRef?: string;
}

/**
 * 보고의 ref 하나를 저장소로 복사한 결과. `refs`는 워커가 보낸 값 그대로 두고 사본은 여기 따로 남긴다.
 * 옛 이벤트에는 이 칸이 없다.
 */
export interface RefCopy {
  /** 워커가 보낸 원래 값 */
  ref: string;
  /** 저장소 기준 상대 경로(`refs/<주문 id>/<이름>`). 건너뛰었으면 없다 */
  path?: string;
  /** 파일 상한을 넘어 앞부분만 남겼다 */
  truncated?: boolean;
  /** 원래 파일 크기(바이트). 자르거나 건너뛰었을 때만 남긴다 */
  size?: number;
  /** 복사하지 않은 이유. report-limit은 보고 하나 합계 상한, denied는 비밀 값이 있을 만한 자리, error는 읽기나 쓰기 실패다 */
  skipped?: 'report-limit' | 'error' | 'denied';
  reason?: string;
}

/** 이력에 남기는 보고. 하위 주문 요청은 적용할 때 주문으로 옮겨지므로 다시 남기지 않는다 */
export type StoredReport = Omit<WorkerReport, 'spawnRequest'> & { refCopies?: RefCopy[] };

export interface BypassRecord {
  orderId?: string;
  need: NeedKind;
  /** 워커가 적어 보낸 승인 단계. 자기 신고라 사후에 볼 수 있게 남긴다 */
  step?: ApprovalStep;
  action: string;
  at: string;
}

export interface JiraTransitionRecord {
  orderId: string;
  issueKey: string;
  from?: JiraStatus;
  to: JiraStatus;
  at: string;
}

/** 저장소에 한 줄씩 쌓는 이벤트. 스냅샷은 이걸 재생해서 만든다 */
export type ConductorEvent =
  | { type: 'order-added'; at: string; order: Order }
  | { type: 'order-updated'; at: string; orderId: string; patch: Partial<Omit<Order, 'id'>> }
  | { type: 'worker-started'; at: string; worker: Worker }
  | {
      type: 'worker-updated';
      at: string;
      workerId: string;
      patch: Partial<Omit<Worker, 'id' | 'spawnedBy'>>;
      /** 지운 칸. JSON 한 줄로 쌓으면 undefined 칸이 사라져 재생할 때 앞 값이 되살아나서 따로 적는다 */
      unset?: string[];
    }
  | { type: 'checkpoint-saved'; at: string; checkpoint: Checkpoint }
  | { type: 'gate-opened'; at: string; gate: Gate }
  | { type: 'gate-chat-offered'; at: string; gateId: string; offer: ChatApprovalOffer }
  | { type: 'gate-item-attached'; at: string; gateId: string; ref: GateItemRef }
  | {
      type: 'gate-item-cleaned';
      at: string;
      gateId: string;
      botId: string;
      item: number;
      cleanup: GateItemCleanup;
    }
  | { type: 'gate-worker-stopped'; at: string; gateId: string; stopped: GateStoppedWorker }
  | { type: 'gate-reported'; at: string; gateId: string; reason: string; refs: string[] }
  | {
      type: 'gate-updated';
      at: string;
      gateId: string;
      reason: string;
      refs: string[];
      payload?: Record<string, string>;
    }
  | {
      type: 'gate-resolved';
      at: string;
      gateId: string;
      decision: GateDecision;
      approvedDeployment?: ApprovedDeployment;
      answer?: string;
      deliveryPending?: boolean;
      decisionBy?: string;
      receipt?: DecisionReceipt;
      decisionSource?: OrcaItemSource;
      decisionVia?: DecisionVia;
    }
  | { type: 'gate-completed'; at: string; gateId: string; evidence: GateCompletionEvidence }
  /** pending이 true면 결정 전달을 tick에 넘겼고 false면 tick이 그 일을 마쳤다 */
  | {
      type: 'gate-delivery';
      at: string;
      gateId: string;
      pending: boolean;
      attempts?: number;
      outcome?: GateDeliveryOutcome;
      detail?: string;
      hostOfferedAt?: string;
      workerReport?: NonNullable<Gate['workerReport']>;
    }
  | { type: 'bypass'; at: string; record: BypassRecord }
  | { type: 'jira-transition'; at: string; record: JiraTransitionRecord }
  | { type: 'slack-posted'; at: string; gateId: string; ref: string }
  | { type: 'slack-draft-replaced'; at: string; gateId: string; replacement: SlackDraftReplacement }
  | {
      type: 'slack-draft-replacement-held';
      at: string;
      gateId: string;
      replacement: SlackDraftReplacement;
    }
  | {
      type: 'slack-publication-confirmed';
      at: string;
      gateId: string;
      evidence: SlackPublicationEvidence;
    }
  /** 사람이 끝난 주문을 지웠다. 그 주문의 워커, 체크포인트, 게이트, bypass 기록도 스냅샷에서 뺀다 */
  | { type: 'order-removed'; at: string; orderId: string }
  /**
   * clearedReports는 이번 tick이 inbox에서 지운 보고 파일이다. 적용 기록에서 뺀다.
   * idle은 앞 tick 뒤로 이 tick까지 tick 말고는 이벤트가 없고 tick이 한 일도 오류도 없었다는 뜻이다
   */
  | { type: 'tick'; at: string; clearedReports?: string[]; idle?: boolean }
  /** inbox의 보고 파일 하나를 적용했다. 지우기에 실패해 다음 tick에 다시 보여도 또 적용하지 않는다 */
  | { type: 'report-applied'; at: string; name: string; report?: StoredReport }
  /** 앞 프로세스가 줄 중간에 죽은 꼬리를 개행으로 끊었다는 표시. replay가 바로 앞 깨진 줄을 건너뛴다 */
  | { type: 'tail-repaired'; at: string };

/** 지운 주문에서 남기는 것. 같은 출처를 다시 받지 않고 하위 주문 상한을 셀 만큼만 둔다 */
export interface RemovedOrder {
  sourceRef: string;
  parentOrderId?: string;
  removedAt: string;
  /** 모아 둔 이벤트를 `archive/<이 달>/<주문 id>/`로 옮긴 달. 옮긴 뒤 다시 옮기지 않는다 */
  archived?: string;
}

/**
 * 보관소(`archive/<month>/<주문 id>/`)로 옮긴 주문에서 남기는 것. 지운 주문처럼 같은 출처를 다시 받지 않고
 * 하위 주문 상한을 센다. parked 주문이면 사람에게 넘긴 PR을 남겨 PR 감시가 그 PR로 주문을 새로 만들지 않게 한다
 */
export interface ArchivedOrder {
  sourceRef: string;
  parentOrderId?: string;
  archivedAt: string;
  /** 보관한 달(YYYY-MM). 주문이 끝난 달이다 */
  month: string;
  humanPr?: string;
}

export interface ConductorSnapshot {
  orders: Record<string, Order>;
  removedOrders: Record<string, RemovedOrder>;
  archivedOrders: Record<string, ArchivedOrder>;
  /**
   * 보관 기간이 지나 상태에서 뺀 닫힌 게이트의 `payload.sourceRef`와 닫힌 시각. 같은 출처로 다시 묻지 않게
   * 접수와 PR 감시가 `gates`와 함께 본다. `removedOrders`처럼 늘기만 한다
   */
  askedSourceRefs: Record<string, string>;
  workers: Record<string, Worker>;
  /** 주문마다 마지막 체크포인트 하나 */
  checkpoints: Record<string, Checkpoint>;
  gates: Record<string, Gate>;
  bypasses: BypassRecord[];
  jiraTransitions: JiraTransitionRecord[];
  slackPosted: Record<string, string>;
  /** gate-opened의 필드와 구분해 전용 교체 이벤트에서 확인한 관계만 보관한다 */
  slackDraftReplacements: Record<string, SlackDraftReplacement>;
  /** 복수 후보를 확인한 승인 작업 ID */
  slackDraftReplacementHolds: Record<string, string>;
  /** 먼저 붙은 게이트를 보관한 뒤에도 같은 메시지를 다른 작업에 쓰지 못하게 한다 */
  slackMessageClaims: Record<string, string | (SlackPublicationEvidence & { gateId: string })>;
  /** 적용한 보고 파일 이름과 시각 */
  appliedReports: Record<string, string>;
  reports: Record<string, (StoredReport & { at: string })[]>;
  ticks: number;
  /** 마지막 tick 시각. 감시 주기보다 자주 돌지 않게 막는 데 쓴다 */
  lastTickAt?: string;
  /** 상태가 안 바뀐 tick이 연달아 몇 번 왔는지. 세션이 반복 간격을 늘릴지 정하는 데 쓴다 */
  idleTicks?: number;
  /** 마지막 tick 이벤트까지 재생한 이벤트 수. 다음 tick이 그 사이 바뀐 게 있는지 가린다 */
  lastTickEventCount?: number;
  /** 재생한 이벤트 수. 스냅샷 파일이 로그보다 뒤처졌는지 가린다 */
  eventCount: number;
}

export function isOrderScope(v: string): v is OrderScope {
  return (ORDER_SCOPES as readonly string[]).includes(v);
}

export function isWorkerKind(v: string): v is WorkerKind {
  return (WORKER_KINDS as readonly string[]).includes(v);
}

export function isNeedKind(v: string): v is NeedKind {
  return (NEED_KINDS as readonly string[]).includes(v);
}

export function isStopReason(v: string): v is StopReason {
  return (STOP_REASONS as readonly string[]).includes(v);
}

export function isJiraStatus(v: string): v is JiraStatus {
  return (JIRA_STATUSES as readonly string[]).includes(v);
}

export function isIssueType(v: string): v is IssueType {
  return (ISSUE_TYPES as readonly string[]).includes(v);
}
