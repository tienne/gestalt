import { existsSync } from 'node:fs';
import { gestaltPath } from '#core/core/home.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import type { DomainEvent, ExecuteSession, InterviewSession } from '#core/core/types.js';
import { ExecuteSessionRepository } from '#engine/execute/repository.js';
import { InterviewSessionRepository } from '#engine/interview/repository.js';
import { listSpecRecords, type SpecRecord } from '#engine/spec/repository.js';

/** blick이 읽는 db. GESTALT_HOME을 따르고 레포 안 .gestalt/events.db는 보지 않는다 */
export function blickDbPath(): string {
  return gestaltPath('events.db');
}

/** 구조 그림 화면 상태를 레포별 파일로 두는 자리. GESTALT_HOME을 따른다 */
export function blickProjectionDir(): string {
  return gestaltPath('blick', 'projections');
}

/**
 * db를 읽기 전용으로 연다. 파일이 없으면 만들지 않고 null을 돌려준다.
 * 읽기 전용 연결이라 디렉토리 생성과 WAL 전환, 테이블 생성이 일어나지 않는다
 */
export function openBlickStore(dbPath: string = blickDbPath()): EventStore | null {
  if (!existsSync(dbPath)) return null;
  return new EventStore(dbPath, { readOnly: true });
}

/** 세션 상태로 복원되지 않아 이벤트에서 따로 뽑는 실행 세션 정보 */
export interface ExecuteActivity {
  lastEventType: string;
  lastEventAt: string;
  /** Evolve가 다시 실행시킨 태스크와 그때의 세대. 같은 태스크가 여러 번 돌았으면 마지막 세대다 */
  taskGeneration: Record<string, number>;
}

export interface BlickData {
  executes: ExecuteSession[];
  interviews: InterviewSession[];
  specs: SpecRecord[];
  /** 실행 세션 ID별. 손으로 만든 데이터에는 없을 수 있다 */
  activity?: Record<string, ExecuteActivity>;
}

export function emptyBlickData(): BlickData {
  return { executes: [], interviews: [], specs: [], activity: {} };
}

/** engine의 복원 경로로 세 종류 세션을 전부 읽는다 */
export function loadBlickData(store: EventStore): BlickData {
  return {
    executes: new ExecuteSessionRepository(store).reconstructAll(),
    interviews: new InterviewSessionRepository(store).reconstructAll(),
    specs: listSpecRecords(store),
    activity: readExecuteActivity(store.getAllByAggregateType('execute')),
  };
}

export function readExecuteActivity(
  byId: Map<string, DomainEvent[]>,
): Record<string, ExecuteActivity> {
  const out: Record<string, ExecuteActivity> = {};
  for (const [id, events] of byId) {
    const last = events.at(-1);
    if (!last) continue;
    const taskGeneration: Record<string, number> = {};
    let generation = 0;
    for (const event of events) {
      const payload = (event.payload ?? {}) as Record<string, unknown>;
      if (event.eventType === EventType.EVOLVE_SPEC_PATCHED) {
        if (typeof payload.generation === 'number') generation = payload.generation;
      } else if (event.eventType === EventType.EVOLVE_RE_EXECUTION_STARTED) {
        const ids = Array.isArray(payload.taskIds) ? payload.taskIds : [];
        for (const taskId of ids)
          if (typeof taskId === 'string') taskGeneration[taskId] = generation;
      }
    }
    out[id] = { lastEventType: last.eventType, lastEventAt: last.timestamp, taskGeneration };
  }
  return out;
}
