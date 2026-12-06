import { existsSync, realpathSync } from 'node:fs';
import type {
  DomainEvent,
  ExecuteSession,
  InterviewSession,
  SessionOrigin,
} from '#core/core/types.js';
import { EventStore, type IEventStore } from '#core/events/store.js';
import { ExecuteSessionRepository } from '#engine/execute/repository.js';
import { InterviewSessionRepository } from '#engine/interview/repository.js';
import { listSpecRecords, type SpecRecord } from '#engine/spec/repository.js';
import type { ShipRound } from '#design-system/ui/blick/stage-canvas.js';
import { statKey } from './store.js';
import type { Worker } from './types.js';

/**
 * 주문 상세의 단계 캔버스가 읽는 로컬 출처. 전부 읽기 전용이다.
 * - events.db: interview와 spec의 질문 답변, execute 세션
 * - 레포의 .gestalt/reviews.db: ship 리뷰 라운드. conductor는 local-pr를 부르지 못해서 앱이 reader를 넣어 준다
 * CI는 컨덕터 저장소의 워커 체크포인트에 들어 있어서 여기서 따로 읽지 않는다.
 * 파일이 없으면 만들지 않고 없는 대로 돌려준다. 화면은 그 자리를 '모름'으로 그린다
 */

export interface StageSessions {
  executes: ExecuteSession[];
  interviews: InterviewSession[];
  specs: SpecRecord[];
  /** 실행 세션 id별 마지막 이벤트. 활동 패널이 Blick과 같은 값을 쓰게 한다 */
  lastEvent: Map<string, { lastEventType: string; lastEventAt: string }>;
}

/**
 * 레포의 로컬 PR 리뷰 기록을 읽는 자리. 앱이 local-pr 저장소로 구현해 넣는다.
 * repoRoot에는 설정의 repoPaths 값을 그대로 넘기고 repoPaths 밖 레포면 워커 워크트리 경로를 넘긴다.
 * 구현은 repoPaths 값과 같은 경로만 레포 체크아웃으로 믿고 나머지는 git worktree add로 만든 자리일 때만 읽는다.
 * 그래서 repoPaths 레포를 실경로처럼 다른 꼴로 넘기면 워커 워크트리로 보고 '모름'이 된다
 */
export interface ReviewRoundsReader {
  /** reviews.db가 바뀌었는지 가르는 값. 화면 스탬프에 섞는다. db가 없으면 '-'다 */
  stamp(repoRoot: string): string;
  /** 이 브랜치에서 올린 로컬 PR 중 가장 늦게 바뀐 것의 라운드. db나 PR이 없으면 null이다 */
  rounds(repoRoot: string, branch: string): ShipRound[] | null;
}

/** WAL은 체크포인트 뒤 0바이트로 남기도 해서 없는 것과 같게 본다 */
function walKey(path: string): string {
  const key = statKey(path);
  return key.split(':')[1] === '0' ? '-' : key;
}

/** sqlite 파일이 바뀌었는지 가르는 값. 본 파일과 WAL을 같이 본다. 파일이 없으면 만들지 않고 '-'로 둔다 */
export function dbStamp(dbPath: string): string {
  return `${statKey(dbPath)}|${walKey(`${dbPath}-wal`)}`;
}

/**
 * execute 이벤트를 한 번 읽어 둔 맵으로 답하는 저장소. ExecuteSessionRepository가 세션마다 replay를 불러
 * 같은 테이블을 세션 수만큼 다시 읽지 않게 한다. 다른 종류는 바탕 저장소로 넘기고 append와 emit은 던진다
 */
export class PreloadedExecute implements IEventStore {
  constructor(
    private readonly base: IEventStore,
    private readonly execute: Map<string, DomainEvent[]>,
  ) {}

  append(): never {
    throw new Error('단계 캔버스 저장소는 읽기 전용이에요');
  }
  emit(): never {
    throw new Error('단계 캔버스 저장소는 읽기 전용이에요');
  }
  getByAggregate(type: string, id: string): DomainEvent[] {
    return type === 'execute' ? (this.execute.get(id) ?? []) : this.base.getByAggregate(type, id);
  }
  replay(type: string, id: string): DomainEvent[] {
    return this.getByAggregate(type, id);
  }
  countByAggregate(type: string, id: string): number {
    return type === 'execute'
      ? (this.execute.get(id)?.length ?? 0)
      : this.base.countByAggregate(type, id);
  }
  listAggregates(type: string): string[] {
    return type === 'execute' ? [...this.execute.keys()] : this.base.listAggregates(type);
  }
  getAllByAggregateType(type: string): Map<string, DomainEvent[]> {
    return type === 'execute' ? this.execute : this.base.getAllByAggregateType(type);
  }
  /** 바탕 저장소는 연 쪽이 닫는다 */
  close(): void {}
}

