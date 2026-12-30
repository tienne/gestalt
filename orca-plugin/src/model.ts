// 사이드 패널과 에디터 보드가 함께 쓰는 계산. 오르카 런타임을 모르는 순수 함수만 둔다.
import {
  ORDER_STATUSES,
  TERMINAL_ORDER_STATUSES,
  type ConductorView,
  type DecisionView,
  type GateView,
  type ModelRequestView,
  type OrderView
} from './protocol'
import { parentOf } from './hierarchy'

export const ms = (iso?: string | null): number | null => {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isNaN(t) ? null : t
}

export function ago(at: number | null, now = Date.now()): string {
  if (at === null) return ''
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return '방금'
  if (s < 3600) return `${Math.round(s / 60)}분 전`
  if (s < 86400) return `${Math.round(s / 3600)}시간 전`
  return `${Math.round(s / 86400)}일 전`
}

/**
 * 화면에만 있는 상태. CLI의 주문 상태는 merged 그대로이고 awaitingDeploy가 붙은 주문만 이 값으로 그린다.
 * 끝난 느낌의 머지됨과 섞이면 배포를 기다리는 주문이 왜 떠 있는지 안 읽혀서 따로 둔다
 */
export const AWAITING_DEPLOY = 'awaiting-deploy'

/** 화면에 그릴 상태. 옛 CLI처럼 awaitingDeploy가 없으면 status 그대로다 */
export const displayStatus = (o: Pick<OrderView, 'status' | 'awaitingDeploy'>): string =>
  o.status === 'merged' && o.awaitingDeploy === true ? AWAITING_DEPLOY : o.status

export const statusLabel = (o: Pick<OrderView, 'status' | 'awaitingDeploy'>): string => {
  const s = displayStatus(o)
  return STATUS_LABEL[s] ?? s
}

export const statusTone = (o: Pick<OrderView, 'status' | 'awaitingDeploy'>): Tone =>
  STATUS_TONE[displayStatus(o)] ?? 'neutral'

export const STATUS_LABEL: Record<string, string> = {
  queued: '대기',
  running: '진행',
  'waiting-gate': '확인 대기',
  [AWAITING_DEPLOY]: '배포 대기',
  merged: '머지됨',
  done: '끝남',
  failed: '실패',
  escalated: '사람 결정 필요',
  cancelled: '취소',
  'human-owned': '사람이 머지 중',
  parked: '멈춰 둠'
}

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

// 레포의 packages/design-system/src/theme/status.ts 표를 Orca tone으로 옮긴 값. 플러그인은 레포 밖 파일을 못 읽어서 복사해 두고 레포 테스트가 둘을 맞춰 본다
export const STATUS_TONE: Record<string, Tone> = {
  queued: 'neutral',
  running: 'accent',
  'waiting-gate': 'warning',
  [AWAITING_DEPLOY]: 'accent',
  merged: 'success',
  done: 'success',
  failed: 'danger',
  escalated: 'warning',
  cancelled: 'neutral',
  'human-owned': 'accent',
  parked: 'neutral'
}

export const isTerminal = (status: string) => TERMINAL_ORDER_STATUSES.includes(status)

/** 머지나 취소로 닫힌 주문. 워크트리가 정리됐을 수 있어 워커로 옮겨 가는 버튼을 안 띄운다 */
const CLOSED_ORDER_STATUSES: ReadonlySet<string> = new Set(['merged', 'cancelled'])
export const isClosed = (status: string) => CLOSED_ORDER_STATUSES.has(status)

/** 워커 워크트리로 옮겨 갈 수 있는 주문. 보드와 패널, 터미널이 같은 판정을 쓴다 */
export const canOpenWorktree = (o: Pick<OrderView, 'workspaceId' | 'status'>) => Boolean(o.workspaceId) && !isClosed(o.status)

/** 묶는 순서. 배포 대기는 아직 진행 중인 주문이라 머지됨보다 앞에 둔다 */
export const GROUP_ORDER: readonly string[] = ORDER_STATUSES.flatMap((s): string[] =>
  s === 'merged' ? [AWAITING_DEPLOY, s] : [s]
)

