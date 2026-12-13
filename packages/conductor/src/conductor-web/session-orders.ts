import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { log } from '#core/core/log.js';
import { activityDir } from '../conductor/activity.js';
import { oneLine } from '../conductor/intake.js';
import {
  dbStamp,
  readStageSessions,
  sessionOrderKey,
  sessionOrders,
  type SessionKind,
  type SessionOrderInput,
} from '../conductor/stage-sources.js';
import { replayStore, statKey, storeStamp } from '../conductor/store.js';
import type { ConductorSnapshot } from '../conductor/types.js';
import { OrderPlaces } from './places.js';
import { errorMessage } from '#core/core/errors.js';

export interface SessionOrderOptions {
  stateDir: string;
  eventsDb: string;
  /**
   * events.db만 바뀌었을 때 색인을 다시 만드는 최소 간격(ms). 실행 중 세션은 이벤트를 계속 붙이는데
   * 그때마다 세션 전체를 다시 묶으면 이벤트 루프가 막힌다. 기본 5000이고 저장소가 바뀌면 간격과 상관없이 바로 만든다.
   * 못 읽은 색인을 다시 읽는 첫 간격이기도 하다
   */
  minRebuildMs?: number;
  now?: () => number;
}

const DEFAULT_MIN_REBUILD_MS = 5000;
/** 실패 재시도 간격이 첫 간격의 몇 배에서 멈추는지. 기본값이면 80초다 */
const MAX_RETRY_FACTOR = 16;

/** 앞 시각에서 간격이 지났는지. 시계가 뒤로 가 차이가 음수면 간격을 믿지 않고 지난 것으로 본다 */
function gapPassed(at: number, now: number, gap: number): boolean {
  const dt = now - at;
  return dt < 0 || dt >= gap;
}

/** 세션 종류와 id로 그 세션을 띄운 주문 id를 찾는다. 컨덕터 밖 세션이면 undefined다 */
export type SessionOrderLookup = (kind: SessionKind, id: string) => string | undefined;

/**
 * Blick 행에서 그 세션을 띄운 컨덕터 주문을 찾는 색인. 상태 저장소와 events.db를 읽기만 하고
 * 둘 중 하나가 바뀌었을 때만 다시 만든다. 못 읽었을 때만 둘이 그대로여도 간격을 늘려 가며 다시 읽는다.
 * 저장소나 db가 없거나 못 읽으면 빈 색인이라 '주문 보기' 칸이 안 뜬다.
 * 세션을 주문에 잇는 근거는 sessionOrders에 적었다
 */
export class SessionOrderIndex {
  private cache: {
    stamp: string;
    map: ReadonlyMap<string, string>;
    failed: boolean;
    at: number;
  } | null = null;
  private last: { storeKey: string; dbKey: string; stamp: string; at: number } | null = null;
  private orders: { storeKey: string; list: SessionOrderInput[] } | null = null;
  private retries = 0;
  /**
   * 연속으로 못 읽은 횟수. lookup이 색인을 새로 만들 때 갱신하고 stamp가 재시도 간격(retryGap)을 정할 때 읽는다.
   * retries는 스탬프 해시에 들어가서 줄이지 않고 이건 성공하면 0으로 돌린다
   */
  private failStreak = 0;

  constructor(private readonly opts: SessionOrderOptions) {}

