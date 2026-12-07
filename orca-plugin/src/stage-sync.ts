// 터미널 상세의 단계 캔버스를 뷰어(`gestalt conductor browse`가 띄우는 합친 서버)의 주문 경로에서 받아 오는 자리.
// 워커가 이미 띄워 둔 뷰어에 127.0.0.1로만 GET을 보낸다. 바깥 네트워크와 gh는 안 부르고 뷰어도 로컬 파일만 읽는다.
// 프레임은 레포 코드를 못 불러 같은 자료를 다시 모을 수 없고 CLI를 1초마다 띄우면 프로세스 비용이 커서 이 길을 골랐다.
// 갱신은 browse 화면과 같다. 스탬프가 같으면 뷰어가 204를 주고 바뀌었으면 상세 해시 표를 받아 해시가 바뀐 주문만 다시 받는다
import { request } from 'node:http'
import { STAGE_MAX_ORDERS, stageErrorHash, type StageResult, type StageSyncOrder } from './protocol'
import { ROLE_BY_STATE, type CiState, type ShipVerdict, type StageCanvas, type StageKind } from './stage-canvas'

/** 뷰어 한 번 묻기에 기다리는 시간. 연결부터 응답을 다 받을 때까지의 시한이고 넘기면 그번에는 못 받은 것으로 친다 */
export const STAGE_FETCH_MS = 3000
/** 뷰어 스탬프를 다시 묻는 최소 간격. 1초 안에 여러 프레임이 물어도 한 번만 묻는다 */
export const STAGE_MIN_GAP_MS = 1000
/** 뷰어 주소를 못 얻었을 때 다시 띄워 보기까지 기다리는 시간. 프레임이 1초마다 물어도 뷰어를 1초마다 띄우지 않는다 */
export const STAGE_RETRY_MS = 10_000
/** 못 받은 단계를 다시 묻기까지 기다리는 시간. 404나 오류가 난 주문을 1초마다 다시 묻지 않는다 */
export const STAGE_MISS_MS = STAGE_MIN_GAP_MS * 5
/** 받아 둔 단계 수 상한. 터미널 프레임과 폰 페이지가 함께 물어도 남게 한 번에 받는 주문 수의 두 배로 두고 넘치면 가장 오래 안 쓴 것부터 버린다 */
export const STAGE_CACHE_MAX = STAGE_MAX_ORDERS * 2

export type HttpReply = { status: number; body: string }
export type HttpGet = (base: string, path: string, ms?: number) => Promise<HttpReply>

export type StageSyncDeps = {
  /** 떠 있는 뷰어 주소(http://127.0.0.1:<port>). 없으면 띄운다 */
  base: () => Promise<string>
  get?: HttpGet
  now?: () => number
}

/** 합친 서버의 주문 경로. 세션 탭 경로와 갈라져 있다 */
export const ORDER_PATHS = { view: '/api/order-view', stage: '/api/order-stage/' } as const
/** 합친 서버 전 CLI의 경로. 지금 서버도 같은 응답으로 답하지만 새 경로에 404가 날 때만 쓴다 */
export const LEGACY_ORDER_PATHS = { view: '/api/view', stage: '/api/stage/' } as const

/** 바깥 텍스트를 받는 자리라 크기를 막는다. 상세 하나가 이보다 크면 뷰어가 이상한 것이다. 글자 수가 아니라 바이트로 센다 */
export const STAGE_MAX_BODY = 4 * 1024 * 1024

