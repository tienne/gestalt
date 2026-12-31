// 패널과 워커가 함께 읽는 약속. 값의 꼴은 `gestalt conductor status --all --json` 출력을 따른다.
import type { StageCanvas } from './stage-canvas'

/** `packages/conductor/src/conductor/types.ts`의 ORDER_STATUSES와 같은 순서. 레포 테스트가 둘을 맞춰 본다 */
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
  'parked'
] as const

/** tick이 더 손대지 않는 주문. 상태 표시줄의 주문 수에서 뺀다 */
export const TERMINAL_ORDER_STATUSES: readonly string[] = ['done', 'failed', 'cancelled', 'parked']

/** `packages/conductor/src/conductor/work-class.ts`의 WORK_CLASSES와 같은 순서. 동시 실행 슬롯을 이 유형마다 따로 센다 */
export const WORK_CLASSES = ['lookup', 'review', 'work'] as const
export type WorkClass = (typeof WORK_CLASSES)[number]
export const WORK_CLASS_LABEL: Record<WorkClass, string> = { lookup: '조회', review: '리뷰', work: '작업' }
export const isWorkClass = (v: unknown): v is WorkClass => typeof v === 'string' && (WORK_CLASSES as readonly string[]).includes(v)
/** 주문이 워커에 요청한 모델. 실제로 이 모델로 도는지는 CLI도 확인하지 않는다 */
export type ModelRequestView = {
  model: string
  effort?: string
  source?: 'user' | 'recommended'
  /** 컨덕터가 적은 글이라 업무 내용이 섞일 수 있어서 데스크톱에서만 그린다 */
  reason?: string
}
/** 유형 하나의 슬롯 사용량 */
export type WorkerSlot = { active: number; limit: number }

export type Bypass = { need: string; action: string; at: string }

/** 주문의 마지막 체크포인트. 워커가 어느 스킬의 어느 단계에 있는지 */
export type CheckpointView = {
  skill: string
  phase?: string
  round?: number
  next: string
  completedSkills: string[]
  savedAt: string
}

/** todo 한 줄. 제목은 워커가 쓴 글이라 데스크톱에서만 그린다 */
export type WorkTask = { title: string; status: 'pending' | 'in_progress' | 'completed' }

/** 서브에이전트 한 줄. detached는 백그라운드로 띄우고 완료 알림을 아직 못 받은 것이다 */
export type WorkSubagent = { name: string; startedAt: string; state: 'running' | 'detached' | 'done' }

/**
 * 리뷰 라운드 집계. done은 결과를 받은 리뷰어, running은 아직 도는 리뷰어, failed는 실패하고 다시 안 띄운 리뷰어다.
 * round는 몇 번째 라운드인지인데 이 값을 안 싣는 CLI면 없다
 */
export type WorkReview = { startedAt: string; round?: number; total: number; done: number; running: number; failed: number }

/** tool 호출 한 줄. detail은 명령이나 경로 앞부분이라 데스크톱에서만 그린다 */
export type WorkTool = { at: string; tool: string; detail: string; ok?: boolean }

/**
 * `status --with-activity`가 주문마다 싣는 작업 내용. 이 플래그를 모르는 옛 CLI면 주문에 없다.
 * null은 컨덕터가 못 구했다는 뜻이다(Codex 워커, 트랜스크립트를 못 찾음)
 */
export type WorkView = {
  activity: { tool: string; file?: string; at: string } | null
  changedFiles: string[] | null
  /** 같은 레포 다른 주문도 고친 파일 */
  overlapFiles: string[]
  tasks: { items: WorkTask[]; done: number; total: number } | null
  subagents: WorkSubagent[] | null
  /**
   * 지금 도는 리뷰 라운드의 리뷰어 집계. 합의, 검증 에이전트와 이전 라운드는 안 섞인다.
   * 라운드가 끝났거나 리뷰어를 띄운 적이 없으면 null이고 이 값을 모르는 옛 CLI면 없다
   */
  review?: WorkReview | null
  recentTools: WorkTool[] | null
  /** 트랜스크립트 앞부분을 건너뛰고 읽었으면 partial */
  history: 'full' | 'partial' | null
}

