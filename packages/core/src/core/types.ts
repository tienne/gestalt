import type { RiskAssessment } from './risk-assessment.js';
import type { StructureChangeSummary } from './structure-summary.js';

// ─── Gestalt Principles ─────────────────────────────────────────
export enum GestaltPrinciple {
  /** 폐쇄성: 불완전한 정보를 완성하려는 경향. 명시되지 않은 암묵적 요구사항을 찾아낸다. */
  CLOSURE = 'closure',
  /** 근접성: 가까이 있는 요소를 하나의 그룹으로 인식하는 경향. 관련된 요구사항끼리 자연스럽게 묶는다. */
  PROXIMITY = 'proximity',
  /** 유사성: 비슷한 요소를 같은 그룹으로 인식하는 경향. 요구사항 간 반복되는 패턴을 식별한다. */
  SIMILARITY = 'similarity',
  /** 전경 / 배경: 핵심(전경)과 부수적 요소(배경)를 분리하는 경향. MVP 범위와 선택사항을 구분한다. */
  FIGURE_GROUND = 'figure_ground',
  /** 연속성: 요소들이 일관된 방향으로 이어진다고 인식하는 경향. 요구사항 간 모순을 교차 검증한다. */
  CONTINUITY = 'continuity',
}

export interface ResolutionDimension {
  name: string;
  clarity: number; // 0.0-1.0
  weight: number;
  gestaltPrinciple: GestaltPrinciple;
  label: string; // Korean display name, e.g. "목표 명확성"
  improvementHint: string; // Dimension-specific hint for improving the score
}

export type ResolutionDimensionName =
  | 'goalClarity'
  | 'constraintClarity'
  | 'successCriteria'
  | 'priorityClarity'
  | 'contextClarity';

/**
 * 채점마다 서버가 세션 상태로 세는 신호. LLM에게 묻지 않는다.
 * 판정에는 아직 쓰지 않고 결과와 맞춰볼 후보로 기록만 한다.
 */
export interface ResolutionSignals {
  /** 답이 비어 있지 않은 라운드 수 */
  answeredRounds: number;
  /** 답을 보냈지만 공백뿐인 라운드 수. 답을 기다리는 마지막 라운드는 세지 않는다 */
  emptyRounds: number;
  /** "알아서", "나중에", "up to you" 같은 위임 답변으로 판정한 라운드 수 */
  deferredRounds: number;
  /** 점수가 0.8 이상인데 그 차원의 원칙으로 질문한 라운드가 하나도 없는 차원 */
  unaskedConfidentDimensions: ResolutionDimensionName[];
  /** 직전 채점보다 overall이 오른 폭. 내려가면 음수. 첫 채점이면 null */
  overallJump: number | null;
  /** 이 세션에서 지금까지 가장 크게 오른 폭. 아직 비교할 채점이 없으면 null */
  maxOverallJump: number | null;
  /** 모순 목록은 LLM이 쓴 텍스트라 서버가 센 신호와 섞지 않는다 */
  llmDerived: { contradictions: number };
  /** 다시 채점한 결과. 비교 대상은 다시 채점을 받은 시점의 최신 점수다. 안 했으면 없다. 이후 채점에도 이어진다 */
  rescore?: RescoreResult;
}

/** isolated: 인터뷰 맥락이 없는 채점자. same-context: 다시 채점 직전 점수를 매긴 대화에서 다시 채점 */
export type RescoreMode = 'isolated' | 'same-context';

export interface RescoreResult {
  mode: RescoreMode;
  /** 다시 채점한 점수의 overall */
  overall: number;
  /** 차원별 |다시 채점 직전 점수 - 다시 채점한 점수| 중 가장 큰 값 */
  maxDimensionSpread: number;
  /** 다시 채점 직전 점수에서 기준값 이상이었다가 다시 채점한 점수에서 아래로 떨어진 차원 */
  droppedDimensions: ResolutionDimensionName[];
}

export interface ResolutionScore {
  overall: number; // 0.0-1.0 (higher = clearer)
  dimensions: ResolutionDimension[];
  /** 준비 판정. 기본은 overall >= threshold다. interview.rescore가 gate면 다시 채점을 받기 전까지 false이고 다시 채점한 점수는 두 overall 중 낮은 쪽과 흔들림(RESCORE_SPREAD_LIMIT)으로 다시 정한다 */
  isReady: boolean;
  contradictions?: string[]; // Detected contradictions during interview
  /** isReady를 정할 때 쓴 기준값. 설정 연결 전에 저장된 이벤트에는 없다 */
  threshold?: number;
  /** 서버가 센 신호. 채점이 세션에 기록될 때 붙는다 */
  signals?: ResolutionSignals;
}

export interface GestaltAnalysis {
  principle: GestaltPrinciple;
  finding: string;
  /** LLM이 쓴 확신도. 판정에 쓰지 않고 값이 없으면 채우지 않는다 */
  confidence?: number;
}

// ─── Interview ──────────────────────────────────────────────────
export type InterviewStatus = 'in_progress' | 'completed' | 'aborted';
export type ProjectType = 'greenfield' | 'brownfield';

export interface InterviewRound {
  roundNumber: number;
  question: string;
  userResponse: string | null;
  gestaltFocus: GestaltPrinciple;
  timestamp: string;
  contradictions?: string[]; // 이 라운드 응답 채점 시 감지된 모순
}

export interface CompressedContext {
  summary: string;
  compressedAt: string;
  roundsCompressed: number;
}

export interface InterviewSession {
  sessionId: string;
  topic: string;
  status: InterviewStatus;
  projectType: ProjectType;
  rounds: InterviewRound[];
  resolutionScore: ResolutionScore | null;
  compressedContext?: CompressedContext;
  /** 해상도 임계값을 못 넘긴 채 force로 완료한 세션 */
  forcedComplete?: boolean;
  /** 시작 이벤트에 남긴 레포 정보. 옛 세션에는 없다 */
  origin?: SessionOrigin;
  createdAt: string;
  updatedAt: string;
}

/** 세션을 시작한 자리. 시작 이벤트 payload에는 세 필드가 펼쳐져 들어간다 */
export interface SessionOrigin {
  /** 메인 체크아웃 경로. 같은 레포의 워크트리끼리 같다 */
  repoRoot?: string;
  worktreePath?: string;
  branch?: string;
}

// ─── Spec ───────────────────────────────────────────────────────
export interface OntologyEntity {
  name: string;
  // MCP 입력 스키마가 둘 다 optional로 받아서 저장된 스펙에 빠져 있을 수 있다
  description?: string;
  attributes?: string[];
}

export interface OntologyRelation {
  from: string;
  to: string;
  type: string;
}

export interface OntologySchema {
  entities: OntologyEntity[];
  relations: OntologyRelation[];
}

export interface SpecMetadata {
  specId: string;
  interviewSessionId: string;
  resolutionScore: number | null;
  generatedAt: string;
}

/** AC를 무엇으로 확인하는가. test는 자동 테스트, command는 셸 명령, manual은 사람 판단 */
export const AC_VERIFY_BY = ['test', 'command', 'manual'] as const;
export type AcVerifyBy = (typeof AC_VERIFY_BY)[number];

