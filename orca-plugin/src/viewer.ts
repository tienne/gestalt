// 뷰어(`gestalt conductor browse`) 프로세스를 워커가 하나만 맡아 띄우고 끈다. 세션 탭과 주문 탭을 함께 싣는 합친 서버라 Blick을 따로 띄우지 않는다.
// 워커가 비정상으로 죽으면 뷰어가 고아로 남는다. 그래서 띄운 뷰어의 pid와 주소를 플러그인 저장소에 남기고
// 다음에 뜬 워커가 그 뷰어가 살아 있으면 새로 띄우지 않고 이어받는다. 같은 저장소에 뷰어가 둘 뜨지 않게 하려는 것이다.
import { execFile, type ChildProcess } from 'node:child_process'
import { request } from 'node:http'

/** 뷰어가 주소를 찍을 때까지 기다리는 시간 */
export const VIEWER_START_MS = 10_000
/** 이어받기 전에 남은 뷰어가 응답하는지 보는 시간 */
const PROBE_MS = 1500
/** 이어받은 뷰어는 pid만으로는 살아 있는지 장담할 수 없어 이 간격마다 응답을 다시 본다 */
const RECHECK_MS = 5000
/** 워커가 내려갈 때 뷰어가 SIGTERM으로 끝나기를 기다리는 시간. 넘기면 SIGKILL로 끈다 */
export const VIEWER_STOP_MS = 2000
/** 플러그인이 띄우는 뷰어의 명령줄. 기록의 pid가 이 명령으로 떠 있어야 우리가 띄운 뷰어로 본다. 손으로 띄운 browse는 브라우저를 열어서 `--no-open`이 없다.
 * ps 출력은 따옴표를 잃어서 다른 인자 값 안에 `--no-open`이 들어 있는 명령줄도 맞는다. 그런 프로세스는 주소 응답 확인에서 걸러진다 */
export const VIEWER_COMMAND = /(^|\s)conductor\s+browse\s(.*\s)?--no-open(\s|$)/
/** #254 버전 플러그인이 따로 띄우던 Blick의 명령줄 */
export const LEGACY_BLICK_COMMAND = /(^|\s)blick\s+--all(\s|$)/
const URL_PATTERN = /http:\/\/127\.0\.0\.1:\d{1,5}/

/** 저장소에 남기는 뷰어 기록. key는 gestalt 명령과 저장소 폴더를 묶은 값이라 설정이 바뀌면 이어받지 않는다 */
export type ViewerRecord = { pid: number; url: string; key: string }

type Running = {
  key: string
  url: Promise<string>
  pid: () => number | undefined
  alive: () => boolean
  /** 지난 워커가 띄운 뷰어를 이어받았는지. 이 워커의 자식이 아니라 pid로만 다룬다 */
  adopted: boolean
  checkedAt: number
  stop: () => Promise<void>
}

/** 뷰어 프로세스를 띄운다. gestalt 경로 찾기에 실패하면 throw한다 */
export type LaunchViewer = () => Promise<ChildProcess>

/** ps는 있는데 제한 시간을 넘겼거나 다른 이유로 명령줄을 못 읽었다 */
export const COMMAND_UNREADABLE = Symbol('command-unreadable')

/** 이 파일의 로그 문구가 뷰어를 부르는 이름. 뒤에 `로`를 바로 붙이므로 받침 없는 이름이어야 한다 */
const VIEWER_NAME = '결과 뷰어'

/** pid의 명령줄. 그 pid가 없으면 빈 문자열이고 ps가 없는 환경이면 null이다 */
export type CommandOf = (pid: number) => Promise<string | null | typeof COMMAND_UNREADABLE>

export type ViewerDeps = {
  load: () => Promise<unknown>
  save: (record: ViewerRecord | null) => Promise<void>
  /** 그 주소에서 뷰어가 응답하는지 본다. 비우면 첫 화면과 주문 목록 API로 본다 */
  probe?: (url: string) => Promise<boolean>
  /** 테스트가 ps 대신 넣는다 */
  commandOf?: CommandOf
  log?: (line: string) => void
}