/** 워커가 status waiting으로 알린 대기 */
export type WaitingView = { reason: string; since: string; until?: string }

export type BotOwnerView = { botId: string; name: string; chatId: string }
export const MONITOR_RUN_STATES = ['chat-unavailable', 'precheck-skipped', 'post-failed', 'completed', 'no-output', 'unknown'] as const
export type MonitorRunState = (typeof MONITOR_RUN_STATES)[number]
export type MonitorRun = { id: string; at: number; state: MonitorRunState }
export type MonitorView = {
  automationId: string
  nextCheckAt: number | null
  latestRun: MonitorRun | null
  latestPosting: MonitorRun | null
}

/** 컨덕터 칸에 쓰는 값. 컨덕터가 안 주는 칸은 비어 있고 화면도 그 칸을 뺀다 */
export type ConductorInfo = {
  pollIntervalSec?: number
  /** 전체 한도. 유형별 한도를 아는 CLI면 그 합이다 */
  maxWorkers?: number
  activeWorkers?: number
  /** 유형별 사용량. 옛 CLI에는 없고 없으면 전체 슬롯 한 줄만 그린다 */
  workerSlots?: Partial<Record<WorkClass, WorkerSlot>>
  queuedOrders?: number
  prWatchRepos?: string[]
  disconnectedWorkers?: number
  compactions?: number
  /** 최근에 tick을 돌린 컨덕터 세션. 플러그인이 이 세션의 오르카 탭을 찾아간다 */
  session?: { id: string; cwd?: string }
  botOwner?: BotOwnerView
}

/** CLI가 이벤트 로그에서 고른 한 줄. summary에 바깥에서 온 글이 섞여 있으니 텍스트로만 그린다 */
export type EventView = { at: string; type: string; orderId?: string; summary: string; until?: string }

export type OrderView = {
  id: string
  status: string
  scope: string
  repo: string
  title: string
  updatedAt?: string
  worker?: string
  workerKind?: string
  workerStatus?: string
  /** 동시 실행 슬롯 유형. 워커 종류(workerKind)와 다른 칸이다. 옛 CLI에는 없다 */
  workClass?: WorkClass
  /** 옛 CLI에는 없고 모델을 정하지 않은 주문에도 없다 */
  modelRequest?: ModelRequestView
  pr?: string
  issue?: string
  /** merged인데 지라 QA 대상이라 배포 신호를 기다리는 주문. 옛 CLI에는 없고 없으면 머지됨으로 그린다 */
  awaitingDeploy?: boolean
  bypasses: Bypass[]
  /** 워커가 만든 하위 주문이면 그 워커의 주문 */
  parentOrderId?: string
  /** 오르카 워커가 하위 워크트리로 뜬 자리. 절대 경로다 */
  parentWorktree?: string
  /** 부모 워크트리를 오르카에서 찾았을 때 그 브랜치 */
  parentBranch?: string
  baseBranch?: string
  /** 아래 셋은 워커 워크트리를 오르카에서 찾았을 때만 있다 */
  workspaceId?: string
  worktreePath?: string
  branch?: string
  /** 아래는 컨덕터 터미널 화면이 쓴다. 옛 CLI에는 없다 */
  skillChain?: string[]
  checkpoint?: CheckpointView
  waiting?: WaitingView
  account?: string
  rateLimitedAt?: string
  rateLimitResetsAt?: string
  /** 작업 내용. `--with-activity`를 아는 CLI에서만 있다 */
  work?: WorkView
}

export type GateView = {
  id: string
  type: string
  orderId: string | null
  reason: string
  openedAt?: string
  /** 봇 채팅으로 닫을 수 있는 게이트면 true, 터미널이 필요하면 false. 이 값을 안 주는 CLI면 없다 */
  approverReady?: boolean
  /** 게이트가 걸린 주문의 제목과 상태. 주문 없는 컨덕터 게이트나 옛 CLI면 없다. 제목은 바깥 글이다 */
  orderTitle?: string
  orderStatus?: string
}