/** 127.0.0.1 뷰어에 GET 한 번. 주소가 127.0.0.1이 아니면 묻지 않는다 */
export const httpGet: HttpGet = (base, path, ms = STAGE_FETCH_MS) =>
  new Promise((resolve, reject) => {
    const m = /^http:\/\/127\.0\.0\.1:(\d{1,5})$/.exec(base)
    if (!m) return reject(new Error(`뷰어 주소 꼴이 아니에요: ${base}`))
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      req.destroy()
      reject(error)
    }
    const encoder = new TextEncoder()
    const req = request({ host: '127.0.0.1', port: Number(m[1]), path, method: 'GET' }, (res) => {
      res.setEncoding('utf8')
      let body = ''
      let bytes = 0
      res.on('data', (c) => {
        if (settled) return
        bytes += encoder.encode(c).length
        if (bytes > STAGE_MAX_BODY) return fail(new Error('뷰어 응답이 너무 커요'))
        body += c
      })
      res.on('end', () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ status: res.statusCode ?? 0, body })
      })
    })
    // 소켓이 쉬는 시간이 아니라 전체 시간을 잰다. 조금씩 흘려 보내는 응답도 시한 안에 끝나야 한다
    timer = setTimeout(() => fail(new Error('뷰어가 제때 답하지 않았어요')), ms)
    req.on('error', fail)
    req.end()
  })

/** 해시 비교용 짧은 지문. 보안용이 아니라 프레임과 워커가 같은 값을 들고 있는지만 가른다 */
export function fingerprint(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return `${text.length.toString(36)}-${(h >>> 0).toString(36)}`
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

const NOT_KNOWN = '결과 뷰어가 이 주문을 아직 몰라요.'

/** 오류도 해시를 가진다. 같은 오류가 이어지면 프레임에 다시 보내지 않는다 */
const failed = (error: string): StageResult => ({ hash: stageErrorHash(error), error })

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
const isKey = (table: object, v: unknown) => typeof v === 'string' && Object.hasOwn(table, v)
const isState = (v: unknown) => isKey(ROLE_BY_STATE, v)
const optional = (v: unknown, ok: (o: Record<string, unknown>) => boolean) => v === undefined || (isObj(v) && ok(v))
// 렌더러(stage-canvas.ts)가 표에서 꺼내는 값의 목록. 표 자체는 복사본이라 export를 더하지 않고 그 타입으로 Record를 적는다.
// 복사본의 타입에 값이 늘거나 줄면 tsc가 여기서 멈춘다
const STAGE_KINDS: Record<StageKind, true> = { interview: true, spec: true, execute: true, ship: true, skill: true, order: true }
const CI_STATES: Record<CiState, true> = { passed: true, failed: true, pending: true, none: true }
const VERDICTS: Record<ShipVerdict, true> = { approve: true, request_changes: true, comment: true }

/**
 * CI와 리뷰 판정은 null이면 '모름'과 '판정 전'이고 값이 있으면 표에서 꺼낸다.
 * 빈 글자나 칸 없음은 받지 않는다. 캔버스는 그 값을 null처럼 그리지만 세로 타임라인과 폰 띠는 null만 비교한다. 그래서 판정이 빈 라운드를 캔버스는 '판정 전'으로 그리는데 두 화면은 리뷰 n/m을 셀 때 판정 난 쪽에 넣는다. CI가 비면 두 화면의 'CI 모름'에는 data-unknown이 빠진다
 */
const isShip = (s: Record<string, unknown>) =>
  (s['ci'] === null || isKey(CI_STATES, s['ci'])) &&
  (s['rounds'] === null || (Array.isArray(s['rounds']) && s['rounds'].every((r) => isObj(r) && (r['verdict'] === null || isKey(VERDICTS, r['verdict'])))))

/** 렌더러가 표에서 값을 찾거나 배열로 다루는 칸만 본다. 글자 칸은 렌더러가 이스케이프한다 */
function isCard(v: unknown): boolean {
  if (!isObj(v)) return false
  return (
    typeof v['id'] === 'string' &&
    typeof v['name'] === 'string' &&
    isState(v['state']) &&
    isKey(STAGE_KINDS, v['kind']) &&
    isNum(v['x']) &&
    isNum(v['y']) &&
    typeof v['active'] === 'boolean' &&
    optional(v['qa'], (q) => q['items'] === null || Array.isArray(q['items'])) &&
    optional(v['execute'], () => true) &&
    optional(v['ship'], isShip) &&
    optional(
      v['order'],
      (o) =>
        typeof o['id'] === 'string' &&
        typeof o['href'] === 'string' &&
        Array.isArray(o['steps']) &&
        o['steps'].every((s) => isObj(s) && typeof s['name'] === 'string' && isState(s['state']))
    )
  )
}

function isCanvas(v: unknown): v is StageCanvas {
  if (!isObj(v) || !isNum(v['width']) || !isNum(v['height'])) return false
  const { cards, edges } = v
  return (
    Array.isArray(cards) &&
    cards.every(isCard) &&
    Array.isArray(edges) &&
    edges.every((e) => isObj(e) && typeof e['from'] === 'string' && typeof e['to'] === 'string')
  )
}

/** 뷰어 해시 표 응답. 꼴이 어긋나면 그 이유를 글로 돌려준다 */
function readTable(text: string): { stamp: string; hashes: Record<string, string> } | string {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return 'JSON이 아니에요'
  }
  if (!isObj(body) || typeof body['stamp'] !== 'string' || !isObj(body['hashes'])) return '스탬프나 해시 표가 없어요'
  const hashes: Record<string, string> = {}
  for (const [id, h] of Object.entries(body['hashes'])) if (typeof h === 'string') hashes[id] = h
  return { stamp: body['stamp'], hashes }
}

