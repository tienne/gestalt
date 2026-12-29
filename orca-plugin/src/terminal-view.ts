// 에디터 탭과 사이드바 패널의 컨덕터 터미널. 마크업은 terminal-markup이 문자열로 만들고 여기는 띄우기와 클릭만 맡는다.
// 폭에 따른 차이는 TERMINAL_STYLE의 미디어 쿼리에만 있다.
import { STAGE_MAX_ORDERS, stageErrorHash, type ConductorView, type WorkerLive } from './protocol'
import { StageCamera } from './stage-camera'
import { TERMINAL_STYLE, terminalMarkup, type ShownStage } from './terminal-markup'
import { canReachWorker, terminalModel } from './terminal-model'

/**
 * 펼친 상세의 단계 캔버스와 워커 터미널을 워커에 맞춰 보는 간격. browse 화면처럼 가진 해시를 보내고
 * 바뀐 것만 받는다. 아무것도 안 바뀌었으면 빈 결과가 와서 다시 그리지 않는다
 */
const SYNC_MS = 1000
/** 상태가 안 바뀌어도 경과 시간과 마지막 tick 표시를 새로 그리는 간격 */
const CLOCK_MS = 30_000

type State = {
  view: ConductorView | null
  loadError: string | null
  openError: string | null
  openNote: string | null
  viewerNote: string | null
  open: Set<string>
  /** 펼쳐 둔 대기, 끝남 칸. 다시 그릴 때마다 접히지 않게 기억한다 */
  lanes: Set<string>
  live: Record<string, WorkerLive | 'loading'>
  stages: Record<string, ShownStage | 'loading'>
}
const state: State = { view: null, loadError: null, openError: null, openNote: null, viewerNote: null, open: new Set(), lanes: new Set(), live: {}, stages: {} }
/** 프레임이 들고 있는 해시. 워커는 이것과 같은 것은 빼고 준다 */
const stageHash = new Map<string, string>()
const liveHash = new Map<string, string>()
let syncTimer: ReturnType<typeof setInterval> | null = null
let syncing = false
/** 맞춰 보는 사이 새로 펼친 주문이 있으면 끝나자마자 한 번 더 맞춘다 */
let syncAgain = false
let clockTimer: ReturnType<typeof setInterval> | null = null
let lastMarkup = ''

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

const root = document.createElement('div')
root.className = 'term'
const camera = new StageCamera(root)
// root는 다시 그릴 때마다 통째로 바뀌어서 스크린 리더가 안내를 놓친다. 안내는 바깥의 고정 영역에 따로 싣는다
const SR_ONLY = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap'
const statusRegion = document.createElement('div')
const alertRegion = document.createElement('div')
statusRegion.setAttribute('role', 'status')
statusRegion.setAttribute('aria-live', 'polite')
alertRegion.setAttribute('role', 'alert')
for (const r of [statusRegion, alertRegion]) r.style.cssText = SR_ONLY
// 다시 그려도 사라지지 않게 root 밖에 둔다. 스크린 리더 안내는 statusRegion이 맡아 여기선 숨긴다
const toast = document.createElement('div')
toast.className = 'toast'
toast.setAttribute('aria-hidden', 'true')
let toastTimer: ReturnType<typeof setTimeout> | null = null

function showToast(text: string): void {
  toast.textContent = text
  toast.classList.add('on')
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => toast.classList.remove('on'), 1600)
}

async function load(): Promise<void> {
  try {
    state.view = await orca.plugin.request('conductor.status')
    state.loadError = null
  } catch (e) {
    state.loadError = errorText(e)
  }
  pruneOpen()
  render()
}

// 여는 요청이 끝나기 전에 또 누르면 브라우저 탭이나 터미널 이동이 겹친다
let opening = false

async function once(label: string, run: () => Promise<void>): Promise<void> {
  if (opening) {
    // 비우자마자 같은 글을 다시 실으면 스크린리더가 바뀐 걸 못 알아채서 100ms 뒤에 싣는다
    statusRegion.textContent = ''
    setTimeout(() => {
      if (opening) statusRegion.textContent = '아직 여는 중이에요'
    }, 100)
    return
  }
  opening = true
  statusRegion.textContent = label
  try {
    await run()
  } finally {
    opening = false
  }
}

