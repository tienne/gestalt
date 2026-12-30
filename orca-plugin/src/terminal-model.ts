// 컨덕터 터미널 화면의 계산. DOM과 오르카 런타임을 모르는 순수 함수만 둔다.
import { AWAITING_DEPLOY, canOpenWorktree, decisionKindLabel, displayStatus, GROUP_ORDER, isTerminal, ms, splitRepo, STATUS_LABEL } from './model'
import { type ConductorView, type DecisionView, type EventView, type GateView, type OrderView, type WaitingView, WORK_CLASSES, WORK_CLASS_LABEL } from './protocol'

export type KindKey = 'orca' | 'git' | 'sub' | 'none'

export function kindKey(workerKind?: string): KindKey {
  if (workerKind === 'orca-worktree') return 'orca'
  if (workerKind === 'git-worktree') return 'git'
  if (workerKind === 'subagent') return 'sub'
  return 'none'
}

export type Chip = { text: string; state: 'done' | 'cur' | 'todo' }

/** 워커는 체크포인트에 `gestalt:ship`처럼 플러그인 접두를 붙여 남기고 주문의 skillChain은 `ship`이라 비교 전에 뗀다 */
const bareSkill = (skill: string) => skill.replace(/^gestalt:/, '')

/** 머지나 끝남이면 워커가 끝남 체크포인트를 못 남기고 나갔어도 체인을 다 돈 것이다 */
const FINISHED_ORDER_STATUSES: ReadonlySet<string> = new Set(['merged', 'done'])
const chainFinished = (o: OrderView) => FINISHED_ORDER_STATUSES.has(o.status)

/** 해제됐거나 끝난 워커. 워크트리가 이미 지워졌을 수 있어 터미널을 찾지 않는다 */
const ENDED_WORKER_STATUSES: ReadonlySet<string> = new Set(['released', 'finished'])
export const workerEnded = (o: Pick<OrderView, 'workerStatus'>) =>
  o.workerStatus !== undefined && ENDED_WORKER_STATUSES.has(o.workerStatus)

/** 워커 터미널을 읽거나 그쪽으로 이동할 수 있는 주문. 카드 이동과 상세 폴링이 같은 판정을 쓴다 */
export const canReachWorker = (o: Pick<OrderView, 'workspaceId' | 'workerStatus' | 'status'>) =>
  canOpenWorktree(o) && !workerEnded(o)

/** 리뷰 막대를 그리는 동안은 지금 리뷰 라운드 번호를 붙여 `ship r2`로 쓴다. 그 밖에는 체크포인트의 단계와 라운드다 */
const stepText = (o: OrderView) => {
  const c = o.checkpoint!
  const round = reviewOf(o)?.round
  if (round) return `${bareSkill(c.skill)} r${round}`
  return `${bareSkill(c.skill)}${c.phase ? ` · ${c.phase}` : ''}${c.round ? ` r${c.round}` : ''}`
}

/**
 * 스킬 체인 칩. 끝난 스킬, 체크포인트의 지금 스킬, 남은 스킬로 가른다. 체크포인트가 없으면 전부 남은 스킬이다.
 * 주문이 머지됐거나 끝났으면 체크포인트와 상관없이 전부 끝난 스킬이다
 */
export function chainChips(o: OrderView): Chip[] {
  const chain = o.skillChain ?? []
  if (chainFinished(o)) return chain.map((text) => ({ text, state: 'done' }))
  const cp = o.checkpoint
  if (!cp) return chain.map((text) => ({ text, state: 'todo' }))
  const done = new Set(cp.completedSkills.map(bareSkill))
  const current = bareSkill(cp.skill)
  let placed = false
  const chips: Chip[] = chain.map((s) => {
    if (done.has(bareSkill(s))) return { text: s, state: 'done' }
    if (!placed && bareSkill(s) === current) {
      placed = true
      return { text: stepText(o), state: 'cur' }
    }
    return { text: s, state: 'todo' }
  })
  // 체인에 없는 스킬을 돌고 있으면(solve가 부른 하위 스킬 같은) 끝난 칩 바로 뒤에 끼운다
  if (!placed) {
    const at = chips.findIndex((c) => c.state !== 'done')
    chips.splice(at < 0 ? chips.length : at, 0, { text: stepText(o), state: 'cur' })
  }
  return chips
}

