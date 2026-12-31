// CLI 출력을 패널과 상태 표시줄이 쓰는 꼴로 바꾼다. Node와 오르카 호스트를 모르는 순수 함수만 둔다.
import {
  TERMINAL_ORDER_STATUSES,
  MONITOR_RUN_STATES,
  WORK_CLASSES,
  isWorkClass,
  type BotOwnerView,
  type Bypass,
  type CheckpointView,
  type ConductorInfo,
  type ConductorView,
  type DecisionView,
  type EventView,
  type GateView,
  type MonitorRun,
  type MonitorView,
  type ModelRequestView,
  type OrderView,
  type WaitingView,
  type WorkClass,
  type WorkReview,
  type WorkSubagent,
  type WorkTask,
  type WorkTool,
  type WorkView
} from './protocol'
import { waitingCount, waitingText } from './model'

/** `gestalt conductor status --json`의 주문 한 줄. 옛 CLI에는 뒤쪽 필드가 없다 */
export type RawOrder = {
  id: string
  status: string
  scope: string
  repo: string
  title: string
  updatedAt?: string
  worker?: string
  workerKind?: string
  workerStatus?: string
  workClass?: WorkClass
  workerHandle?: string
  worktreeName?: string
  pr?: string
  issue?: string
  awaitingDeploy?: boolean
  parentOrderId?: string
  parentWorktree?: string
  baseBranch?: string
  modelRequest?: ModelRequestView
  account?: string
  rateLimitedAt?: string
  rateLimitResetsAt?: string
  skillChain?: string[]
  checkpoint?: CheckpointView
  waiting?: WaitingView
  work?: WorkView
  bypasses: Bypass[]
}

export type RawStatus = {
  stateDir?: string
  lastTickAt: string | null
  lastSuccessfulTickAt?: string
  orders: RawOrder[]
  unassignedBypasses: Bypass[]
  gates: GateView[]
  decisions?: DecisionView[]
  decisionsError?: string
  conductor?: ConductorInfo
  recentEvents?: EventView[]
}

export type Workspace = {
  id: string
  kind: string
  path: string
  branch?: string | null
  project?: string | null
}

/** CLI stdout에서 JSON 하나를 꺼낸다. 앞뒤에 다른 줄이 섞여도 바깥 중괄호 사이만 읽는다 */
export function parseJsonOutput(stdout: string): unknown {
  const text = stdout.trim()
  try {
    return JSON.parse(text)
  } catch {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start < 0 || end <= start) throw new Error('CLI 출력에서 JSON을 못 찾았어요')
    return JSON.parse(text.slice(start, end + 1))
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined

const strings = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined

function checkpoint(v: unknown): CheckpointView | undefined {
  if (!isRecord(v) || !str(v['skill'])) return undefined
  const phase = str(v['phase'])
  const round = num(v['round'])
  return {
    skill: str(v['skill'])!,
    ...(phase ? { phase } : {}),
    ...(round !== undefined ? { round } : {}),
    next: str(v['next']) ?? '',
    completedSkills: strings(v['completedSkills']) ?? [],
    savedAt: str(v['savedAt']) ?? ''
  }
}

function waiting(v: unknown): WaitingView | undefined {
  if (!isRecord(v) || !str(v['reason'])) return undefined
  const until = str(v['until'])
  return { reason: str(v['reason'])!, since: str(v['since']) ?? '', ...(until ? { until } : {}) }
}

function conductorInfo(v: unknown): ConductorInfo | undefined {
  if (!isRecord(v)) return undefined
  const out: ConductorInfo = {}
  for (const key of [
    'pollIntervalSec',
    'maxWorkers',
    'activeWorkers',
    'queuedOrders',
    'disconnectedWorkers',
    'compactions'
  ] as const) {
    const n = num(v[key])
    if (n !== undefined) out[key] = n
  }
  const slots = workerSlots(v['workerSlots'])
  if (slots) out.workerSlots = slots
  const repos = strings(v['prWatchRepos'])
  if (repos) out.prWatchRepos = repos
  const session = v['session']
  if (isRecord(session)) {
    const id = str(session['id'])
    const cwd = str(session['cwd'])
    if (id && SESSION_ID_RE.test(id)) out.session = { id, ...(cwd && isAbsolute(cwd) ? { cwd } : {}) }
  }
  const owner = botOwner(v['botOwner'])
  if (owner) out.botOwner = owner
  return out
}

function workerSlots(v: unknown): ConductorInfo['workerSlots'] {
  if (!isRecord(v)) return undefined
  const out: NonNullable<ConductorInfo['workerSlots']> = {}
  for (const c of WORK_CLASSES) {
    const slot = v[c]
    if (!isRecord(slot)) continue
    const active = num(slot['active'])
    const limit = num(slot['limit'])
    if (active !== undefined && limit !== undefined) out[c] = { active, limit }
  }
  return Object.keys(out).length ? out : undefined
}

const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const isAbsolute = (p: string) => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p)

