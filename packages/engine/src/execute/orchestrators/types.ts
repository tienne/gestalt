import type {
  AcCheckCommand,
  AcCheckRun,
  Spec,
  ExecuteSession,
  ExecutionPlan,
  PlanningStepInput,
  PlanningStepResult,
  ClassifiedAC,
  AtomicTask,
  EvaluationResult,
  EvidenceFailure,
  StructuralCommand,
  StructuralResult,
  EvaluateStage,
  DriftScore,
  TerminationReason,
  RoleGuidance,
  ArtifactVerification,
  HumanGate,
  PublicApiAddition,
} from '#core/core/types.js';
import type { LateralContext, EscalationContext } from '#core/resilience/types.js';
import type { DependencyWarning } from '../dependency-check.js';
import type { EvaluatorPacket } from '../evaluator-packet.js';
import type { MatchContext } from '../../agent/role-match-engine.js';
import type { PerspectivePrompt } from '../../agent/role-prompt-generator.js';
import type { SynthesisContext } from '../../agent/role-consensus-engine.js';

// ─── Types ──────────────────────────────────────────────────────

export interface ExecuteContext {
  systemPrompt: string;
  planningPrompt: string;
  currentPrinciple: string;
  principleStrategy: string;
  phase: 'planning';
  stepNumber: number;
  totalSteps: number;
  spec: Spec;
  previousSteps: PlanningStepResult[];
  /** 네 단계를 한 번에 추론해 plan_submit으로 낼 때 쓰는 프롬프트. 아직 낸 단계가 없을 때만 싣는다 */
  planSubmitPrompt?: string;
}

type StepInput<P extends PlanningStepInput['principle']> = Extract<
  PlanningStepInput,
  { principle: P }
>;

/** plan_submit이 한 번에 받는 네 단계 결과 */
export type PlanSubmitInput = Omit<StepInput<'figure_ground'>, 'principle'> &
  Omit<StepInput<'closure'>, 'principle'> &
  Omit<StepInput<'proximity'>, 'principle'> &
  Omit<StepInput<'continuity'>, 'principle'>;

/** plan_submit 검증에서 나온 문제 하나. field는 고칠 입력 칸이다 */
export interface PlanProblem {
  field: 'classifiedACs' | 'atomicTasks' | 'taskGroups' | 'dagValidation';
  message: string;
}

export interface PassthroughStartResult {
  session: ExecuteSession;
  executeContext: ExecuteContext;
}

export interface PassthroughPlanStepResult {
  session: ExecuteSession;
  executeContext?: ExecuteContext;
  isLastStep: boolean;
  /** closure 단계와 마지막 단계에서만 싣는다. 경고가 있으면 closure를 다시 낼 수 있다 */
  dependencyWarnings?: DependencyWarning[];
}

export interface PassthroughPlanCompleteResult {
  session: ExecuteSession;
  executionPlan: ExecutionPlan;
  dependencyWarnings: DependencyWarning[];
}

/** executionPlan이 없으면 의존 경고 때문에 확정을 미룬 것이다 */
export interface PassthroughPlanSubmitResult {
  session: ExecuteSession;
  executionPlan?: ExecutionPlan;
  dependencyWarnings: DependencyWarning[];
}

export interface PassthroughPlanAmendResult {
  session: ExecuteSession;
  /** 이번에 더한 이름. 전에 더한 것까지는 session.publicApiAdditions에 있다 */
  added: PublicApiAddition[];
}

export interface TaskExecutionContext {
  systemPrompt: string;
  taskPrompt: string;
  phase: 'executing';
  currentTask: AtomicTask;
  similarityStrategy: string;
  pendingTasks: AtomicTask[];
  completedTaskIds: string[];
  roleGuidance?: RoleGuidance;
  suggestedFiles?: string[];
}

// ─── Role Agent System Types ─────────────────────────────────────

export interface PassthroughRoleMatchResult {
  session: ExecuteSession;
  matchContext?: MatchContext;
  perspectivePrompts?: PerspectivePrompt[];
}

export interface PassthroughRoleConsensusResult {
  session: ExecuteSession;
  synthesisContext?: SynthesisContext;
  roleGuidance?: RoleGuidance;
}

export interface PassthroughExecutionStartResult {
  session: ExecuteSession;
  taskContext: TaskExecutionContext | null; // null if no executable tasks
  allTasksCompleted: boolean;
  /** 이미 실행 중인 세션에 워크트리를 더하려고 다시 부른 경우에만 있다 */
  joinedWorktree?: JoinedWorktree;
}

export interface JoinedWorktree {
  repoRoot: string;
  /** 이미 기준이 있던 워크트리면 false다. 그때는 처음 잡은 기준을 그대로 쓴다 */
  added: boolean;
}

/** not_started는 시작 기준이 없는 워크트리, not_worktree는 git 작업 트리로 확인되지 않은 폴더다 */
export type UnmatchedWorktree = 'not_started' | 'not_worktree';

export interface PassthroughTaskSubmitResult {
  session: ExecuteSession;
  taskContext: TaskExecutionContext | null;
  allTasksCompleted: boolean;
  /** 바뀐 파일이 보고와 계획에서 벗어난 정도의 기록. completed를 받았을 때만 붙는다 */
  driftScore?: DriftScore;
  /** completed 보고를 작업 트리와 대조한 결과. verified가 false면 결과를 기록하지 않았다 */
  verification?: ArtifactVerification;
  /** 견줄 워크트리를 못 정한 completed 보고라 기록하지 않았다 */
  unmatchedWorktree?: UnmatchedWorktree;
}