/** command AC를 누가 판정하는가. exit-code는 종료 코드 0이면 충족, human은 사람이 출력을 보고 정한다 */
export const AC_JUDGE = ['exit-code', 'human'] as const;
export type AcJudge = (typeof AC_JUDGE)[number];

export interface AcCommandCheck {
  /** 셸 명령 한 줄. 줄바꿈이 없고 500자를 넘지 않는다 */
  run: string;
  judge: AcJudge;
}

/** 검증 방법과 그 내용. test의 check는 테스트 파일과 이름 패턴이고 manual에는 check가 없다 */
export type AcVerification =
  | { verifyBy: 'test'; check: string }
  | { verifyBy: 'command'; check: AcCommandCheck }
  | { verifyBy: 'manual'; check?: undefined };

/** 저장되는 수용 기준. id는 서버가 붙이고 evolve 패치를 거쳐도 유지된다 */
export type AcceptanceCriterion = {
  /** /^AC-[1-9]\d{0,14}$/ 꼴. 지운 id는 다시 쓰지 않는다 */
  id: string;
  criterion: string;
  /** 사람이 눈으로 봤다고 답해야 평가가 성공하는 AC. manual AC에만 있고 표시가 없으면 키도 없다 */
  humanEye?: true;
} & AcVerification;

/** 입력으로 받는 check. command의 check가 문자열로 오거나 judge가 빠져도 받아서 채운다 */
export type AcCheckInput = string | { run: string; judge?: AcJudge };

/**
 * 호스트나 LLM이 보내는 AC. 옛 스킬은 문자열을 보내고 새 스킬도 id와 verifyBy를 빼고 보낼 수 있다.
 * 저장하기 전에 AcceptanceCriterion으로 정규화한다.
 */
export type AcceptanceCriterionInput =
  | string
  | {
      id?: string;
      criterion: string;
      verifyBy?: AcVerifyBy;
      check?: AcCheckInput;
      humanEye?: true;
    };

/** 패치 전후 AC id 변화. modified는 id가 같고 criterion, verifyBy, check, humanEye 가운데 하나가 바뀐 AC다 */
export interface AcChanges {
  added: string[];
  removed: string[];
  modified: string[];
}

export interface Spec {
  version: string;
  goal: string;
  constraints: string[];
  acceptanceCriteria: AcceptanceCriterion[];
  ontologySchema: OntologySchema;
  gestaltAnalysis: GestaltAnalysis[];
  /** true면 버그 수정 스펙이다. 계획 단계가 재현 태스크를 맨 앞에 두라고 지시한다 */
  bugfix?: boolean;
  metadata: SpecMetadata;
}

// ─── Skills ─────────────────────────────────────────────────────
export interface SkillFrontmatter {
  name: string;
  version: string;
  description: string;
  triggers: string[];
  inputs: Record<string, SkillInput>;
  outputs: string[];
  /** 있으면 proactive-routing.md 스킬 표에 triggers와 함께 실린다 */
  routing?: { note?: string };
}

export interface SkillInput {
  type: string;
  required: boolean;
  description: string;
}

export interface SkillDefinition {
  frontmatter: SkillFrontmatter;
  body: string;
  filePath: string;
}

// ─── Execute ────────────────────────────────────────────────────
export type ExecuteStatus =
  | 'planning'
  | 'plan_complete'
  | 'executing'
  | 'awaiting_human'
  | 'completed'
  | 'failed';
export type TaskPriority = 'critical' | 'high' | 'medium' | 'low';
export type ACClassification = 'figure' | 'ground';

export interface ClassifiedAC {
  /** 계획을 세운 시점의 순번. evolve로 AC가 지워지면 현재 스펙의 순번과 어긋나므로 찾을 때는 acId를 쓴다 */
  acIndex: number;
  acId: string;
  acText: string;
  classification: ACClassification;
  priority: TaskPriority;
  reasoning: string;
}

export type TaskModel = 'haiku' | 'sonnet' | 'opus';

/** dependsOn 항목 하나의 근거. 앞 태스크가 만든 것을 실제로 써야 할 때만 의존이다 */
export interface DependencyEvidence {
  /** dependsOn에 적은 앞 태스크 */
  taskId: string;
  /** 앞 태스크가 만들거나 바꾸는 것 중 이 태스크가 쓰는 것. 앞 태스크 files의 경로를 쓰고 심볼은 `경로#이름`으로 붙인다 */
  uses: string[];
  reason: string;
}

export interface AtomicTask {
  taskId: string;
  title: string;
  description: string;
  sourceAC: number[];
  /** sourceAC와 같은 AC의 id. 옛 계획에는 없어서 optional이다 */
  sourceACIds?: string[];
  isImplicit: boolean;
  estimatedComplexity: 'low' | 'medium' | 'high';
  dependsOn: string[];
  /**
   * 이 태스크가 만들거나 고칠 파일(레포 루트 기준). 파일을 안 바꾸는 태스크는 빈 배열이다.
   * 옛 계획에는 없어서 optional이다. 없으면 의존 근거 검사가 그 의존을 건너뛴다.
   */
  files?: string[];
  /** dependsOn 항목마다 하나씩 다는 근거. files와 같은 이유로 optional이다 */
  dependencyEvidence?: DependencyEvidence[];
  /**
   * Legacy tier hint for Passthrough execution: haiku=frugal, sonnet=standard,
   * opus=frontier. Resolve through the connected host's tierModels before
   * spawning. Auto-assigned at plan completion based on complexity and intent.
   */
  model?: TaskModel;
}

export interface TaskGroup {
  groupId: string;
  name: string;
  domain: string;
  taskIds: string[];
  reasoning: string;
}

export interface DAGValidation {
  isValid: boolean;
  hasCycles: boolean;
  cycleDetails?: string[];
  hasConflicts: boolean;
  conflictDetails?: string[];
  topologicalOrder: string[];
  criticalPath: string[];
}

export interface FigureGroundResult {
  principle: 'figure_ground';
  classifiedACs: ClassifiedAC[];
}

export interface ClosureResult {
  principle: 'closure';
  atomicTasks: AtomicTask[];
}

export interface ProximityResult {
  principle: 'proximity';
  taskGroups: TaskGroup[];
}

/**
 * 계획이 만들겠다고 적은 구조. Evaluate가 구조 추출 비교 결과와 대조한다.
 * 칸을 비우면 그 칸은 대조하지 않는다. 빈 배열은 "하나도 안 만든다"는 뜻이다
 */
export interface PlannedStructure {
  /** 새로 만들 모듈(워크스페이스 패키지 같은 의존 단위) 이름 */
  modules?: string[];
  /** 새로 만들거나 이름을 바꿔 내놓을 공개 API 이름 */
  publicApi?: string[];
  /** 새로 생길 의존. from이 to에 기댄다 */
  dependencies?: { from: string; to: string }[];
}

/** 계획을 확정한 뒤 이유와 함께 더한 공개 API 이름. 원래 계획(plannedStructure.publicApi)은 안 고친다 */
export interface PublicApiAddition {
  name: string;
  reason: string;
  addedAt: string;
}

