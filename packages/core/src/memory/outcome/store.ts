import { withFileLock } from '../../core/file-lock.js';
import { isPlainObject, readJsonOrQuarantine, writeJsonAtomic } from '../../core/json-file.js';
import { log } from '../../core/log.js';
import { assertTestWritable } from '../test-write-guard.js';
import { OUTCOME_SCHEMA_VERSION, type ExecutionRecord, type OutcomeFile } from './types.js';

function isOutcomeFile(value: unknown): boolean {
  return (
    isPlainObject(value) &&
    (value['executions'] === undefined || isPlainObject(value['executions'])) &&
    (value['outcomes'] === undefined || isPlainObject(value['outcomes']))
  );
}

function emptyFile(): OutcomeFile {
  return { schemaVersion: OUTCOME_SCHEMA_VERSION, executions: {} };
}

function load(path: string, options: { quarantine: boolean }): OutcomeFile {
  const raw = readJsonOrQuarantine(path, isOutcomeFile, options) as
    | Partial<OutcomeFile>
    | undefined;
  return { ...emptyFile(), ...raw };
}

/** 기록 파일을 읽는다. 없거나 깨졌거나 못 읽으면 빈 기록이다. 깨진 파일은 옮기지 않는다 */
export function readOutcomeFile(path: string): OutcomeFile {
  try {
    return load(path, { quarantine: false });
  } catch (e) {
    log(`${path}를 읽지 못했어요:`, e);
    return emptyFile();
  }
}

/** withFileLock이 기본으로 기다리는 시간과 같다 */
const LOCK_WAIT_MS = 2_000;

export interface LockLimit {
  /** 잠금 하나를 기다리는 상한. 기본은 2초이고 deadline을 줘도 이보다 오래 기다리지 않는다 */
  lockWaitMs?: number;
  /** 이 시각(epoch ms)이 지나면 더 안 기다린다. 이미 지났어도 비어 있는 잠금은 잡는다 */
  deadline?: number;
}

function lockWait({ lockWaitMs, deadline }: LockLimit): { waitMs?: number } {
  if (deadline === undefined) return lockWaitMs === undefined ? {} : { waitMs: lockWaitMs };
  const left = Math.max(0, deadline - Date.now());
  return { waitMs: Math.min(lockWaitMs ?? LOCK_WAIT_MS, left) };
}

/**
 * 잠금을 쥔 채 기록 파일을 읽고 고쳐 쓴다. 깨진 파일은 옆으로 옮기고 빈 기록에서 시작한다.
 * 잠금을 못 잡거나 쓰기가 실패하면 던진다
 *
 * @param mutate 받은 객체를 직접 고친다. `false`를 돌려주면 안 쓴다
 */
export function updateOutcomeFile(
  path: string,
  mutate: (file: OutcomeFile) => void | false,
  limit: LockLimit = {},
): OutcomeFile {
  // 잠금이 부모 폴더부터 만들어서 그 전에 확인한다
  assertTestWritable(path);
  return withFileLock(
    `${path}.lock`,
    ({ stillMine }) => {
      const file = load(path, { quarantine: true });
      if (mutate(file) === false) return file;
      if (!stillMine()) throw new Error('기록 파일 잠금을 뺏겨서 안 썼어요');
      writeJsonAtomic(path, file);
      return file;
    },
    {
      busyMessage: '기록 파일이 잠겨 있어서 못 고쳤어요',
      ...lockWait(limit),
    },
  );
}

interface UpsertOptions extends LockLimit {
  /** 이번에 알아내지 못한 칸. 앞서 적은 기록이 있으면 그 값을 남긴다 */
  keep?: readonly ('branch' | 'worktreePath')[];
}

/**
 * 실행 기록 한 건을 넣는다. 같은 세션의 기록이 있으면 `snapshotAt`이 늦은 쪽만 남긴다.
 * 다른 세션의 기록은 건드리지 않는다
 */
export function upsertExecutionRecord(
  path: string,
  record: ExecutionRecord,
  { keep = [], ...limit }: UpsertOptions = {},
): OutcomeFile {
  return updateOutcomeFile(
    path,
    (file) => {
      const current = file.executions[record.executeSessionId];
      if (current && current.snapshotAt > record.snapshotAt) return false;
      file.executions[record.executeSessionId] = current
        ? mergeRecord(current, record, keep)
        : record;
    },
    limit,
  );
}

// 실행 시작은 세션당 한 번이다. 바뀐 파일이 많은 레포는 서버가 다시 뜨면 기준점을 잃어서 처음 적은 값을 남긴다.
// 점수도 마찬가지다. 막힌 태스크에 사람이 답하면 세션에서 평가가 지워져서 앞서 적은 점수가 유일한 기록이다.
// current를 먼저 펴는 건 다른 버전이 이 기록에 더한 칸을 지우지 않으려는 것이다
function mergeRecord(
  current: ExecutionRecord,
  record: ExecutionRecord,
  keep: NonNullable<UpsertOptions['keep']>,
): ExecutionRecord {
  const { finalScore, goalAlignment } = record.finalScore === null ? current : record;
  return {
    ...current,
    ...record,
    ...Object.fromEntries(
      keep.filter((key) => current[key] !== undefined).map((key) => [key, current[key]]),
    ),
    firstScore: current.firstScore ?? record.firstScore,
    finalScore,
    goalAlignment,
    startedAt: current.startedAt,
    baselineHead: current.baselineHead ?? record.baselineHead,
  };
}