export function groupOrders(orders: readonly OrderView[]): [string, OrderView[]][] {
  const known = GROUP_ORDER
  const groups = new Map<string, OrderView[]>()
  for (const o of orders) {
    const s = displayStatus(o)
    groups.set(s, [...(groups.get(s) ?? []), o])
  }
  // 모르는 status도 버리지 않고 뒤에 붙인다. CLI가 앞서 나가도 주문이 사라져 보이지 않게
  const order = [...known, ...[...groups.keys()].filter((s) => !known.includes(s))]
  return order.filter((s) => groups.has(s)).map((s) => [s, groups.get(s)!])
}

export function countByStatus(orders: readonly OrderView[]): [string, number][] {
  return groupOrders(orders).map(([status, list]) => [status, list.length])
}

// 레포의 packages/conductor/src/conductor/decisions.ts 표를 복사해 둔 값. 레포 테스트가 둘을 맞춰 본다
export const DECISION_KIND_LABEL: Record<string, string> = {
  'command-approval': '명령 승인',
  'human-eye-check': '사람 확인',
  'blocked-task': '막힌 태스크'
}

/** 모르는 종류는 CLI 값을 그대로 적는다. constructor 같은 이름이 Object 원형의 함수를 꺼내지 않게 제 키만 본다 */
export const decisionKindLabel = (kind: string): string =>
  Object.hasOwn(DECISION_KIND_LABEL, kind) ? DECISION_KIND_LABEL[kind]! : kind

/** 플러그인은 결정을 보여 주기만 한다. 답은 이 명령으로 한다 */
export const decisionCommand = (id: string): string => `gestalt conductor decision resolve ${id}`
export const DECISION_HINT = '여기서는 답할 수 없어요. 고를 답은 gestalt conductor status에 나오고 답은 아래 명령으로 해요.'

export const DECISIONS_ERROR_TITLE = '기다리는 결정 목록을 다 읽지 못했어요'

/** 사람 답을 기다리는 수. 게이트와 결정을 더한다 */
export const waitingCount = (v: Pick<ConductorView, 'gates' | 'decisions'>): number =>
  v.gates.length + (v.decisions?.length ?? 0)

/** 목록을 다 못 읽었으면 실제로는 더 있을 수 있다. 0이라고 적으면 기다리는 일이 없는 것처럼 보여서 모름으로 적는다 */
export function countText(n: number, v: Pick<ConductorView, 'decisionsError'>): string {
  if (v.decisionsError === undefined) return String(n)
  return n > 0 ? `${n}+` : '모름'
}

export const waitingText = (v: Pick<ConductorView, 'gates' | 'decisions' | 'decisionsError'>): string =>
  countText(waitingCount(v), v)

const MODEL_SOURCE_LABEL = { user: '사용자 지정', recommended: '컨덕터 추천' } as const

/** 요청한 모델 한 줄. 이유는 폰 페이지에 나가면 안 되므로 여기 섞지 않고 데스크톱 화면이 따로 그린다 */
export const modelRequestText = (m: ModelRequestView): string =>
  [m.model, m.effort && `effort ${m.effort}`, m.source && MODEL_SOURCE_LABEL[m.source]].filter(Boolean).join(' · ')

/** 주문마다 기다리는 게이트와 결정 수 */
export function waitingByOrder(v: Pick<ConductorView, 'gates' | 'decisions'>): Map<string, number> {
  const out = new Map<string, number>()
  for (const { orderId } of [...v.gates, ...(v.decisions ?? [])])
    if (orderId) out.set(orderId, (out.get(orderId) ?? 0) + 1)
  return out
}

export type RepoSummary = {
  repo: string
  /** 오르카 프로젝트 이름. 레포 이름과 같거나 못 찾았으면 null이라 화면에 한 번만 나온다 */
  project: string | null
  orders: OrderView[]
  gates: GateView[]
  decisions: DecisionView[]
  active: number
  needsPerson: number
  /** 같은 레포 안에서 상위 주문이나 부모 워크트리 밑에 걸린 주문 수 */
  nested: number
  lastAt: number
}

export const NO_REPO = '(레포 없음)'