/** 결과 뷰어의 작업 내용 탭을 브라우저로 연다. 브라우저를 못 여는 화면이면 주소를 알려 준다 */
function openBrowse(orderId: string): Promise<void> {
  return once('작업 내용을 여는 중이에요', () => openBrowseNow(orderId))
}

async function openBrowseNow(orderId: string): Promise<void> {
  state.openError = null
  state.openNote = null
  try {
    const out = await orca.plugin.request('order.browse', { orderId })
    state.openNote = out.ok ? await openUrl(out.url) : out.error
  } catch (e) {
    state.openNote = `결과 뷰어를 못 열었어요. ${errorText(e)}`
  }
  render()
  statusRegion.textContent = ''
  alertRegion.textContent = ''
  if (state.openNote) alertRegion.textContent = state.openNote
  else statusRegion.textContent = '작업 내용을 브라우저에서 열었어요'
}

/** 오르카 호스트 API에 클립보드가 없어 프레임의 브라우저 API를 쓰고, 막혀 있으면 선택 복사로 한 번 더 해 본다 */
async function copyText(text: string): Promise<void> {
  state.openNote = null
  let copied = false
  try {
    await navigator.clipboard.writeText(text)
    copied = true
  } catch {
    copied = copyBySelection(text)
  }
  statusRegion.textContent = ''
  alertRegion.textContent = ''
  if (copied) {
    statusRegion.textContent = `${text} 복사했어요`
    showToast(`${text} 복사했어요`)
  }
  else {
    state.openNote = `클립보드에 못 넣었어요. 직접 복사해 주세요: ${text}`
    render()
    alertRegion.textContent = state.openNote
  }
}

function copyBySelection(text: string): boolean {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.append(ta)
  ta.select()
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    ta.remove()
  }
}

/** 머리의 "결과 페이지 열기". 워커가 떠 있는 뷰어를 쓰거나 새로 띄운 주소를 브라우저로 연다 */
function openViewer(): Promise<void> {
  return once('결과 페이지를 여는 중이에요', openViewerNow)
}

async function openViewerNow(): Promise<void> {
  state.viewerNote = null
  try {
    const out = await orca.plugin.request('viewer.open')
    state.viewerNote = out.ok ? await openUrl(out.url) : out.error
  } catch (e) {
    state.viewerNote = `결과 뷰어를 못 열었어요. ${errorText(e)}`
  }
  render()
  statusRegion.textContent = ''
  alertRegion.textContent = ''
  if (state.viewerNote) alertRegion.textContent = state.viewerNote
  else statusRegion.textContent = '결과 페이지를 브라우저에서 열었어요'
}

/**
 * 주소를 시스템 브라우저로 열고 못 열었으면 사용자에게 보일 한 줄을 준다.
 * 뷰어를 띄우는 사이 클릭으로 받은 열기 권한이 끝났을 수 있어서 다시 눌러 달라고 적는다
 */
async function openUrl(url: string): Promise<string | null> {
  if (!orca.shell) return `브라우저에서 열어 주세요: ${url}`
  try {
    const r = await orca.shell.openExternal(url)
    return r.opened ? null : `브라우저를 못 열었어요. 다시 눌러 주세요. 주소: ${url}`
  } catch {
    return `브라우저를 못 열었어요. 다시 눌러 주세요. 주소: ${url}`
  }
}

async function openLink(url: string): Promise<void> {
  state.openNote = await openUrl(url)
  render()
  statusRegion.textContent = state.openNote ? '' : '링크를 브라우저에서 열었어요'
  alertRegion.textContent = state.openNote ?? ''
}

function openWorker(orderId: string): Promise<void> {
  return once('워크트리로 옮기는 중이에요', () => openWorkerNow(orderId))
}

function openConductor(): Promise<void> {
  return once('컨덕터 세션으로 옮기는 중이에요', openConductorNow)
}

async function openConductorNow(): Promise<void> {
  state.openError = null
  state.openNote = null
  try {
    const out = await orca.plugin.request('conductor.open')
    if (!out.opened) state.openNote = `컨덕터 세션으로 못 옮겼어요. ${out.error ?? '이유를 못 받았어요.'}`
    else if (out.worktreeOnly) state.openNote = out.error ?? '워크스페이스만 열었어요.'
  } catch (e) {
    state.openNote = `컨덕터 세션으로 못 옮겼어요. ${errorText(e)}`
  }
  render()
  statusRegion.textContent = ''
  alertRegion.textContent = ''
  if (state.openNote) alertRegion.textContent = state.openNote
  else statusRegion.textContent = '컨덕터 세션으로 옮겼어요'
}