export class ManagedViewer {
  private cur: Running | null = null
  private starting: { key: string; url: Promise<string> } | null = null
  /** 띄우는 사이 설정이 바뀌어 다른 key로 다시 불렸으면 먼저 띄우던 쪽이 결과를 버린다 */
  private generation = 0
  private stopped = false

  constructor(private readonly deps: ViewerDeps) {}

  /** 뷰어 주소를 준다. 살아 있으면 그대로 쓰고 key가 바뀌었으면 옛 뷰어를 끄고 다시 띄운다 */
  ensure(key: string, launch: LaunchViewer): Promise<string> {
    if (this.stopped) return Promise.reject(new Error('플러그인 워커가 멈췄어요'))
    const cur = this.cur
    if (cur && cur.key === key && cur.alive() && (!cur.adopted || Date.now() - cur.checkedAt < RECHECK_MS)) return cur.url
    if (this.starting?.key === key) return this.starting.url
    if (cur && cur.key !== key) this.drop(cur)
    // 이어받은 뷰어는 기록을 다시 읽어 응답부터 본다. 응답이 없으면 그 pid를 끄지 않고 기록만 지운다
    else if (cur) this.cur = null
    const gen = ++this.generation
    const url = this.start(key, gen, launch).finally(() => {
      if (this.starting?.url === url) this.starting = null
    })
    // 아무도 기다리지 않는 사이에 실패해도 처리 안 된 거절로 남지 않게 한다
    url.catch(() => undefined)
    this.starting = { key, url }
    return url
  }

  private async start(key: string, gen: number, launch: LaunchViewer): Promise<string> {
    const adopted = await this.adopt(key, gen)
    if (adopted) return adopted
    if (this.stopped || gen !== this.generation) throw new Error(this.stopped ? '플러그인 워커가 멈췄어요' : '설정이 바뀌어 다시 띄워요')
    const child = await launch()
    if (this.stopped || gen !== this.generation) {
      child.kill()
      throw new Error(this.stopped ? '플러그인 워커가 멈췄어요' : '설정이 바뀌어 다시 띄워요')
    }
    const running: Running = {
      key,
      url: waitForUrl(child, () => {
        if (this.cur === running) this.cur = null
        void this.forget(child.pid)
      }),
      pid: () => child.pid,
      alive: () => child.exitCode === null && child.signalCode === null,
      adopted: false,
      checkedAt: Date.now(),
      stop: () => stopChild(child)
    }
    this.cur = running
    const url = await running.url
    if (child.pid !== undefined && this.cur === running) await this.remember({ pid: child.pid, url, key })
    return url
  }

  /**
   * 지난 워커가 남긴 뷰어가 같은 설정으로 떠 있고 응답하면 이어받는다.
   * 설정이 바뀐 뒤의 기록이어도 그 pid가 뷰어 명령으로 떠 있고 주소가 뷰어로 응답하면 이 플러그인이 남긴 뷰어라 끈다.
   * 둘 중 하나라도 아니면 pid가 다른 프로그램에 다시 쓰였거나 그 포트를 사용자가 손으로 띄운 서버가 잡았을 수 있어서 끄지 않고 기록만 지운다
   */
  private async adopt(key: string, gen: number): Promise<string | null> {
    let rec: ViewerRecord | null = null
    try {
      rec = asRecord(await this.deps.load())
    } catch (e) {
      this.deps.log?.(`남은 ${VIEWER_NAME} 기록을 못 읽었어요: ${errorText(e)}`)
    }
    if (!rec || this.stopped || gen !== this.generation) return null
    const pid = rec.pid
    const alive = pidAlive(pid)
    // 바쁜 순간에 응답이 늦었을 수 있어서 한 번 더 본다
    const viewer = alive && (await this.owns(pid)) && ((await this.isViewer(rec.url)) || (await this.isViewer(rec.url)))
    // 응답을 보는 사이 워커가 멈췄으면 이어받을 뻔한 뷰어를 맡을 워커가 없어서 끈다
    if (this.stopped) {
      if (viewer) killPid(pid)
      await this.forget(pid)
      return null
    }
    if (gen !== this.generation) return null
    if (viewer && rec.key === key) {
      const running: Running = {
        key,
        url: Promise.resolve(rec.url),
        pid: () => pid,
        alive: () => pidAlive(pid),
        adopted: true,
        checkedAt: Date.now(),
        stop: () => this.stopAdopted(pid, rec.url)
      }
      this.cur = running
      this.deps.log?.(`떠 있던 ${VIEWER_NAME} 프로세스를 이어받았어요: ${rec.url}`)
      return rec.url
    }
    if (viewer) killPid(pid)
    else if (alive) this.deps.log?.(`남은 ${VIEWER_NAME} 기록의 pid ${pid}(${rec.url})는 살아 있는데 ${VIEWER_NAME}로 확인되지 않아 끄지 않고 기록만 지워요`)
    await this.forget(pid)
    return null
  }

