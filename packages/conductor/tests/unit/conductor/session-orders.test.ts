import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExecuteSession, InterviewSession, Spec } from '#core/core/types.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { SessionOrderIndex } from '#conductor/conductor-web/session-orders.js';
import { BASE_FILE, replayStore } from '#conductor/conductor/store.js';
import {
  readStageSessions,
  sessionOrderKey,
  sessionOrders,
  workerPlace,
  type StageSessions,
} from '#conductor/conductor/stage-sources.js';
import { cleanupStateDirs, worker } from './fixtures.js';
import { seed, snapshotTree } from './results-fixtures.js';

// 저장소를 되감거나 세션을 다시 읽었는지는 찾은 결과만 봐서는 안 드러나서 호출을 센다
vi.mock('#conductor/conductor/store.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#conductor/conductor/store.js')>();
  return { ...actual, replayStore: vi.fn(actual.replayStore) };
});
vi.mock('#conductor/conductor/stage-sources.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#conductor/conductor/stage-sources.js')>();
  return { ...actual, readStageSessions: vi.fn(actual.readStageSessions) };
});

const WT = '/work/app-wt/ord-a';
const AT = '2026-11-01T00:00:00.000Z';
const MID = '2026-11-01T00:30:00.000Z';
const LATER = '2026-11-01T01:00:00.000Z';

function execute(sessionId: string, createdAt: string, worktreePath?: string): ExecuteSession {
  return {
    sessionId,
    createdAt,
    ...(worktreePath ? { origin: { worktreePath } } : {}),
  } as unknown as ExecuteSession;
}

function interview(sessionId: string, createdAt: string, worktreePath: string): InterviewSession {
  return { sessionId, createdAt, origin: { worktreePath } } as unknown as InterviewSession;
}

function sessions(over: Partial<StageSessions> = {}): StageSessions {
  return { executes: [], interviews: [], specs: [], lastEvent: new Map(), ...over };
}

describe('sessionOrders', () => {
  it('워커가 뜬 뒤 그 워크트리에서 시작한 실행, 스펙, 인터뷰를 종류별 키로 주문에 잇는다', () => {
    const place = workerPlace(worker('ord-a', { id: 'wrk-a', startedAt: AT }), WT);
    const map = sessionOrders(
      sessions({
        executes: [execute('ex-1', MID, WT)],
        interviews: [interview('iv-1', MID, WT)],
        specs: [
          {
            spec: { metadata: { specId: 'sp-1' } },
            generatedAt: MID,
            origin: { worktreePath: WT },
          },
        ] as never,
      }),
      [{ orderId: 'ord-a', places: [place] }],
    );
    expect(map.get(sessionOrderKey('execute', 'ex-1'))).toBe('ord-a');
    expect(map.get(sessionOrderKey('interview', 'iv-1'))).toBe('ord-a');
    expect(map.get(sessionOrderKey('spec', 'sp-1'))).toBe('ord-a');
    // 같은 id라도 종류가 다르면 다른 세션이다
    expect(map.get(sessionOrderKey('spec', 'ex-1'))).toBeUndefined();
  });

  it('plan load가 만든 conductor-<워커 id> 실행 세션은 워크트리 기록이 없어도 잇는다', () => {
    const place = workerPlace(worker('ord-a', { id: 'wrk-a', startedAt: AT }), undefined);
    const map = sessionOrders(sessions({ executes: [execute('conductor-wrk-a', MID)] }), [
      { orderId: 'ord-a', places: [place] },
    ]);
    expect(map.get(sessionOrderKey('execute', 'conductor-wrk-a'))).toBe('ord-a');
  });

  it('워커가 뜨기 전이나 다음 워커가 같은 워크트리를 쓰기 시작한 뒤의 세션은 잇지 않는다', () => {
    const place = workerPlace(worker('ord-a', { id: 'wrk-a', startedAt: MID }), WT, LATER);
    const map = sessionOrders(
      sessions({
        executes: [
          execute('ex-before', AT, WT),
          execute('ex-in', MID, WT),
          execute('ex-after', LATER, WT),
        ],
      }),
      [{ orderId: 'ord-a', places: [place] }],
    );
    expect([...map]).toEqual([[sessionOrderKey('execute', 'ex-in'), 'ord-a']]);
  });

  it('컨덕터 밖 워크트리나 워크트리 기록이 없는 세션은 맵에 없다', () => {
    const place = workerPlace(worker('ord-a', { id: 'wrk-a', startedAt: AT }), WT);
    const map = sessionOrders(
      sessions({ executes: [execute('ex-free', MID, '/work/other'), execute('ex-bare', MID)] }),
      [{ orderId: 'ord-a', places: [place] }],
    );
    expect(map.size).toBe(0);
  });

  it('두 주문의 워커 범위에 다 걸리면 더 늦게 뜬 워커의 주문을 쓴다', () => {
    const early = workerPlace(worker('ord-a', { id: 'wrk-a', startedAt: AT }), WT);
    const late = workerPlace(worker('ord-b', { id: 'wrk-b', startedAt: MID }), WT);
    const s = sessions({ executes: [execute('ex-1', LATER, WT)] });
    const key = sessionOrderKey('execute', 'ex-1');
    // 주문 순서와 상관없이 같은 답이다
    expect(
      sessionOrders(s, [
        { orderId: 'ord-a', places: [early] },
        { orderId: 'ord-b', places: [late] },
      ]).get(key),
    ).toBe('ord-b');
    expect(
      sessionOrders(s, [
        { orderId: 'ord-b', places: [late] },
        { orderId: 'ord-a', places: [early] },
      ]).get(key),
    ).toBe('ord-b');
  });
});

