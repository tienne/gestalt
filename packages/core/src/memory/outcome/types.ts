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
  /** detached HEAD면 null. 실행 시작의 시간 상한에 걸려 못 읽었으면 칸이 없다 */
  branch?: string | null;
  /** 실행을 시작할 때의 HEAD. 커밋이 없거나 기준점을 못 잡았으면 null */
  baselineHead: string | null;
  /** 태스크가 바꿨다고 보고한 파일. 레포 상대 경로로 200개까지 */
  files: string[];
  /** 200개에서 자르기 전의 파일 수. `files`보다 크면 목록이 잘린 것이다 */
  fileCount: number;
  snapshotAt: string;
}

/** 커밋을 스펙에 이은 근거. 앞에 적은 것이 우선이다 */
export type OutcomeLinkMethod = 'trailer' | 'local_pr' | 'time_and_files';

export interface LinkedCommit {
  sha: string;
  /** 기본 브랜치의 첫 부모 줄에서 이 커밋을 처음 담은 커밋. 스쿼시로 머지했으면 자기 자신이다 */
  mergeSha: string;
  mergedAt: string;
}

/** 스펙과 기본 브랜치 커밋을 이은 결과 */
export interface OutcomeLink {
  method: OutcomeLinkMethod;
  /** 시각과 파일로 짐작한 연결만 inferred다 */
  confidence: 'exact' | 'inferred';
  /** 머지된 순서. 비어 있지 않다 */
  commits: LinkedCommit[];
}

/** 스펙 번호가 같은 로컬 PR들의 리뷰 수치 합계 */
export interface ReviewSummary {
  prCount: number;
  rounds: number;
  threads: number;
  changeRequests: number;
  unresolvedAtMerge: number;
}

/** 관찰 기간에 기본 브랜치로 들어온 커밋 중 이 스펙의 작업을 다시 손댄 것 */
export interface ReworkSummary {
  /** 연결된 커밋을 되돌린 커밋 수 */
  reverts: number;
  /** 연결된 커밋이 바꾼 파일을 고친 fix 커밋 수. 이 스펙 때문인지는 확실하지 않다 */
  fixCandidates: number;
}

/**
 * - unmerged: 기본 브랜치에 이어진 커밋이 없다
 * - observing: 머지됐고 관찰 기간이 안 끝났거나 끝난 뒤 아직 수치를 안 셌다
 * - final: 관찰 기간이 끝나 수치를 확정했다
 * - expired: 마지막 스냅샷 뒤 90일이 지나도록 이어진 커밋이 없다
 */
export type SpecOutcomeStatus = 'unmerged' | 'observing' | 'final' | 'expired';

/** 스펙 하나가 머지된 뒤의 결과. 스펙을 여러 번 실행했어도 한 건이다 */
export interface SpecOutcome {
  specId: string;
  status: SpecOutcomeStatus;
  executeSessionIds: string[];
  link: OutcomeLink | null;
  firstMergedAt: string | null;
  lastMergedAt: string | null;
  observeUntil: string | null;
  windowDays: number;
  /** 아직 안 셌거나 로컬 PR을 조회하지 않았으면 null */
  review: ReviewSummary | null;
  /** 아직 안 셌으면 null */
  rework: ReworkSummary | null;
  /** review와 rework를 센 시각 */
  countedAt: string | null;
  /** 연결과 상태를 마지막으로 갱신한 시각 */
  collectedAt: string;
}

/** 수집기가 읽는 로컬 PR 한 건. 이름과 본문, 경로는 싣지 않는다 */
export interface LocalPrOutcome {
  specId: string;
  baseSha: string;
  headSha: string;
  /** 머지 안 된 PR은 null */
  mergeSha: string | null;
  rounds: number;
  threads: number;
  changeRequests: number;
  /** 머지 안 된 PR은 0 */
  unresolvedAtMerge: number;
}

/** 스펙 번호가 `specIds`에 든 로컬 PR 조회. core는 local-pr를 import하지 않으므로 앱이 끼운다 */
export type LocalPrOutcomeLookup = (
  repoRoot: string,
  specIds: readonly string[],
  options?: LocalPrLookupOptions,
) => LocalPrOutcome[];

export interface LocalPrLookupOptions {
  /** 이 시각(epoch ms)이 지나면 일부만 돌려주지 않고 던진다. 동기 조회라 AbortSignal로는 못 끊는다 */
  deadline?: number;
}

/**
 * 레포 하나의 워크트리들이 함께 쓰는 기록 파일(`.gestalt/outcomes.json`).
 * 여기 없는 칸을 다른 버전이 써 뒀으면 고쳐 쓸 때 그대로 둔다. 새 칸은 optional로 더한다
 */
export interface OutcomeFile {
  schemaVersion: number;
  /** 키는 executeSessionId */
  executions: Record<string, ExecutionRecord>;
  /** 키는 specId */
  outcomes?: Record<string, SpecOutcome>;
  /** 마지막으로 훑은 기본 브랜치 ref */
  scannedRef?: string;
  /** 여기까지의 커밋은 모든 대상 스펙에 이어 봤다 */
  scannedTip?: string;
  lastCollectAt?: string;
  /** 마지막 수집이 실패한 이유 한 줄. 성공하면 지운다 */
  lastCollectError?: string;
}
