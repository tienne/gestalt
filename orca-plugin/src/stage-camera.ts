// 단계 캔버스의 카메라와 카드 펼침. packages/design-system/src/ui/blick/client.ts의 BLICK_CAMERA_JS와 STAGE_CANVAS_JS를 옮겼다.
// 오르카 프레임은 레포 스크립트를 싣지 못하고 터미널 상세 여러 개가 한 화면에 같이 펼쳐진다.
// 그래서 #blick-detail 하나 대신 [data-stage-order] 상자마다 돌고 카메라 자리와 펼친 카드를 주문별로 기억한다.
// client.ts의 카메라 동작을 바꾸면 여기도 같이 고친다. tests/unit/conductor/orca-plugin-stage-camera.test.ts가 browse와 Blick 상세에 돌리는 키보드 시험을 여기에도 돌린다
import { CANVAS_PAD, CARD_H, CARD_W, ZOOM_MAX, ZOOM_MIN } from './stage-canvas'
import { STAGE_NARROW_QUERY } from './stage-line'

export const STAGE_PAN_PX = 40
export const STAGE_ZOOM_STEP = 1.2
/** 주문 하나의 단계 캔버스를 감싸는 상자. data-stage-order 값이 주문 id다 */
export const STAGE_SCOPE = '[data-stage-order]'

const CANVAS = '.blick-canvas[data-w]'

type Cam = { follow: boolean; z: number; x: number; y: number }
type Parts = { canvas: HTMLElement; world: HTMLElement; key: string }
type Focus =
  | { key: string; card: string }
  | { key: string; link: string; href: string }
  | { key: string; cam: string }
  | { key: string; canvas: true }
  | { key: string; line: string }
  | { key: string; lineCard: string; href: string }