function botOwner(v: unknown): BotOwnerView | undefined {
  if (!isRecord(v)) return undefined
  const { botId, name, chatId } = v
  if (typeof botId !== 'string' || !SESSION_ID_RE.test(botId) || typeof name !== 'string' || !name.trim() ||
      typeof chatId !== 'string' || !SESSION_ID_RE.test(chatId)) return undefined
  return { botId, name, chatId }
}

const monitorTime = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= 8.64e15

function monitorRun(v: unknown): MonitorRun | null {
  if (!isRecord(v) || typeof v['id'] !== 'string' || !SESSION_ID_RE.test(v['id']) || !monitorTime(v['at'])) return null
  return { id: v['id'], at: v['at'], state: MONITOR_RUN_STATES.find((state) => state === v['state']) ?? 'unknown' }
}

export function parseMonitor(v: unknown, owner: BotOwnerView): MonitorView | undefined {
  if (!isRecord(v) || !isRecord(v['orca'])) return undefined
  const readOwner = botOwner(v['owner'])
  if (readOwner?.chatId !== owner.chatId || readOwner.botId !== owner.botId) return undefined
  const orca = v['orca']
  const id = str(orca['automationId'])
  if (!id || !SESSION_ID_RE.test(id)) return undefined
  return {
    automationId: id,
    nextCheckAt: monitorTime(orca['nextCheckAt']) ? orca['nextCheckAt'] : null,
    latestRun: monitorRun(orca['latestRun']),
    latestPosting: monitorRun(orca['latestPosting'])
  }
}

/** 컨덕터 세션이 도는 디렉토리를 품은 워크스페이스. 여럿이면 가장 깊은 것 */
export function workspaceForPath(cwd: string, workspaces: readonly Workspace[]): Workspace | undefined {
  const trim = (p: string) => p.replace(/[\\/]+$/, '')
  const target = trim(cwd)
  let best: Workspace | undefined
  for (const w of workspaces) {
    const root = trim(w.path)
    if (!root || (target !== root && !target.startsWith(`${root}/`) && !target.startsWith(`${root}\\`))) continue
    if (!best || root.length > trim(best.path).length) best = w
  }
  return best
}

function events(v: unknown): EventView[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out: EventView[] = []
  for (const e of v) {
    if (!isRecord(e) || !str(e['at']) || !str(e['type'])) continue
    const orderId = str(e['orderId'])
    const until = str(e['until'])
    out.push({
      at: str(e['at'])!,
      type: str(e['type'])!,
      ...(orderId ? { orderId } : {}),
      summary: str(e['summary']) ?? '',
      ...(until ? { until } : {})
    })
  }
  return out
}

const TASK_STATUS = new Set(['pending', 'in_progress', 'completed'])
const SUBAGENT_STATE = new Set(['running', 'detached', 'done'])