describe('SessionOrderIndex', () => {
  const dirs: string[] = [];
  afterEach(() => {
    cleanupStateDirs();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  function eventsDir(): string {
    const dir = resolve('.gestalt-test', `session-orders-${randomUUID()}`);
    mkdirSync(dir, { recursive: true });
    dirs.push(dir);
    return dir;
  }

  /** 실행 세션 시작 이벤트를 git 없이 바로 심는다. 시작 시각은 심는 시점이라 워커보다 늦다 */
  function addExecute(db: string, sessionId: string, worktreePath: string): void {
    const store = new EventStore(db);
    store.append('execute', sessionId, EventType.EXECUTE_SESSION_STARTED, {
      specId: `sp-${sessionId}`,
      goal: '배너 교체',
      acCount: 1,
      spec: { metadata: { specId: `sp-${sessionId}` } } as Spec,
      worktreePath,
    });
    store.close();
  }

  function fixture() {
    const wtA = join(eventsDir(), 'wt-a');
    const { dir, ids } = seed([
      { order: { id: 'ord-a' }, worker: { id: 'wrk-a', kind: 'git-worktree', handle: wtA } },
      { order: { id: 'ord-b' }, worker: { id: 'wrk-b' } },
    ]);
    const db = join(eventsDir(), 'events.db');
    addExecute(db, 'ex-in', wtA);
    addExecute(db, 'ex-free', '/work/outside');
    return { dir, ids, db, wtA };
  }

  it('워커 워크트리에서 돈 세션만 그 주문으로 찾고 컨덕터 밖 세션은 못 찾는다', () => {
    const { dir, db } = fixture();
    const lookup = new SessionOrderIndex({ stateDir: dir, eventsDb: db }).lookup();
    expect(lookup('execute', 'ex-in')).toBe('ord-a');
    expect(lookup('execute', 'ex-free')).toBeUndefined();
    expect(lookup('spec', 'ex-in')).toBeUndefined();
  });

  it('스탬프는 자료가 그대로면 같고 세션이 늘면 바뀌어 새 세션도 찾는다', () => {
    const { dir, db, wtA } = fixture();
    const index = new SessionOrderIndex({ stateDir: dir, eventsDb: db, minRebuildMs: 0 });
    const first = index.stamp();
    expect(index.lookup()('execute', 'ex-new')).toBeUndefined();
    expect(index.stamp()).toBe(first);
    addExecute(db, 'ex-new', wtA);
    expect(index.stamp()).not.toBe(first);
    expect(index.lookup()('execute', 'ex-new')).toBe('ord-a');
  });

  it('events.db만 바뀌면 간격이 지날 때까지 스탬프와 맵을 그대로 두고 지나면 다시 만든다', () => {
    const { dir, db, wtA } = fixture();
    let now = 1_000;
    const index = new SessionOrderIndex({
      stateDir: dir,
      eventsDb: db,
      minRebuildMs: 5_000,
      now: () => now,
    });
    const first = index.stamp();
    index.lookup(first);
    addExecute(db, 'ex-new', wtA);
    now += 4_999;
    expect(index.stamp()).toBe(first);
    expect(index.lookup()('execute', 'ex-new')).toBeUndefined();
    now += 1;
    const next = index.stamp();
    expect(next).not.toBe(first);
    expect(index.lookup(next)('execute', 'ex-new')).toBe('ord-a');
  });

  it('조용하던 events.db가 바뀌면 간격을 기다리지 않고 바로 다시 만든다', () => {
    const { dir, db, wtA } = fixture();
    let now = 1_000;
    const index = new SessionOrderIndex({
      stateDir: dir,
      eventsDb: db,
      minRebuildMs: 5_000,
      now: () => now,
    });
    const first = index.stamp();
    now += 60_000;
    expect(index.stamp()).toBe(first);
    addExecute(db, 'ex-new', wtA);
    expect(index.stamp()).not.toBe(first);
    expect(index.lookup()('execute', 'ex-new')).toBe('ord-a');
  });

  it('db만 바뀐 재구성에서는 상태 저장소를 다시 되감지 않는다', () => {
    const { dir, db, wtA } = fixture();
    const index = new SessionOrderIndex({ stateDir: dir, eventsDb: db, minRebuildMs: 0 });
    vi.mocked(replayStore).mockClear();
    index.lookup();
    addExecute(db, 'ex-new', wtA);
    expect(index.lookup()('execute', 'ex-new')).toBe('ord-a');
    expect(replayStore).toHaveBeenCalledTimes(1);
  });

  it('스탬프가 그대로면 맵을 다시 만들지 않는다', () => {
    const { dir, db } = fixture();
    const index = new SessionOrderIndex({ stateDir: dir, eventsDb: db });
    vi.mocked(readStageSessions).mockClear();
    index.lookup();
    index.lookup();
    expect(readStageSessions).toHaveBeenCalledTimes(1);
  });

  it('시계가 뒤로 가면 간격을 믿지 않고 db 변경을 바로 다시 읽는다', () => {
    const { dir, db, wtA } = fixture();
    let now = 100_000;
    const index = new SessionOrderIndex({
      stateDir: dir,
      eventsDb: db,
      minRebuildMs: 5_000,
      now: () => now,
    });
    const first = index.stamp();
    index.lookup(first);
    addExecute(db, 'ex-new', wtA);
    expect(index.stamp()).toBe(first);
    now -= 60_000;
    const next = index.stamp();
    expect(next).not.toBe(first);
    expect(index.lookup(next)('execute', 'ex-new')).toBe('ord-a');
  });

  it('저장소를 못 읽은 색인은 자료가 그대로여도 간격이 지나면 다시 읽는다', () => {
    const { dir, db } = fixture();
    let now = 1_000;
    const index = new SessionOrderIndex({
      stateDir: dir,
      eventsDb: db,
      minRebuildMs: 5_000,
      now: () => now,
    });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(replayStore).mockClear();
    vi.mocked(replayStore).mockImplementationOnce(() => {
      throw new Error('잠깐 못 읽음');
    });
    try {
      const first = index.stamp();
      expect(index.lookup(first)('execute', 'ex-in')).toBeUndefined();
      now += 4_999;
      expect(index.stamp()).toBe(first);
      expect(replayStore).toHaveBeenCalledTimes(1);
      now += 1;
      const next = index.stamp();
      expect(next).not.toBe(first);
      expect(index.lookup(next)('execute', 'ex-in')).toBe('ord-a');
      expect(replayStore).toHaveBeenCalledTimes(2);
    } finally {
      err.mockRestore();
    }
  });

  it('연속으로 못 읽으면 재시도 간격을 두 배로 늘리고 읽은 뒤 다시 못 읽으면 첫 간격부터 센다', () => {
    const { dir, db, wtA } = fixture();
    let now = 1_000;
    const index = new SessionOrderIndex({
      stateDir: dir,
      eventsDb: db,
      minRebuildMs: 5_000,
      now: () => now,
    });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = (): never => {
      throw new Error('잠깐 못 읽음');
    };
    vi.mocked(replayStore).mockClear();
    vi.mocked(replayStore).mockImplementationOnce(broken).mockImplementationOnce(broken);
    try {
      const first = index.stamp();
      index.lookup(first);
      now += 5_000;
      const second = index.stamp();
      expect(second).not.toBe(first);
      index.lookup(second);
      expect(replayStore).toHaveBeenCalledTimes(2);
      now += 9_999;
      expect(index.stamp()).toBe(second);
      now += 1;
      const third = index.stamp();
      expect(third).not.toBe(second);
      expect(index.lookup(third)('execute', 'ex-in')).toBe('ord-a');
      expect(replayStore).toHaveBeenCalledTimes(3);

      vi.mocked(readStageSessions).mockImplementationOnce(() => null);
      addExecute(db, 'ex-new', wtA);
      now += 5_000;
      const fourth = index.stamp();
      expect(fourth).not.toBe(third);
      expect(index.lookup(fourth)('execute', 'ex-new')).toBeUndefined();
      now += 4_999;
      expect(index.stamp()).toBe(fourth);
      now += 1;
      const fifth = index.stamp();
      expect(fifth).not.toBe(fourth);
      expect(index.lookup(fifth)('execute', 'ex-new')).toBe('ord-a');
    } finally {
      err.mockRestore();
    }
  });

  it('연속 실패의 재시도 간격은 첫 간격의 16배에서 더 늘지 않는다', () => {
    const { dir, db } = fixture();
    let now = 1_000;
    const index = new SessionOrderIndex({
      stateDir: dir,
      eventsDb: db,
      minRebuildMs: 5_000,
      now: () => now,
    });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = (): never => {
      throw new Error('잠깐 못 읽음');
    };
    vi.mocked(replayStore).mockClear();
    // mockImplementation으로 걸면 실패가 뒤 테스트까지 이어져서 한 번씩 건다
    for (let i = 0; i < 6; i++) vi.mocked(replayStore).mockImplementationOnce(broken);
    try {
      let stamp = index.stamp();
      index.lookup(stamp);
      for (const gap of [5_000, 10_000, 20_000, 40_000, 80_000, 80_000]) {
        now += gap - 1;
        expect(index.stamp()).toBe(stamp);
        now += 1;
        const next = index.stamp();
        expect(next).not.toBe(stamp);
        stamp = next;
        index.lookup(stamp);
      }
      expect(replayStore).toHaveBeenCalledTimes(7);
      expect(index.lookup(stamp)('execute', 'ex-in')).toBe('ord-a');
    } finally {
      err.mockRestore();
    }
  });

  it('되감기 오류 문구에 줄바꿈이나 제어문자가 있어도 stderr에는 한 줄로 남긴다', () => {
    const { dir, db } = fixture();
    vi.mocked(replayStore).mockImplementationOnce(() => {
      throw new Error('깨짐\n\u001b[31m가짜 줄\r끝');
    });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      new SessionOrderIndex({ stateDir: dir, eventsDb: db }).lookup();
      const line = err.mock.calls
        .map((c) => c.join(' '))
        .find((l) => l.includes('주문 보기 색인을 못 만들었어요'))!;
      expect(line).toContain('깨짐 [31m가짜 줄 끝');
      // eslint-disable-next-line no-control-regex
      expect(line).not.toMatch(/[\u0000-\u001f\u007f]/);
    } finally {
      err.mockRestore();
    }
  });

  it('상태 저장소나 events.db가 없으면 빈 색인이고 아무것도 만들지 않는다', () => {
    const { dir, db } = fixture();
    const noState = join(eventsDir(), 'no-state');
    const noDb = join(eventsDir(), 'no-events.db');
    expect(
      new SessionOrderIndex({ stateDir: noState, eventsDb: db }).lookup()('execute', 'ex-in'),
    ).toBeUndefined();
    expect(
      new SessionOrderIndex({ stateDir: dir, eventsDb: noDb }).lookup()('execute', 'ex-in'),
    ).toBeUndefined();
    expect(existsSync(noState)).toBe(false);
    expect(existsSync(noDb)).toBe(false);
    expect(existsSync(`${noDb}-wal`)).toBe(false);
  });

  it('상태 저장소를 못 되감으면 빈 색인으로 두고 이유를 stderr에 남긴다', () => {
    const { dir, db } = fixture();
    writeFileSync(join(dir, BASE_FILE), '{');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const lookup = new SessionOrderIndex({ stateDir: dir, eventsDb: db }).lookup();
      expect(lookup('execute', 'ex-in')).toBeUndefined();
      expect(err.mock.calls.map((c) => c.join(' ')).join('\n')).toContain(
        '주문 보기 색인을 못 만들었어요',
      );
    } finally {
      err.mockRestore();
    }
  });

  it('찾기만 하고 상태 저장소 파일은 바꾸지 않는다', () => {
    const { dir, db } = fixture();
    const before = snapshotTree(dir);
    const index = new SessionOrderIndex({ stateDir: dir, eventsDb: db });
    index.stamp();
    index.lookup()('execute', 'ex-in');
    expect(snapshotTree(dir)).toEqual(before);
  });
});