  private isViewer(url: string): Promise<boolean> {
    return (this.deps.probe ?? probe)(url)
  }

  private owns(pid: number): Promise<boolean> {
    return runsCommand(pid, VIEWER_COMMAND, this.deps.commandOf, this.deps.log)
  }

  /** 이어받은 뷰어는 끄기 직전에 한 번 더 본다. 그사이 끝나고 pid가 다른 프로그램에 쓰였으면 끄지 않는다 */
  private async stopAdopted(pid: number, url: string): Promise<void> {
    if (!pidAlive(pid)) return
    if ((await this.owns(pid)) && (await this.isViewer(url))) killPid(pid)
    else this.deps.log?.(`이어받은 ${VIEWER_NAME}(pid ${pid}, ${url})로 확인되지 않아 끄지 않았어요`)
  }

  private drop(r: Running): void {
    if (this.cur === r) this.cur = null
    const pid = r.pid()
    void r.stop().then(() => this.forget(pid))
  }

  /** 기록이 이 pid의 것일 때만 지운다. 새 뷰어 기록을 옛 뷰어의 종료가 지우지 않게 한다 */
  private async forget(pid: number | undefined): Promise<void> {
    try {
      const rec = asRecord(await this.deps.load())
      if (rec && rec.pid === pid) await this.deps.save(null)
    } catch (e) {
      this.deps.log?.(`${VIEWER_NAME} 기록을 못 지웠어요: ${errorText(e)}`)
    }
  }

  private async remember(rec: ViewerRecord | null): Promise<void> {
    try {
      await this.deps.save(rec)
    } catch (e) {
      this.deps.log?.(`${VIEWER_NAME} 기록을 못 남겼어요: ${errorText(e)}`)
    }
  }

  /** 뷰어를 끄되 stop()과 달리 나중에 다시 띄울 수 있게 둔다 */
  async release(): Promise<void> {
    // 띄우거나 이어받는 중이면 그사이 새로 걸린 기동까지 끝나기를 기다린다. generation부터 올리면 이어받던 지난 뷰어를 끄지도 기록을 지우지도 않고 빠진다
    while (this.starting) {
      const pending = this.starting
      await pending.url.catch(() => undefined)
      if (this.starting === pending) break
    }
    this.generation++
    this.starting = null
    const cur = this.cur
    this.cur = null
    if (!cur) return
    const pid = cur.pid()
    await cur.stop()
    await this.forget(pid)
  }

  /** 워커가 내려갈 때 뷰어를 같이 끈다 */
  async stop(): Promise<void> {
    this.stopped = true
    const cur = this.cur
    this.cur = null
    if (!cur) return
    const pid = cur.pid()
    await cur.stop()
    await this.forget(pid)
  }
}

