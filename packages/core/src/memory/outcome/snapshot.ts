import type { ExecutionRecord, ExecutionRecordStatus } from './types.js';

const GOAL_MAX_LENGTH = 200;
/** 실행 기록에 남기는 파일 수의 상한 */
export const FILE_LIMIT = 200;

interface EvaluationScores {
  overallScore: number;
  goalAlignment: number;
}

/** 스냅샷에 담을 세션 값 */
export interface ExecutionSnapshotInput {
  executeSessionId: string;
  specId: string;
  goal: string;
  resolutionScore?: number | null;
  startedAt: string;
  evolveGenerations: number;
  /** evolve로 스펙을 고치기 직전마다 남긴 점수. 오래된 것부터 */
  previousScores: readonly number[];
  evaluation?: EvaluationScores;
  terminationReason?: string;
  taskStatuses: readonly string[];
  worktreePath: string;
  branch?: string;
  baselineHead?: string | null;
  /** 레포 상대 경로. 겹쳐도 된다 */
  files: readonly string[];
  /** 기본은 지금 */
  snapshotAt?: string;
}

function recordStatus({
  terminationReason,
  evaluation,
}: ExecutionSnapshotInput): ExecutionRecordStatus {
  if (terminationReason) return 'terminated';
  return evaluation ? 'evaluated' : 'running';
}

// 문자 단위로 잘라야 이모지가 반으로 갈리지 않는다
function foldGoal(goal: string): string {
  return Array.from(goal.replace(/\s+/g, ' ').trim()).slice(0, GOAL_MAX_LENGTH).join('');
}

/** 세션 값으로 실행 기록 한 건을 만든다 */
export function buildExecutionRecord(input: ExecutionSnapshotInput): ExecutionRecord {
  const finalScore = input.evaluation?.overallScore ?? null;
  const files = [...new Set(input.files)];
  const countOf = (status: string) => input.taskStatuses.filter((s) => s === status).length;
  return {
    executeSessionId: input.executeSessionId,
    specId: input.specId,
    goal: foldGoal(input.goal),
    resolutionScore: input.resolutionScore ?? null,
    startedAt: input.startedAt,
    status: recordStatus(input),
    evolveGenerations: input.evolveGenerations,
    firstScore: input.previousScores[0] ?? finalScore,
    finalScore,
    goalAlignment: input.evaluation?.goalAlignment ?? null,
    terminationReason: input.terminationReason ?? null,
    completedTaskCount: countOf('completed'),
    failedTaskCount: countOf('failed'),
    worktreePath: input.worktreePath,
    branch: input.branch ?? null,
    baselineHead: input.baselineHead ?? null,
    files: files.slice(0, FILE_LIMIT),
    fileCount: files.length,
    snapshotAt: input.snapshotAt ?? new Date().toISOString(),
  };
}
