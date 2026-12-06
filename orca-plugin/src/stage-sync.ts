// 터미널 상세의 단계 캔버스를 결과 뷰어(`gestalt conductor browse`)에서 받아 오는 자리.
// 워커가 이미 띄워 둔 뷰어에 127.0.0.1로만 GET을 보낸다. 바깥 네트워크와 gh는 안 부르고 뷰어도 로컬 파일만 읽는다.
// 프레임은 레포 코드를 못 불러 같은 자료를 다시 모을 수 없고 CLI를 1초마다 띄우면 프로세스 비용이 커서 이 길을 골랐다.
// 갱신은 browse 화면과 같다. 스탬프가 같으면 뷰어가 204를 주고 바뀌었으면 상세 해시 표를 받아 해시가 바뀐 주문만 다시 받는다
import { request } from 'node:http'
import type { StageResult, StageSyncOrder } from './protocol'
import type { StageCanvas } from './stage-canvas'

/** 뷰어 한 번 묻기에 기다리는 시간. 넘기면 그 틱은 못 받은 것으로 친다 */
export const STAGE_FETCH_MS = 3000
/** 뷰어 스탬프를 다시 묻는 최소 간격. 여러 프레임이 같은 틱에 물어도 한 번만 묻는다 */
export const STAGE_MIN_GAP_MS = 1000
/** 뷰어 주소를 못 얻었을 때 다시 띄워 보기까지 기다리는 시간. 프레임이 1초마다 물어도 뷰어를 1초마다 띄우지 않는다 */
export const STAGE_RETRY_MS = 10_000
/** 한 번에 받는 주문 수 상한. 펼친 카드만 묻는데 이보다 많으면 프레임이 잘못 보낸 것이다 */
export const STAGE_MAX_ORDERS = 24

export type HttpReply = { status: number; body: string }
export type HttpGet = (base: string, path: string) => Promise<HttpReply>

export type StageSyncDeps = {
  /** 떠 있는 뷰어 주소(http://127.0.0.1:<port>). 없으면 띄운다 */
  base: () => Promise<string>
  get?: HttpGet
  now?: () => number
}

/** 바깥 텍스트를 받는 자리라 크기를 막는다. 상세 하나가 이보다 크면 뷰어가 이상한 것이다 */
const MAX_BODY = 4 * 1024 * 1024

