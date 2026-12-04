import { existsSync } from 'node:fs';
import { gestaltPath } from '#core/core/home.js';
import { EventStore } from '#core/events/store.js';
import type { ExecuteSession, InterviewSession } from '#core/core/types.js';
import { ExecuteSessionRepository } from '#engine/execute/repository.js';
import { InterviewSessionRepository } from '#engine/interview/repository.js';
import { listSpecRecords, type SpecRecord } from '#engine/spec/repository.js';

/** trail이 읽는 db. GESTALT_HOME을 따르고 레포 안 .gestalt/events.db는 보지 않는다 */
export function trailDbPath(): string {
  return gestaltPath('events.db');
}

/**
 * db를 읽기 전용으로 연다. 파일이 없으면 만들지 않고 null을 돌려준다.
 * 읽기 전용 연결이라 디렉토리 생성과 WAL 전환, 테이블 생성이 일어나지 않는다
 */
export function openTrailStore(dbPath: string = trailDbPath()): EventStore | null {
  if (!existsSync(dbPath)) return null;
  return new EventStore(dbPath, { readOnly: true });
}

export interface TrailData {
  executes: ExecuteSession[];
  interviews: InterviewSession[];
  specs: SpecRecord[];
}

export function emptyTrailData(): TrailData {
  return { executes: [], interviews: [], specs: [] };
}

/** engine의 복원 경로로 세 종류 세션을 전부 읽는다 */
export function loadTrailData(store: EventStore): TrailData {
  return {
    executes: new ExecuteSessionRepository(store).reconstructAll(),
    interviews: new InterviewSessionRepository(store).reconstructAll(),
    specs: listSpecRecords(store),
  };
}