/** 게이트가 아니면서 사람 답을 기다리는 일. 종류 목록은 `packages/conductor/src/conductor/decisions.ts`의 표를 따른다 */
export type DecisionView = {
  id: string
  kind: string
  /** 명령 원문이나 작업 폴더 경로가 섞일 수 있어서 데스크톱에서만 그린다 */
  question: string
  /** 이어진 주문. 어느 주문에서 나왔는지 모르면 null이다 */
  orderId: string | null
  createdAt?: string
  orderTitle?: string
  orderStatus?: string
}

export type ConductorView = {
  /** ok: 읽었다, missing: 저장소에 events.jsonl이 없다, error: CLI가 실패했다 */
  state: 'ok' | 'missing' | 'error'
  stateDir: string | null
  error?: string
  lastTickAt: string | null
  lastSuccessfulTickAt?: string
  orders: OrderView[]
  gates: GateView[]
  /** 이 값을 안 싣는 옛 CLI면 없다 */
  decisions?: DecisionView[]
  /** 결정 목록을 다 못 읽었을 때 그 이유. 파일 경로가 들어 있을 수 있어서 데스크톱에서만 그린다 */
  decisionsError?: string
  unassignedBypasses: Bypass[]
  /** 컨덕터 레포(owner/name)마다 찾은 오르카 프로젝트 이름. 못 찾은 레포는 빠진다 */
  projects?: Record<string, string>
  jiraSiteUrl?: string
  /** 워커가 붙은 주문에 workerKind가 없다. 워크트리를 못 이어 주문을 눌러도 워커로 못 가는 옛 CLI다 */
  outdatedCli?: boolean
  /** 주문은 있는데 conductor와 recentEvents가 둘 다 없다. 터미널 화면을 그리기엔 낡은 CLI다 */
  terminalFieldsMissing?: boolean
  /** 옛 CLI에는 없다 */
  conductor?: ConductorInfo
  monitor?: MonitorView
  recentEvents?: EventView[]
  refreshedAt: number
}

export type GateDecision = 'approve' | 'reject'

export type GateResolveInput = { gateId: string; decision: GateDecision; answer?: string }

export type GateResolveResult = {
  ok: boolean
  gateId: string
  decision: GateDecision
  /** 컨덕터 세션이 처리할 일. 플러그인은 실행하지 않고 보여 주기만 한다. 전달을 tick에 넘기지 못하는 옛 CLI에서만 찬다 */
  hostActions: unknown[]
  /** 이 워커에는 결정을 바로 못 전해서 컨덕터 세션의 다음 tick에 넘겼다 */
  deferred?: boolean
  errors: string[]
  error?: string
}

export type OrderRemoveResult = {
  ok: boolean
  removed: string[]
  /** 컨덕터가 거절한 주문과 이유. 그새 다시 돌기 시작했거나 게이트가 열린 경우다 */
  skipped: { id: string; reason: string }[]
  error?: string
}

export type AgentState = 'working' | 'blocked' | 'waiting' | 'done'

/**
 * 데스크톱 터미널 화면에서 카드를 펼치면 워커가 오르카에서 읽어 오는 것.
 * 터미널 출력에는 토큰이나 경로가 섞일 수 있어서 인증 없는 폰 페이지에는 싣지 않는다
 */
export type WorkerLive = {
  /** 주문의 워크트리를 오르카에서 찾았는지 */
  found: boolean
  agent?: { kind: string | null; title: string | null; state: AgentState; since: number; task: string | null }
  terminalId?: string
  /** 워커 에이전트의 터미널을 못 찾았다. 다른 터미널을 워커 것처럼 보여 주지 않으려고 출력은 안 읽는다 */
  noWorkerTerminal?: true
  /** 워커 터미널의 마지막 줄들. 오래된 줄부터 */
  lines?: string[]
  /** 일부를 못 읽었으면 그 이유 */
  error?: string
}

/** 터미널 상세의 단계 캔버스. hash는 결과 뷰어가 준 상세 해시이고 못 받았으면 오류 문장으로 지은 해시와 error가 온다 */
export type StageResult = { hash: string; canvas: StageCanvas } | { hash: string; error: string }