async function openWorkerNow(orderId: string): Promise<void> {
  state.openError = null
  state.openNote = null
  try {
    const out = await orca.plugin.request('worker.open', { orderId })
    if (!out.opened) state.openError = out.error ?? '이유를 못 받았어요.'
    else if (out.fallbackTerminal)
      state.openNote = ['워커 에이전트의 터미널을 못 찾아 워크트리의 첫 터미널로 옮겼어요. 워커 터미널이 아닐 수 있어요.', out.fallbackReason]
        .filter(Boolean)
        .join(' ')
    else if (out.worktreeOnly) state.openNote = out.error ?? '워크트리만 열었어요.'
  } catch (e) {
    state.openError = errorText(e)
  }
  render()
  // 같은 문장이 다시 와도 읽히도록 비웠다가 싣는다
  statusRegion.textContent = ''
  alertRegion.textContent = ''
  if (state.openError) alertRegion.textContent = `워크트리를 못 열었어요. ${state.openError}`
  else statusRegion.textContent = state.openNote ?? '워커 워크트리로 옮겼어요'
}

/** 해제된 워커의 워크트리는 이미 없을 수 있어서 워커가 안 끝났을 때만 터미널을 읽는다 */
const hasLiveWorker = (orderId: string) => {
  const o = state.view?.orders.find((x) => x.id === orderId)
  return o !== undefined && canReachWorker(o)
}

/** 펼친 주문의 단계와 터미널을 떼어 낸다. 다시 펼치면 처음부터 받는다 */
function dropOrder(id: string): void {
  delete state.live[id]
  delete state.stages[id]
  stageHash.delete(id)
  liveHash.delete(id)
}

/**
 * 펼친 주문마다 가진 해시를 워커에 보내고 바뀐 단계와 터미널만 받아 그린다.
 * 받는 사이 접은 주문은 버린다. 남겨 두면 다시 펼칠 때 지난 내용이 잠깐 보인다
 */
async function syncOpen(): Promise<void> {
  if (state.open.size === 0) return
  if (syncing) {
    syncAgain = true
    return
  }
  syncing = true
  let changed = false
  // 같은 오류가 이어지면 해시가 같아 다시 그리지 않는다
  const fail = (ids: Iterable<string>, error: string) => {
    const hash = stageErrorHash(error)
    for (const id of ids) {
      if (stageHash.get(id) !== hash) {
        // 받아 둔 캔버스는 지우지 않고 오류 줄만 얹는다. 워커가 잠깐 끊겨도 보던 단계가 사라지지 않는다
        const prev = state.stages[id]
        state.stages[id] = prev && prev !== 'loading' && 'canvas' in prev ? { ...prev, hash, stale: error } : { hash, error }
        stageHash.set(id, hash)
        changed = true
      }
      if (hasLiveWorker(id) && liveHash.get(id) !== hash) {
        state.live[id] = { found: true, error }
        liveHash.set(id, hash)
        changed = true
      }
    }
  }
  try {
    // 워커는 상한을 넘는 요청을 통째로 거절한다. 넘는 주문은 묻지 않고 접으라고 알린다
    const open = Array.from(state.open)
    fail(open.slice(STAGE_MAX_ORDERS), `한 번에 ${STAGE_MAX_ORDERS}개까지만 그려요. 다른 주문을 접으면 보여요.`)
    const sent = open.slice(0, STAGE_MAX_ORDERS)
    const orders = sent.map((id) => ({ id, stage: stageHash.get(id) ?? null, live: hasLiveWorker(id) ? (liveHash.get(id) ?? null) : (false as const) }))
    const out = await orca.plugin.request('stage.sync', { orders })
    if (out.error) fail(sent.filter((id) => state.open.has(id)), out.error)
    for (const [id, got] of Object.entries(out.stages)) {
      if (!state.open.has(id)) continue
      state.stages[id] = got
      stageHash.set(id, got.hash)
      changed = true
    }
    for (const [id, got] of Object.entries(out.live)) {
      if (!state.open.has(id)) continue
      state.live[id] = got.live
      liveHash.set(id, got.hash)
      changed = true
    }
  } catch (e) {
    fail(state.open, `워커에 못 닿았어요. ${errorText(e)}`)
  } finally {
    syncing = false
  }
  if (changed) render()
  if (syncAgain) {
    syncAgain = false
    void syncOpen()
  }
}