/** 주문에 changedFiles 키가 없으면 `--with-activity`를 모르는 CLI라 work를 안 만든다 */
function work(o: Record<string, unknown>): WorkView | undefined {
  if (!('changedFiles' in o)) return undefined
  const a = o['activity']
  const activity =
    isRecord(a) && str(a['tool']) && str(a['at'])
      ? { tool: str(a['tool'])!, at: str(a['at'])!, ...(str(a['file']) ? { file: str(a['file'])! } : {}) }
      : null
  const t = o['tasks']
  let tasks: WorkView['tasks'] = null
  if (isRecord(t) && Array.isArray(t['items'])) {
    const items: WorkTask[] = t['items']
      .filter(isRecord)
      .filter((i) => str(i['title']) && TASK_STATUS.has(str(i['status']) ?? ''))
      .map((i) => ({ title: str(i['title'])!, status: str(i['status']) as WorkTask['status'] }))
    tasks = { items, done: items.filter((i) => i.status === 'completed').length, total: items.length }
  }
  const subs = o['subagents']
  const subagents: WorkSubagent[] | null = Array.isArray(subs)
    ? subs
        .filter(isRecord)
        .filter((s) => str(s['name']) !== undefined && SUBAGENT_STATE.has(str(s['state']) ?? ''))
        .map((s) => ({ name: str(s['name'])!, startedAt: str(s['startedAt']) ?? '', state: str(s['state']) as WorkSubagent['state'] }))
    : null
  const tools = o['recentTools']
  const recentTools: WorkTool[] | null = Array.isArray(tools)
    ? tools
        .filter(isRecord)
        .filter((x) => str(x['at']) && str(x['tool']))
        .map((x) => ({
          at: str(x['at'])!,
          tool: str(x['tool'])!,
          detail: str(x['detail']) ?? '',
          ...(typeof x['ok'] === 'boolean' ? { ok: x['ok'] } : {})
        }))
    : null
  const review = 'review' in o ? reviewOf(o['review']) : undefined
  const history = o['history'] === 'full' || o['history'] === 'partial' ? o['history'] : null
  return {
    activity,
    changedFiles: Array.isArray(o['changedFiles']) ? strings(o['changedFiles'])! : null,
    overlapFiles: strings(o['overlapFiles']) ?? [],
    tasks,
    subagents,
    recentTools,
    history,
    ...(review !== undefined ? { review } : {})
  }
}

const count = (v: unknown): number | undefined => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : undefined)

/** 리뷰 집계. 수가 맞지 않으면 그리지 않으려고 null로 둔다 */
function reviewOf(v: unknown): WorkReview | null {
  if (!isRecord(v)) return null
  const [total, done, running, failed] = [count(v['total']), count(v['done']), count(v['running']), count(v['failed'])]
  const startedAt = str(v['startedAt'])
  if (total === undefined || done === undefined || running === undefined || failed === undefined || !startedAt) return null
  if (total === 0 || done + running + failed !== total) return null
  const round = count(v['round'])
  return { startedAt, ...(round !== undefined && round > 0 ? { round } : {}), total, done, running, failed }
}

function bypasses(v: unknown): Bypass[] {
  if (!Array.isArray(v)) return []
  return v.filter(isRecord).map((b) => ({
    need: str(b['need']) ?? '',
    action: str(b['action']) ?? '',
    at: str(b['at']) ?? ''
  }))
}

/** 키가 없으면 결정을 모르는 옛 CLI라 undefined로 둔다. 빈 배열은 기다리는 결정이 없다는 뜻이다 */
function decisionViews(v: unknown): DecisionView[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out: DecisionView[] = []
  for (const d of v) {
    if (!isRecord(d) || !str(d['id'])) continue
    const createdAt = str(d['createdAt'])
    const orderTitle = str(d['orderTitle'])
    const orderStatus = str(d['orderStatus'])
    out.push({
      id: str(d['id'])!,
      kind: str(d['kind']) ?? 'unknown',
      question: str(d['question']) ?? '',
      orderId: str(d['owner']) ?? null,
      ...(createdAt ? { createdAt } : {}),
      ...(orderTitle ? { orderTitle } : {}),
      ...(orderStatus ? { orderStatus } : {})
    })
  }
  return out
}

function modelRequest(value: unknown): ModelRequestView | undefined {
  if (!isRecord(value)) return undefined
  const model = str(value['model'])
  if (!model) return undefined
  const effort = str(value['effort'])
  const source = value['source']
  const reason = str(value['reason'])
  return {
    model,
    ...(effort ? { effort } : {}),
    ...(source === 'user' || source === 'recommended' ? { source } : {}),
    ...(reason ? { reason } : {})
  }
}

