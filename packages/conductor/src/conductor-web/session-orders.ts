import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { activityDir } from '../conductor/activity.js';
import {
  dbStamp,
  readStageSessions,
  sessionOrderKey,
  sessionOrders,
  type SessionKind,
} from '../conductor/stage-sources.js';
import { replayStore, statKey, storeStamp } from '../conductor/store.js';
import type { ConductorSnapshot } from '../conductor/types.js';
import { OrderPlaces } from './places.js';

export interface SessionOrderOptions {
  /** 컨덕터 상태 저장소 */
  stateDir: string;
  /** 세션을 읽을 events.db */
  eventsDb: string;
}

/** 세션 종류와 id로 그 세션을 띄운 주문 id를 찾는다. 컨덕터 밖 세션이면 undefined다 */
export type SessionOrderLookup = (kind: SessionKind, id: string) => string | undefined;

/**
 * Blick 행에서 그 세션을 띄운 컨덕터 주문을 찾는 색인. 상태 저장소와 events.db를 읽기만 하고
 * 둘 중 하나가 바뀌었을 때만 다시 만든다. 저장소나 db가 없거나 못 읽으면 빈 색인이라 역링크 칸이 안 뜬다.
 * 세션을 주문에 잇는 근거는 sessionOrders에 적었다
 */
export class SessionOrderIndex {
  private cache: { stamp: string; map: ReadonlyMap<string, string> } | null = null;

  constructor(private readonly opts: SessionOrderOptions) {}

  /**
   * 색인이 바뀌었는지 가르는 값. 저장소와 활동 디렉토리(워커 워크트리 경로), events.db를 본다.
   * Blick 화면 스탬프에 이어 붙어 주소에 실리므로 줄인다
   */
  stamp(): string {
    const dir = this.opts.stateDir;
    const raw = `${storeStamp(dir)}|${statKey(activityDir(dir))}|${dbStamp(this.opts.eventsDb)}`;
    return createHash('sha256').update(raw, 'utf8').digest('base64url').slice(0, 22);
  }

  /** 지금 자료로 찾는 함수. 스탬프가 그대로면 앞서 만든 맵을 쓴다 */
  lookup(): SessionOrderLookup {
    const stamp = this.stamp();
    if (this.cache?.stamp !== stamp) this.cache = { stamp, map: this.build() };
    const map = this.cache.map;
    return (kind, id) => map.get(sessionOrderKey(kind, id));
  }

  private build(): ReadonlyMap<string, string> {
    const { stateDir, eventsDb } = this.opts;
    if (!existsSync(stateDir)) return new Map();
    const sessions = readStageSessions(eventsDb);
    if (!sessions) return new Map();
    let snapshot: ConductorSnapshot;
    try {
      snapshot = replayStore(stateDir);
    } catch {
      // 떼어 내기가 계속 겹쳐 못 읽었으면 이번엔 칸을 비우고 다음 스탬프에서 다시 읽는다
      return new Map();
    }
    const places = new OrderPlaces(snapshot, stateDir);
    return sessionOrders(
      sessions,
      Object.values(snapshot.orders).map((o) => ({
        orderId: o.id,
        places: places.input(o).places,
      })),
    );
  }
}