/** SIGTERM을 보내고 끝나기를 기다린다. 시간 안에 안 끝나면 SIGKILL로 끈다 */
function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      resolve()
    }, VIEWER_STOP_MS)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
    child.kill()
  })
}

function waitForUrl(child: ChildProcess, onExit: () => void): Promise<string> {
  const url = new Promise<string>((resolve, reject) => {
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      reject(new Error(`${VIEWER_START_MS / 1000}초 안에 주소를 못 받았어요`))
      child.kill()
    }, VIEWER_START_MS)
    child.stdout?.on('data', (d) => {
      out = (out + d.toString()).slice(-4000)
      const m = URL_PATTERN.exec(out)
      if (!m) return
      clearTimeout(timer)
      resolve(m[0])
    })
    child.stderr?.on('data', (d) => {
      err = (err + d.toString()).slice(-1000)
    })
    child.once('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      onExit()
      reject(new Error(err.trim() || `뷰어가 끝났어요(종료 코드 ${String(code)})`))
    })
  })
  url.catch(() => undefined)
  return url
}

function asRecord(v: unknown): ViewerRecord | null {
  const r = (v ?? null) as Partial<ViewerRecord> | null
  if (!r || typeof r !== 'object') return null
  if (typeof r.pid !== 'number' || !Number.isInteger(r.pid) || r.pid <= 0) return null
  if (typeof r.url !== 'string' || URL_PATTERN.exec(r.url)?.[0] !== r.url) return null
  if (typeof r.key !== 'string') return null
  return { pid: r.pid, url: r.url, key: r.key }
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    // 살아 있지만 신호를 보낼 권한이 없는 프로세스는 우리가 띄운 뷰어가 아니다
    return false
  }
}

function killPid(pid: number): void {
  try {
    process.kill(pid)
  } catch {
    // 이미 끝났다
  }
}

/**
 * pid가 다른 프로그램에 다시 쓰였을 수 있어서 그 주소가 결과 뷰어로 응답하는지까지 본다.
 * 첫 화면 HTML만으로는 다른 로컬 서버와 구별이 안 돼 주문 목록 API가 JSON을 주는지도 본다
 */
async function probe(url: string): Promise<boolean> {
  const port = portOf(url)
  const [page, api] = await Promise.all([answers(port, '/', 'text/html'), answers(port, '/api/orders', 'application/json')])
  return page && api
}

/**
 * #254 버전이 띄운 Blick이 응답하는지 본다. 옛 Blick은 주문 목록 API가 없고 업데이트된 CLI의 `gestalt blick`은 합친 서버라 있다.
 * 둘 다 첫 화면과 /api/view를 주므로 주문 목록 API는 따지지 않는다
 */
export async function probeLegacyBlick(url: string): Promise<boolean> {
  const port = portOf(url)
  const [page, view] = await Promise.all([answers(port, '/', 'text/html'), answers(port, '/api/view', 'application/json')])
  return page && view
}

export type LegacyViewerDeps = {
  load: () => Promise<unknown>
  clear: () => Promise<void>
  /** 그 기록의 pid가 떠 있어야 하는 명령줄 */
  command: RegExp
  probe?: (url: string) => Promise<boolean>
  commandOf?: CommandOf
  /** 테스트가 실제로 끄는 대신 넣는다 */
  kill?: (pid: number) => void
  log?: (line: string) => void
}

/**
 * 옛 버전 플러그인이 따로 띄우고 남긴 뷰어 기록을 정리한다. 업데이트된 플러그인은 그 뷰어를 더 띄우지 않아서 이어받지 않는다.
 * pid가 기록의 명령으로 떠 있고 주소가 응답할 때만 끈다. 아니면 다른 프로그램이나 사용자가 손으로 띄운 서버일 수 있어서 기록만 지운다
 */