/** 꼴이 틀린 필드는 버리고 읽는다. 주문 id나 게이트 id가 없는 줄만 뺀다 */
export function parseStatus(value: unknown): RawStatus {
  if (!isRecord(value) || !Array.isArray(value['orders']) || !Array.isArray(value['gates']))
    throw new Error('status JSON 꼴이 달라요. gestalt 버전을 확인해 주세요')
  const orders: RawOrder[] = []
  for (const o of value['orders']) {
    if (!isRecord(o) || !str(o['id'])) continue
    const order: RawOrder = {
      id: str(o['id'])!,
      status: str(o['status']) ?? 'unknown',
      scope: str(o['scope']) ?? '',
      repo: str(o['repo']) ?? '',
      title: str(o['title']) ?? '',
      bypasses: bypasses(o['bypasses'])
    }
    for (const key of [
      'updatedAt',
      'worker',
      'workerKind',
      'workerStatus',
      'workerHandle',
      'worktreeName',
      'pr',
      'issue',
      'parentOrderId',
      'parentWorktree',
      'baseBranch',
      'account',
      'rateLimitedAt',
      'rateLimitResetsAt'
    ] as const) {
      const v = str(o[key])
      if (v !== undefined) order[key] = v
    }
    if (isWorkClass(o['workClass'])) order.workClass = o['workClass']
    const model = modelRequest(o['modelRequest'])
    if (model) order.modelRequest = model
    if (o['awaitingDeploy'] === true) order.awaitingDeploy = true
    const chain = strings(o['skillChain'])
    if (chain) order.skillChain = chain
    const cp = checkpoint(o['checkpoint'])
    if (cp) order.checkpoint = cp
    const wait = waiting(o['waiting'])
    if (wait) order.waiting = wait
    const w = work(o)
    if (w) order.work = w
    orders.push(order)
  }
  const gates: GateView[] = []
  for (const g of value['gates']) {
    if (!isRecord(g) || !str(g['id'])) continue
    const gate: GateView = {
      id: str(g['id'])!,
      type: str(g['type']) ?? 'unknown',
      orderId: str(g['orderId']) ?? null,
      reason: str(g['reason']) ?? ''
    }
    const openedAt = str(g['openedAt'])
    if (openedAt) gate.openedAt = openedAt
    if (typeof g['approverReady'] === 'boolean') gate.approverReady = g['approverReady']
    const orderTitle = str(g['orderTitle'])
    if (orderTitle) gate.orderTitle = orderTitle
    const orderStatus = str(g['orderStatus'])
    if (orderStatus) gate.orderStatus = orderStatus
    gates.push(gate)
  }
  const stateDir = str(value['stateDir'])
  const lastSuccessfulTickAt = str(value['lastSuccessfulTickAt'])
  const info = conductorInfo(value['conductor'])
  const recent = events(value['recentEvents'])
  const decisions = decisionViews(value['decisions'])
  const decisionsError = str(value['decisionsError'])
  return {
    ...(stateDir ? { stateDir } : {}),
    lastTickAt: str(value['lastTickAt']) ?? null,
    ...(lastSuccessfulTickAt ? { lastSuccessfulTickAt } : {}),
    orders,
    unassignedBypasses: bypasses(value['unassignedBypasses']),
    gates,
    ...(decisions ? { decisions } : {}),
    ...(decisionsError ? { decisionsError } : {}),
    ...(info ? { conductor: info } : {}),
    ...(recent ? { recentEvents: recent } : {})
  }
}

export function samePath(a: string, b: string): boolean {
  const trim = (p: string) => p.replace(/[\\/]+$/, '')
  return trim(a) === trim(b)
}

export const lastSegment = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''

/**
 * 주문을 맡은 워커의 오르카 워크스페이스를 찾는다. 서브에이전트는 워크트리가 없어 못 찾는다.
 * 오르카 워커는 컨덕터가 붙인 `<주문 id>-<회차>`가 디렉토리 이름이고 git 워크트리 워커는 handle이 경로다.
 */