/** 끝나서 카드가 사라진 주문은 펼침과 받아 둔 단계, 터미널을 걷는다. 안 걷으면 안 보이는 카드를 1초마다 묻는다 */
function pruneOpen(): void {
  if (state.open.size > 0) {
    const cards = state.view ? new Set(terminalModel(state.view, Date.now()).cards.map((c) => c.order.id)) : new Set<string>()
    for (const id of state.open) if (!cards.has(id)) state.open.delete(id)
  }
  for (const id of new Set([...Object.keys(state.live), ...Object.keys(state.stages)])) if (!state.open.has(id)) dropOrder(id)
  camera.forget(state.open)
  syncPoll()
}

function startClock(): void {
  clockTimer ??= setInterval(() => {
    if (document.visibilityState !== 'hidden') render()
  }, CLOCK_MS)
}

function stopTimers(): void {
  if (syncTimer) clearInterval(syncTimer)
  if (clockTimer) clearInterval(clockTimer)
  syncTimer = null
  clockTimer = null
}

function syncPoll(): void {
  if (state.open.size > 0 && !syncTimer) {
    syncTimer = setInterval(() => {
      if (document.visibilityState === 'hidden') return
      void syncOpen()
    }, SYNC_MS)
  } else if (state.open.size === 0 && syncTimer) {
    clearInterval(syncTimer)
    syncTimer = null
  }
}

function render(): void {
  // 바깥 글과 터미널 출력은 terminalMarkup이 전부 이스케이프해서 넘긴다
  const markup = terminalMarkup(state.view, {
    now: Date.now(),
    interactive: true,
    private: true,
    loadError: state.loadError,
    openError: state.openError,
    openNote: state.openNote,
    viewerNote: state.viewerNote,
    open: state.open,
    lanes: state.lanes,
    live: state.live,
    stages: state.stages
  })
  // 같은 마크업을 다시 넣으면 터미널 출력에서 고르던 글자와 포커스가 날아간다
  if (markup === lastMarkup) return
  lastMarkup = markup
  const focused = document.activeElement
  const keep = focused instanceof HTMLElement && root.contains(focused) ? focused.dataset['focus'] : undefined
  const openLinkMenu = root.querySelector('.link-actions:popover-open')?.id
  // 읽던 터미널 출력이 맨 아래에 있었으면 새 줄을 따라가고 위로 올려 읽던 중이면 그 자리를 지킨다
  const tails = new Map<string, { end: boolean; top: number; left: number }>()
  for (const t of Array.from(root.querySelectorAll<HTMLElement>('.tail[data-tail]'))) {
    const end = t.scrollTop + t.clientHeight >= t.scrollHeight - 4
    tails.set(t.dataset['tail']!, { end, top: t.scrollTop, left: t.scrollLeft })
  }
  const stage = camera.keep()
  root.innerHTML = markup
  if (openLinkMenu) {
    const trigger = Array.from(root.querySelectorAll<HTMLButtonElement>('.meta-link'))
      .find((button) => button.popoverTargetElement?.id === openLinkMenu)
    trigger?.click()
  }
  const log = root.querySelector('.log-rows')
  if (log) log.scrollTop = log.scrollHeight
  for (const t of Array.from(root.querySelectorAll<HTMLElement>('.tail[data-tail]'))) {
    const was = tails.get(t.dataset['tail']!)
    t.scrollTop = !was || was.end ? t.scrollHeight : was.top
    if (was) t.scrollLeft = was.left
  }
  // 단계 캔버스의 카메라 자리와 펼친 카드, 캔버스 안 초점을 되돌린다.
  // 초점은 한 곳에만 되돌린다. 단계 캔버스 안에 있던 초점을 put이 되돌렸으면 data-focus는 보지 않는다
  if (camera.put(stage) || !keep) return
  for (const n of Array.from(root.querySelectorAll<HTMLElement>('[data-focus]'))) {
    if (n.dataset['focus'] === keep) return n.focus()
  }
}

/** 두 번 누른 카드의 주문 id. 워크트리가 없거나 워커가 끝난 카드는 data-open이 없고 상세 안은 제 할 일이 따로 있다 */
function openTarget(e: Event): string | undefined {
  const target = e.target as Element | null
  if (target?.closest('.more, button, .link-actions, .cmdline')) return undefined
  return target?.closest<HTMLElement>('.w[data-open]')?.dataset['order']
}