export interface ContinuityResult {
  principle: 'continuity';
  dagValidation: DAGValidation;
  plannedStructure?: PlannedStructure;
}

export type PlanningStepResult =
  | FigureGroundResult
  | ClosureResult
  | ProximityResult
  | ContinuityResult;

/** 호스트가 낸 계획 단계. AC를 순번과 id 중 하나로만 가리켜도 되고 서버가 나머지를 채워 저장한다 */
export type PlanningStepInput =
  | {
      principle: 'figure_ground';
      classifiedACs: (Omit<ClassifiedAC, 'acIndex' | 'acId'> & {
        acIndex?: number;
        acId?: string;
      })[];
    }
  | {
      principle: 'closure';
      atomicTasks: (Omit<AtomicTask, 'sourceAC'> & { sourceAC?: number[] })[];
    }
  | ProximityResult
  | ContinuityResult;

export interface ExecutionPlan {
  planId: string;
  specId: string;
  classifiedACs: ClassifiedAC[];
  atomicTasks: AtomicTask[];
  taskGroups: TaskGroup[];
  dagValidation: DAGValidation;
  parallelGroups: string[][];
  /** continuity 단계가 적은 계획 구조. 없으면 Evaluate가 구조 대조를 건너뛴다 */
  plannedStructure?: PlannedStructure;
  createdAt: string;
}

// ─── Execution Phase ────────────────────────────────────────────
export type TaskExecutionStatus = 'pending' | 'in_progress' | 'completed' | 'failed' | 'skipped';

export interface TaskExecutionResult {
  taskId: string;
  status: TaskExecutionStatus;
  output: string;
  artifacts: string[];
  /** 조사나 판단처럼 파일을 원래 안 바꾸는 태스크. artifacts가 비어 있을 때만 의미가 있다 */
  noCodeChange?: boolean;
  /** 보고에 빠졌거나 계획에 없던 파일을 바꾼 이유 */
  fileReasons?: FileReason[];
  /** 완료로 받을 때의 대조 결과. 서버가 채우고 목록은 잘려 있을 수 있다 */
  changeCheck?: ChangeCheck;
  /** 막힌 태스크를 사람이 끝낸 방식. manual은 직접 고침, skip은 건너뛰기다. 제출로 끝난 결과에는 없다 */
  personDecision?: 'manual' | 'skip';
}

export interface FileReason {
  path: string;
  reason: string;
}

/** 연속 실패로 센 사유의 종류. 실패를 세는 자리를 늘리면 여기에 더한다 */
export type TaskFailureKind = 'reported_failed' | 'verification_failed' | 'reason_missing';

/** 한 태스크가 마지막으로 성공한 뒤 이어진 실패 */
export interface TaskFailureStreak {
  count: number;
  lastKind: TaskFailureKind;
  lastReason: string;
}

/** 막힌 태스크를 두고 사람이 고르는 답 */
export type BlockedTaskChoice = 'retry' | 'manual' | 'skip' | 'abort';

/** 연속 실패로 태스크가 막힌 기록 하나. 풀린 뒤에도 이력으로 남는다 */
export interface TaskBlock {
  /** 막힐 때마다 다르다. 앞 막힘에 한 답이 다음 막힘의 답으로 읽히지 않게 한다 */
  blockId: string;
  taskId: string;
  failures: number;
  lastKind: TaskFailureKind;
  lastReason: string;
  blockedAt: string;
  /** 사람이 답하기 전에는 없다 */
  resolution?: {
    choice: BlockedTaskChoice;
    resolvedAt: string;
    /** 답한 명령을 돌린 폴더. 대기 파일에 직접 적은 답이면 없다 */
    answeredFrom?: string;
  };
}

/** 기준점(실행 시작이나 태스크별)에서 잡은 git 작업 트리. 완료 보고된 artifacts가 그 뒤로 바뀌었는지 비교한다 */
export interface WorkingTreeBaseline {
  /** git 최상위 디렉토리 */
  repoRoot: string;
  /** 상대 경로 artifacts를 풀 기준 디렉토리 (호스트가 넘긴 cwd) */
  cwd: string;
  /** 커밋이 하나도 없는 레포면 null */
  head: string | null;
  /** 기준점을 잡을 때 이미 HEAD와 달랐던 파일의 blob 해시. 지워진 상태였으면 null */
  dirty: Record<string, string | null>;
  capturedAt: string;
}

/** 기준점을 잡은 계기 */
export type TaskCheckpointReason =
  | 'execution_start'
  | 'task_recorded'
  | 're_execution_start'
  | 'task_unblocked';

/** 태스크를 견줄 기준점 하나. 태스크가 처음 착수 가능해진 때의 것을 그 태스크에 배정한다 */
export interface TaskCheckpoint {
  checkpointId: string;
  reason: TaskCheckpointReason;
  /** 이 기준점을 잡게 한 결과의 태스크. task_recorded에만 있다 */
  taskId?: string;
  /** 기준점을 잡은 워크트리(git 최상위 폴더). 없으면 처음 시작한 워크트리이거나 견줄 시작 기준이 하나도 없던 때의 기록이다 */
  worktree?: string;
  /** execution_start는 결과를 낸 워크트리의 시작 기준을 쓰고 배정할 태스크가 없는 기준점은 견줄 일이 없어 비어 있다 */
  baseline?: WorkingTreeBaseline;
  /** baseline을 못 쓰는 이유. 있으면 결과를 낸 워크트리의 시작 기준으로 견준다 */
  baselineSkipped?: BaselineSkipReason;
  /** 이때 착수할 수 있었거나 막혀 있던 태스크. 형제 태스크를 가릴 때 쓴다 */
  activeTaskIds: string[];
}

/** 무엇과 견줬는지. session이면 앞 태스크가 바꾼 파일도 섞여 보인다 */
export type BaselineScope = 'task' | 'session';

export interface ChangeCounts {
  changed: number;
  unreported: number;
  unplanned: number;
  shared: number;
}

/** 기준점 뒤로 실제로 바뀐 파일을 보고와 계획에 견준 결과. 경로는 레포 루트 기준이다 */
export interface ChangeCheck {
  baselineScope: BaselineScope;
  /** 형제 태스크가 바꿨을 수 있어 이유를 안 물은 파일이 있으면 shared */
  attribution: 'exclusive' | 'shared';
  /** 목록을 잘라도 그대로인 개수 */
  counts: ChangeCounts;
  changedFiles: string[];
  /** 보고에 없던 파일. 돌려보낸 뒤 이유를 적어 받은 파일도 남긴다 */
  unreportedFiles: string[];
  /** 계획의 files에 없는 파일. 이유를 적어 받은 파일도 든다. files가 없는 옛 계획이면 비어 있다 */
  unplannedFiles: string[];
  sharedFiles: string[];
  truncated?: true;
}

/** 이유를 받아야 하는 파일 */
export interface ReasonGap {
  path: string;
  cause: 'unreported' | 'unplanned';
  /** false면 artifacts에도 넣어야 한다 */
  reported: boolean;
}

export type ArtifactCheckStatus =
  | 'changed'
  | 'missing'
  | 'unchanged'
  | 'outside_repo'
  | 'ignored'
  | 'directory'
  | 'invalid_path'
  | 'not_regular_file';