export function findWorkspace(order: RawOrder, workspaces: readonly Workspace[]): Workspace | undefined {
  if (order.workerKind === 'orca-worktree' && order.worktreeName) {
    const name = order.worktreeName
    return workspaces.find((w) => w.kind === 'worktree' && lastSegment(w.path) === name)
  }
  if (order.workerKind === 'git-worktree' && order.workerHandle) {
    const handle = order.workerHandle
    return workspaces.find((w) => samePath(w.path, handle))
  }
  return undefined
}

/**
 * 컨덕터 레포마다 오르카 프로젝트 이름을 찾는다. 컨덕터는 레포를 owner/name으로만 알고 오르카는 사람이 붙인 이름으로 부른다.
 * 주문을 맡은 워크트리가 있으면 그 워크트리의 프로젝트를 쓰고, 없으면 디렉토리 이름이 레포 이름과 같은 워크스페이스를 본다.
 * 후보가 둘 이상 갈리면 틀린 이름을 붙이느니 비워 둔다.
 */
export function projectsOf(orders: readonly RawOrder[], workspaces: readonly Workspace[]): Record<string, string> {
  const fromOrders = new Map<string, Set<string>>()
  for (const o of orders) {
    const project = findWorkspace(o, workspaces)?.project?.trim()
    if (!o.repo || !project) continue
    const set = fromOrders.get(o.repo) ?? new Set<string>()
    set.add(project)
    fromOrders.set(o.repo, set)
  }
  const out: Record<string, string> = {}
  for (const repo of new Set(orders.map((o) => o.repo).filter(Boolean))) {
    let found = fromOrders.get(repo)
    if (!found) {
      const name = lastSegment(repo).toLowerCase()
      found = new Set(
        workspaces
          .filter((w) => w.project?.trim() && lastSegment(w.path).toLowerCase() === name)
          .map((w) => w.project!.trim())
      )
    }
    if (found.size === 1) out[repo] = [...found][0]!
  }
  return out
}

export function toView(
  raw: RawStatus,
  stateDir: string | null,
  workspaces: readonly Workspace[],
  now: number
): ConductorView {
  return {
    state: 'ok',
    stateDir,
    lastTickAt: raw.lastTickAt,
    ...(raw.lastSuccessfulTickAt ? { lastSuccessfulTickAt: raw.lastSuccessfulTickAt } : {}),
    orders: raw.orders.map((o): OrderView => {
      const ws = findWorkspace(o, workspaces)
      const parent = o.parentWorktree
        ? workspaces.find((w) => samePath(w.path, o.parentWorktree!))
        : undefined
      return {
        id: o.id,
        status: o.status,
        scope: o.scope,
        repo: o.repo,
        title: o.title,
        bypasses: o.bypasses,
        ...(o.updatedAt ? { updatedAt: o.updatedAt } : {}),
        ...(o.worker ? { worker: o.worker } : {}),
        ...(o.workerKind ? { workerKind: o.workerKind } : {}),
        ...(o.workerStatus ? { workerStatus: o.workerStatus } : {}),
        ...(o.workClass ? { workClass: o.workClass } : {}),
        ...(o.modelRequest ? { modelRequest: o.modelRequest } : {}),
        ...(o.pr ? { pr: o.pr } : {}),
        ...(o.issue ? { issue: o.issue } : {}),
        ...(o.awaitingDeploy ? { awaitingDeploy: true } : {}),
        ...(o.parentOrderId ? { parentOrderId: o.parentOrderId } : {}),
        ...(o.parentWorktree ? { parentWorktree: o.parentWorktree } : {}),
        ...(parent?.branch ? { parentBranch: parent.branch } : {}),
        ...(o.baseBranch ? { baseBranch: o.baseBranch } : {}),
        ...(ws ? { workspaceId: ws.id, worktreePath: ws.path } : {}),
        ...(ws?.branch ? { branch: ws.branch } : {}),
        ...(o.skillChain ? { skillChain: o.skillChain } : {}),
        ...(o.checkpoint ? { checkpoint: o.checkpoint } : {}),
        ...(o.waiting ? { waiting: o.waiting } : {}),
        ...(o.account ? { account: o.account } : {}),
        ...(o.rateLimitedAt ? { rateLimitedAt: o.rateLimitedAt } : {}),
        ...(o.rateLimitResetsAt ? { rateLimitResetsAt: o.rateLimitResetsAt } : {}),
        ...(o.work ? { work: o.work } : {})
      }
    }),
    gates: raw.gates,
    ...(raw.decisions ? { decisions: raw.decisions } : {}),
    ...(raw.decisionsError ? { decisionsError: raw.decisionsError } : {}),
    unassignedBypasses: raw.unassignedBypasses,
    ...(raw.conductor ? { conductor: raw.conductor } : {}),
    ...(raw.recentEvents ? { recentEvents: raw.recentEvents } : {}),
    projects: projectsOf(raw.orders, workspaces),
    ...(raw.orders.some((o) => o.worker && !o.workerKind) ? { outdatedCli: true } : {}),
    ...(raw.orders.length > 0 && !raw.conductor && !raw.recentEvents ? { terminalFieldsMissing: true } : {}),
    refreshedAt: now
  }
}