export interface StructuralEvaluateContext {
  phase: 'evaluating';
  stage: 'structural';
  commands: StructuralCommand[];
  /** 돌려서 structuralResult.acChecks로 보고할 AC 검사. 믿는 명령만 있다 */
  acChecks: AcCheckCommand[];
  /** acChecks를 돌릴 디렉토리. acChecks가 비면 없다 */
  acCheckCwd?: string;
  /** 이번 평가에서 manual로 낮춘 command AC. 명령을 돌리면 안 된다 */
  downgradedAcs?: AcCheckRun[];
  /** 믿는 명령 출처나 승인 대기 목록을 못 읽은 이유. 사람에게 알린다. 없으면 칸이 없다 */
  warnings?: string[];
  message: string;
}

/** 호스트가 돌린 결과를 보고 사람이 통과와 실패를 정할 검사 */
export interface HumanAcCheck {
  acId: string;
  criterion: string;
  run: string;
  exitCode: number | null;
  output: string;
}

export interface ContextualEvaluateContext {
  systemPrompt: string;
  evaluatePrompt: string;
  phase: 'evaluating';
  stage: 'contextual';
  spec: Spec;
  classifiedACs: ClassifiedAC[];
  structuralResult: StructuralResult;
  /** 근거의 상대 경로를 풀 폴더. 지금 정할 수 없으면 없다 */
  evidenceRoot?: string;
  /** 사람 판정을 기다리는 검사. 있으면 다음 제출에 humanVerdicts가 필요하다 */
  humanChecks?: HumanAcCheck[];
}

export interface EvidenceRejection {
  /** 이번 맥락 평가에서 몇 번째 제출이었는지 */
  attempt: number;
  maxAttempts: number;
  failures: EvidenceFailure[];
  /** 근거의 상대 경로를 푼 폴더 */
  repoRoot: string;
}

export interface PassthroughEvaluateResult {
  session: ExecuteSession;
  stage: EvaluateStage;
  structuralContext?: StructuralEvaluateContext;
  contextualContext?: ContextualEvaluateContext;
  /** 구현한 세션과 따로 채점할 쪽에 건넬 자료. contextualContext와 함께 온다 */
  evaluatorPacket?: EvaluatorPacket;
  evaluationResult?: EvaluationResult;
  shortCircuited?: boolean;
  /** 틀린 근거가 있어 저장하지 않고 돌려보낸 제출. 있으면 evaluationResult가 없고 단계는 contextual이다 */
  evidenceRejection?: EvidenceRejection;
  /** 사람이 눈으로 보고 답해야 평가가 끝나는 AC. 기다리는 게 없으면 없다 */
  humanEyeChecks?: { acId: string; criterion: string }[];
  /** 평가 결과는 저장했지만 사람에게 전해야 할 말 */
  warnings?: string[];
}

// ─── Evolution Loop Types ────────────────────────────────────────

export interface StructuralFixContext {
  systemPrompt: string;
  fixPrompt: string;
  phase: 'evolving';
  stage: 'fix';
  failedCommands: StructuralResult['commands'];
}

export interface ContextualEvolveContext {
  systemPrompt: string;
  evolvePrompt: string;
  phase: 'evolving';
  stage: 'evolve';
  evaluationResult: EvaluationResult;
  evolutionHistory: ExecuteSession['evolutionHistory'];
}

export interface ReExecutionContext {
  systemPrompt: string;
  taskPrompt: string;
  phase: 'evolving';
  stage: 're_execute';
  currentTask: AtomicTask;
  impactedTaskIds: string[];
  patchSummary: string;
}

export interface PassthroughEvolveFixResult {
  session: ExecuteSession;
  fixContext?: StructuralFixContext;
  evolveContext?: ContextualEvolveContext;
  lateralContext?: LateralContext;
  humanEscalation?: EscalationContext;
  /** escalation이 열어둔 게이트. 세션은 awaiting_human에서 gate_resolve를 기다린다 */
  gate?: HumanGate;
  terminated?: boolean;
  terminationReason?: TerminationReason;
}

export interface PassthroughGateResolveResult {
  session: ExecuteSession;
  gate: HumanGate;
  nextAction: string | null;
  /** true면 세션이 executing으로 돌아갔다. false면 human_escalation으로 종료됐다 */
  resumes: boolean;
}

export interface PassthroughEvolvePatchResult {
  session: ExecuteSession;
  reExecuteContext?: ReExecutionContext;
  impactedTaskIds: string[];
  /** 추가됐거나 바뀌었거나 충족되지 않은 AC 가운데 맡은 태스크가 계획에 없는 것. 없으면 빈 배열 */
  unclaimedAcIds: string[];
  /** 충족되지 않았지만 사람의 승인이나 판정을 기다려 재실행 대상에서 뺀 AC. 없으면 빈 배열 */
  waitingAcIds: string[];
  terminated?: boolean;
  terminationReason?: TerminationReason;
}

export interface PassthroughReExecuteResult {
  session: ExecuteSession;
  reExecuteContext?: ReExecutionContext;
  allTasksCompleted: boolean;
  /** completed 보고를 작업 트리와 대조한 결과. verified가 false면 결과를 기록하지 않았다 */
  verification?: ArtifactVerification;
}