export interface ArtifactCheck {
  path: string;
  status: ArtifactCheckStatus;
}

/**
 * 기준 트리 없이 실행하는 이유.
 * no_baseline은 git 레포가 아닌 경우, baseline_failed는 git 호출이 실패한 경우다.
 * 태스크 기준점의 no_baseline은 견줄 시작 기준이 있는 워크트리가 하나도 없어 git을 안 부른 경우다.
 * 시작 기준을 기록하지 않던 때의 세션도 대조를 건너뛴 이유로 no_baseline을 돌려준다.
 * baseline_truncated는 dirty 파일이 너무 많아 이벤트에 못 남겨서 재시작 뒤로는 대조할 수 없는 경우다.
 */
export type BaselineSkipReason = 'no_baseline' | 'baseline_failed' | 'baseline_truncated';

/** execute_start가 잡은 기준 트리. baseline이 없으면 skipped에 이유가 있다 */
export interface BaselineCapture {
  repoRoot: string;
  /** 기준을 못 잡았을 때 그 워크트리(git 최상위 폴더). git이 최상위도 못 알려주면 없다 */
  worktree?: string;
  baseline?: WorkingTreeBaseline;
  skipped?: BaselineSkipReason;
  error?: string;
}

/** 워크트리 하나의 시작 기준. baseline이 없으면 skipped에 이유가 있다 */
export interface WorktreeBaseline {
  baseline?: WorkingTreeBaseline;
  skipped?: BaselineSkipReason;
}

export interface ArtifactVerification {
  verified: boolean;
  /** artifacts 확인을 건너뛴 이유. no_code_change는 바뀐 파일 대조에 걸리면 verified가 false일 수 있다 */
  skipped?: BaselineSkipReason | 'no_code_change' | 'worktree_missing';
  /** artifacts가 비었는데 noCodeChange 선언도 없을 때 */
  missingArtifacts?: boolean;
  /** git 호출 자체가 실패했을 때의 메시지 */
  error?: string;
  files: ArtifactCheck[];
  baselineScope?: BaselineScope;
  /** 바뀐 파일 대조. execute.taskBaseline이 session이면 없다. 목록을 안 자른다 */
  changeCheck?: ChangeCheck;
  /** 비어 있지 않으면 verified는 false다 */
  reasonGaps?: ReasonGap[];
}

// ─── Evaluate Phase ─────────────────────────────────────────────
export type EvaluateStage = 'structural' | 'contextual' | 'complete';

export interface StructuralCommand {
  name: string;
  command: string;
}

export interface StructuralCommandResult {
  name: string;
  command: string;
  exitCode: number;
  output: string;
}

export interface StructuralResult {
  commands: StructuralCommandResult[];
  allPassed: boolean;
  /** 호스트가 제출할 때만 있다. 판정은 AC id별로 ExecuteSession.acCheckRuns에 남긴다 */
  acChecks?: AcCheckReport[];
}

// ─── AC 검사 명령 ───────────────────────────────────────────────
/** 평가 Call 1이 호스트에게 돌리라고 요청하는 command AC 하나 */
export interface AcCheckCommand {
  acId: string;
  run: string;
  judge: AcJudge;
}

/** 호스트가 돌린 뒤 보고하는 결과 */
export interface AcCheckReport {
  acId: string;
  run: string;
  exitCode: number;
  output: string;
}

/** judge가 human인 AC에 사람이 내린 판정 */
export interface AcHumanVerdict {
  acId: string;
  passed: boolean;
}

/**
 * command AC를 이번 평가에서만 manual로 낮춘 이유.
 * - unknown-command: 믿는 명령 목록에 없다
 * - risky-command: 위험 패턴이 들었다
 * - rejected-command: 사람이 이 레포에서 거절한 명령이거나 거절한 명령과 이름이 겹친다
 * - masked-exit-code: 믿는 명령이지만 앞 조각이 실패해도 종료 코드가 0일 수 있다
 * - human-judge-unattended: judge가 human인데 판정할 사람이 없다
 */
export type AcCheckDowngradeReason =
  | 'unknown-command'
  | 'risky-command'
  | 'rejected-command'
  | 'masked-exit-code'
  | 'human-judge-unattended';

/** 평가 한 번에서 command AC 하나를 어떻게 판정했는지의 기록. 스펙의 verifyBy와 check는 고치지 않는다 */
export interface AcCheckRun {
  acId: string;
  run: string;
  /** 이번 평가에서 쓴 판정 방식 */
  effectiveVerifyBy: 'command' | 'manual';
  /** effectiveVerifyBy가 command일 때 통과를 정하는 쪽 */
  judgedBy?: AcJudge;
  downgradeReason?: AcCheckDowngradeReason;
  /** 승인 대기 목록에 올렸으면 그 항목 id */
  pendingId?: string;
  exitCode?: number;
  output?: string;
  /** 아직 안 돌렸거나 사람 판정을 기다리면 없다 */
  result?: 'passed' | 'failed' | 'manual';
}

/** 서버가 근거를 대조한 기록. 파일 내용은 담지 않는다 */
export interface EvidenceCheck {
  /**
   * verified: 적은 자리에 그대로 있다. relocated: 줄이 밀려서 서버가 line을 고쳤다.
   * supported: 이미 돌린 명령의 기록과 맞는다.
   * unchecked: 안 봤다. 미충족으로 적은 AC의 근거이거나 note, 파일 없는 test처럼 대조할 게 없는 항목이다
   */
  status: 'verified' | 'relocated' | 'supported' | 'failed' | 'unchecked';
  /** test 근거에서 이름을 찾은 줄 */
  line?: number;
  /** relocated일 때 호스트가 적었던 줄 */
  originalLine?: number;
  /** relocated일 때 excerpt가 맞는 줄. 가까운 순, 최대 3개 */
  candidates?: number[];
  /** failed일 때 사유 코드 */
  reason?: EvidenceFailureReason;
}

export type EvidenceFailureReason =
  | 'missing_file'
  | 'absolute_path'
  | 'outside_root'
  | 'no_excerpt'
  | 'short_excerpt'
  | 'excerpt_mismatch'
  | 'line_out_of_range'
  | 'test_name_not_found'
  | 'command_not_run'
  | 'exit_code_mismatch'
  /** 충족으로 적은 AC에 확인된 code나 test 위치가 하나도 없다 */
  | 'no_location';

export type EvidenceItemInput =
  /** file은 레포 기준 상대 경로, line은 1부터 */
  | { kind: 'code'; file: string; line: number; excerpt?: string }
  | { kind: 'test'; file?: string; name: string }
  | { kind: 'command'; command: string; exitCode: number }
  | { kind: 'note'; text: string };

/** check는 서버만 채운다. 호스트가 보낸 값은 버린다 */
export type EvidenceItem = EvidenceItemInput & { check?: EvidenceCheck };

export interface EvidenceFailure {
  acId: string;
  /** 틀린 근거의 순번(0부터). AC 단위 실패(no_location)면 없다 */
  itemIndex?: number;
  reason: EvidenceFailureReason;
  /** 사람이 읽을 사유. 파일 내용과 excerpt는 담지 않는다 */
  message: string;
}