/** 오류 결과의 해시. 프레임과 워커가 같은 규약을 써야 같은 오류를 다시 그리지 않는다. 뷰어 해시는 !로 시작하지 않는다 */
export const stageErrorHash = (error: string): string => `!${error}`

/** stage.sync 한 번에 받는 주문 수. 넘기면 워커가 통째로 거절하므로 프레임도 이만큼만 보낸다 */
export const STAGE_MAX_ORDERS = 24

/**
 * 프레임이 펼친 주문마다 들고 있는 해시. 처음이면 null이다.
 * live가 false면 워커 터미널을 안 읽는다. 워커가 끝나 워크트리가 없을 수 있는 주문이다
 */
export type StageSyncOrder = { id: string; stage: string | null; live: string | null | false }

/** 해시가 바뀐 것만 싣는다. 둘 다 비면 프레임은 다시 그리지 않는다. 입력 꼴이 어긋나 통째로 거절했으면 error가 온다 */
export type StageSyncResult = {
  stages: Record<string, StageResult>
  live: Record<string, { hash: string; live: WorkerLive }>
  error?: string
}

export type OrderBrowseResult = { ok: true; url: string } | { ok: false; error: string }
export type ViewerOpenResult = OrderBrowseResult

export type WorkerOpenResult = {
  opened: boolean
  /** 워커 에이전트를 못 찾아 워크트리의 첫 터미널로 갔다. 워커 터미널이 아닐 수 있다 */
  fallbackTerminal?: true
  /** 첫 터미널로 간 원인. 에이전트 상태를 못 읽은 것처럼 사람이 풀 수 있는 이유일 때만 싣는다 */
  fallbackReason?: string
  /** 터미널로는 못 가고 워크트리만 열었다. error에 이유까지 담은 문장이 있다 */
  worktreeOnly?: true
  error?: string
}

declare module 'orca' {
  interface PluginRequests {
    /** 워커가 마지막으로 읽은 상태. 아직 없으면 지금 읽는다 */
    'conductor.status': { output: ConductorView }
    /** 지금 다시 읽는다 */
    'conductor.refresh': { output: ConductorView }
    /** `gestalt conductor gate resolve`를 부른다. 패널이 확인 단계를 거친 뒤에만 보낸다 */
    'gate.resolve': { input: GateResolveInput; output: GateResolveResult }
    /** `gestalt conductor order remove`로 끝난 주문을 지운다. 패널이 확인 단계를 거친 뒤에만 보낸다 */
    'order.remove': { input: { orderIds: string[] }; output: OrderRemoveResult }
    /** 주문을 맡은 워커의 터미널로 간다. 터미널을 못 찾으면 워크트리만 연다 */
    'worker.open': { input: { orderId: string }; output: WorkerOpenResult }
    /** 주문을 맡은 워커의 에이전트 상태와 터미널 마지막 줄을 읽는다 */
    'worker.detail': { input: { orderId: string }; output: WorkerLive }
    /** 펼친 상세의 단계 캔버스와 워커 터미널 중 프레임이 가진 해시와 다른 것만 준다. 프레임이 1초마다 부른다 */
    'stage.sync': { input: { orders: StageSyncOrder[] }; output: StageSyncResult }
    /** `gestalt conductor browse`를 한 번 띄워 두고 주문의 작업 내용 탭 주소를 준다. 데스크톱 상세의 "전체 보기"가 부른다 */
    'order.browse': { input: { orderId: string }; output: OrderBrowseResult }
    /** 결과 뷰어 첫 화면 주소를 준다. 떠 있으면 그대로 쓰고 없으면 띄운다. 터미널 화면 머리의 "결과 페이지 열기"가 부른다 */
    'viewer.open': { output: ViewerOpenResult }
    /** 컨덕터 세션의 터미널로 간다. 터미널을 못 찾으면 세션이 도는 워크스페이스만 연다 */
    'conductor.open': { output: WorkerOpenResult }
  }
  interface PluginPanelEvents {
    'conductor.changed': ConductorView
  }
}
