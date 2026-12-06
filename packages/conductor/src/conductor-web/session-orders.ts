import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { log } from '#core/core/log.js';
import { activityDir } from '../conductor/activity.js';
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

export interface SessionOrderOptions {
  stateDir: string;
  eventsDb: string;
  /**
   * events.db만 바뀌었을 때 색인을 다시 만드는 최소 간격(ms). 실행 중 세션은 이벤트를 계속 붙이는데
   * 그때마다 세션 전체를 다시 묶으면 이벤트 루프가 막힌다. 기본 5000이고 저장소가 바뀌면 간격과 상관없이 바로 만든다
   */
  minRebuildMs?: number;
  now?: () => number;
}

const DEFAULT_MIN_REBUILD_MS = 5000;

/** 세션 종류와 id로 그 세션을 띄운 주문 id를 찾는다. 컨덕터 밖 세션이면 undefined다 */
export type SessionOrderLookup = (kind: SessionKind, id: string) => string | undefined;

/**
 * Blick 행에서 그 세션을 띄운 컨덕터 주문을 찾는 색인. 상태 저장소와 events.db를 읽기만 하고
 * 둘 중 하나가 바뀌었을 때만 다시 만든다. 저장소나 db가 없거나 못 읽으면 빈 색인이라 '주문 보기' 칸이 안 뜬다.
 * 세션을 주문에 잇는 근거는 sessionOrders에 적었다
 */
export class SessionOrderIndex {
  private cache: { stamp: string; map: ReadonlyMap<string, string> } | null = null;
  private last: { storeKey: string; dbKey: string; stamp: string; at: number } | null = null;
  private orders: { storeKey: string; list: SessionOrderInput[] } | null = null;

  constructor(private readonly opts: SessionOrderOptions) {}

  /**
   * 색인이 바뀌었는지 가르는 값. 저장소와 활동 디렉토리(워커 워크트리 경로), events.db를 본다.
   * db만 바뀌었으면 minRebuildMs가 지날 때까지 앞 값을 그대로 돌려준다.
   * Blick 화면 스탬프에 이어 붙어 주소에 실리므로 줄인다
   */
  stamp(): string {
    const storeKey = this.storeKey();
    const dbKey = dbStamp(this.opts.eventsDb);
    const now = (this.opts.now ?? Date.now)();
    const last = this.last;
    const gap = this.opts.minRebuildMs ?? DEFAULT_MIN_REBUILD_MS;
    if (last?.storeKey === storeKey && (last.dbKey === dbKey || now - last.at < gap)) {
      return last.stamp;
    }
    const stamp = createHash('sha256')
      .update(`${storeKey}|${dbKey}`, 'utf8')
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
    if (this.cache?.stamp !== stamp) this.cache = { stamp, map: this.build() };
    const map = this.cache.map;
    return (kind, id) => map.get(sessionOrderKey(kind, id));
  }

  private storeKey(): string {
    const dir = this.opts.stateDir;
    return `${storeStamp(dir)}|${statKey(activityDir(dir))}`;
  }

  private build(): ReadonlyMap<string, string> {
    const { stateDir, eventsDb } = this.opts;
    if (!existsSync(stateDir)) return new Map();
    const sessions = readStageSessions(eventsDb);
    if (!sessions) return new Map();
    const orders = this.orderInputs();
    return orders ? sessionOrders(sessions, orders) : new Map();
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
      const msg = err instanceof Error ? err.message : String(err);
      log(`주문 보기 색인을 못 만들었어요(다음 변경 때 다시 읽어요): ${msg}`);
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