/** AC를 서버가 내린 사유 */
export type ScoreAdjustmentReason = 'ac_check' | 'evidence' | 'unfinished_task';

export interface ACVerification {
  acIndex: number;
  /** 평가한 시점의 AC id. 옛 평가 결과에는 없어서 optional이다. 없으면 순번으로 찾는다 */
  acId?: string;
  satisfied: boolean;
  evidence: EvidenceItem[];
  gaps: string[];
}

/** 누가 채점했는지 호스트가 적은 선언. 서버는 사실인지 확인하지 않는다 */
export type EvaluationGrader =
  | { mode: 'subagent'; reason?: string }
  /** 구현한 세션이 직접 채점했다. 서브에이전트에 못 맡긴 이유가 있어야 한다 */
  | { mode: 'same_session'; reason: string };

export interface EvaluationResult {
  verifications: ACVerification[];
  overallScore: number; // 0.0-1.0
  goalAlignment: number; // 0.0-1.0, Spec goal과의 정합성
  recommendations: string[];
  /** 호스트가 선언하지 않았으면 없다 */
  grader?: EvaluationGrader;
  /**
   * 구현한 세션이 직접 채점했는지. 서버가 grader로 정하고 선언이 없으면 true다. 이 칸이 생기기 전의
   * 기록과 채점 없이 구조 검사에서 끝난 평가에는 없다. 점수와 성공 여부에는 쓰지 않는다
   */
  selfGraded?: boolean;
  /** 명령 검사나 근거 대조에 실패했거나 막히거나 건너뛰어 못 끝낸 태스크의 AC가 있어 서버가 호스트의 제출을 고쳤을 때만 있다 */
  scoreAdjustment?: {
    reportedScore: number;
    appliedScore: number;
    /** satisfied를 true에서 false로 바꾼 AC */
    overriddenAcIds: string[];
    /** AC id별로 서버가 내린 사유. 명령 검사 실패만 내리던 옛 기록에는 없다 */
    reasons?: Record<string, ScoreAdjustmentReason[]>;
  };
}

/** 호스트가 낸 평가. AC를 순번과 id 중 하나로만 가리켜도 된다. evidence는 옛 호스트가 보내던 문자열도 받는다 */
export type EvaluationInput = Omit<EvaluationResult, 'verifications' | 'selfGraded'> & {
  verifications: (Omit<ACVerification, 'acIndex' | 'evidence'> & {
    acIndex?: number;
    evidence: string | EvidenceItem[];
  })[];
};

// ─── Drift Detection ───────────────────────────────────────────
/**
 * 이탈 점수를 못 낸 이유. task_baseline_off는 execute.taskBaseline이 session인 경우다.
 * unattributable은 계획에 files가 없는데 다른 태스크의 것일 수 있는 파일이 섞여 0점인지 확인할 수 없는 경우다
 */
export type CodeDriftSkipReason =
  | Exclude<NonNullable<ArtifactVerification['skipped']>, 'no_code_change'>
  | 'task_baseline_off'
  | 'unattributable'
  | 'error';

/** 바뀐 파일이 보고와 계획에서 벗어난 정도. 기록만 하고 판정에는 안 쓴다. 경로는 레포 루트 기준이다 */
export type CodeDrift =
  | {
      status: 'measured';
      /** 바뀐 파일 중 보고에 없었거나 계획에 없는 파일의 비율(0~1). 이유를 적어 받은 파일도 센다 */
      score: number;
      baselineScope: BaselineScope;
      attribution: ChangeCheck['attribution'];
      /** 목록을 잘라도 그대로인 개수. 양쪽에 다 든 파일은 drifted에 한 번만 센다 */
      counts: ChangeCounts & { drifted: number };
      unreportedFiles: string[];
      unplannedFiles: string[];
      truncated?: true;
    }
  | { status: 'skipped'; skipped: CodeDriftSkipReason; error?: string };

/** 스펙 문장과 결과 문장을 견준 옛 점수. 새 실행은 안 재고 저장된 이벤트를 읽을 때만 나온다 */
export interface LegacySpecDrift {
  overall: number;
  dimensions: { name: 'goal' | 'constraint' | 'ontology'; score: number; detail: string }[];
  thresholdExceeded: boolean;
  status: 'OK' | 'WARNING' | 'CRITICAL';
  threshold: number;
  hint: string;
}

export interface DriftScore extends Partial<LegacySpecDrift> {
  taskId: string;
  /** 옛 이벤트에는 없다 */
  code?: CodeDrift;
}

// ─── Evolution Loop ───────────────────────────────────────────
export type EvolveStage = 'fix' | 'patch' | 're_executing' | 'lateral';
export type TerminationReason =
  | 'success'
  | 'stagnation'
  | 'oscillation'
  | 'hard_cap'
  | 'caller'
  | 'human_escalation'
  | 'blocked_task_abort';

// ─── Human Gate ───────────────────────────────────────────────
/**
 * 사람이 고를 수 있는 해소 방향.
 * patch_spec과 manual_task는 세션을 이어간다. restart와 abort는 세션을 종료한다.
 */
export type HumanGateOptionId = 'patch_spec' | 'manual_task' | 'restart' | 'abort';

export interface HumanGateOption {
  id: HumanGateOptionId;
  label: string;
  /** 고른 뒤 호출자가 부를 다음 action */
  nextAction: string | null;
}

export interface HumanGateResolution {
  optionId: HumanGateOptionId;
  /** 사람이 내린 결정 */
  decision: string;
  /** 그렇게 결정한 이유 */
  rationale: string;
  resolvedAt: string;
}

export interface HumanGate {
  gateId: string;
  question: string;
  options: HumanGateOption[];
  context: {
    blockedTask?: { taskId: string; title: string };
    triedPersonas: string[];
    bestScore: number;
    unresolved: string[];
  };
  status: 'open' | 'resolved';
  openedAt: string;
  resolution?: HumanGateResolution;
}

export interface SpecPatch {
  /** 패치 뒤 AC 전체 목록. 유지하거나 고친 AC는 id를 싣고 새 AC는 id를 뺀다 */
  acceptanceCriteria?: AcceptanceCriterionInput[];
  constraints?: string[];
  ontologySchema?: {
    entities?: OntologyEntity[];
    relations?: OntologyRelation[];
  };
}

export interface SpecDelta {
  fieldsChanged: string[];
  similarity: number; // 0.0-1.0, Jaccard similarity between old and new Spec
  generation: number;
  /** AC를 고친 패치에만 있다. 이 칸이 생기기 전의 delta에는 없다 */
  acChanges?: AcChanges;
}

export interface FixTask {
  taskId: string;
  failedCommand: string;
  errorOutput: string;
  fixDescription: string;
  artifacts: string[];
}

export interface TerminationCondition {
  reason: TerminationReason;
  scoreHistory: number[];
  stagnationDetected: boolean;
  oscillationDetected: boolean;
  hardCapReached: boolean;
}

export interface EvolutionGeneration {
  generation: number;
  spec: Spec;
  evaluationScore: number;
  goalAlignment: number;
  delta: SpecDelta;
  terminationReason?: TerminationReason;
}

