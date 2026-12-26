export const OUTCOME_SCHEMA_VERSION = 1;

/** 실행 세션이 어디까지 갔는지. running은 아직 평가받지 않았다 */
export type ExecutionRecordStatus = 'running' | 'evaluated' | 'terminated';

/** 실행 세션 하나를 찍은 스냅샷. 쓸 때마다 세션에서 통째로 다시 만든다 */
export interface ExecutionRecord {
  executeSessionId: string;
  specId: string;
  /** 한 줄로 접어 200자까지 자른 목표 */
  goal: string;
  /** 스펙의 해상도 점수. 점수 없이 만든 텍스트 스펙은 null */
  resolutionScore: number | null;
  startedAt: string;
  status: ExecutionRecordStatus;
  evolveGenerations: number;
  /** 처음 받은 평가 점수. 한 번도 평가를 안 받았으면 null */
  firstScore: number | null;
  /** 마지막으로 받은 평가 점수. 그 뒤 평가가 지워진 채 끝나도 남는다. 한 번도 평가를 안 받았으면 null */
  finalScore: number | null;
  goalAlignment: number | null;
  terminationReason: string | null;
  completedTaskCount: number;
  failedTaskCount: number;
  worktreePath: string;
  /** detached HEAD면 null */
  branch: string | null;
  /** 실행을 시작할 때의 HEAD. 커밋이 없거나 기준점을 못 잡았으면 null */
  baselineHead: string | null;
  /** 태스크가 바꿨다고 보고한 파일. 레포 상대 경로로 200개까지 */
  files: string[];
  /** 200개에서 자르기 전의 파일 수. `files`보다 크면 목록이 잘린 것이다 */
  fileCount: number;
  snapshotAt: string;
}

/**
 * 레포 하나의 워크트리들이 함께 쓰는 기록 파일(`.gestalt/outcomes.json`).
 * 여기 없는 칸을 다른 버전이 써 뒀으면 고쳐 쓸 때 그대로 둔다. 새 칸은 optional로 더한다
 */
export interface OutcomeFile {
  schemaVersion: number;
  /** 키는 executeSessionId */
  executions: Record<string, ExecutionRecord>;
}