  /**
   * 색인이 바뀌었는지 가르는 값. 저장소와 활동 디렉토리(워커 워크트리 경로), events.db를 본다.
   * db만 바뀌었으면 minRebuildMs가 지날 때까지 앞 값을 그대로 돌려준다.
   * 요청마다 저장소 stat(segment 목록과 파일별 stat)을 동기로 돈다. 화면 폴링이 1초 간격이라 캐시해도 맞을 일이 드물고
   * browse 서버 스탬프도 같은 값을 요청마다 구한다.
   * Blick 화면 스탬프에 이어 붙어 주소에 실리므로 줄인다
   */
  stamp(): string {
    const storeKey = this.storeKey();
    const dbKey = dbStamp(this.opts.eventsDb);
    const now = (this.opts.now ?? Date.now)();
    const last = this.last;
    const gap = this.opts.minRebuildMs ?? DEFAULT_MIN_REBUILD_MS;
    // 못 읽은 색인은 저장소와 db가 그대로여도 다시 읽는다. 스탬프가 바뀌어야 Blick이 다시 접고 lookup을 부른다.
    // 다시 읽을 때마다 Blick이 events.db를 통째로 다시 접으니 연속 실패마다 간격을 늘린다(retryGap).
    // db가 바뀐 경우는 늘리지 않고 minRebuildMs를 따른다. 간격을 늘려도 Blick 스탬프 앞쪽이 같은 db를 봐서 어차피 다시 접기 때문이다.
    // 또 events.db를 못 읽어 실패했으면 db가 바뀌는 게 회복 신호라서 재시도를 늦추는 만큼 '주문 보기' 칸도 늦게 뜬다
    const cache = this.cache;
    const retry =
      cache?.failed === true &&
      cache.stamp === last?.stamp &&
      gapPassed(cache.at, now, this.retryGap(gap));
    if (
      !retry &&
      last?.storeKey === storeKey &&
      (last.dbKey === dbKey || !gapPassed(last.at, now, gap))
    ) {
      return last.stamp;
    }
    if (retry) this.retries++;
    const stamp = createHash('sha256')
      .update(`${storeKey}|${dbKey}|${this.retries}`, 'utf8')
      .digest('base64url')
      .slice(0, 22);
    this.last = { storeKey, dbKey, stamp, at: now };
    return stamp;
  }

  /**
   * 지금 자료로 찾는 함수. 스탬프가 그대로면 앞서 만든 맵을 쓴다.
   * 같은 요청에서 stamp()를 이미 불렀으면 그 값을 넘겨 stat을 다시 돌지 않는다
   */
  lookup(stamp: string = this.stamp()): SessionOrderLookup {
    if (this.cache?.stamp !== stamp) {
      this.cache = { stamp, at: (this.opts.now ?? Date.now)(), ...this.build() };
      this.failStreak = this.cache.failed ? this.failStreak + 1 : 0;
    }
    const map = this.cache.map;
    return (kind, id) => map.get(sessionOrderKey(kind, id));
  }

  /** 실패 재시도 간격. failStreak가 1이면 gap 그대로, 2면 두 배, 3이면 네 배로 늘리고 16배에서 멈춘다 */
  private retryGap(gap: number): number {
    return gap * Math.min(2 ** Math.max(this.failStreak - 1, 0), MAX_RETRY_FACTOR);
  }

  private storeKey(): string {
    const dir = this.opts.stateDir;
    return `${storeStamp(dir)}|${statKey(activityDir(dir))}`;
  }

  /** db가 없는 건 실패가 아니다. 생기면 db 스탬프가 바뀌어 다시 만든다 */
  private build(): { map: ReadonlyMap<string, string>; failed: boolean } {
    const { stateDir, eventsDb } = this.opts;
    if (!existsSync(stateDir)) return { map: new Map(), failed: false };
    const sessions = readStageSessions(eventsDb);
    if (!sessions) return { map: new Map(), failed: existsSync(eventsDb) };
    const orders = this.orderInputs();
    return orders
      ? { map: sessionOrders(sessions, orders), failed: false }
      : { map: new Map(), failed: true };
  }

  /** 저장소를 되감은 주문별 워커 자리. events.db만 바뀐 재구성에서는 저장소를 다시 안 읽는다 */
  private orderInputs(): SessionOrderInput[] | undefined {
    const { stateDir } = this.opts;
    const storeKey = this.storeKey();
    if (this.orders?.storeKey === storeKey) return this.orders.list;
    let snapshot: ConductorSnapshot;
    try {
      snapshot = replayStore(stateDir);
    } catch (err) {
      const msg = errorMessage(err);
      log(`주문 보기 색인을 못 만들었어요(잠시 뒤 다시 읽어요): ${oneLine(msg)}`);
      return undefined;
    }
    const places = new OrderPlaces(snapshot, stateDir);
    const list = Object.values(snapshot.orders).map((o) => ({
      orderId: o.id,
      places: places.input(o).places,
    }));
    this.orders = { storeKey, list };
    return list;
  }
}