/** 받아 둔 단계. want는 받을 때의 표 해시이고 at은 받은 시각이다 */
type Cached = { want: string; result: StageResult; at: number }

export class StageSync {
  private stamp: string | null = null
  private hashes: Record<string, string> = {}
  private viewError: string | null = null
  private checkedAt = Number.NEGATIVE_INFINITY
  private checking: Promise<void> | null = null
  private baseUrl: string | null = null
  /** 지금 뷰어가 새 주문 경로를 모르는 옛 CLI인지. 뷰어를 다시 받으면 새 경로부터 다시 묻는다 */
  private paths: typeof ORDER_PATHS | typeof LEGACY_ORDER_PATHS = ORDER_PATHS
  /** 뷰어를 다시 띄우지 않고 기다리는 중이면 그 시작 시각과 그때 오류 */
  private held: { from: number; error: string } | null = null
  /** 누가 단계를 한 번이라도 물었는지. 묻기 전에는 해시 표만 보려고 뷰어를 띄우지 않는다 */
  private asked = false
  /** Map은 넣은 순서를 지키므로 쓸 때마다 다시 넣어 맨 앞을 가장 오래 안 쓴 것으로 둔다 */
  private readonly cache = new Map<string, Cached>()
  private readonly fetching = new Map<string, Promise<StageResult>>()