/** completedSkills / skillChain. 체인이 비면 null이라 막대를 안 그린다. 머지됐거나 끝난 주문은 1이다 */
export function progressOf(o: OrderView): number | null {
  const chain = o.skillChain ?? []
  if (chain.length === 0) return null
  if (chainFinished(o)) return 1
  const done = new Set((o.checkpoint?.completedSkills ?? []).map(bareSkill))
  return chain.filter((s) => done.has(bareSkill(s))).length / chain.length
}

export type TodoLayer = { done: number; total: number } | 'unknown'

/** todo 막대. 작업 내용이 없는 옛 CLI면 undefined라 스킬 체인 막대를 그린다. 시간으로 퍼센트를 짐작하지 않는다 */
export function todoOf(o: OrderView): TodoLayer | undefined {
  if (!o.work) return undefined
  const t = o.work.tasks
  return t ? { done: t.done, total: t.total } : 'unknown'
}

export type ReviewBar = { round?: number; done: number; total: number; running: number; failed: number }

/**
 * ship 리뷰 라운드 막대. 리뷰어가 결과를 낸 수와 라운드에 띄운 수로 그린다. 시간이나 todo로 짐작하지 않는다.
 * 지금 스킬이 ship이 아니거나 워커가 끝났으면 그리지 않는다. 라운드가 끝났는지는 CLI가 ship 체크포인트로 가려
 * null로 보낸다. 리뷰 수를 안 싣는 옛 CLI면 undefined라 기존 막대를 그린다
 */
export function reviewOf(o: OrderView): ReviewBar | undefined {
  const r = o.work?.review
  const cp = o.checkpoint
  if (!r || r.total === 0 || !cp || bareSkill(cp.skill) !== 'ship') return undefined
  if (workerEnded(o) || chainFinished(o)) return undefined
  return { ...(r.round ? { round: r.round } : {}), done: r.done, total: r.total, running: r.running, failed: r.failed }
}

/** 막대 옆 글. 예: 리뷰 3/6 완료 (3개 실행 중) */
export function reviewText(r: ReviewBar): string {
  const extra = [r.running > 0 ? `${r.running}개 실행 중` : '', r.failed > 0 ? `${r.failed}개 실패` : ''].filter(Boolean)
  return `리뷰 ${r.done}/${r.total} 완료${extra.length > 0 ? ` (${extra.join(', ')})` : ''}`
}

/** 지금 고치는 파일과 경과. 파일이 없으면 tool 이름을 쓰는데 그건 데스크톱에서만 보여 준다 */
export function nowLine(o: OrderView, now: number, showPrivate: boolean): string | undefined {
  const a = o.work?.activity
  if (!a) return undefined
  const since = duration(ms(a.at), now)
  if (a.file) return `✎ ${a.file} · ${since}`
  return showPrivate ? `▸ ${a.tool} · ${since}` : `▸ ${since} 전 활동`
}

/** 아직 안 끝난 서브에이전트 수. 백그라운드로 띄우고 완료 알림을 못 받은 것도 센다 */
export function runningSubagents(o: OrderView): number {
  return (o.work?.subagents ?? []).filter((s) => s.state !== 'done').length
}

export const GATE_LABEL: Record<string, string> = {
  merge: '머지 승인',
  'slack-post': '슬랙 게시',
  interview: '인터뷰 답',
  'review-manual-switch': '리뷰 수동 전환',
  'no-procedure': '처리 절차 없음',
  'file-overlap': '파일 겹침 확인'
}

/** 이벤트 유형처럼 바깥에서 온 키로 표를 찾는다. constructor 같은 이름이 Object 원형의 함수를 꺼내지 않게 제 키만 본다 */
export const lookup = (table: Record<string, string>, key: string): string | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined

export const gateLabel = (type: string) => lookup(GATE_LABEL, type) ?? type

/** 경과 시간. 상태줄 오른쪽에 붙는다 */
export function duration(fromMs: number | null, now: number): string {
  if (fromMs === null) return ''
  const s = Math.max(0, Math.round((now - fromMs) / 1000))
  if (s < 60) return `${s}초`
  if (s < 3600) return `${Math.floor(s / 60)}분`
  if (s < 86400) return `${Math.floor(s / 3600)}시간`
  return `${Math.floor(s / 86400)}일`
}

const pad = (n: number) => String(n).padStart(2, '0')

/** 이 맥의 시각으로 HH:MM. 못 읽는 값이면 빈 문자열 */
export function clock(iso: string | undefined, seconds = false): string {
  const t = ms(iso)
  if (t === null) return ''
  const d = new Date(t)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}${seconds ? `:${pad(d.getSeconds())}` : ''}`
}

/** 대기 사유와 기한. 카드 상태줄과 이벤트 로그가 같은 시각을 적도록 둘 다 이걸 쓴다 */
export function waitText(reason: string, until: string | undefined, joiner = ' '): string {
  const at = clock(until)
  return at ? `${reason}${joiner}~${at}` : reason
}

/** 주문의 대기 한 줄. 사유는 워커가 쓴 글이라 경로나 토큰이 섞일 수 있어서 showFreeText가 꺼지면 '대기'만 적는다 */
export function orderWaitText(w: WaitingView, showFreeText: boolean): string {
  return waitText(showFreeText ? w.reason : '대기', w.until)
}

/** 이벤트 로그 한 줄의 본문. 대기 기한은 CLI가 원시 ISO로 주면 이 맥의 시각으로 붙인다 */
export function eventText(e: EventView): string {
  const body = e.type === 'waiting' && e.until ? waitText(e.summary, e.until, ' · ') : e.summary
  return e.orderId ? `${e.orderId} ${body}` : body
}

export type StateTone = 'run' | 'wait' | 'gate' | 'limit' | 'idle' | 'deploy'
export type StateLine = { tone: StateTone; text: string; aside: string }

/** 상태줄. 한도, 열린 게이트, 기다리는 결정, 워커 대기, 그 밖 순으로 하나만 고른다 */
export function stateLine(
  o: OrderView,
  gates: readonly GateView[],
  now: number,
  showFreeText = true,
  decisions: readonly DecisionView[] = []
): StateLine {
  if (o.rateLimitedAt) {
    const until = clock(o.rateLimitResetsAt)
    return { tone: 'limit', text: `rate-limit${until ? ` ~${until}` : ''}`, aside: duration(ms(o.rateLimitedAt), now) }
  }
  const gate = gates.find((g) => g.orderId === o.id)
  if (gate) return { tone: 'gate', text: `${gateLabel(gate.type)} 대기`, aside: duration(ms(gate.openedAt), now) }
  const decision = decisions.find((d) => d.orderId === o.id)
  if (decision) {
    // 폰 페이지에는 결정의 종류와 개수, 이어진 주문만 싣는다
    const aside = showFreeText ? duration(ms(decision.createdAt), now) : ''
    return { tone: 'gate', text: `${decisionKindLabel(decision.kind)} 대기`, aside }
  }
  if (o.status === 'waiting-gate') return { tone: 'gate', text: 'waiting-gate', aside: duration(ms(o.updatedAt), now) }
  if (o.waiting) {
    return { tone: 'wait', text: orderWaitText(o.waiting, showFreeText), aside: duration(ms(o.waiting.since), now) }
  }
  const last = Math.max(ms(o.checkpoint?.savedAt) ?? 0, ms(o.updatedAt) ?? 0) || null
  const status = displayStatus(o)
  const deploy = status === AWAITING_DEPLOY
  const tone: StateTone = o.status === 'running' ? 'run' : o.status === 'escalated' ? 'gate' : deploy ? 'deploy' : 'idle'
  // 다른 상태는 CLI 값을 그대로 적는데 배포 대기는 화면에만 있는 상태라 머지됨과 갈리게 라벨로 적는다
  return { tone, text: deploy ? STATUS_LABEL[AWAITING_DEPLOY]! : status, aside: last === null ? '' : `${duration(last, now)} 전` }
}

/** 카드 둘째 줄. 레포, 지라 키, PR, 계정이나 워커 종류, 기준 브랜치. 계정 이름은 showAccount가 켜졌을 때만 */
export type MetaRow = { label: string; value: string }

/** 카드 머리의 이름표 달린 줄들. 값이 없는 줄은 뺀다 */
export function metaOf(o: OrderView, showAccount = true): MetaRow[] {
  const rows: MetaRow[] = []
  if (o.repo) rows.push({ label: '레포', value: splitRepo(o.repo).name })
  if (o.issue) rows.push({ label: '티켓', value: o.issue })
  if (o.pr) rows.push({ label: 'PR', value: o.pr })
  if (o.account && showAccount) rows.push({ label: '계정', value: o.account })
  else if (o.workerKind === 'subagent') rows.push({ label: '워커', value: 'subagent' })
  if (o.baseBranch) rows.push({ label: '기준 브랜치', value: o.baseBranch })
  return rows.filter((r) => r.value)
}

export type Card = {
  order: OrderView
  /** 워커가 끝났으면 워커 id가 남아 있어도 none이다 */
  kind: KindKey
  /** 조회, 리뷰, 작업 중 어느 슬롯 주문인지. 유형을 안 주는 옛 CLI면 없다 */
  workLabel?: string
  meta: MetaRow[]
  chips: Chip[]
  progress: number | null
  /** 작업 내용을 아는 CLI면 todo 막대가 스킬 체인 막대 자리에 들어간다 */
  todo?: TodoLayer
  /** ship 리뷰 라운드 중이면 todo와 스킬 체인 막대 대신 리뷰어 완료 막대를 그린다 */
  review?: ReviewBar
  now?: string
  subagents: number
  state: StateLine
  next?: string
  bypass?: string
  /** 진행 칸 카드인데 마지막 활동이 STALL_MS 넘게 없다. 값은 활동이 끊긴 지 얼마나 됐는지다 */
  stalled?: string
  children: OrderView[]
}

/** 승인 칸의 게이트 한 줄. 서버가 안 주는 값은 비워 두고 화면도 그 칸을 뺀다 */
export type GateItem = {
  gate: GateView
  label: string
  waited: string
  /** 머지 게이트의 PR */
  pr?: string
  /** 파일 겹침 게이트에서 이 주문이 다른 주문과 같이 고친 파일 수 */
  overlapFiles?: number
  /** 봇 채팅으로 닫을 수 있으면 true, 터미널이 필요하면 false. 서버가 안 주면 없다 */
  approverReady?: boolean
}

/** 승인 칸의 결정 한 줄. 게이트와 달리 답하는 명령을 안내하기만 한다 */
export type DecisionItem = { decision: DecisionView; label: string; waited: string }

/** 승인 칸의 한 덩어리. 주문 카드가 없으면 주문에 안 이어졌거나 화면에 없는 주문의 게이트와 결정이다 */
export type ApprovalEntry = { card?: Card; gates: GateItem[]; decisions: DecisionItem[] }

export type Lane = 'approval' | 'running' | 'waiting' | 'ended'

export type TerminalModel = {
  /** 화면에 그리는 카드 전부. 승인 칸에 따로 나온 하위 주문 카드도 들어 있다 */
  cards: Card[]
  approval: ApprovalEntry[]
  running: Card[]
  waiting: Card[]
  ended: Card[]
  /** 끝나지 않은 워커가 붙은 카드를 워커 종류별로 센다. 부모 카드 안에 줄로 들어간 하위 주문은 세지 않는다 */
  kinds: Record<Exclude<KindKey, 'none'>, number>
  workers: number
  activeWorkers: number
  maxWorkers?: number
  /** 유형별 사용량. 유형별 한도를 안 주는 옛 CLI면 없고 전체 슬롯만 그린다 */
  slots?: SlotUsage[]
  queued: number
  gates: GateView[]
  /** 결정을 안 싣는 옛 CLI면 없다 */
  decisions?: DecisionView[]
  bypasses: number
  events: EventView[]
}

export type SlotUsage = { label: string; active: number; limit: number }

/** `조회 2/5 · 리뷰 3/5 · 작업 4/10` */
export const slotText = (slots: readonly SlotUsage[]) => slots.map((u) => `${u.label} ${u.active}/${u.limit}`).join(' · ')

function slotsOf(v: ConductorView): SlotUsage[] | undefined {
  const by = v.conductor?.workerSlots
  if (!by) return undefined
  const slots = WORK_CLASSES.flatMap((c) => {
    const u = by[c]
    return u ? [{ label: WORK_CLASS_LABEL[c], active: u.active, limit: u.limit }] : []
  })
  return slots.length ? slots : undefined
}

const STATUS_RANK = new Map<string, number>(GROUP_ORDER.map((s, i) => [s, i]))

/** 진행 칸 카드에 멈춤 표시를 붙이는 기준. 워커가 긴 테스트를 도는 동안은 tool 호출이 없어서 넉넉히 잡는다 */
export const STALL_MS = 10 * 60_000

/** 슬롯을 차지하는 워커 상태. workerStatus를 안 주는 옛 CLI면 워커가 붙어 있는 것만 본다 */
const ACTIVE_WORKER_STATUSES: ReadonlySet<string> = new Set(['starting', 'running'])
const workerActive = (o: OrderView) =>
  Boolean(o.worker) && (o.workerStatus === undefined || ACTIVE_WORKER_STATUSES.has(o.workerStatus))

/** 마지막 활동 시각. 작업 내용의 tool 호출이 있으면 그걸 쓰고 없으면 체크포인트와 주문 갱신 중 늦은 쪽이다 */
function lastActivity(o: OrderView): number | null {
  const tool = ms(o.work?.activity?.at)
  if (tool !== null) return tool
  return Math.max(ms(o.checkpoint?.savedAt) ?? 0, ms(o.updatedAt) ?? 0) || null
}

/**
 * 부모 카드 안에 들어가지 않고 게이트나 결정도 없는 주문의 칸. 워커가 끝났으면 끝남, 워커가 돌고 있고 대기가 없으면 진행이다.
 * 한도에 걸린 워커도 진행 칸에 두고 상태줄로 한도를 보인다.
 * 나머지(대기 사유, 게이트가 안 보이는 waiting-gate, 워커 없는 접수나 사람 담당)는 대기로 모은다
 */
export function laneOf(o: OrderView): Exclude<Lane, 'approval'> {
  if (workerEnded(o)) return 'ended'
  if (workerActive(o) && o.status === 'running' && !o.waiting) return 'running'
  return 'waiting'
}

/** 끝남 칸의 상태줄. 주문은 running으로 남아 있어도 워커가 끝났으니 돌고 있는 것처럼 그리지 않는다 */
function endedLine(o: OrderView, now: number): StateLine {
  const last = lastActivity(o)
  return { tone: 'idle', text: `워커 ${o.workerStatus} · ${displayStatus(o)}`, aside: last === null ? '' : `${duration(last, now)} 전` }
}

/** showPrivate가 꺼지면 인증 없는 폰 페이지용이라 계정 이름과 워커가 쓴 글(다음 할 일, bypass, 대기 사유)을 싣지 않는다 */
export function terminalModel(v: ConductorView, now: number, showPrivate = true): TerminalModel {
  const live = v.orders.filter((o) => !isTerminal(o.status))
  const liveIds = new Set(live.map((o) => o.id))
  const gatesOf = new Map<string, GateView[]>()
  for (const g of v.gates) if (g.orderId) gatesOf.set(g.orderId, [...(gatesOf.get(g.orderId) ?? []), g])
  const decisionsOf = new Map<string, DecisionView[]>()
  for (const d of v.decisions ?? []) if (d.orderId) decisionsOf.set(d.orderId, [...(decisionsOf.get(d.orderId) ?? []), d])
  const waitsForPerson = (id: string) => gatesOf.has(id) || decisionsOf.has(id)
  // 하위 주문은 부모가 승인이나 진행 칸에 카드로 그려질 때만 그 카드 안에 줄로 넣는다.
  // 부모가 접힌 대기나 끝남 칸의 한 줄이면 하위 주문이 안 보이니 제 칸으로 올린다
  const byId = new Map(live.map((o) => [o.id, o]))
  const nested = (o: OrderView) => {
    const p = o.parentOrderId === undefined ? undefined : byId.get(o.parentOrderId)
    return p !== undefined && (waitsForPerson(p.id) || laneOf(p) === 'running')
  }
  const byRecent = (a: OrderView, b: OrderView) => (ms(b.updatedAt) ?? 0) - (ms(a.updatedAt) ?? 0)
  const byStatus = (a: OrderView, b: OrderView) =>
    (STATUS_RANK.get(displayStatus(a)) ?? 99) - (STATUS_RANK.get(displayStatus(b)) ?? 99) || byRecent(a, b)

  const toCard = (o: OrderView, lane: Lane): Card => {
    const last = o.bypasses.at(-1)
    const todo = todoOf(o)
    const review = reviewOf(o)
    const line = nowLine(o, now, showPrivate)
    const activity = lastActivity(o)
    const stalled = lane === 'running' && activity !== null && now - activity > STALL_MS
    return {
      order: o,
      kind: o.worker && !workerEnded(o) ? kindKey(o.workerKind) : 'none',
      ...(o.workClass ? { workLabel: WORK_CLASS_LABEL[o.workClass] } : {}),
      meta: metaOf(o, showPrivate),
      chips: chainChips(o),
      progress: progressOf(o),
      ...(todo ? { todo } : {}),
      ...(review ? { review } : {}),
      ...(line ? { now: line } : {}),
      subagents: runningSubagents(o),
      state: lane === 'ended' ? endedLine(o, now) : stateLine(o, v.gates, now, showPrivate, v.decisions),
      ...(showPrivate && o.checkpoint?.next ? { next: o.checkpoint.next } : {}),
      ...(showPrivate && last ? { bypass: last.action } : {}),
      ...(stalled ? { stalled: duration(activity, now) } : {}),
      children: live.filter((c) => c.parentOrderId === o.id)
    }
  }

  const gateItem = (g: GateView): GateItem => {
    const order = g.orderId ? v.orders.find((o) => o.id === g.orderId) : undefined
    const overlap = order?.work?.overlapFiles.length ?? 0
    return {
      gate: g,
      label: gateLabel(g.type),
      waited: duration(ms(g.openedAt), now),
      ...(g.type === 'merge' && order?.pr ? { pr: order.pr } : {}),
      ...(g.type === 'file-overlap' && overlap > 0 ? { overlapFiles: overlap } : {}),
      ...(g.approverReady !== undefined ? { approverReady: g.approverReady } : {})
    }
  }

  const decisionItem = (d: DecisionView): DecisionItem => ({
    decision: d,
    label: decisionKindLabel(d.kind),
    waited: duration(ms(d.createdAt), now)
  })

  // 하위 주문이라도 게이트나 결정이 걸려 있으면 승인 칸에 제 카드로 나온다. 부모 카드 안의 줄은 그대로 둔다
  const gated = live.filter((o) => waitsForPerson(o.id))
  const approval: ApprovalEntry[] = gated.map((o) => ({
    card: toCard(o, 'approval'),
    gates: (gatesOf.get(o.id) ?? []).map(gateItem),
    decisions: (decisionsOf.get(o.id) ?? []).map(decisionItem)
  }))
  // 주문이 없거나 화면에 없는 주문의 게이트와 결정도 사람이 답해야 해서 카드 없이 싣는다
  // 화면에 없는 같은 주문의 것은 한 항목으로 묶고, 주문 없는 것은 서로 무관해서 따로 둔다
  const orphan = new Map<string, ApprovalEntry>()
  const entryOf = (orderId: string | null): ApprovalEntry | undefined => {
    if (orderId && liveIds.has(orderId)) return undefined
    const same = orderId ? orphan.get(orderId) : undefined
    if (same) return same
    const entry: ApprovalEntry = { gates: [], decisions: [] }
    if (orderId) orphan.set(orderId, entry)
    approval.push(entry)
    return entry
  }
  for (const g of v.gates) entryOf(g.orderId)?.gates.push(gateItem(g))
  for (const d of v.decisions ?? []) entryOf(d.orderId)?.decisions.push(decisionItem(d))
  // 오래 기다린 순. 열린 시각을 모르는 게이트(옛 CLI)는 맨 뒤로 보낸다
  const openedAt = (e: ApprovalEntry) =>
    Math.min(
      ...e.gates.map((g) => ms(g.gate.openedAt) ?? Infinity),
      ...e.decisions.map((d) => ms(d.decision.createdAt) ?? Infinity)
    )
  approval.sort((a, b) => {
    const x = openedAt(a)
    const y = openedAt(b)
    return x === y ? 0 : x < y ? -1 : 1
  })

  const roots = live.filter((o) => !nested(o) && !waitsForPerson(o.id))
  const lane = (name: Exclude<Lane, 'approval'>, sort: (a: OrderView, b: OrderView) => number) =>
    roots.filter((o) => laneOf(o) === name).sort(sort).map((o) => toCard(o, name))
  const running = lane('running', byRecent)
  const waiting = lane('waiting', byStatus)
  const ended = lane('ended', byRecent)

  const cards = [...approval.flatMap((e) => (e.card ? [e.card] : [])), ...running, ...waiting, ...ended]
  // 부모 카드 안에 줄로 들어간 하위 주문의 워커는 예전처럼 세지 않는다
  const kinds = { orca: 0, git: 0, sub: 0 }
  for (const c of cards) if (c.kind !== 'none' && !nested(c.order)) kinds[c.kind]++
  const workers = kinds.orca + kinds.git + kinds.sub
  const info = v.conductor
  const slots = slotsOf(v)
  return {
    cards,
    approval,
    running,
    waiting,
    ended,
    kinds,
    workers,
    activeWorkers: info?.activeWorkers ?? workers,
    ...(info?.maxWorkers !== undefined ? { maxWorkers: info.maxWorkers } : {}),
    ...(slots ? { slots } : {}),
    queued: info?.queuedOrders ?? live.filter((o) => o.status === 'queued').length,
    gates: v.gates,
    ...(v.decisions ? { decisions: v.decisions } : {}),
    bypasses: live.reduce((n, o) => n + o.bypasses.length, 0),
    events: v.recentEvents ?? []
  }
}

export type RepoGroup = { repo: string; label: string; cards: Card[] }

/**
 * 카드를 레포별로 묶는다. 묶음 순서는 정렬된 카드 목록에서 그 레포가 처음 나온 순서라
 * 최근에 움직인 레포가 위로 온다. 이름은 오르카 프로젝트 이름을 먼저 쓰고 없으면 레포 이름이다
 */
export function groupByRepo(cards: readonly Card[], projects: Record<string, string> = {}): RepoGroup[] {
  const groups = new Map<string, RepoGroup>()
  for (const c of cards) {
    const repo = c.order.repo
    let g = groups.get(repo)
    if (!g) {
      g = { repo, label: projects[repo] ?? (repo ? splitRepo(repo).name : '레포 없음'), cards: [] }
      groups.set(repo, g)
    }
    g.cards.push(c)
  }
  return [...groups.values()]
}
