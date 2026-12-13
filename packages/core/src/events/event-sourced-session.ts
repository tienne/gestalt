import type { DomainEvent } from '../core/types.js';
import { DEFAULT_SESSION_TTL_MS } from '../core/constants.js';
import type { IEventStore } from './store.js';

/** 다시 만든 세션과 그때 읽은 이벤트 수 */
export interface LoadedSession<S> {
  session: S;
  eventCount: number;
}

/**
 * 이벤트 원장을 fold해 세션 하나를 다시 만드는 저장소의 공통 부분.
 * 세션 타입과 fold 규칙은 하위 클래스가 정한다.
 */
export abstract class EventSourcedSessionRepository<S> {
  constructor(
    protected eventStore: IEventStore,
    private readonly aggregateType: string,
  ) {}

  protected abstract foldEvents(sessionId: string, events: DomainEvent[]): S;

  /**
   * 이벤트를 fold하여 세션 상태를 완전히 복원한다.
   */
  reconstruct(sessionId: string): S | null {
    return this.load(sessionId)?.session ?? null;
  }

  /**
   * 재구성한 세션과 그때 읽은 이벤트 수를 함께 돌려준다.
   * 매니저는 이 수를 스토어의 현재 수와 비교해 다른 프로세스가 덧붙였는지 본다.
   */
  load(sessionId: string): LoadedSession<S> | null {
    const events = this.eventStore.replay(this.aggregateType, sessionId);
    if (events.length === 0) return null;

    return { session: this.foldEvents(sessionId, events), eventCount: events.length };
  }

  /**
   * 원장에 있는 세션 ID 목록을 반환한다.
   */
  list(): string[] {
    return this.eventStore.listAggregates(this.aggregateType);
  }

  /**
   * 모든 세션을 재구성하여 반환한다.
   */
  reconstructAll(): S[] {
    const sessions: S[] = [];
    for (const id of this.list()) {
      const session = this.reconstruct(id);
      if (session) sessions.push(session);
    }
    return sessions;
  }
}

/**
 * 세션의 인메모리 캐시. 기준은 이벤트 스토어다.
 *
 * 같은 DB를 여러 MCP 프로세스(dispatch 워커 등)가 함께 쓴다. 그래서 캐시가 담은
 * 세션마다 그때까지 반영한 이벤트 수를 들고 있다가, find()에서 스토어의 수와 다르면
 * 다시 재구성한다. 매니저의 변경 메서드가 모두 find()를 거친 세션에 쓰므로 쓰기도 최신 상태 위에서 한다.
 */
export class EventSourcedSessionCache<S extends { updatedAt: string }> {
  private sessions = new Map<string, S>();
  private eventCounts = new Map<string, number>();

  /**
   * @param load 원장에서 세션 하나를 다시 만든다. 이벤트가 없으면 null
   */
  constructor(
    private eventStore: IEventStore,
    private readonly aggregateType: string,
    private load: (sessionId: string) => LoadedSession<S> | null,
  ) {}

  /** 원장에서 다시 만들어 캐시에 올린다. 이벤트가 없으면 null */
  reload(sessionId: string): S | null {
    const loaded = this.load(sessionId);
    if (!loaded) return null;
    this.sessions.set(sessionId, loaded.session);
    this.eventCounts.set(sessionId, loaded.eventCount);
    return loaded.session;
  }

  /** 캐시가 원장과 같은 이벤트 수까지 반영했으면 캐시를, 아니면 다시 만든 세션을 돌려준다 */
  find(sessionId: string): S | null {
    const cached = this.sessions.get(sessionId);
    if (
      cached &&
      this.eventCounts.get(sessionId) ===
        this.eventStore.countByAggregate(this.aggregateType, sessionId)
    ) {
      return cached;
    }
    return this.reload(sessionId);
  }

  /** 새로 만든 세션을 올린다. 시작 이벤트는 append()가 센다 */
  put(sessionId: string, session: S): void {
    this.sessions.set(sessionId, session);
  }

  /** 원장에 이벤트를 쓰고 캐시가 반영한 이벤트 수를 하나 올린다 */
  append(sessionId: string, eventType: string, payload: Record<string, unknown>): DomainEvent {
    const event = this.eventStore.append(this.aggregateType, sessionId, eventType, payload);
    this.eventCounts.set(sessionId, (this.eventCounts.get(sessionId) ?? 0) + 1);
    return event;
  }

  /**
   * updatedAt(마지막 활동) 기준으로 ttlMs를 초과한 인메모리 세션을 제거한다.
   * SQLite 이벤트 원장은 보존되므로 지운 세션도 find()가 다시 재구성한다.
   * @returns 제거된 세션 수
   */
  cleanup(ttlMs = DEFAULT_SESSION_TTL_MS): number {
    const now = Date.now();
    let removed = 0;
    for (const [id, session] of this.sessions) {
      if (now - new Date(session.updatedAt).getTime() > ttlMs) {
        this.sessions.delete(id);
        this.eventCounts.delete(id);
        removed++;
      }
    }
    return removed;
  }

  /** 지금 캐시에 올라 있는 세션 */
  values(): IterableIterator<S> {
    return this.sessions.values();
  }
}