  constructor(private readonly deps: StageSyncDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private get http(): HttpGet {
    return this.deps.get ?? httpGet
  }

  /**
   * 열린 주문들의 단계 캔버스. known에 프레임이 들고 있는 해시를 넣으면 같은 것은 빼고 바뀐 것만 돌려준다.
   * 뷰어를 못 쓰면 주문마다 같은 오류를 돌려준다
   */
  async stages(known: Record<string, string | null>): Promise<Record<string, StageResult>> {
    const ids = Object.keys(known)
    if (ids.length === 0) return {}
    this.asked = true
    await this.check()
    const out: Record<string, StageResult> = {}
    await Promise.all(
      ids.map(async (id) => {
        const got = await this.stage(id)
        if (got.hash !== known[id]) out[id] = got
      })
    )
    return out
  }

  /**
   * 주문별 지금 해시. 단계를 받지 않고 해시 표만 본다. 폰 페이지가 목록을 갱신할 때 펼친 띠를 다시 받을지 가르는 데 쓴다.
   * 아무도 단계를 묻기 전이면 뷰어를 띄우지 않고 빈 표를 준다
   */
  async currentHashes(ids: readonly string[]): Promise<Record<string, string>> {
    if (!this.asked || ids.length === 0) return {}
    await this.check()
    const out: Record<string, string> = {}
    for (const id of ids) {
      if (this.viewError) out[id] = failed(this.viewError).hash
      else if (!Object.hasOwn(this.hashes, id)) out[id] = failed(NOT_KNOWN).hash
      else out[id] = this.hashes[id]!
    }
    return out
  }

  /** 뷰어 스탬프를 묻는다. 간격 안이면 앞 결과를 쓰고 겹친 호출은 한 번으로 합친다 */
  private check(): Promise<void> {
    if (this.checking) return this.checking
    const at = this.now()
    const dt = at - this.checkedAt
    // 시계가 뒤로 가 차이가 음수면 간격을 믿지 않고 다시 묻는다
    if (dt >= 0 && dt < STAGE_MIN_GAP_MS) return Promise.resolve()
    this.checking = this.checkNow().finally(() => {
      this.checkedAt = this.now()
      this.checking = null
    })
    return this.checking
  }

  private async checkNow(): Promise<void> {
    const base = await this.base()
    if ('error' in base) {
      this.viewError = base.error
      return
    }
    let r: HttpReply
    try {
      const since = this.stamp ? `?since=${encodeURIComponent(this.stamp)}` : ''
      r = await this.http(base.url, `${this.paths.view}${since}`)
      if (r.status === 404 && this.paths === ORDER_PATHS) {
        this.paths = LEGACY_ORDER_PATHS
        r = await this.http(base.url, `${this.paths.view}${since}`)
      }
    } catch (e) {
      return this.lose(base.fresh, `결과 뷰어에 못 닿았어요. ${errorText(e)}`)
    }
    if (r.status === 204) {
      this.viewError = null
      return
    }
    const table = r.status === 200 ? readTable(r.body) : `뷰어가 ${r.status}로 답했어요`
    if (typeof table === 'string') return this.lose(base.fresh, `결과 뷰어 응답을 못 읽었어요. ${table}`)
    this.stamp = table.stamp
    this.hashes = table.hashes
    this.viewError = null
    for (const id of this.cache.keys()) if (!Object.hasOwn(table.hashes, id)) this.cache.delete(id)
  }

  /**
   * 뷰어를 못 쓰게 됐다. 주소와 스탬프를 버려 다음에 새로 받는다. 스탬프를 남기면 새로 뜬 뷰어가 204를 잘못 줄 수 있다.
   * 응답은 왔는데 꼴이 틀린 경우도 주소를 버린다. 뷰어가 끝난 뒤 그 포트를 다른 프로세스가 잡았을 수 있고 주소를 다시 받는 길이 여기 하나뿐이다.
   * 방금 받은 주소로도 실패했으면 다시 띄워도 같을 테니 STAGE_RETRY_MS 동안 기다린다
   */
  private lose(fresh: boolean, error: string): void {
    this.baseUrl = null
    this.paths = ORDER_PATHS
    this.stamp = null
    this.viewError = error
    if (fresh) this.held = { from: this.now(), error }
  }

  private async base(): Promise<{ url: string; fresh: boolean } | { error: string }> {
    if (this.baseUrl) return { url: this.baseUrl, fresh: false }
    if (this.held) {
      const dt = this.now() - this.held.from
      // 시계가 뒤로 가 차이가 음수면 기다리지 않고 다시 띄운다
      if (dt >= 0 && dt < STAGE_RETRY_MS) return { error: this.held.error }
      this.held = null
    }
    try {
      this.baseUrl = await this.deps.base()
      return { url: this.baseUrl, fresh: true }
    } catch (e) {
      const error = errorText(e)
      this.held = { from: this.now(), error }
      return { error }
    }
  }

  private async stage(id: string): Promise<StageResult> {
    if (this.viewError) return failed(this.viewError)
    if (!Object.hasOwn(this.hashes, id)) return failed(NOT_KNOWN)
    const hash = this.hashes[id]!
    const hit = this.cache.get(id)
    if (hit && this.usable(hit, hash)) {
      this.cache.delete(id)
      this.cache.set(id, hit)
      return hit.result
    }
    const key = `${id}\n${hash}`
    let p = this.fetching.get(key)
    if (!p) {
      p = this.fetchStage(id, hash).finally(() => this.fetching.delete(key))
      this.fetching.set(key, p)
    }
    return p
  }

  /**
   * 받아 둔 캔버스의 해시가 표와 같으면 그대로 쓴다.
   * 오류이거나 받는 사이 상세가 또 바뀌어 해시가 어긋난 결과는 표가 그대로인 동안 STAGE_MISS_MS만 쓰고 다시 묻는다
   */
  private usable(hit: Cached, hash: string): boolean {
    if (!('error' in hit.result) && hit.result.hash === hash) return true
    const dt = this.now() - hit.at
    return hit.want === hash && dt >= 0 && dt < STAGE_MISS_MS
  }

  private async fetchStage(id: string, want: string): Promise<StageResult> {
    const base = this.baseUrl
    if (!base) return failed('결과 뷰어 주소를 몰라요.')
    let result: StageResult
    try {
      const r = await this.http(base, `${this.paths.stage}${encodeURIComponent(id)}`)
      if (r.status === 404) result = failed(NOT_KNOWN)
      else if (r.status !== 200) throw new Error(`뷰어가 ${r.status}로 답했어요`)
      else {
        const body = JSON.parse(r.body) as unknown
        if (!isObj(body) || typeof body['hash'] !== 'string' || !isCanvas(body['canvas'])) throw new Error('단계 캔버스 응답 꼴이 달라요')
        result = { hash: body['hash'], canvas: body['canvas'] }
      }
    } catch (e) {
      result = failed(`단계를 못 받았어요. ${errorText(e)}`)
    }
    this.cache.delete(id)
    this.cache.set(id, { want, result, at: this.now() })
    for (const old of this.cache.keys()) {
      if (this.cache.size <= STAGE_CACHE_MAX) break
      this.cache.delete(old)
    }
    return result
  }
}

/** 해시 글자 길이 상한. 프레임이 보낸 값을 되돌려 비교만 하지만 큰 값을 받아 둘 이유는 없다 */
const MAX_HASH = 512

export type StageOrdersReject = 'shape' | 'too-many' | 'id' | 'hash'

/** stage.sync를 거절한 이유. 프레임이 불러오는 중 표시 대신 이 문구를 화면에 그대로 띄운다 */
export const STAGE_ORDERS_ERROR: Record<StageOrdersReject, string> = {
  shape: '단계 요청 꼴이 아니에요.',
  'too-many': `주문은 한 번에 ${STAGE_MAX_ORDERS}개까지 받아요.`,
  id: '단계 요청에 주문 id 꼴이 아닌 값이 있어요.',
  hash: '단계 요청의 해시가 꼴이 아니거나 너무 길어요.'
}

/** 프레임이 보낸 stage.sync 입력. 꼴이 하나라도 어긋나면 그 이유를 돌려주고 같은 주문이 두 번 오면 앞의 것만 쓴다 */
export function parseStageOrders(
  input: unknown,
  isId: (id: string) => boolean
): { orders: StageSyncOrder[] } | { reject: StageOrdersReject } {
  if (typeof input !== 'object' || input === null) return { reject: 'shape' }
  const list = (input as { orders?: unknown }).orders
  if (!Array.isArray(list)) return { reject: 'shape' }
  if (list.length > STAGE_MAX_ORDERS) return { reject: 'too-many' }
  const hash = (v: unknown) => v === null || (typeof v === 'string' && v.length <= MAX_HASH)
  const out: StageSyncOrder[] = []
  const seen = new Set<string>()
  for (const raw of list) {
    if (typeof raw !== 'object' || raw === null) return { reject: 'shape' }
    const { id, stage, live } = raw as Record<string, unknown>
    if (typeof id !== 'string' || !isId(id)) return { reject: 'id' }
    if (!hash(stage) || !(live === false || hash(live))) return { reject: 'hash' }
    if (seen.has(id)) continue
    seen.add(id)
    out.push({ id, stage: stage as string | null, live: live as string | null | false })
  }
  return { orders: out }
}