export interface ResumeContext {
  completedTaskIds: string[];
  nextTaskId: string | null;
  /** 지금 동시에 착수 가능한 태스크 집합. nextTaskId는 이 배열의 첫 원소와 항상 일치한다. */
  nextTaskIds: string[];
  totalTasks: number;
  progressPercent: number;
}

export interface AuditResult {
  implementedACs: number[];
  partialACs: number[];
  missingACs: number[];
  gapAnalysis: string;
  auditedAt: string;
}

export interface SubTask {
  taskId: string;
  parentTaskId: string;
  title: string;
  description: string;
  inheritedContext: string;
  dependsOn: string[];
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  createdAt: string;
}

/** 사람이 눈으로 볼 AC의 확인 상태. 평가를 새로 시작하면 지운다 */
export interface HumanEyeCheckState {
  acIds: string[];
  status: 'waiting' | 'confirmed' | 'rejected';
  /** 평가 회차 표식. 대기 목록의 항목과 이 값으로 맞춘다 */
  requestedAt: string;
  answeredAt?: string;
  /** 답한 때의 작업 폴더 HEAD. 그 뒤 커밋이 늘어도 안 바뀐다 */
  confirmedCommit?: string;
  /** 거절된 AC. rejected일 때만 있다 */
  failedAcIds?: string[];
}

export interface ExecuteSession {
  sessionId: string;
  specId: string;
  spec: Spec;
  status: ExecuteStatus;
  currentStep: number;
  planningSteps: PlanningStepResult[];
  executionPlan?: ExecutionPlan;
  /** plan_amend로 더한 공개 API 이름. 더한 적이 없으면 없다 */
  publicApiAdditions?: PublicApiAddition[];
  taskResults: TaskExecutionResult[];
  /**
   * evolve_fix로 낸 fixTasks의 산출물 합집합. taskResults에 안 들어가서 구조 판정이 세션 산출물로 따로 합친다.
   * 고친 적이 없으면 없다
   */
  fixArtifacts?: string[];
  completedTaskIds: string[];
  /** 태스크별 연속 실패. 실패한 적이 없거나 다시 성공한 태스크는 없다 */
  taskFailures?: Record<string, TaskFailureStreak>;
  /** 연속 실패로 막힌 이력. 막힌 적이 없으면 없다 */
  taskBlocks?: TaskBlock[];
  /** 세션을 시작할 때의 execute.taskBreakerThreshold. 시작 이벤트에 없는 옛 세션은 읽는 쪽의 설정을 쓴다 */
  taskBreakerThreshold?: number;
  /** 마지막 평가 뒤에 막힘이 풀렸을 때만 true. 그 평가는 풀린 태스크를 못 봤으니 성공 근거로 안 쓴다 */
  unblockedSinceEvaluation?: true;
  nextTaskId: string | null;
  /** 지금 동시에 착수 가능한 태스크 집합. nextTaskId는 nextTaskIds[0]에서 파생된다. */
  nextTaskIds: string[];
  subTasks: SubTask[];
  auditResult?: AuditResult;
  evaluateStage?: EvaluateStage;
  /** startEvaluation이 요청한 구조 검사 명령. 제출된 명령과 대조한다. */
  structuralCommands?: StructuralCommand[];
  structuralResult?: StructuralResult;
  /** 마지막 평가의 AC 검사 기록. 평가를 시작할 때마다 현재 스펙으로 새로 만든다 */
  acCheckRuns?: AcCheckRun[];
  evaluationResult?: EvaluationResult;
  /** 이번 맥락 평가에서 틀린 근거로 제출을 돌려보낸 횟수. 돌려보낸 적이 없으면 없다 */
  evidenceRejections?: number;
  humanEyeCheck?: HumanEyeCheckState;
  /** 사람이 거절했고 아직 승인받지 못한 AC. 평가를 새로 시작해도 남는다 */
  rejectedHumanEyeAcIds?: string[];
  driftHistory: DriftScore[];
  // Evolution Loop
  evolutionHistory: EvolutionGeneration[];
  currentGeneration: number;
  /** 마지막으로 평가를 끝낸 세대. 이 뒤에 낸 패치는 아직 평가받지 않았다 */
  evaluatedGeneration?: number;
  evolveStage?: EvolveStage;
  terminationReason?: TerminationReason;
  // Lateral Thinking
  lateralTriedPersonas: string[];
  lateralAttempts: number;
  lateralCurrentPersona?: string;
  lateralCurrentPattern?: string;
  // Human Gate — 열린 게이트는 최대 하나(openHumanGate가 막는다), 해소된 것은 이력으로 남는다
  humanGates: HumanGate[];
  // Role Agent System
  roleMatches?: RoleMatch[];
  roleConsensus?: RoleConsensus;
  // Blast-radius based test filtering
  assignedWorktree?: string;
  conductorPlan?: true;
  targetRepository?: { name: string; root: string };
  planBoundaryError?: string;
  codeGraphRepoRoot?: string;
  /** 시작 이벤트에 남긴 레포 정보. 옛 세션에는 없다 */
  origin?: SessionOrigin;
  /** 처음 execute_start가 잡은 기준. 다른 워크트리가 늘어도 안 바뀐다 */
  workingTreeBaseline?: WorkingTreeBaseline;
  workingTreeBaselineSkipped?: BaselineSkipReason;
  /** 워크트리(git 최상위 폴더)별 시작 기준. 처음 잡은 기준도 들어 있다 */
  worktreeBaselines?: Record<string, WorktreeBaseline>;
  /** 세션을 시작할 때의 execute.taskBaseline. 시작 이벤트에 없는 옛 세션은 읽는 쪽의 설정을 쓴다 */
  taskBaseline?: 'per_task' | 'session';
  /** 쌓은 순서대로다. 태스크별 기준점이 없던 옛 세션에는 없다 */
  taskCheckpoints?: TaskCheckpoint[];
  /** 태스크별로 배정된 checkpointId */
  taskCheckpointIds?: Record<string, string>;
  /** 보고에 없다고 돌려보낸 파일. artifacts에만 넣고 이유를 빼면 다시 돌려보내려고 기억한다 */
  reasonPendingFiles?: Record<string, string[]>;
  createdAt: string;
  updatedAt: string;
}

// ─── Agent ──────────────────────────────────────────────────────
export type AgentTier = 'frugal' | 'standard' | 'frontier';
export type AgentPipeline = 'interview' | 'spec' | 'execute' | 'evaluate' | 'review' | 'persona';
export type LLMProvider = 'anthropic' | 'openai';

export interface AgentFrontmatter {
  name: string;
  model?: string;
  tier: AgentTier;
  pipeline: AgentPipeline;
  escalateTo?: string;
  description: string;
  role?: boolean;
  domain?: string[];
}

export interface AgentDefinition {
  frontmatter: AgentFrontmatter;
  systemPrompt: string;
  filePath: string;
}

// ─── Role Agent System ─────────────────────────────────────────
export interface RoleMatch {
  agentName: string;
  domain: string[];
  relevanceScore: number;
  reasoning: string;
}