/** 펼침과 접힘. details의 toggle은 버블링하지 않아서 캡처 단계에서 받는다 */
function onToggle(e: Event): void {
  const d = e.target
  if (!(d instanceof HTMLDetailsElement)) return
  if (d.classList.contains('lane')) {
    const lane = d.dataset['key']?.replace(/^lane:/, '')
    if (lane && d.open) state.lanes.add(lane)
    else if (lane) state.lanes.delete(lane)
    return
  }
  if (!d.classList.contains('more')) return
  const id = d.dataset['key']?.replace(/^ord:/, '')
  if (!id) return
  if (d.open && !state.open.has(id)) {
    state.open.add(id)
    state.live[id] ??= 'loading'
    state.stages[id] ??= 'loading'
    render()
    void syncOpen()
  } else if (!d.open && state.open.has(id)) {
    state.open.delete(id)
    dropOrder(id)
    camera.forget(state.open)
  }
  syncPoll()
}

/** 화면을 띄우고 워커가 보내는 상태를 따라 다시 그린다. 에디터와 패널이 진입점에서 한 번 부른다 */
export function mountTerminal(): void {
  const style = document.createElement('style')
  style.textContent = TERMINAL_STYLE
  document.head.append(style)
  document.body.append(root, toast, statusRegion, alertRegion)
  root.addEventListener('toggle', onToggle, true)
  camera.mount()
  root.addEventListener('click', (e) => {
    // 단계 캔버스의 링크는 프레임 안에서 열지 않는다. 자식 주문은 결과 뷰어의 그 주문으로, 나머지는 시스템 브라우저로 연다
    const stageLink = (e.target as Element | null)?.closest<HTMLAnchorElement>('[data-stage-order] a[href]')
    if (stageLink) {
      e.preventDefault()
      const child = stageLink.dataset['childOrder']
      const href = stageLink.getAttribute('href') ?? ''
      if (child) void openBrowse(child)
      else if (/^https?:\/\//.test(href)) void once('링크를 여는 중이에요', () => openLink(href))
      return
    }
    const go = (e.target as Element | null)?.closest<HTMLElement>('[data-go]')
    if (go?.dataset['go']) void openWorker(go.dataset['go'])
    const browse = (e.target as Element | null)?.closest<HTMLElement>('[data-browse]')
    if (browse?.dataset['browse']) void openBrowse(browse.dataset['browse'])
    if ((e.target as Element | null)?.closest('[data-viewer]')) void openViewer()
    if ((e.target as Element | null)?.closest('[data-go-conductor]')) void openConductor()
    const link = (e.target as Element | null)?.closest<HTMLElement>('[data-open-link]')
    const linkUrl = link?.dataset['openLink']
    if (linkUrl) {
      link?.closest<HTMLElement>('.link-actions')?.hidePopover()
      void once('링크를 여는 중이에요', () => openLink(linkUrl))
    }
    const copy = (e.target as Element | null)?.closest<HTMLElement>('[data-copy]')
    if (copy?.dataset['copy']) {
      copy.closest<HTMLElement>('.link-actions')?.hidePopover()
      void copyText(copy.dataset['copy'])
    }
  })
  root.addEventListener('dblclick', (e) => {
    const id = openTarget(e)
    if (id) void openWorker(id)
  })
  root.addEventListener('keydown', (e) => {
    // 카드 안의 상세 요약이나 버튼에서 누른 Enter는 그 요소가 처리한다
    if (e.key !== 'Enter' || !(e.target instanceof HTMLElement) || !e.target.matches('.w[data-open]')) return
    const id = e.target.dataset['order']
    if (id) void openWorker(id)
  })
  orca.plugin.on('conductor.changed', (next) => {
    state.view = next
    state.loadError = null
    pruneOpen()
    render()
  })
  // 숨은 동안 놓친 conductor.changed가 있을 수 있어 보이면 상태를 다시 받는다
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    void load()
    void syncOpen()
  })
  window.addEventListener('pagehide', stopTimers)
  // 뒤로 가기 캐시에서 돌아오면 pagehide가 멈춘 타이머를 다시 건다
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return
    startClock()
    syncPoll()
    void load()
    void syncOpen()
  })
  startClock()
  render()
  void load()
}
