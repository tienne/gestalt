import { existsSync, realpathSync } from 'node:fs';
import type { ExecuteSession, InterviewSession, SessionOrigin } from '#core/core/types.js';
import { EventStore } from '#core/events/store.js';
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

/** 레포의 로컬 PR 리뷰 기록을 읽는 자리. 앱이 local-pr 저장소로 구현해 넣는다 */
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
 * events.db를 읽기 전용으로 열어 세션을 모은다. 파일이 없거나 못 읽으면 null이다.
 * 읽기 전용 연결이라 디렉토리 생성과 WAL 전환, 테이블 생성이 일어나지 않는다
 */
export function readStageSessions(dbPath: string): StageSessions | null {
  if (!existsSync(dbPath)) return null;
  let store: EventStore | undefined;
  try {
    store = new EventStore(dbPath, { readOnly: true });
    const lastEvent: StageSessions['lastEvent'] = new Map();
    for (const [id, events] of store.getAllByAggregateType('execute')) {
      const last = events.at(-1);
      if (last) lastEvent.set(id, { lastEventType: last.eventType, lastEventAt: last.timestamp });
    }
    return {
      executes: new ExecuteSessionRepository(store).reconstructAll(),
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

/** 워커 하나가 세션을 남겼을 자리. 워크트리는 링크 경로와 실제 경로를 둘 다 둔다 */
export interface WorkerPlace {
  worker: Worker;
  paths: Set<string>;
}

export function workerPlace(worker: Worker, worktree: string | undefined): WorkerPlace {
  const paths = new Set<string>();
  if (worktree) {
    paths.add(worktree);
    try {
      paths.add(realpathSync(worktree));
    } catch {
      // 워크트리를 지웠으면 적힌 경로로만 맞춘다
    }
  }
  return { worker, paths };
}

function placedIn(origin: SessionOrigin | undefined, at: string, place: WorkerPlace): boolean {
  const wt = origin?.worktreePath;
  // 같은 워크트리를 다음 주문이 다시 쓰기도 해서 워커가 뜨기 전에 끝난 세션은 이 워커 것이 아니다
  return !!wt && place.paths.has(wt) && at >= place.worker.startedAt;
}

function latest<T>(items: readonly T[], at: (t: T) => string): T | undefined {
  let best: T | undefined;
  for (const it of items) if (!best || at(it) > at(best)) best = it;
  return best;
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
  const byId = new Map(sessions.executes.map((e) => [e.sessionId, e]));
  for (const place of places) {
    const named = byId.get(`conductor-${place.worker.id}`);
    if (named) return named;
    const found = latest(
      sessions.executes.filter((e) => placedIn(e.origin, e.updatedAt, place)),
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
      sessions.interviews.filter((i) => placedIn(i.origin, i.updatedAt, place)),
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