export interface RolePerspective {
  agentName: string;
  perspective: string;
  /** 예전 호스트가 보내던 값. 합의 프롬프트에는 넣지 않는다 */
  confidence?: number;
}

export interface RoleConsensus {
  consensus: string;
  conflictResolutions: string[];
  perspectives: RolePerspective[];
}

export interface RoleGuidance {
  agents: RolePerspective[];
  consensus: string;
  conflictResolutions: string[];
}

// ─── Code Review System ─────────────────────────────────────────
export type ReviewIssueSeverity = 'critical' | 'high' | 'warning';
export type ReviewSessionStatus =
  | 'started'
  | 'reviewing'
  | 'consensus'
  | 'fixing'
  | 'passed'
  | 'escalated'
  | 'failed_with_report';

/**
 * 게시 전 제안 검증(review 스킬 3.7단계)이 이슈에 남긴 판정.
 * drop은 여기 오지 않는다. 뺀 이슈는 `ReviewConsensusResult.droppedIssues`로 따로 간다.
 */
export interface ReviewIssueVerification {
  verdict: 'keep' | 'revise';
  reason: string;
  /** revise일 때 리뷰어가 처음 낸 제안. `suggestion` 자리에는 고친 제안이 들어간다 */
  originalSuggestion?: string;
  /** 제안을 반영할 때 같이 바꿔야 하는 자리 */
  alsoCheck?: string[];
}

/**
 * critical, high 이슈를 임시 워크트리에서 재현해 본 결과(review 스킬 3.8단계).
 * 이슈를 읽는 사람에게 주는 근거일 뿐이라 severity와 판정은 이 값을 보지 않는다.
 */
export type ReviewIssueEvidence =
  | {
      /** reproduced는 재현됨, not_reproduced는 끝까지 돌렸는데 문제가 안 나타남 */
      status: 'reproduced' | 'not_reproduced';
      /** 재현 테스트 코드. 임시 워크트리는 지워지므로 경로만 적으면 다시 돌려 볼 수 없다 */
      test: string;
      command: string;
      /** 전체 출력이 아니라 판단에 쓴 부분만 발췌한 값 */
      output: string;
    }
  | {
      /** 미증명. 실행하지 않았거나 끝까지 돌리지 못했다 */
      status: 'unproven';
      reason: string;
      attempted?: string;
    };

export interface ReviewIssue {
  id: string;
  severity: ReviewIssueSeverity;
  category: string;
  file: string;
  line?: number;
  message: string;
  suggestion: string;
  reportedBy: string;
  verification?: ReviewIssueVerification;
  evidence?: ReviewIssueEvidence;
}

export interface ReviewResult {
  agentName: string;
  issues: ReviewIssue[];
  approved: boolean;
  summary: string;
}

/** 제안 검증이 전제가 틀렸다는 증거를 찾아 판정에서 뺀 이슈. 리포트에 이유와 증거가 남는다 */
export type DroppedReviewIssue = ReviewIssue & { dropReason: string; dropEvidence: string };

export interface ReviewConsensusResult {
  mergedIssues: ReviewIssue[];
  approvedBy: string[];
  blockedBy: string[];
  summary: string;
  overallApproved: boolean;
  droppedIssues?: DroppedReviewIssue[];
}

/** review_consensus가 받는 이슈. reportedBy가 비면 엔진이 review_submit 원본에서 채운다 */
export type ReviewIssueInput = Omit<ReviewIssue, 'reportedBy'> & { reportedBy?: string };

/** 뺀 이슈는 id와 뺀 이유만 있으면 나머지를 원본에서 채운다 */
export type DroppedReviewIssueInput = Pick<ReviewIssue, 'id'> &
  Partial<Omit<ReviewIssue, 'id'>> & { dropReason: string; dropEvidence: string };

/**
 * review_consensus 입력. 엔진이 세션에서 셀 수 있는 칸은 비어 와도 된다.
 * overallApproved는 받아도 쓰지 않는다. 판정은 엔진이 mergedIssues와 정합 심급으로 낸다.
 */
export interface ReviewConsensusInput {
  mergedIssues: ReviewIssueInput[];
  approvedBy?: string[];
  blockedBy?: string[];
  summary?: string;
  overallApproved?: boolean;
  droppedIssues?: DroppedReviewIssueInput[];
}

/** 정합 심급이 판단하는 세 축. goal=목표 정합, consistency=일관성, drift=이탈. */
export type ContinuityAxis = 'goal' | 'consistency' | 'drift';

export interface ContinuityDriftFinding {
  axis: ContinuityAxis;
  file?: string;
  message: string;
}

/**
 * 정합 심급(continuity-judge)의 판정.
 * 결함 심급이 국소 결함을 검출하는 것과 독립적으로, 변경 전체가 목표를
 * 향하는지·일관된지·drift가 없는지를 종합 판단한다.
 * coherent=false면 결함이 없어도 리뷰를 Block한다.
 * escalate=true면 라인 수정(review_fix) 대상이 아니라 스펙·설계 재검토 신호다.
 */
export interface ContinuityVerdict {
  coherent: boolean;
  driftFindings: ContinuityDriftFinding[];
  escalate: boolean;
  summary: string;
}

export interface ReviewReport {
  markdown: string;
  generatedAt: string;
  attempt: number;
  passed: boolean;
}

export interface ReviewContext {
  changedFiles: string[];
  dependencyFiles: string[];
  /** ruleDocs 꼴 문서와 다른 레포가 이름으로 부르는 코드 파일. 있으면 harness-reviewer가 항상 붙는다. */
  harnessTargets?: string[];
  spec?: Spec;
  taskResults?: TaskExecutionResult[];
}

/**
 * review_publish가 PR에 무엇까지 썼는지 남기는 자국.
 *
 * PR은 이벤트 소싱이라 한 번 쓴 코멘트를 지울 수 없다. 그래서 같은 합의를 두 번
 * 옮기면 코멘트가 복제되고 되돌릴 방법이 없다. publish는 코멘트 N건을 쓰고 마지막에
 * 판정 하나를 쓰는 다중 쓰기라 원자적으로 만들 수 없다. 대신 어디까지 썼는지를 여기
 * 남겨서, 다시 부르면 그 다음부터 잇는다.
 *
 * 자국은 리뷰 세션과 수명이 같다(메모리). publish는 세션의 합의가 있어야 도는 액션이라
 * 세션이 사라지면 publish도 못 돈다. 방어 범위와 액션의 범위가 같다.
 */
export interface ReviewPublishState {
  prId: string;
  /** publish를 시작할 때의 PR head. head가 옮겨가면 새 라운드라 처음부터 다시 쓴다. */
  headSha: string;
  /**
   * 옮긴 합의의 지문.
   *
   * 자국을 버리는 기준은 `review_consensus`를 다시 불렀는지가 아니라 옮길 내용이
   * 바뀌었는지다. 호출을 기준으로 삼으면 같은 합의를 다시 제출한 것만으로 자국이
   * 날아가 코멘트가 복제된다. 호스트가 재시도하는 단위가 publish 한 호출이라는
   * 보장이 없다. 리뷰 스킬처럼 consensus와 publish를 잇달아 부르는 흐름이 그 자리를
   * 밟는다.
   */
  issuesKey: string;
  /** 이 head에서 PR에 이미 쓴 의견 수. 합의 목록의 앞에서부터 이만큼이다. */
  postedCount: number;
  /** 판정까지 써서 한 바퀴가 끝났는지 */
  completed: boolean;
  /** 끝난 바퀴가 남긴 판정. completed일 때만 뜻이 있다. */
  verdict: 'approve' | 'request_changes';
  /** 판정을 남긴 리뷰어 */
  reviewer: string;
}