export function summarize(v: ConductorView): {
  repos: RepoSummary[]
  orphanGates: GateView[]
  orphanDecisions: DecisionView[]
} {
  const byRepo = new Map<string, RepoSummary>()
  const repoOf = new Map<string, string>()
  for (const o of v.orders) {
    const repo = o.repo || NO_REPO
    repoOf.set(o.id, repo)
    const s = byRepo.get(repo) ?? {
      repo,
      project: projectLabel(repo, v.projects?.[repo]),
      orders: [],
      gates: [],
      decisions: [],
      active: 0,
      needsPerson: 0,
      nested: 0,
      lastAt: 0
    }
    s.orders.push(o)
    if (!isTerminal(o.status)) s.active++
    if (o.status === 'escalated') s.needsPerson++
    s.lastAt = Math.max(s.lastAt, ms(o.updatedAt) ?? 0)
    byRepo.set(repo, s)
  }
  for (const s of byRepo.values()) {
    const parents = parentOf(s.orders)
    s.nested = s.orders.filter((o) => parents.get(o.id) !== null).length
  }
  const summaryOf = (orderId: string | null) =>
    orderId ? byRepo.get(repoOf.get(orderId) ?? '') : undefined
  const orphanGates: GateView[] = []
  for (const g of v.gates) {
    const s = summaryOf(g.orderId)
    if (s) {
      s.gates.push(g)
      s.needsPerson++
    } else orphanGates.push(g)
  }
  const orphanDecisions: DecisionView[] = []
  for (const d of v.decisions ?? []) {
    const s = summaryOf(d.orderId)
    if (s) {
      s.decisions.push(d)
      s.needsPerson++
    } else orphanDecisions.push(d)
  }
  // 사람 손이 필요한 레포, 굴러가는 레포, 최근에 움직인 레포 순으로 앞에 둔다
  const repos = [...byRepo.values()].sort(
    (a, b) =>
      b.needsPerson - a.needsPerson ||
      Number(b.active > 0) - Number(a.active > 0) ||
      b.lastAt - a.lastAt ||
      a.repo.localeCompare(b.repo)
  )
  return { repos, orphanGates, orphanDecisions }
}

function projectLabel(repo: string, project: string | undefined): string | null {
  const p = project?.trim()
  return p && p.toLowerCase() !== splitRepo(repo).name.toLowerCase() ? p : null
}

export function splitRepo(repo: string): { name: string; owner: string | null } {
  const i = repo.lastIndexOf('/')
  return i < 0 ? { name: repo, owner: null } : { name: repo.slice(i + 1), owner: repo.slice(0, i) }
}

const searchWords = (query: string) => query.trim().toLowerCase().split(/\s+/).filter(Boolean)

const hits = (words: readonly string[], fields: readonly (string | null | undefined)[]) => {
  const hay = fields.filter(Boolean).join('\n').toLowerCase()
  return words.every((w) => hay.includes(w))
}

/**
 * 레포 상세에 남길 주문. 검색어를 공백으로 나눠 조각이 전부 레포 이름, 프로젝트, 그 주문의 제목이나 id 가운데 들어 있어야 남는다.
 * 레포 이름으로 맞았으면 주문이 전부 남고 주문 제목으로 맞았으면 그 주문만 남는다
 */
export function filterOrders(s: RepoSummary, query: string): OrderView[] {
  const words = searchWords(query)
  if (words.length === 0) return s.orders
  return s.orders.filter((o) => hits(words, [s.repo, s.project, o.title, o.id]))
}

/** 지도에 남길 레포. 레포 자체가 맞거나 맞는 주문이 하나라도 있으면 남는다. 상세에 들어가면 빈 목록이 안 나오게 filterOrders와 같은 기준을 쓴다 */
export function matchRepo(s: RepoSummary, query: string): boolean {
  const words = searchWords(query)
  return words.length === 0 || hits(words, [s.repo, s.project]) || filterOrders(s, query).length > 0
}

/** 패널과 보드가 같이 쓰는 옛 CLI 안내. ConductorView.outdatedCli일 때 띄운다 */
export const OUTDATED_CLI_TITLE = '주문을 눌러도 워커로 못 가요'
export const OUTDATED_CLI_TEXT =
  '설정한 gestalt가 주문의 워크트리 정보를 안 줘서 워커와 이을 수 없어요. gestalt를 새 버전으로 올리거나 플러그인 설정의 "gestalt 실행 파일"을 새 빌드로 바꿔 주세요.'