export async function retireLegacyViewer(deps: LegacyViewerDeps): Promise<void> {
  const raw = await deps.load()
  if (raw === undefined || raw === null) return
  const rec = asRecord(raw)
  if (rec && pidAlive(rec.pid)) {
    const ours = (await runsCommand(rec.pid, deps.command, deps.commandOf, deps.log)) && (await (deps.probe ?? probeLegacyBlick)(rec.url))
    if (ours) {
      const kill = deps.kill ?? killPid
      kill(rec.pid)
      deps.log?.(`옛 버전이 따로 띄운 Blick(pid ${rec.pid}, ${rec.url})을 껐어요`)
    } else deps.log?.(`옛 Blick 기록의 pid ${rec.pid}는 우리가 띄운 Blick이 아니라 끄지 않고 기록만 지워요`)
  }
  await deps.clear()
}

/** 뷰어 주소(`http://127.0.0.1:포트`)의 포트 */
export function portOf(url: string): number {
  return Number(url.slice(url.lastIndexOf(':') + 1))
}

/**
 * pid가 그 명령줄로 떠 있는지 본다. 주소 응답만으로는 pid가 다른 프로그램에 다시 쓰이고 그 포트를 사용자가 띄운 서버가 잡은 경우를 못 가른다.
 * ps가 없는 환경에서는 응답 확인에만 기댄다. ps가 있는데 못 읽었으면 우리 것으로 보지 않는다. 바쁜 순간의 시간 초과로 남의 프로세스를 끄지 않으려는 것이다
 */
async function runsCommand(pid: number, command: RegExp, commandOf: CommandOf = psCommand, log?: (line: string) => void): Promise<boolean> {
  const line = await commandOf(pid)
  if (line === COMMAND_UNREADABLE) {
    log?.(`pid ${pid}의 명령줄을 읽지 못해 우리가 띄운 프로세스로 보지 않아요`)
    return false
  }
  if (line === null) {
    if (!warnedNoPs) log?.('ps가 없어서 명령줄은 안 보고 주소 응답만으로 우리가 띄운 프로세스인지 가려요')
    warnedNoPs = true
    return true
  }
  return command.test(line)
}

/** ps가 없다는 로그는 워커 프로세스마다 한 번 남긴다(pid마다가 아니다) */
let warnedNoPs = false

const PS_TIMED_OUT = Symbol('ps-timed-out')

type RunFile = typeof execFile

/** 바쁜 순간의 시간 초과일 수 있어서 시간 초과일 때만 한 번 더 부른다. 테스트가 execFile 자리를 바꿔 넣는다 */
export function createPsCommand(run: RunFile = execFile): CommandOf {
  return async (pid) => {
    const first = await psOnce(run, pid)
    if (first !== PS_TIMED_OUT) return first
    const second = await psOnce(run, pid)
    return second === PS_TIMED_OUT ? COMMAND_UNREADABLE : second
  }
}

const psCommand = createPsCommand()

function psOnce(run: RunFile, pid: number): Promise<string | null | typeof COMMAND_UNREADABLE | typeof PS_TIMED_OUT> {
  return new Promise((resolve) => {
    // -ww는 긴 명령줄이 화면 폭에서 잘리지 않게 한다
    run('ps', ['-ww', '-p', String(pid), '-o', 'command='], { timeout: PROBE_MS, windowsHide: true }, (error, stdout) => {
      if (!error) return resolve(stdout.trim())
      // 제한 시간을 넘기면 execFile이 ps를 끄고 killed를 세운다
      if (error.killed) return resolve(PS_TIMED_OUT)
      // ps는 그 pid가 없으면 1로 끝난다
      if (typeof error.code === 'number') return resolve('')
      resolve(error.code === 'ENOENT' ? null : COMMAND_UNREADABLE)
    })
  })
}

function answers(port: number, path: string, type: string): Promise<boolean> {
  return new Promise((resolve) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      res.resume()
      const got = res.headers['content-type']
      resolve(res.statusCode === 200 && typeof got === 'string' && got.startsWith(type))
    })
    req.setTimeout(PROBE_MS, () => {
      req.destroy()
      resolve(false)
    })
    req.on('error', () => resolve(false))
    req.end()
  })
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))