/** 제안 검증 응답에서 엔진이 읽은 이슈 하나의 판정 */
export interface ReviewVerifierVerdict {
  verdict: 'keep' | 'revise' | 'drop';
  hasEvidence: boolean;
}

/**
 * review_verify가 남기는 제안 검증(review 스킬 3.7단계) 기록.
 *
 * 메인이 검증기 응답을 그대로 넘기면 엔진이 직접 읽어 판정을 남긴다. 3.7단계를 돌렸는지와
 * 서브에이전트 실패로 건너뛴 게 맞는지를 review_publish가 이 기록으로 가른다. 메인이
 * 고른 사유를 받지 않는 이유는 그 칸이 곧 건너뛰기 스위치가 되기 때문이다.
 *
 * 엔진은 응답이 실제 검증기에서 왔는지 가리지 못한다. 빈 응답은 거부하지만 판정 없는 글을
 * 넣으면 failed로 기록되고 게시된다. 그 흔적은 PR 판정 본문의 한 문장과 응답의 verifier
 * 칸에만 남는다. 조용히 건너뛰던 것을 드러나게 할 뿐 지어낸 응답까지 막지는 않는다.
 */
export interface ReviewVerifierRecord {
  /** ran은 판정을 읽었다는 뜻이고 failed는 판정을 하나도 못 읽었다는 뜻이다 */
  status: 'ran' | 'failed';
  /** 빈 응답은 review_verify가 기록 없이 거부하므로 여기 오지 않는다 */
  failure?: 'unparseable' | 'no_verifications';
  /** 기록할 때까지 들어온 review_submit 수. 합의 때 이보다 늘었으면 검증 뒤에 초안이 바뀐 것이다 */
  submitCount: number;
  verdicts: Record<string, ReviewVerifierVerdict>;
  /** issueId나 verdict가 없거나 잘못돼 읽지 않은 항목 수 */
  skippedCount: number;
  /** 같은 issueId가 다시 나온 횟수. 겹친 판정은 이슈를 덜 빼는 쪽만 남긴다 */
  duplicateCount: number;
}

/** review_consensus 때 제안 검증 기록이 어떤 상태였는지. review_publish는 이것만 본다 */
export type ReviewVerifierAtConsensus =
  | { status: 'ran' | 'failed'; record: ReviewVerifierRecord }
  | { status: 'missing' }
  | { status: 'stale'; record: ReviewVerifierRecord };

export interface ReviewSession {
  sessionId: string;
  executeSessionId: string;
  status: ReviewSessionStatus;
  currentAttempt: number;
  maxAttempts: number;
  reviewContext?: ReviewContext;
  /** 이슈 라인의 코드 스니펫을 읽을 기준 경로. 없으면 cwd로 폴백한다. */
  repoRoot?: string;
  /** 이 리뷰가 로컬 PR에서 시작했으면 그 PR id. 합의 결과를 되돌려 쓸 자리다. */
  prId?: string;
  /** 재리뷰면 직전 리뷰가 본 head. 이번 라운드 변경은 이 커밋부터 지금 head까지다. */
  sinceSha?: string;
  /** review_start 때 앱이 구조 추출기로 만든 요약. 리포트 맨 위에 그린다. 없으면 절을 뺀다 */
  structureSummary?: StructureChangeSummary;
  /** review_start 때 매긴 위험 등급. 리포트 판정 줄 아래에 한 줄로 적고 판정에는 안 쓴다 */
  risk?: RiskAssessment;
  /** review_publish가 PR에 쓴 진행 상태. 재실행 방어와 중단 재개의 근거다. */
  publishState?: ReviewPublishState;
  matchedAgents: string[];
  reviewResults: ReviewResult[];
  consensus?: ReviewConsensusResult;
  continuityVerdict?: ContinuityVerdict;
  /** 가장 최근 review_verify 기록 */
  verifier?: ReviewVerifierRecord;
  /** 지금 합의를 받을 때의 검증 기록 상태. 합의 뒤에 온 review_verify는 여기 안 들어간다 */
  verifierAtConsensus?: ReviewVerifierAtConsensus;
  reports: ReviewReport[];
  createdAt: string;
  updatedAt: string;
}

// ─── Spec Templates ─────────────────────────────────────────────
export interface SpecTemplate {
  id: string;
  name: string;
  description: string;
  baseConstraints: string[];
  /** 테스트 이름이나 명령은 프로젝트마다 달라서 check 없이 권장 verifyBy만 적는다 */
  baseAcceptanceCriteria: { criterion: string; verifyBy: AcVerifyBy }[];
  baseOntologyEntities: string[];
}

// ─── Project Memory ─────────────────────────────────────────────
export type TextInputSourceType = 'text' | 'jira' | 'github_issue';

export interface TextInputSource {
  type: TextInputSourceType;
  content: string;
  metadata?: Record<string, unknown>;
}

export interface SpecHistoryEntry {
  specId: string;
  goal: string;
  createdAt: string;
  interviewSessionId?: string;
  sourceType: TextInputSourceType | 'interview';
  /** 스펙을 만든 시점의 해상도. text 소스면 null */
  resolutionScore?: number | null;
  /** 스펙을 만든 시점의 마지막 채점 신호. 이벤트 DB 없이 결과 표를 만들 때 쓴다 */
  resolutionSignals?: ResolutionSignals;
  /** 스펙을 만든 시점의 판정 규칙 버전. text 소스는 판정을 안 거쳐서 없다 */
  readinessRuleVersion?: number;
}

export interface MemoryExecutionRecord {
  executeSessionId: string;
  specId: string;
  completedTasks: string[];
  failedTasks: string[];
  resultSummary: string;
  completedAt: string;
}

export interface CompressedContextEntry {
  sessionId: string;
  summary: string;
  compressedAt: string;
}

export interface ArchitectureDecision {
  decision: string;
  rationale: string;
  outcome?: string;
  specId: string;
  timestamp: string;
}

export interface ProjectMemory {
  version: string;
  repoRoot: string;
  specHistory: SpecHistoryEntry[];
  executionHistory: MemoryExecutionRecord[];
  architectureDecisions: ArchitectureDecision[];
  compressedContexts?: CompressedContextEntry[];
  lastUpdated: string;
}

// ─── Shared Response Helpers ────────────────────────────────────
export interface NextActionGuide {
  nextAction: string;
  nextActionParams?: Record<string, unknown>;
  hint: string;
}

export interface ProgressInfo {
  completed: number;
  total: number;
  percent: number;
}

// ─── Events ─────────────────────────────────────────────────────
export interface DomainEvent<T = unknown> {
  id: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: T;
  timestamp: string;
  createdAt: string;
}
