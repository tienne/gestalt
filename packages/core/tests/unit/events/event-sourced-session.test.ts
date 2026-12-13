import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { EventStore } from '#core/events/store.js';
import {
  EventSourcedSessionCache,
  EventSourcedSessionRepository,
} from '#core/events/event-sourced-session.js';
import type { DomainEvent } from '#core/core/types.js';

interface Counter {
  id: string;
  total: number;
  updatedAt: string;
}

class CounterRepository extends EventSourcedSessionRepository<Counter> {
  constructor(store: EventStore) {
    super(store, 'counter');
  }

  protected foldEvents(sessionId: string, events: DomainEvent[]): Counter {
    let total = 0;
    for (const e of events) total += (e.payload as { by: number }).by;
    return { id: sessionId, total, updatedAt: events.at(-1)!.timestamp };
  }
}

describe('EventSourcedSessionCache', () => {
  let dbPath: string;
  let storeA: EventStore;
  let storeB: EventStore;
  let repo: CounterRepository;
  let load: ReturnType<typeof vi.fn<(id: string) => ReturnType<CounterRepository['load']>>>;
  let cache: EventSourcedSessionCache<Counter>;

  beforeEach(() => {
    dbPath = join('.gestalt-test', `session-cache-${randomUUID()}.db`);
    storeA = new EventStore(dbPath);
    storeB = new EventStore(dbPath);
    repo = new CounterRepository(storeA);
    load = vi.fn((id: string) => repo.load(id));
    cache = new EventSourcedSessionCache(storeA, 'counter', load);
  });

  afterEach(() => {
    storeA.close();
    storeB.close();
    for (const suffix of ['', '-wal', '-shm', '.jsonl']) {
      rmSync(`${dbPath}${suffix}`, { force: true });
    }
  });

  const create = (id: string): Counter => {
    const session = { id, total: 1, updatedAt: new Date().toISOString() };
    cache.put(id, session);
    cache.append(id, 'counter.added', { by: 1 });
    return session;
  };

  it('자기가 쓴 이벤트까지만 있으면 원장을 다시 읽지 않고 캐시를 돌려준다', () => {
    const session = create('c1');
    cache.append('c1', 'counter.added', { by: 2 });

    expect(cache.find('c1')).toBe(session);
    expect(load).not.toHaveBeenCalled();
  });

  it('다른 연결이 이벤트를 덧붙이면 한 번 다시 만들고 그 뒤로는 캐시를 쓴다', () => {
    create('c1');
    storeB.append('counter', 'c1', 'counter.added', { by: 5 });

    expect(cache.find('c1')?.total).toBe(6);
    expect(cache.find('c1')?.total).toBe(6);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('원장에 없는 세션은 null이다', () => {
    expect(cache.find('missing')).toBeNull();
  });

  it('cleanup은 TTL을 넘긴 세션만 지우고 지운 세션도 find가 원장에서 다시 만든다', () => {
    const stale = create('old');
    create('fresh');
    stale.updatedAt = new Date(Date.now() - 10_000).toISOString();

    expect(cache.cleanup(5_000)).toBe(1);
    expect([...cache.values()].map((s) => s.id)).toEqual(['fresh']);

    expect(cache.find('old')?.total).toBe(1);
    expect(load).toHaveBeenCalledWith('old');
  });

  it('cleanup으로 지운 세션은 이벤트 수도 잊어서 다음 find가 다시 만든다', () => {
    const stale = create('old');
    stale.updatedAt = new Date(0).toISOString();
    cache.cleanup(1);
    cache.put('old', { ...stale, total: 999 });

    expect(cache.find('old')?.total).toBe(1);
  });
});

describe('EventSourcedSessionRepository', () => {
  let dbPath: string;
  let store: EventStore;

  beforeEach(() => {
    dbPath = join('.gestalt-test', `session-repo-${randomUUID()}.db`);
    store = new EventStore(dbPath);
  });

  afterEach(() => {
    store.close();
    for (const suffix of ['', '-wal', '-shm', '.jsonl']) {
      rmSync(`${dbPath}${suffix}`, { force: true });
    }
  });

  it('자기 aggregate 타입의 이벤트만 접고 이벤트 수를 함께 돌려준다', () => {
    const repo = new CounterRepository(store);
    store.append('counter', 'c1', 'counter.added', { by: 2 });
    store.append('counter', 'c1', 'counter.added', { by: 3 });
    store.append('other', 'o1', 'other.added', { by: 9 });

    expect(repo.load('c1')).toMatchObject({ session: { total: 5 }, eventCount: 2 });
    expect(repo.list()).toEqual(['c1']);
    expect(repo.reconstructAll().map((s) => s.id)).toEqual(['c1']);
    expect(repo.reconstruct('missing')).toBeNull();
  });
});