export function emptyView(
  state: 'missing' | 'error',
  stateDir: string | null,
  now: number,
  error?: string
): ConductorView {
  return {
    state,
    stateDir,
    ...(error ? { error } : {}),
    lastTickAt: null,
    orders: [],
    gates: [],
    unassignedBypasses: [],
    refreshedAt: now
  }
}

export type StatusBarState = {
  text: string
  // 색을 못 구분해도 상태가 읽히게 아이콘 모양을 같이 바꾼다
  icon: 'activity' | 'warning' | 'error'
  tone: 'neutral' | 'warning' | 'danger'
  tooltip: string
}

export function activeOrderCount(view: ConductorView): number {
  return view.orders.filter((o) => !TERMINAL_ORDER_STATUSES.includes(o.status)).length
}

// 오르카는 이보다 긴 툴팁이 오면 글자와 아이콘까지 변경을 통째로 거절한다
const TOOLTIP_MAX = 256

function fitTooltip(text: string): string {
  if (text.length <= TOOLTIP_MAX) return text
  // 이모지 한가운데서 잘려 남은 반쪽은 버린다
  return `${text.slice(0, TOOLTIP_MAX - 1).replace(/[\uD800-\uDBFF]$/, '')}…`
}

export function statusBarOf(view: ConductorView): StatusBarState {
  const bar = fullStatusBarOf(view)
  return { ...bar, tooltip: fitTooltip(bar.tooltip) }
}

function fullStatusBarOf(view: ConductorView): StatusBarState {
  if (view.state === 'missing')
    return {
      text: '컨덕터 저장소 없음',
      icon: 'error',
      tone: 'danger',
      tooltip: `${view.stateDir ?? '컨덕터 저장소'}에 events.jsonl이 없어요`
    }
  if (view.state === 'error')
    return { text: '컨덕터 오류', icon: 'error', tone: 'danger', tooltip: view.error ?? 'CLI가 실패했어요' }
  const orders = activeOrderCount(view)
  const attention = waitingCount(view) > 0 || view.decisionsError !== undefined
  const decisions = view.decisions ? `, 게이트가 아닌 결정 ${view.decisions.length}개` : ''
  return {
    text: `주문 ${orders} · 확인 대기 ${waitingText(view)}`,
    icon: attention ? 'warning' : 'activity',
    tone: attention ? 'warning' : 'neutral',
    tooltip: `진행 중인 주문 ${orders}개, 사람 확인을 기다리는 게이트 ${view.gates.length}개${decisions}${view.decisionsError ? `. ${view.decisionsError}` : ''}`
  }
}

/** 처음 보는 게이트만 고른다. 알린 목록은 지금 열린 게이트로 줄여 저장소가 끝없이 자라지 않게 한다 */
export function diffGates(
  gates: readonly GateView[],
  notified: readonly string[]
): { fresh: GateView[]; keep: string[] } {
  const seen = new Set(notified)
  return {
    fresh: gates.filter((g) => !seen.has(g.id)),
    keep: gates.map((g) => g.id)
  }
}

/** CLI 인자로 넘기는 값이라 옵션처럼 읽히는 꼴을 막는다 */
export function isSafeId(v: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(v)
}
