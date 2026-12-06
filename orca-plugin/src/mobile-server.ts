// 보기 전용 페이지를 이 맥의 루프백에만 연다. 바깥에서 보려면 사람이 tailscale serve로 이 포트를 테일넷에 잇는다.
// 읽기만 하므로 GET과 HEAD 말고는 받지 않고, 컨덕터 상태를 바꾸는 길은 두지 않는다.
// 갱신은 browse 화면과 같다. 스탬프가 같으면 204, 바뀌었으면 목록 조각과 띠 해시 표를 주고 띠는 ?stage=<id>로 따로 준다
import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { mobileFragment, mobilePage, screenOf, SCRIPT, stripOrderIds, terminalFragment, terminalPage } from './mobile'
import type { ConductorView, StageResult } from './protocol'
import { renderStageStrip } from './stage-line'
import { fingerprint } from './stage-sync'
import { isSafeId } from './status'

export const FRAGMENT_HEADER = 'x-conductor-fragment'

// 인라인 스크립트는 SCRIPT 해시 하나만 허용한다. 이스케이프가 빠져 다른 스크립트가 섞여도 실행을 막는 건 브라우저 CSP가 맡는다
const SCRIPT_HASH = createHash('sha256').update(SCRIPT).digest('base64')

const SECURITY_HEADERS = {
  'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${SCRIPT_HASH}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cache-Control': 'no-store'
}

/**
 * 루프백 주소나 테일넷 이름으로 들어온 요청만 받는다.
 * 브라우저에서 아무 사이트가 DNS를 이 맥으로 돌려 페이지를 읽어 가는 일(DNS rebinding)을 막으려는 것이다.
 */
export function allowedHost(host: string | undefined, port: number): boolean {
  if (!host) return false
  const h = host.toLowerCase()
  if (h === `127.0.0.1:${port}` || h === `localhost:${port}` || h === `[::1]:${port}`) return true
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net(:\d+)?$/.test(h)
}

/** 띠를 받아 오는 자리. 워커의 StageSync가 맡는다 */
export type MobileStages = {
  currentHashes(ids: readonly string[]): Promise<Record<string, string>>
  stages(known: Record<string, string | null>): Promise<Record<string, StageResult>>
}

// 인증 없는 페이지라 뷰어 오류 원문은 싣지 않는다. 뷰어를 띄우는 CLI 오류에 홈 경로가 섞일 수 있다
const STRIP_UNKNOWN = '<p class="strip-empty"><span data-unknown>단계 모름</span> 자세한 건 데스크톱 오르카에서 봐 주세요.</p>'

export class MobileServer {
  private server: Server | null = null
  private port = 0

  constructor(
    private readonly view: () => ConductorView | null,
    private readonly stageSource?: MobileStages
  ) {}

  get listening(): number | null {
    return this.server ? this.port : null
  }

  /** 실제로 연 포트를 돌려준다. 0을 주면 남는 포트를 고른다(테스트용) */
  async start(port: number): Promise<number> {
    await this.stop()
    const server = createServer((req, res) => {
      this.handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500, SECURITY_HEADERS)
        res.end()
      })
    })
    await new Promise<void>((resolve, reject) => {
      const fail = (e: Error) => reject(e)
      server.once('error', fail)
      server.listen(port, '127.0.0.1', () => {
        server.off('error', fail)
        resolve()
      })
    })
    const addr = server.address()
    this.port = typeof addr === 'object' && addr ? addr.port : port
    this.server = server
    return this.port
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    if (!server) return
    // 폰 브라우저가 keep-alive로 붙잡은 연결이 있으면 close가 안 끝난다
    server.closeAllConnections?.()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, body: string, type = 'text/plain; charset=utf-8', extra: Record<string, string> = {}) => {
      res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, ...extra })
      res.end(req.method === 'HEAD' ? undefined : body)
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { ...SECURITY_HEADERS, Allow: 'GET, HEAD' })
      res.end()
      return
    }
    const host = req.headers['host']
    if (!allowedHost(typeof host === 'string' ? host : undefined, this.port)) return send(403, 'forbidden')
    if ((req.url ?? '/').split('?')[0]!.endsWith('/favicon.ico')) return send(404, 'not found')

    const query = new URLSearchParams((req.url ?? '/').split('?')[1] ?? '')
    const v = this.view()
    const stageId = query.get('stage')
    if (stageId !== null) {
      const strip = await this.strip(stageId, v)
      if (!strip) return send(404, 'not found')
      // 띠는 innerHTML로 넣는 조각이라 주소를 직접 열어도 HTML로 그려지지 않게 text/plain으로 낸다
      return send(200, strip.html, 'text/plain; charset=utf-8', { 'x-stage-hash': strip.hash })
    }

    const terminal = screenOf(req.url) === 'terminal'
    const list = terminal ? terminalFragment(v) : mobileFragment(v)
    const hashes = await this.hashes(terminal ? [] : stripOrderIds(v))
    const stamp = fingerprint(`${list}\n${JSON.stringify(hashes)}`)
    if (req.headers[FRAGMENT_HEADER] === '1') {
      if (query.get('since') === stamp) {
        res.writeHead(204, SECURITY_HEADERS)
        res.end()
        return
      }
      return send(200, JSON.stringify({ stamp, list, hashes }), 'application/json; charset=utf-8')
    }
    send(200, terminal ? terminalPage(list, stamp) : mobilePage(list, stamp), 'text/html; charset=utf-8')
  }

  /** 띠 해시 표. 값은 지문으로 바꿔 헤더에 실을 수 있는 글자만 남긴다. 오류 해시에는 한글 문장이 들어 있다 */
  private async hashes(ids: readonly string[]): Promise<Record<string, string>> {
    if (!this.stageSource || ids.length === 0) return {}
    try {
      const raw = await this.stageSource.currentHashes(ids)
      const out: Record<string, string> = {}
      for (const id of ids) if (Object.hasOwn(raw, id)) out[id] = fingerprint(raw[id]!)
      return out
    } catch {
      return {}
    }
  }

  /** 지금 목록에 있는 주문만 띠를 준다. 모르는 id나 꼴이 아닌 id는 null이다 */
  private async strip(id: string, v: ConductorView | null): Promise<{ html: string; hash: string } | null> {
    if (!this.stageSource || !isSafeId(id) || !v || v.state === 'missing' || !v.orders.some((o) => o.id === id)) return null
    try {
      const got = (await this.stageSource.stages({ [id]: null }))[id]
      if (!got) return { html: STRIP_UNKNOWN, hash: '' }
      return { html: 'error' in got ? STRIP_UNKNOWN : renderStageStrip(got.canvas), hash: fingerprint(got.hash) }
    } catch {
      return { html: STRIP_UNKNOWN, hash: '' }
    }
  }
}
