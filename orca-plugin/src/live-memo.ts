// 주문별 워커 터미널 읽기를 합치고 호스트에 한꺼번에 몰리지 않게 줄 세운다.
// 시계와 읽기 함수를 밖에서 받아 Conductor 없이 만료와 실패 뒤 다시 읽기를 시험한다

/**
 * 같은 주문의 읽기를 합치는 시간. 프레임이 1초마다 묻는 주기와 맞춰 같은 틱에 여러 화면이 묻는 것만 합친다.
 * 이보다 늘리면 한 프레임이 받는 터미널 출력도 그만큼 늦게 뜬다
 */
export const LIVE_MEMO_MS = 1000
/** 호스트에 동시에 보내는 읽기 수. 한 번에 묻는 주문(24개)이 다 펼쳐져도 agents.list와 terminal.read가 한꺼번에 몰리지 않게 한다 */
export const LIVE_CONCURRENCY = 6

export type LiveMemoDeps<T> = {
  read: (id: string) => Promise<T>
  now?: () => number
  ms?: number
  limit?: number
}

export class LiveMemo<T> {
  private readonly memo = new Map<string, { at: number; value: Promise<T> }>()
  private running = 0
  private readonly waiting: Array<() => void> = []

  constructor(private readonly deps: LiveMemoDeps<T>) {}

  /** 터미널 상세가 여럿 열려 같은 주문을 LIVE_MEMO_MS 안에 물어도 호스트에는 한 번만 묻는다 */
  get(id: string): Promise<T> {
    const now = (this.deps.now ?? Date.now)()
    const ms = this.deps.ms ?? LIVE_MEMO_MS
    const fresh = (at: number) => now - at >= 0 && now - at < ms
    const hit = this.memo.get(id)
    if (hit && fresh(hit.at)) return hit.value
    for (const [k, v] of this.memo) if (!fresh(v.at)) this.memo.delete(k)
    const entry = { at: now, value: this.limited(id) }
    this.memo.set(id, entry)
    // 실패는 남기지 않는다. 다음 물음에서 바로 다시 읽는다
    entry.value.catch(() => {
      if (this.memo.get(id) === entry) this.memo.delete(id)
    })
    return entry.value
  }

  private async limited(id: string): Promise<T> {
    if (this.running < (this.deps.limit ?? LIVE_CONCURRENCY)) this.running++
    // 끝난 읽기가 자리를 바로 넘겨준다. 수를 줄였다 늘리면 그 사이에 새 읽기가 끼어들어 상한을 넘는다
    else await new Promise<void>((resolve) => this.waiting.push(resolve))
    try {
      return await this.deps.read(id)
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.running--
    }
  }
}