/** 다시 그리기 전에 담아 두는 자리. 카메라와 펼친 카드는 StageCamera가 늘 들고 있어서 여기엔 없다 */
/** lines는 사이드바 타임라인에서 펼쳐 둔 질문 답변이다. 값은 주문 id와 카드 id를 줄바꿈으로 이은 것이다 */
/** nodes는 data-stage-hash가 붙은 주문 상자다. 해시가 그대로면 put이 새 상자 대신 이 상자를 다시 끼운다 */
export type StageKept = {
  bodies: Map<string, number>
  focus: Focus | null
  lines: Set<string>
  nodes: Map<string, { hash: string; el: Element }>
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const num = (el: Element, k: string) => Number(el.getAttribute(k)) || 0
const r2 = (n: number) => Math.round(n * 100) / 100
const asEl = (t: EventTarget | null): Element | null =>
  t && typeof (t as Element).closest === 'function' ? (t as Element) : null

function size(c: HTMLElement): { w: number; h: number } {
  return { w: c.clientWidth || num(c, 'data-w') + CANVAS_PAD * 2, h: c.clientHeight || num(c, 'data-h') + CANVAS_PAD * 2 }
}

/** 화면 맞춤. 그래프 전체를 맞추되 40%로도 안 들어가면 지금 도는 카드를 가운데 둔다 */
function target(p: Parts): Cam {
  const v = size(p.canvas)
  const W = num(p.canvas, 'data-w')
  const H = num(p.canvas, 'data-h')
  const z = clamp(Math.min((v.w - CANVAS_PAD * 2) / W, (v.h - CANVAS_PAD * 2) / H, 1), ZOOM_MIN, 1)
  const card = p.world.querySelector<HTMLElement>('.blick-card.is-active')
  const axis = (view: number, full: number, at: number | null) => {
    if (full * z <= view - CANVAS_PAD * 2) return (view - full * z) / 2
    if (at === null) return CANVAS_PAD
    return clamp(view / 2 - at * z, view - full * z - CANVAS_PAD, CANVAS_PAD)
  }
  const cx = card ? parseFloat(card.style.left) + CARD_W / 2 : null
  const cy = card ? parseFloat(card.style.top) + CARD_H / 2 : null
  return { follow: true, z, x: axis(v.w, W, cx), y: axis(v.h, H, cy) }
}

const transformOf = (st: Cam) => `translate(${r2(st.x)}px,${r2(st.y)}px) scale(${r2(st.z * 1e4) / 1e4})`

function apply(p: Parts, st: Cam, animate: boolean): void {
  // 옮겨 가는 모습은 따라가기 중에 자리가 바뀔 때만 보인다. 이전 자리를 먼저 그려 둔 뒤 전환을 켜야 거기서 출발한다
  if (st.follow && animate) {
    p.world.getBoundingClientRect()
    p.canvas.classList.add('is-follow')
  } else p.canvas.classList.remove('is-follow')
  p.world.style.transform = transformOf(st)
  p.canvas.setAttribute('data-follow', st.follow ? 'true' : 'false')
  const zl = p.canvas.querySelector('[data-cam-zoom]')
  if (zl) zl.textContent = `${Math.round(st.z * 100)}%`
  p.canvas.querySelector('[data-cam="fit"]')?.setAttribute('aria-pressed', st.follow ? 'true' : 'false')
}

function setOpen(card: Element, open: boolean): void {
  const h = card.querySelector('[data-toggle]')
  const b = card.querySelector<HTMLElement>('.blick-stage-body')
  if (!h || !b) return
  h.setAttribute('aria-expanded', open ? 'true' : 'false')
  b.hidden = !open
  card.classList.toggle('is-open', open)
}

export class StageCamera {
  private readonly cams = new Map<string, Cam>()
  private readonly opened = new Map<string, Set<string>>()
  private drag: { x: number; y: number; key: string } | null = null
  private restoring = false
  private mounted = false
  /** 사이드바에서 마지막으로 스크롤해 보인 도는 카드. 도는 카드가 바뀔 때만 다시 스크롤해서 사람이 옮긴 스크롤을 1초마다 빼앗지 않는다 */
  private readonly shown = new Map<string, string>()

  constructor(private readonly root: HTMLElement) {}

  private partsOf(canvas: Element | null): Parts | null {
    const c = canvas?.closest<HTMLElement>(CANVAS)
    const box = c?.closest(STAGE_SCOPE)
    const world = c?.querySelector<HTMLElement>('.blick-world')
    const key = box?.getAttribute('data-stage-order')
    return c && world && key && this.root.contains(c) ? { canvas: c, world, key } : null
  }

  private partsByKey(key: string): Parts | null {
    for (const box of Array.from(this.root.querySelectorAll(STAGE_SCOPE))) {
      if (box.getAttribute('data-stage-order') === key) return this.partsOf(box.querySelector(CANVAS))
    }
    return null
  }

  private save(p: Parts, st: Cam): void {
    this.cams.set(p.key, st)
  }

  follow(p: Parts): void {
    const st = target(p)
    this.save(p, st)
    apply(p, st, true)
  }

  zoomBy(p: Parts, f: number, px?: number, py?: number): void {
    const st = this.cams.get(p.key) ?? target(p)
    const v = size(p.canvas)
    const x0 = px !== undefined && Number.isFinite(px) ? px : v.w / 2
    const y0 = py !== undefined && Number.isFinite(py) ? py : v.h / 2
    const z = clamp(st.z * f, ZOOM_MIN, ZOOM_MAX)
    const k = z / st.z
    const next = { follow: false, z, x: x0 - (x0 - st.x) * k, y: y0 - (y0 - st.y) * k }
    this.save(p, next)
    apply(p, next, false)
  }

  panBy(p: Parts, dx: number, dy: number): void {
    const st = this.cams.get(p.key) ?? target(p)
    const next = { follow: false, z: st.z, x: st.x + dx, y: st.y + dy }
    this.save(p, next)
    apply(p, next, false)
  }

  /** 다시 그리기 전에 부른다. 펼친 카드 본문의 스크롤과 초점이 있던 자리를 담는다 */
  keep(): StageKept {
    const bodies = new Map<string, number>()
    for (const b of Array.from(this.root.querySelectorAll<HTMLElement>(`${STAGE_SCOPE} [data-stage-card] .blick-stage-body`))) {
      const card = b.closest('[data-stage-card]')
      const key = b.closest(STAGE_SCOPE)?.getAttribute('data-stage-order')
      if (card && key && b.scrollTop) bodies.set(`${key}\n${card.getAttribute('data-stage-card')}`, b.scrollTop)
    }
    const lines = new Set<string>()
    for (const d of Array.from(this.root.querySelectorAll<HTMLDetailsElement>(`${STAGE_SCOPE} details[data-line-key]`))) {
      const key = d.closest(STAGE_SCOPE)?.getAttribute('data-stage-order')
      if (key && d.open) lines.add(`${key}\n${d.getAttribute('data-line-key')}`)
    }
    const nodes = new Map<string, { hash: string; el: Element }>()
    for (const box of Array.from(this.root.querySelectorAll(STAGE_SCOPE))) {
      const key = box.getAttribute('data-stage-order')
      const hash = box.getAttribute('data-stage-hash')
      if (key && hash) nodes.set(key, { hash, el: box })
    }
    return { bodies, focus: this.focusOf(this.root.ownerDocument.activeElement), lines, nodes }
  }

  private focusOf(a: Element | null): Focus | null {
    const box = a?.closest(STAGE_SCOPE)
    const key = box?.getAttribute('data-stage-order')
    if (!a || !key || !this.root.contains(a)) return null
    const head = a.closest('[data-toggle]')
    const card = head?.closest('[data-stage-card]')
    if (card) return { key, card: card.getAttribute('data-stage-card') ?? '' }
    const linkCard = a.tagName === 'A' ? a.closest('[data-stage-card]') : null
    if (linkCard) return { key, link: linkCard.getAttribute('data-stage-card') ?? '', href: a.getAttribute('href') ?? '' }
    const qa = a.tagName === 'SUMMARY' ? a.closest('details[data-line-key]') : null
    if (qa) return { key, line: qa.getAttribute('data-line-key') ?? '' }
    const item = a.tagName === 'A' ? a.closest('[data-line-card]') : null
    if (item) return { key, lineCard: item.getAttribute('data-line-card') ?? '', href: a.getAttribute('href') ?? '' }
    const cam = a.closest('[data-cam]')
    if (cam) return { key, cam: cam.getAttribute('data-cam') ?? '' }
    if (a.matches(CANVAS)) return { key, canvas: true }
    return null
  }

  /**
   * 다시 그린 뒤 부른다. 주문별 카메라 자리와 펼친 카드, 본문 스크롤, 초점을 되돌린다.
   * 따라가기 중이던 캔버스는 지금 도는 카드로 옮겨 간다. refresh가 false면(처음 펼칠 때) 옮겨 가는 모습 없이 바로 놓는다.
   * 초점을 되돌렸으면 true를 돌려준다
   */
  put(kept: StageKept | null, refresh = true): boolean {
    let el: HTMLElement | null = null
    // 단계 자료가 그대로인 주문은 새로 그린 상자 대신 전 상자를 다시 끼운다. 터미널 출력만 바뀌어도 1초마다 캔버스 DOM을 새로 만들던 것을 막는다
    if (kept) {
      for (const box of Array.from(this.root.querySelectorAll(STAGE_SCOPE))) {
        const old = kept.nodes.get(box.getAttribute('data-stage-order') ?? '')
        if (old && !old.el.isConnected && old.hash === box.getAttribute('data-stage-hash')) box.replaceWith(old.el)
      }
    }
    const narrow = !!this.root.ownerDocument.defaultView?.matchMedia?.(STAGE_NARROW_QUERY).matches
    const boxes = Array.from(this.root.querySelectorAll(STAGE_SCOPE))
    // 맞출 자리를 먼저 다 읽고 나서 쓴다. 상자마다 읽기와 쓰기를 번갈아 하면 상자 수만큼 레이아웃을 다시 계산한다.
    // 사이드바 폭에서는 CSS가 캔버스를 숨겨 폭이 0이다. 그 폭으로 맞춘 자리는 넓어졌을 때 틀리니 넓어질 때(mount의 change)까지 미룬다
    const fits = new Map<string, Cam>()
    if (!narrow) {
      for (const box of boxes) {
        const p = this.partsOf(box.querySelector(CANVAS))
        const st = p ? this.cams.get(p.key) : undefined
        if (p && (!st || st.follow)) fits.set(p.key, target(p))
      }
    }
    for (const box of boxes) {
      const key = box.getAttribute('data-stage-order')
      if (!key) continue
      const opened = this.opened.get(key)
      const focus = kept?.focus?.key === key ? kept.focus : null
      for (const card of Array.from(box.querySelectorAll('[data-stage-card]'))) {
        const id = card.getAttribute('data-stage-card') ?? ''
        if (opened?.has(id)) setOpen(card, true)
        const b = card.querySelector<HTMLElement>('.blick-stage-body')
        const top = kept?.bodies.get(`${key}\n${id}`)
        if (b && top) b.scrollTop = top
        if (focus && 'card' in focus && focus.card === id) el = card.querySelector<HTMLElement>('[data-toggle]')
        if (focus && 'link' in focus && focus.link === id) {
          el = Array.from(card.querySelectorAll<HTMLElement>('.blick-stage-body a[href]')).find((a) => a.getAttribute('href') === focus.href) ?? null
          // 링크가 없어졌거나 카드가 닫혀 있으면 상세 밖으로 튀지 않게 같은 카드의 머리로 보낸다
          if (!el || b?.hidden) el = card.querySelector<HTMLElement>('[data-toggle]')
        }
      }
      for (const d of Array.from(box.querySelectorAll<HTMLDetailsElement>('details[data-line-key]'))) {
        if (kept?.lines.has(`${key}\n${d.getAttribute('data-line-key')}`)) d.open = true
        if (focus && 'line' in focus && focus.line === d.getAttribute('data-line-key')) el = d.querySelector<HTMLElement>('summary')
      }
      if (focus && 'lineCard' in focus) {
        const item = Array.from(box.querySelectorAll('[data-line-card]')).find((n) => n.getAttribute('data-line-card') === focus.lineCard)
        el = (item && Array.from(item.querySelectorAll<HTMLElement>('a[href]')).find((a) => a.getAttribute('href') === focus.href)) ?? null
      }
      this.showActive(box, key)
      const p = this.partsOf(box.querySelector(CANVAS))
      if (p) {
        const st = this.cams.get(key)
        // 다시 그리면 DOM이 새로 생겨 마크업의 첫 자리에서 출발한다. 기억한 자리를 먼저 놓는다
        if (st) apply(p, st, false)
        const next = fits.get(key)
        if (next) {
          this.save(p, next)
          // 자리가 그대로면 옮겨 가는 모습을 켜지 않는다. 켜면 출발 자리를 그리려고 레이아웃을 한 번 더 계산한다
          if (!st || transformOf(st) !== transformOf(next)) apply(p, next, !!st && refresh)
        }
        if (this.drag?.key === key) p.canvas.classList.add('is-dragging')
        if (focus && 'canvas' in focus) el = p.canvas
        if (focus && 'cam' in focus) el = p.canvas.querySelector<HTMLElement>(`[data-cam="${focus.cam}"]`)
      }
    }
    if (!el) return false
    this.restoring = true
    try {
      el.focus({ preventScroll: true })
    } finally {
      this.restoring = false
    }
    return true
  }

  /** 숨어 있던 캔버스가 다시 보일 때 따라가기 중인 캔버스를 지금 폭에 맞춘다 */
  private refit(): void {
    for (const box of Array.from(this.root.querySelectorAll(STAGE_SCOPE))) {
      const p = this.partsOf(box.querySelector(CANVAS))
      const st = p ? this.cams.get(p.key) : undefined
      if (!p || (st && !st.follow)) continue
      const next = target(p)
      this.save(p, next)
      apply(p, next, false)
    }
  }

  /** 사이드바 폭이면 지금 도는 카드가 바뀌었을 때만 그 줄로 스크롤한다. 넓은 화면은 카메라가 맡는다 */
  private showActive(box: Element, key: string): void {
    const item = box.querySelector<HTMLElement>('.stage-line [data-line-active]')
    const id = item?.getAttribute('data-line-card') ?? ''
    if (!item || this.shown.get(key) === id) return
    const view = this.root.ownerDocument.defaultView
    if (!view?.matchMedia?.(STAGE_NARROW_QUERY).matches) return
    this.shown.set(key, id)
    item.scrollIntoView({ block: 'nearest' })
  }

  /** 접힌 상세의 주문은 기억을 걷는다. 안 걷으면 다시 펼쳤을 때 오래전 카메라 자리로 돌아간다 */
  forget(keep: ReadonlySet<string>): void {
    for (const k of Array.from(this.shown.keys())) if (!keep.has(k)) this.shown.delete(k)
    for (const k of Array.from(this.cams.keys())) if (!keep.has(k)) this.cams.delete(k)
    for (const k of Array.from(this.opened.keys())) if (!keep.has(k)) this.opened.delete(k)
  }

  /** root와 그 문서에 이벤트를 건다. 두 번 불러도 한 번만 건다 */
  mount(): void {
    if (this.mounted) return
    this.mounted = true
    const doc = this.root.ownerDocument
    // 사이드바 폭에서 넓어지면 숨어 있던 캔버스가 보인다. 마크업이 그대로면 다시 그리지 않으니 여기서 맞춘다
    doc.defaultView?.matchMedia?.(STAGE_NARROW_QUERY).addEventListener?.('change', (e) => {
      if (!e.matches) this.refit()
    })
    this.root.addEventListener('click', (e) => {
      const t = asEl(e.target)
      const head = t?.closest(`${STAGE_SCOPE} [data-stage-card] [data-toggle]`)
      if (head) {
        const card = head.closest('[data-stage-card]')!
        const key = head.closest(STAGE_SCOPE)!.getAttribute('data-stage-order') ?? ''
        const open = head.getAttribute('aria-expanded') !== 'true'
        setOpen(card, open)
        const set = this.opened.get(key) ?? new Set<string>()
        const id = card.getAttribute('data-stage-card') ?? ''
        if (open) set.add(id)
        else set.delete(id)
        this.opened.set(key, set)
        return
      }
      const b = t?.closest(`${STAGE_SCOPE} [data-cam]`)
      const p = b ? this.partsOf(b) : null
      if (!b || !p) return
      const k = b.getAttribute('data-cam')
      if (k === 'fit') this.follow(p)
      else if (k === 'in') this.zoomBy(p, STAGE_ZOOM_STEP)
      else if (k === 'out') this.zoomBy(p, 1 / STAGE_ZOOM_STEP)
    })
    this.root.addEventListener('keydown', (e) => {
      const c = asEl(e.target)
      if (!c?.matches(`${STAGE_SCOPE} ${CANVAS}`) || e.altKey || e.ctrlKey || e.metaKey) return
      const p = this.partsOf(c)
      if (!p) return
      const d = ({ ArrowLeft: [STAGE_PAN_PX, 0], ArrowRight: [-STAGE_PAN_PX, 0], ArrowUp: [0, STAGE_PAN_PX], ArrowDown: [0, -STAGE_PAN_PX] } as Record<string, [number, number]>)[e.key]
      if (d) this.panBy(p, d[0], d[1])
      else if (e.key === '+' || e.key === '=') this.zoomBy(p, STAGE_ZOOM_STEP)
      else if (e.key === '-' || e.key === '_') this.zoomBy(p, 1 / STAGE_ZOOM_STEP)
      else return
      e.preventDefault()
    })
    // 화면 밖 카드에 Tab으로 닿으면 브라우저가 캔버스를 직접 스크롤해 카메라와 어긋난다. 뷰 밖일 때만 카메라로 가운데로 옮긴다
    this.root.addEventListener('focusin', (e) => {
      if (this.restoring) return
      const card = asEl(e.target)?.closest<HTMLElement>(`${STAGE_SCOPE} .blick-card`)
      const p = card ? this.partsOf(card.closest(STAGE_SCOPE)?.querySelector(CANVAS) ?? null) : null
      if (!card || !p || !p.canvas.contains(card)) return
      p.canvas.scrollLeft = 0
      p.canvas.scrollTop = 0
      const st = this.cams.get(p.key) ?? target(p)
      const v = size(p.canvas)
      const l = st.x + parseFloat(card.style.left) * st.z
      const top = st.y + parseFloat(card.style.top) * st.z
      const r = l + CARD_W * st.z
      const b = top + CARD_H * st.z
      if (l >= 0 && top >= 0 && r <= v.w && b <= v.h) return
      this.panBy(p, v.w / 2 - (l + r) / 2, v.h / 2 - (top + b) / 2)
    })
    // 초점을 옮긴 뒤 브라우저가 스크롤을 한 번 더 밀 수 있어서 캔버스 스크롤은 늘 0으로 되돌린다
    this.root.addEventListener(
      'scroll',
      (e) => {
        const t = asEl(e.target) as HTMLElement | null
        if (t?.classList.contains('blick-canvas')) {
          t.scrollLeft = 0
          t.scrollTop = 0
        }
      },
      true
    )
    this.root.addEventListener('pointerdown', (e) => {
      const t = asEl(e.target)
      if (!t || e.button > 0 || t.closest('button,a,.blick-cam,.blick-tasks')) return
      const p = this.partsOf(t.closest(`${STAGE_SCOPE} ${CANVAS}`))
      if (!p) return
      this.drag = { x: e.clientX, y: e.clientY, key: p.key }
      p.canvas.classList.add('is-dragging')
    })
    doc.addEventListener('pointermove', (e) => {
      if (!this.drag) return
      const dx = e.clientX - this.drag.x
      const dy = e.clientY - this.drag.y
      this.drag = { ...this.drag, x: e.clientX, y: e.clientY }
      // 끄는 사이 다시 그렸으면 캔버스가 새로 생겼다. 주문 id로 새 캔버스를 찾는다
      const p = this.partsByKey(this.drag.key)
      if (p) this.panBy(p, dx, dy)
    })
    const end = () => {
      if (!this.drag) return
      this.partsByKey(this.drag.key)?.canvas.classList.remove('is-dragging')
      this.drag = null
    }
    doc.addEventListener('pointerup', end)
    doc.addEventListener('pointercancel', end)
    // 휠 줌은 Ctrl이나 ⌘을 누를 때만 받아 터미널 스크롤을 가로채지 않는다
    this.root.addEventListener(
      'wheel',
      (e) => {
        if (!e.ctrlKey && !e.metaKey) return
        const p = this.partsOf(asEl(e.target)?.closest(`${STAGE_SCOPE} ${CANVAS}`) ?? null)
        if (!p) return
        e.preventDefault()
        const r = p.canvas.getBoundingClientRect()
        this.zoomBy(p, e.deltaY < 0 ? STAGE_ZOOM_STEP : 1 / STAGE_ZOOM_STEP, e.clientX - r.left, e.clientY - r.top)
      },
      { passive: false }
    )
  }
}