/**
 * events.db를 읽기 전용으로 열어 세션을 모은다. 파일이 없거나 못 읽으면 null이다.
 * 읽기 전용 연결이라 파일이 없을 때 만들지 않고 있는 db의 저널을 WAL로 바꾸지 않는다.
 * 테이블을 만들지 않는 건 packages/core/tests/unit/events/store-read-only.test.ts가 본다
 */
export function readStageSessions(dbPath: string): StageSessions | null {
  if (!existsSync(dbPath)) return null;
  let store: EventStore | undefined;
  try {
    store = new EventStore(dbPath, { readOnly: true });
    const lastEvent: StageSessions['lastEvent'] = new Map();
    const execute = store.getAllByAggregateType('execute');
    for (const [id, events] of execute) {
      const last = events.at(-1);
      if (last) lastEvent.set(id, { lastEventType: last.eventType, lastEventAt: last.timestamp });
    }
    return {
      executes: new ExecuteSessionRepository(new PreloadedExecute(store, execute)).reconstructAll(),
      interviews: new InterviewSessionRepository(store).reconstructAll(),
      specs: listSpecRecords(store),
      lastEvent,
    };
  } catch {
    // 다른 프로세스가 쓰는 중이거나 스키마가 달라 못 읽으면 이번 화면은 '모름'으로 그린다
    return null;
  } finally {
    store?.close();
  }
}

/**
 * 워커 하나가 세션을 남겼을 자리. 워크트리는 링크 경로와 실제 경로를 둘 다 둔다.
 * until은 같은 워크트리에서 다음 워커가 뜬 시각이다. 그 뒤에 시작한 세션은 이 워커 것이 아니다
 */
export interface WorkerPlace {
  worker: Worker;
  paths: Set<string>;
  until?: string;
}

/**
 * 워커마다 같은 워크트리를 다음에 쓰기 시작한 워커의 시작 시각. 다른 주문의 워커도 본다.
 * 경로는 링크와 실경로 중 하나만 겹쳐도 같은 워크트리로 본다. 다음 워커가 없으면 맵에 넣지 않는다
 */
export function nextWorkerStarts(
  workers: readonly Worker[],
  pathsOf: (w: Worker) => ReadonlySet<string>,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const w of workers) {
    const mine = pathsOf(w);
    let until: string | undefined;
    for (const n of workers) {
      if (n.startedAt <= w.startedAt || (until && n.startedAt >= until)) continue;
      for (const p of pathsOf(n)) {
        if (mine.has(p)) {
          until = n.startedAt;
          break;
        }
      }
    }
    if (until) out.set(w.id, until);
  }
  return out;
}

export function workerPlace(
  worker: Worker,
  worktree: string | undefined,
  until?: string,
): WorkerPlace {
  const paths = new Set<string>();
  if (worktree) {
    paths.add(worktree);
    try {
      paths.add(realpathSync(worktree));
    } catch {
      // 워크트리를 지웠으면 적힌 경로로만 맞춘다
    }
  }
  return { worker, paths, ...(until ? { until } : {}) };
}

/**
 * 세션이 이 워커 것인지 시작 시각으로 가른다. 같은 워크트리를 다음 주문이 다시 쓰기도 해서
 * 워커가 뜨기 전이나 다음 워커가 뜬 뒤에 시작한 세션은 빼고 본다
 */
function placedIn(
  origin: SessionOrigin | undefined,
  startedAt: string,
  place: WorkerPlace,
): boolean {
  const wt = origin?.worktreePath;
  if (!wt || !place.paths.has(wt) || startedAt < place.worker.startedAt) return false;
  return !place.until || startedAt < place.until;
}

function latest<T>(items: readonly T[], at: (t: T) => string): T | undefined {
  let best: T | undefined;
  for (const it of items) if (!best || at(it) > at(best)) best = it;
  return best;
}

/** 세션 목록마다 id 맵을 한 번만 만든다. 서버는 events.db가 바뀔 때만 목록을 새로 읽는다 */
const executeIds = new WeakMap<StageSessions, Map<string, ExecuteSession>>();

function executeById(sessions: StageSessions): Map<string, ExecuteSession> {
  let byId = executeIds.get(sessions);
  if (!byId) {
    byId = new Map(sessions.executes.map((e) => [e.sessionId, e]));
    executeIds.set(sessions, byId);
  }
  return byId;
}

/**
 * 주문의 워커가 돌린 실행 세션. 최신 워커부터 본다.
 * 계획 주문은 plan load가 conductor-<워커 id>로 세션을 만들어 그 id를 먼저 찾고 없으면 워크트리가 같은 세션 중
 * 가장 늦게 바뀐 것을 쓴다. 둘 다 없으면 undefined이고 화면은 '모름'으로 그린다
 */