/** 127.0.0.1 뷰어에 GET 한 번. 주소가 127.0.0.1이 아니면 묻지 않는다 */
export const httpGet: HttpGet = (base, path) =>
  new Promise((resolve, reject) => {
    const m = /^http:\/\/127\.0\.0\.1:(\d{1,5})$/.exec(base)
    if (!m) return reject(new Error(`뷰어 주소 꼴이 아니에요: ${base}`))
    let settled = false
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      req.destroy()
      reject(error)
    }
    const req = request({ host: '127.0.0.1', port: Number(m[1]), path, method: 'GET' }, (res) => {
      res.setEncoding('utf8')
      let body = ''
      res.on('data', (c) => {
        body += c
        if (body.length > MAX_BODY) fail(new Error('뷰어 응답이 너무 커요'))
      })
      res.on('end', () => {
        if (settled) return
        settled = true
        resolve({ status: res.statusCode ?? 0, body })
      })
    })
    req.setTimeout(STAGE_FETCH_MS, () => fail(new Error('뷰어가 제때 답하지 않았어요')))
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
const failed = (error: string): StageResult => ({ hash: `!${error}`, error })

function isCanvas(v: unknown): v is StageCanvas {
  if (typeof v !== 'object' || v === null) return false
  const c = v as Record<string, unknown>
  return Array.isArray(c['cards']) && Array.isArray(c['edges']) && typeof c['width'] === 'number' && typeof c['height'] === 'number'
}

export class StageSync {
  private stamp: string | null = null
  private hashes: Record<string, string> = {}
  private viewError: string | null = null
  private checkedAt = Number.NEGATIVE_INFINITY
  private checking: Promise<void> | null = null
  private baseUrl: string | null = null
  private baseFailedAt = Number.NEGATIVE_INFINITY
  /** 누가 단계를 한 번이라도 물었는지. 묻기 전에는 해시 표만 보려고 뷰어를 띄우지 않는다 */
  private asked = false
  private readonly cache = new Map<string, { hash: string; canvas: StageCanvas }>()
  private readonly fetching = new Map<string, Promise<StageResult>>()

  constructor(private readonly deps: StageSyncDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private get get(): HttpGet {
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
    if (typeof base !== 'string') {
      this.viewError = base.error
      return
    }
    try {
      const since = this.stamp ? `?since=${encodeURIComponent(this.stamp)}` : ''
      const r = await this.get(base, `/api/view${since}`)
      if (r.status === 204) {
        this.viewError = null
        return
      }
      if (r.status !== 200) throw new Error(`뷰어가 ${r.status}로 답했어요`)
      const body = JSON.parse(r.body) as { stamp?: unknown; hashes?: unknown }
      if (typeof body.stamp !== 'string' || typeof body.hashes !== 'object' || body.hashes === null) throw new Error('뷰어 응답 꼴이 달라요')
      const hashes: Record<string, string> = {}
      for (const [id, h] of Object.entries(body.hashes as Record<string, unknown>)) if (typeof h === 'string') hashes[id] = h
      this.stamp = body.stamp
      this.hashes = hashes
      this.viewError = null
      for (const id of this.cache.keys()) if (!Object.hasOwn(hashes, id)) this.cache.delete(id)
    } catch (e) {
      // 뷰어가 내려갔으면 다음에 주소부터 다시 받는다. 스탬프도 버려야 새 뷰어가 204를 잘못 주지 않는다
      this.baseUrl = null
      this.stamp = null
      this.viewError = `결과 뷰어에 못 닿았어요. ${errorText(e)}`
    }
  }

  private async base(): Promise<string | { error: string }> {
    if (this.baseUrl) return this.baseUrl
    const dt = this.now() - this.baseFailedAt
    if (dt >= 0 && dt < STAGE_RETRY_MS && this.viewError) return { error: this.viewError }
    try {
      this.baseUrl = await this.deps.base()
      return this.baseUrl
    } catch (e) {
      this.baseFailedAt = this.now()
      return { error: errorText(e) }
    }
  }

  private async stage(id: string): Promise<StageResult> {
    if (this.viewError) return failed(this.viewError)
    if (!Object.hasOwn(this.hashes, id)) return failed(NOT_KNOWN)
    const hash = this.hashes[id]!
    const hit = this.cache.get(id)
    if (hit?.hash === hash) return { hash, canvas: hit.canvas }
    const key = `${id}\n${hash}`
    let p = this.fetching.get(key)
    if (!p) {
      p = this.fetchStage(id).finally(() => this.fetching.delete(key))
      this.fetching.set(key, p)
    }
    return p
  }

  private async fetchStage(id: string): Promise<StageResult> {
    const base = this.baseUrl
    if (!base) return failed('결과 뷰어 주소를 몰라요.')
    try {
      const r = await this.get(base, `/api/stage/${encodeURIComponent(id)}`)
      if (r.status === 404) return failed(NOT_KNOWN)
      if (r.status !== 200) throw new Error(`뷰어가 ${r.status}로 답했어요`)
      const body = JSON.parse(r.body) as { hash?: unknown; canvas?: unknown }
      if (typeof body.hash !== 'string' || !isCanvas(body.canvas)) throw new Error('단계 캔버스 응답 꼴이 달라요')
      this.cache.set(id, { hash: body.hash, canvas: body.canvas })
      return { hash: body.hash, canvas: body.canvas }
    } catch (e) {
      return failed(`단계를 못 받았어요. ${errorText(e)}`)
    }
  }
}

/** 해시 글자 길이 상한. 프레임이 보낸 값을 되돌려 비교만 하지만 큰 값을 받아 둘 이유는 없다 */
const MAX_HASH = 512

/** 프레임이 보낸 stage.sync 입력. 꼴이 하나라도 어긋나면 null이고 같은 주문이 두 번 오면 앞의 것만 쓴다 */
export function parseStageOrders(input: unknown, isId: (id: string) => boolean): StageSyncOrder[] | null {
  if (typeof input !== 'object' || input === null) return null
  const list = (input as { orders?: unknown }).orders
  if (!Array.isArray(list) || list.length > STAGE_MAX_ORDERS) return null
  const hash = (v: unknown) => v === null || (typeof v === 'string' && v.length <= MAX_HASH)
  const out: StageSyncOrder[] = []
  const seen = new Set<string>()
  for (const raw of list) {
    if (typeof raw !== 'object' || raw === null) return null
    const { id, stage, live } = raw as Record<string, unknown>
    if (typeof id !== 'string' || !isId(id) || !hash(stage) || !(live === false || hash(live))) return null
    if (seen.has(id)) continue
    seen.add(id)
    out.push({ id, stage: stage as string | null, live: live as string | null | false })
  }
  return out
}