export function findExecuteSession(
  sessions: StageSessions,
  places: readonly WorkerPlace[],
): ExecuteSession | undefined {
  const byId = executeById(sessions);
  for (const place of places) {
    const named = byId.get(`conductor-${place.worker.id}`);
    if (named) return named;
    const found = latest(
      sessions.executes.filter((e) => placedIn(e.origin, e.createdAt, place)),
      (e) => e.updatedAt,
    );
    if (found) return found;
  }
  return undefined;
}

/** 실행 전 단계(인터뷰만 했거나 스펙까지만 간 주문)의 세션을 워크트리로 찾는다 */
export function findInterview(
  sessions: StageSessions,
  places: readonly WorkerPlace[],
): InterviewSession | undefined {
  for (const place of places) {
    const found = latest(
      sessions.interviews.filter((i) => placedIn(i.origin, i.createdAt, place)),
      (i) => i.updatedAt,
    );
    if (found) return found;
  }
  return undefined;
}

export function findSpec(
  sessions: StageSessions,
  places: readonly WorkerPlace[],
): SpecRecord | undefined {
  for (const place of places) {
    const found = latest(
      sessions.specs.filter((s) => placedIn(s.origin, s.generatedAt, place)),
      (s) => s.generatedAt,
    );
    if (found) return found;
  }
  return undefined;
}

/** Blick 목록 행의 종류와 같은 이름이다 */
export type SessionKind = 'execute' | 'spec' | 'interview';

export const sessionOrderKey = (kind: SessionKind, id: string): string => `${kind}:${id}`;

/** 세션 색인에 넘기는 주문 하나. 워커 자리는 최신 워커가 앞이 아니어도 된다 */
export interface SessionOrderInput {
  orderId: string;
  places: readonly WorkerPlace[];
}

interface WorktreeSessions {
  executes: ExecuteSession[];
  interviews: InterviewSession[];
  specs: SpecRecord[];
}

/** 세션을 시작한 워크트리 경로로 묶는다. 워커 자리는 자기 경로의 묶음만 보면 된다 */
function sessionsByWorktree(sessions: StageSessions): Map<string, WorktreeSessions> {
  const groups = new Map<string, WorktreeSessions>();
  const group = (wt: string | undefined): WorktreeSessions | undefined => {
    if (!wt) return undefined;
    let g = groups.get(wt);
    if (!g) {
      g = { executes: [], interviews: [], specs: [] };
      groups.set(wt, g);
    }
    return g;
  };
  for (const e of sessions.executes) group(e.origin?.worktreePath)?.executes.push(e);
  for (const i of sessions.interviews) group(i.origin?.worktreePath)?.interviews.push(i);
  for (const r of sessions.specs) group(r.origin?.worktreePath)?.specs.push(r);
  return groups;
}

/**
 * 컨덕터 워커가 시작한 세션마다 그 주문 id. 키는 sessionOrderKey다. Blick의 '주문 보기' 링크가 쓴다.
 * 근거는 단계 캔버스와 같다. plan load가 만든 conductor-<워커 id> 실행 세션이거나 워커의 워크트리에서
 * 워커가 뜬 뒤(같은 워크트리를 다음 워커가 쓰기 전)에 시작한 세션이다. 둘 다 아니면 컨덕터 밖 세션이라 맵에 없다.
 * 재개해서 워커가 여럿인 주문은 워커마다 다 본다. 두 주문에 다 걸리면 더 늦게 뜬 워커의 주문을 쓴다
 */
export function sessionOrders(
  sessions: StageSessions,
  orders: readonly SessionOrderInput[],
): Map<string, string> {
  const found = new Map<string, { orderId: string; at: string }>();
  const put = (key: string, orderId: string, at: string) => {
    const prev = found.get(key);
    if (!prev || at > prev.at) found.set(key, { orderId, at });
  };
  const byId = executeById(sessions);
  const byWorktree = sessionsByWorktree(sessions);
  for (const { orderId, places } of orders) {
    for (const place of places) {
      const at = place.worker.startedAt;
      const named = byId.get(`conductor-${place.worker.id}`);
      if (named) put(sessionOrderKey('execute', named.sessionId), orderId, at);
      for (const path of place.paths) {
        const g = byWorktree.get(path);
        if (!g) continue;
        for (const e of g.executes) {
          if (placedIn(e.origin, e.createdAt, place))
            put(sessionOrderKey('execute', e.sessionId), orderId, at);
        }
        for (const i of g.interviews) {
          if (placedIn(i.origin, i.createdAt, place))
            put(sessionOrderKey('interview', i.sessionId), orderId, at);
        }
        for (const r of g.specs) {
          if (placedIn(r.origin, r.generatedAt, place))
            put(sessionOrderKey('spec', r.spec.metadata.specId), orderId, at);
        }
      }
    }
  }
  return new Map([...found].map(([key, v]) => [key, v.orderId]));
}
