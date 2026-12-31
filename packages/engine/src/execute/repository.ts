import type { IEventStore } from '#core/events/store.js';
import type {
  BlockedTaskChoice,
  TaskBlock,
  AcCheckRun,
  DomainEvent,
  ExecuteSession,
  Spec,
  PlanningStepResult,
  ExecutionPlan,
  TaskExecutionResult,
  EvaluationResult,
  StructuralResult,
  DriftScore,
  LegacySpecDrift,
  SpecDelta,
  TerminationReason,
  EvaluateStage,
  ExecuteStatus,
  AuditResult,
  RoleMatch,
  RoleConsensus,
  SubTask,
  StructuralCommand,
  WorkingTreeBaseline,
  WorktreeBaseline,
  BaselineSkipReason,
  HumanGate,
  HumanGateResolution,
  SessionOrigin,
  FixTask,
  HumanEyeCheckState,
  PublicApiAddition,
} from '#core/core/types.js';
import { EventType } from '#core/events/types.js';
import { EventSourcedSessionRepository } from '#core/events/event-sourced-session.js';
import {
  findOpenTaskBlock,
  foldTaskResult,
  isTaskBreakerOn,
  personSkippedTaskIds,
  refreshReadyTasks,
  resetTaskFailures,
  type VerificationFailureRecord,
} from './task-breaker.js';
import { applyVerificationFailure, clearReasonPending } from './change-audit.js';
import {
  applyTaskCheckpoint,
  clearTaskCheckpoints,
  type TaskCheckpointRecord,
} from './task-checkpoint.js';
import { normalizeEvidence } from './evidence.js';
import { originField, readSessionOrigin } from '#core/utils/session-origin.js';
import type { TaskBaselineMode } from '#core/core/config.js';
import { normalizeSpec } from '#core/core/acceptance-criteria.js';
import { restorePlanAcIds, restoreTaskAcIds, withAcId } from '#core/core/ac-refs.js';

export interface ExecutionStartRecord {
  workingTreeBaseline?: WorkingTreeBaseline;
  workingTreeBaselineSkipped?: BaselineSkipReason;
  /** 기준을 못 잡았거나 커서 이벤트에 못 실었을 때 그 워크트리. 이 칸이 생기기 전 이벤트에는 없다 */
  baselineRepoRoot?: string;
}

export interface WorktreeBaselineRecord extends WorktreeBaseline {
  repoRoot: string;
}

/** 워크트리 하나의 시작 기준을 더한다. 이미 있으면 처음 것을 둔다. 라이브와 replay가 같이 쓴다 */
export function applyWorktreeBaseline(
  session: ExecuteSession,
  { repoRoot, baseline, skipped }: WorktreeBaselineRecord,
): void {
  if (session.worktreeBaselines?.[repoRoot]) return;
  session.worktreeBaselines = {
    ...session.worktreeBaselines,
    [repoRoot]: baseline ? { baseline } : { skipped },
  };
}

/** 워크트리를 안 적은 이벤트의 처음 워크트리. 비워 두면 처음 워크트리의 완료 보고까지 기준이 없다고 거절한다 */
function unnamedRepoRoot(session: ExecuteSession): string | undefined {
  const skipped = session.workingTreeBaselineSkipped;
  return skipped && skipped !== 'no_baseline' ? session.origin?.worktreePath : undefined;
}

/** 실행 시작과 처음 잡은 기준을 반영한다. 라이브와 replay가 같이 쓴다 */
export function applyExecutionStarted(session: ExecuteSession, record: ExecutionStartRecord): void {
  const { workingTreeBaseline: baseline, workingTreeBaselineSkipped: skipped } = record;
  session.status = 'executing';
  session.workingTreeBaseline = baseline;
  session.workingTreeBaselineSkipped = skipped;
  const repoRoot = baseline?.repoRoot ?? record.baselineRepoRoot ?? unnamedRepoRoot(session);
  if (repoRoot) applyWorktreeBaseline(session, { repoRoot, baseline, skipped });
}

/** 구조 평가가 실패해 맥락 평가를 건너뛸 때의 평가 결과. 라이브와 replay가 같이 쓴다. */
export function buildShortCircuitEvaluation(spec: Spec, reason: string): EvaluationResult {
  return {
    verifications: spec.acceptanceCriteria.map((ac, i) => ({
      acIndex: i,
      acId: ac.id,
      satisfied: false,
      evidence: normalizeEvidence('Short-circuited due to structural failure'),
      gaps: [reason],
    })),
    overallScore: 0,
    goalAlignment: 0,
    recommendations: ['Fix structural issues before contextual evaluation'],
  };
}

// 이벤트를 읽을 때 빠진 AC id를 그 시점의 스펙으로 채운다. 계획은 스펙이 바뀌기 전에 끝나서 순번이 늘 맞는다.
// 계획만 보고 짐작한 id(fillPlanAcIds)가 실려 있으면 여기서 바로잡힌다.

function restoreStepAcIds(spec: Spec, step: PlanningStepResult): PlanningStepResult {
  if (step.principle === 'figure_ground') {
    return { ...step, classifiedACs: step.classifiedACs.map((c) => withAcId(spec, c)) };
  }
  if (step.principle === 'closure') {
    return { ...step, atomicTasks: restoreTaskAcIds(spec, step.atomicTasks) };
  }
  return step;
}

/**
 * 순번이 그 시점의 스펙에 없어 못 채운 항목은 acId 없이 두고 읽는 쪽이 순번으로 찾는다.
 * 문자열 근거가 든 옛 이벤트도 여기서 배열로 바꾼다
 */
function restoreEvaluation(spec: Spec, result: EvaluationResult): EvaluationResult {
  return {
    ...result,
    verifications: result.verifications.map((v) => ({
      ...(v.acId === undefined ? withAcId(spec, v) : v),
      evidence: normalizeEvidence(v.evidence),
    })),
  };
}

export interface HumanEyeResolution extends HumanEyeCheckState {
  status: 'confirmed' | 'rejected';
  /** 거절된 AC를 미충족으로 바꾼 평가 결과. 바뀐 게 없으면 없다 */
  evaluationResult?: EvaluationResult;
}

/** 사람 답을 세션에 적용한다. 라이브와 replay가 같이 쓴다 */
export function applyHumanEyeResolved(
  session: ExecuteSession,
  { evaluationResult, ...check }: HumanEyeResolution,
): void {
  session.humanEyeCheck = check;
  // 이번에 물은 AC는 이번 답으로 바꾸고 나머지 거절은 그대로 둔다
  const rejected = [
    ...(session.rejectedHumanEyeAcIds ?? []).filter((id) => !check.acIds.includes(id)),
    ...(check.failedAcIds ?? []),
  ];
  session.rejectedHumanEyeAcIds = rejected.length > 0 ? rejected : undefined;
  if (evaluationResult) {
    session.evaluationResult = restoreEvaluation(session.spec, evaluationResult);
  }
}

/** 같은 taskId의 결과가 있으면 바꾸고(재시도) 없으면 뒤에 붙인다 */
export function upsertTaskResult(session: ExecuteSession, taskResult: TaskExecutionResult): void {
  const existingIdx = session.taskResults.findIndex((r) => r.taskId === taskResult.taskId);
  if (existingIdx >= 0) {
    session.taskResults[existingIdx] = taskResult;
  } else {
    session.taskResults.push(taskResult);
  }
}

/**
 * evolve_fix로 낸 fixTasks의 산출물을 세션에 쌓는다. 라이브 completeStructuralFix()와 replay가 같이 써서
 * 이어 받은 세션도 구조 판정이 같은 산출물 경로를 본다
 */
export function addFixArtifacts(session: ExecuteSession, fixTasks: readonly FixTask[]): void {
  const paths = fixTasks.flatMap((t) => (Array.isArray(t.artifacts) ? t.artifacts : []));
  if (paths.length === 0) return;
  const merged = new Set(session.fixArtifacts ?? []);
  for (const p of paths) if (typeof p === 'string') merged.add(p);
  session.fixArtifacts = [...merged];
}

/**
 * 실행 단계의 태스크 결과를 세션에 반영한다. 라이브 addTaskResult()와 replay가 같이 써서
 * 재시작 뒤 복원한 세션도 completedTaskIds와 nextTaskIds가 라이브와 같다.
 */
export function applyTaskResult(session: ExecuteSession, taskResult: TaskExecutionResult): void {
  upsertTaskResult(session, taskResult);
  // resume이 이 목록을 쓴다. completed만 넣는다
  if (taskResult.status === 'completed' && !session.completedTaskIds.includes(taskResult.taskId)) {
    session.completedTaskIds.push(taskResult.taskId);
  }
  foldTaskResult(session, taskResult);
  if (taskResult.status === 'completed') clearReasonPending(session, [taskResult.taskId]);
  refreshReadyTasks(session);
}

/** 결과 이벤트에 남길 값. replay는 readTaskResult로 되읽는다 */
export function taskResultPayload(taskResult: TaskExecutionResult): Record<string, unknown> {
  const { taskId, status, output, artifacts, noCodeChange, fileReasons, changeCheck } = taskResult;
  return {
    taskId,
    status,
    output,
    artifacts,
    ...(noCodeChange ? { noCodeChange: true } : {}),
    ...(fileReasons ? { fileReasons } : {}),
    ...(changeCheck ? { changeCheck } : {}),
  };
}

function readTaskResult(payload: Record<string, unknown>): TaskExecutionResult {
  const { fileReasons, changeCheck } = payload as Partial<TaskExecutionResult>;
  return {
    taskId: payload.taskId as string,
    status: payload.status as TaskExecutionResult['status'],
    output: (payload.output as string) ?? '',
    artifacts: (payload.artifacts as string[]) ?? [],
    ...(payload.noCodeChange ? { noCodeChange: true } : {}),
    ...(fileReasons ? { fileReasons } : {}),
    ...(changeCheck ? { changeCheck } : {}),
  };
}

/** 재실행 단계의 태스크 결과. 라이브 addEvolveTaskResult()와 replay가 같이 쓴다 */
export function applyEvolveTaskResult(
  session: ExecuteSession,
  taskResult: TaskExecutionResult,
): void {
  upsertTaskResult(session, taskResult);
  foldTaskResult(session, taskResult);
  if (taskResult.status === 'completed') clearReasonPending(session, [taskResult.taskId]);
  refreshWhenBreakerOn(session);
}

/**
 * 재실행 대상의 앞 결과와 연속 실패를 지운다. 막힘은 사람만 풀 수 있어서 막힌 태스크의 실패 수도 둔다.
 * 사람이 건너뛴 태스크는 대상에 들어와도 다시 열지 않는다
 */
export function applyReExecutionStarted(session: ExecuteSession, taskIds: readonly string[]): void {
  const skipped = personSkippedTaskIds(session);
  const reopened = taskIds.filter((id) => !skipped.includes(id));
  session.taskResults = session.taskResults.filter((r) => !reopened.includes(r.taskId));
  resetTaskFailures(
    session,
    reopened.filter((id) => !findOpenTaskBlock(session, id)),
  );
  clearTaskCheckpoints(session, reopened);
  clearReasonPending(session, reopened);
  refreshWhenBreakerOn(session);
}

// 재실행은 원래 nextTaskIds를 안 고쳤다. 차단을 껐을 때는 그 동작을 그대로 둔다
function refreshWhenBreakerOn(session: ExecuteSession): void {
  if (isTaskBreakerOn(session)) refreshReadyTasks(session);
}

export function applyTaskBlocked(session: ExecuteSession, block: TaskBlock): void {
  session.taskBlocks = [...(session.taskBlocks ?? []), block];
  refreshReadyTasks(session);
}

export interface TaskUnblock {
  blockId: string;
  choice: BlockedTaskChoice;
  resolvedAt: string;
  /** 답한 명령을 돌린 폴더. 대기 파일에 직접 적은 답이면 없다 */
  answeredFrom?: string;
}

/** 사람 답을 세션에 반영한다. 라이브 resolveTaskBlock()과 replay가 같이 쓴다 */
export function applyTaskUnblocked(session: ExecuteSession, unblock: TaskUnblock): void {
  const { blockId, choice, resolvedAt, answeredFrom } = unblock;
  const block = session.taskBlocks?.find((b) => b.blockId === blockId && !b.resolution);
  if (!block) return;

  const resolution = { choice, resolvedAt, ...(answeredFrom ? { answeredFrom } : {}) };
  // 실행을 끝내면 이 세션의 다른 막힘에도 더 물을 것이 없다
  const closes = (b: TaskBlock) => !b.resolution && (choice === 'abort' || b.blockId === blockId);
  session.taskBlocks = session.taskBlocks?.map((b) => (closes(b) ? { ...b, resolution } : b));

  const reopens = choice !== 'abort' && hasEvaluated(session);
  session.status = statusAfterUnblock(session, choice);
  if (choice === 'abort') {
    session.terminationReason = 'blocked_task_abort';
    session.evolveStage = undefined;
    return;
  }

  resetTaskFailures(session, [block.taskId]);
  if (choice !== 'retry') applyTaskResult(session, personResult(session, block.taskId, choice));
  if (reopens) discardEvaluation(session);
  else if (session.evaluationResult) session.unblockedSinceEvaluation = true;
  refreshReadyTasks(session);
}

/** 이 답으로 버려야 하는 평가가 있는지. 재실행 중에 남아 있는 앞 평가는 여기 안 들고 unblockedSinceEvaluation으로 표시한다 */
function hasEvaluated(session: ExecuteSession): boolean {
  return (
    session.status === 'completed' ||
    session.evaluateStage === 'structural' ||
    session.evaluateStage === 'contextual'
  );
}

function statusAfterUnblock(
  session: ExecuteSession,
  choice: BlockedTaskChoice,
): ExecuteSession['status'] {
  if (choice === 'abort') return 'failed';
  return hasEvaluated(session) ? 'executing' : session.status;
}

function personResult(
  session: ExecuteSession,
  taskId: string,
  personDecision: 'manual' | 'skip',
): TaskExecutionResult {
  return {
    taskId,
    status: personDecision === 'manual' ? 'completed' : 'skipped',
    output:
      personDecision === 'manual'
        ? '연속 실패로 막힌 뒤 사람이 직접 고쳤다'
        : '연속 실패로 막힌 뒤 사람이 건너뛰기를 골랐다',
    artifacts: session.taskResults.find((r) => r.taskId === taskId)?.artifacts ?? [],
    personDecision,
  };
}

function discardEvaluation(session: ExecuteSession): void {
  session.evaluateStage = undefined;
  session.evolveStage = undefined;
  session.structuralResult = undefined;
  session.acCheckRuns = undefined;
  session.evaluationResult = undefined;
  session.humanEyeCheck = undefined;
  session.unblockedSinceEvaluation = undefined;
}

/** 더한 공개 API 이름을 세션에 쌓는다. 라이브 addPublicApi()와 replay가 같이 쓴다 */
export function applyPublicApiAdded(session: ExecuteSession, additions: PublicApiAddition[]): void {
  session.publicApiAdditions = [...(session.publicApiAdditions ?? []), ...additions];
}

export const EXECUTE_AGGREGATE_TYPE = 'execute';

export interface InitialExecuteSessionInput {
  sessionId: string;
  specId: string;
  spec: Spec;
  preparedPlan?: ExecutionPlan;
  codeGraphRepoRoot?: string;
  targetRepository?: ExecuteSession['targetRepository'];
  origin: SessionOrigin;
  conductorPlan?: boolean;
  timestamp: string;
  taskBreakerThreshold?: number;
  taskBaseline?: TaskBaselineMode;
}

/** 시작 이벤트 하나만 반영한 세션. 새로 만들 때와 이벤트로 세션을 복원할 때 같은 꼴을 쓴다 */
export function createInitialExecuteSession(input: InitialExecuteSessionInput): ExecuteSession {
  const { preparedPlan } = input;
  return {
    sessionId: input.sessionId,
    specId: input.specId,
    spec: input.spec,
    status: preparedPlan ? 'plan_complete' : 'planning',
    currentStep: preparedPlan ? 5 : 1,
    ...(preparedPlan
      ? { executionPlan: preparedPlan, assignedWorktree: input.codeGraphRepoRoot }
      : {}),
    planningSteps: [],
    taskResults: [],
    completedTaskIds: [],
    nextTaskId: null,
    nextTaskIds: [],
    subTasks: [],
    driftHistory: [],
    evolutionHistory: [],
    currentGeneration: 0,
    lateralTriedPersonas: [],
    lateralAttempts: 0,
    humanGates: [],
    codeGraphRepoRoot: input.codeGraphRepoRoot,
    targetRepository: input.targetRepository,
    ...originField(input.origin),
    ...(input.conductorPlan ? { conductorPlan: true as const } : {}),
    ...(input.taskBreakerThreshold === undefined
      ? {}
      : { taskBreakerThreshold: input.taskBreakerThreshold }),
    ...(input.taskBaseline === undefined ? {} : { taskBaseline: input.taskBaseline }),
    createdAt: input.timestamp,
    updatedAt: input.timestamp,
  };
}

/**
 * ExecuteSessionRepository — Event Replay 기반 ExecuteSession 재구성.
 * 도메인 전용 Repository: aggregate_type='execute' 이벤트만 처리.
 */
export class ExecuteSessionRepository extends EventSourcedSessionRepository<ExecuteSession> {
  /** 두 설정은 시작 이벤트에 값이 없는 옛 세션에만 쓴다. 안 넘기면 기본값을 쓴다 */
  constructor(
    eventStore: IEventStore,
    private taskBreakerThreshold?: number,
    private taskBaseline?: TaskBaselineMode,
  ) {
    super(eventStore, EXECUTE_AGGREGATE_TYPE);
  }

  protected foldEvents(sessionId: string, events: DomainEvent[]): ExecuteSession {
    const firstEvent = events[0]!;
    const startPayload = firstEvent.payload as {
      specId: string;
      goal: string;
      spec?: Spec;
      codeGraphRepoRoot?: string;
      preparedPlan?: ExecutionPlan;
      targetRepository?: ExecuteSession['targetRepository'];
      conductorPlan?: true;
      taskBreakerThreshold?: number;
      taskBaseline?: TaskBaselineMode;
    };
    // 옛 이벤트의 문자열 AC를 레코드로 바꾼다
    const spec = startPayload.spec
      ? normalizeSpec(startPayload.spec)
      : this.buildMinimalSpec(startPayload);
    const session = createInitialExecuteSession({
      sessionId,
      specId: startPayload.specId ?? '',
      spec,
      preparedPlan: startPayload.preparedPlan && restorePlanAcIds(spec, startPayload.preparedPlan),
      codeGraphRepoRoot: startPayload.codeGraphRepoRoot,
      targetRepository: startPayload.targetRepository,
      origin: readSessionOrigin(firstEvent.payload),
      conductorPlan: startPayload.conductorPlan,
      timestamp: firstEvent.timestamp,
      taskBreakerThreshold: startPayload.taskBreakerThreshold ?? this.taskBreakerThreshold,
      taskBaseline: startPayload.taskBaseline ?? this.taskBaseline,
    });

    for (const event of events) {
      this.applyEvent(session, event);
    }

    return session;
  }

  private applyEvent(session: ExecuteSession, event: DomainEvent): void {
    session.updatedAt = event.timestamp;
    const payload = event.payload as Record<string, unknown>;

    switch (event.eventType) {
      case EventType.EXECUTE_SESSION_STARTED:
        // 이미 초기 상태에서 처리됨
        break;

      case EventType.EXECUTE_PLANNING_STEP_COMPLETED: {
        const stepResult = payload.stepResult as PlanningStepResult | undefined;
        if (stepResult) {
          session.planningSteps.push(restoreStepAcIds(session.spec, stepResult));
          session.currentStep = session.planningSteps.length + 1;
        }
        break;
      }

      case EventType.EXECUTE_PLANNING_REWOUND: {
        const keepSteps = payload.keepSteps;
        if (typeof keepSteps === 'number') {
          session.planningSteps.splice(keepSteps);
          session.currentStep = session.planningSteps.length + 1;
        }
        break;
      }

      case EventType.EXECUTE_CONDUCTOR_SELECTED:
        session.conductorPlan = true;
        break;

      case EventType.EXECUTE_REPOSITORY_CHECKED:
        session.planBoundaryError = typeof payload.error === 'string' ? payload.error : undefined;
        break;

      case EventType.EXECUTE_PLAN_COMPLETED: {
        const executionPlan = payload.executionPlan as ExecutionPlan | undefined;
        if (executionPlan) {
          session.executionPlan = restorePlanAcIds(session.spec, executionPlan);
        }
        session.status = 'plan_complete';
        break;
      }

      case EventType.EXECUTE_PUBLIC_API_ADDED:
        applyPublicApiAdded(session, payload.additions as PublicApiAddition[]);
        break;

      case EventType.EXECUTE_EXECUTION_STARTED:
        applyExecutionStarted(session, payload as unknown as ExecutionStartRecord);
        break;

      case EventType.EXECUTE_WORKTREE_BASELINE_ADDED:
        applyWorktreeBaseline(session, payload as unknown as WorktreeBaselineRecord);
        break;

      case EventType.EXECUTE_TASK_COMPLETED: {
        // addSubTasks()가 같은 이벤트 타입을 빌려 쓴다. 태스크 결과로 fold하면 taskId 없는 결과가 생긴다
        if (payload.type === 'sub_tasks_spawned') {
          const subTasks = payload.subTasks as SubTask[] | undefined;
          if (subTasks) session.subTasks.push(...subTasks);
          break;
        }
        applyTaskResult(session, readTaskResult(payload));
        break;
      }

      case EventType.EXECUTE_TASK_CHECKPOINT:
        applyTaskCheckpoint(session, payload as unknown as TaskCheckpointRecord);
        break;

      case EventType.EXECUTE_TASK_VERIFICATION_FAILED:
        applyVerificationFailure(session, payload as unknown as VerificationFailureRecord);
        break;

      case EventType.EXECUTE_TASK_BLOCKED:
        applyTaskBlocked(session, payload as unknown as TaskBlock);
        break;

      case EventType.EXECUTE_TASK_UNBLOCKED:
        applyTaskUnblocked(session, payload as unknown as TaskUnblock);
        break;

      case EventType.EVALUATE_STRUCTURAL_STARTED: {
        session.evaluateStage = 'structural';
        const { commands } = payload as { commands?: StructuralCommand[] };
        session.structuralCommands = commands;
        session.acCheckRuns = payload.acCheckRuns as AcCheckRun[] | undefined;
        session.humanEyeCheck = undefined;
        break;
      }

      case EventType.EVALUATE_STRUCTURAL_COMPLETED: {
        const structuralResult = payload as unknown as {
          allPassed: boolean;
          commands: Array<{ name: string; exitCode: number }>;
        };
        const fullResult = payload.structuralResult as StructuralResult | undefined;
        if (fullResult) {
          session.structuralResult = fullResult;
        } else if (structuralResult) {
          // 전체 결과를 싣기 전에 쌓인 이벤트는 이름과 종료 코드만 있어 최소 복원한다
          session.structuralResult = session.structuralResult ?? {
            commands: (structuralResult.commands ?? []).map((c) => ({
              name: c.name,
              command: '',
              exitCode: c.exitCode,
              output: '',
            })),
            allPassed: structuralResult.allPassed ?? false,
          };
        }
        if (Array.isArray(payload.acCheckRuns)) {
          session.acCheckRuns = payload.acCheckRuns as AcCheckRun[];
        }
        break;
      }

      case EventType.EVALUATE_CONTEXTUAL_STARTED:
        session.evaluateStage = 'contextual';
        session.humanEyeCheck = undefined;
        session.evidenceRejections = undefined;
        break;

      case EventType.EXECUTE_EVIDENCE_REJECTED:
        session.evidenceRejections = payload.attempt as number;
        break;

      case EventType.EVALUATE_CONTEXTUAL_COMPLETED:
        break;

      case EventType.EVALUATE_SHORT_CIRCUITED: {
        session.evaluateStage = 'complete';
        session.evolveStage = undefined;
        const shortCircuitResult = payload.structuralResult as StructuralResult | undefined;
        if (shortCircuitResult) {
          session.structuralResult = shortCircuitResult;
        }
        // 이전 이벤트에는 evaluationResult가 없어 라이브와 같은 함수로 다시 만든다
        const shortCircuited = payload.evaluationResult as EvaluationResult | undefined;
        session.evaluationResult = shortCircuited
          ? restoreEvaluation(session.spec, shortCircuited)
          : buildShortCircuitEvaluation(session.spec, (payload.reason as string | undefined) ?? '');
        session.evaluatedGeneration = session.currentGeneration;
        session.unblockedSinceEvaluation = undefined;
        break;
      }

      case EventType.EXECUTE_EVALUATION_COMPLETED: {
        const evaluationResult = payload.evaluationResult as EvaluationResult | undefined;
        if (evaluationResult) {
          session.evaluationResult = restoreEvaluation(session.spec, evaluationResult);
          session.evaluateStage = 'complete';
        }
        if (Array.isArray(payload.acCheckRuns)) {
          session.acCheckRuns = payload.acCheckRuns as AcCheckRun[];
        }
        session.evaluatedGeneration = session.currentGeneration;
        session.unblockedSinceEvaluation = undefined;
        session.evolveStage = undefined;
        break;
      }

      case EventType.EXECUTE_HUMAN_EYE_REQUESTED:
        session.humanEyeCheck = {
          acIds: payload.acIds as string[],
          requestedAt: payload.requestedAt as string,
          status: 'waiting',
        };
        break;

      case EventType.EXECUTE_HUMAN_EYE_RESOLVED:
        applyHumanEyeResolved(session, payload as unknown as HumanEyeResolution);
        break;

      case EventType.EXECUTE_SESSION_COMPLETED:
        session.status = 'completed';
        break;

      case EventType.EXECUTE_SESSION_FAILED:
        session.status = 'failed';
        break;

      case EventType.EXECUTE_DRIFT_MEASURED: {
        const full = payload.driftScore as DriftScore | undefined;
        if (full) {
          session.driftHistory.push(full);
          break;
        }
        // driftScore를 통째로 싣기 전의 이벤트에는 status, threshold, hint가 없다
        const legacy = payload as unknown as { taskId: string } & Omit<
          LegacySpecDrift,
          'status' | 'threshold' | 'hint'
        >;
        if (legacy?.taskId) {
          session.driftHistory.push({
            taskId: legacy.taskId,
            overall: legacy.overall,
            dimensions: legacy.dimensions,
            thresholdExceeded: legacy.thresholdExceeded,
          });
        }
        break;
      }

      // ─── Evolution Loop ─────────────────────────────────────

      case EventType.EVOLVE_STRUCTURAL_FIX_STARTED:
        session.evolveStage = 'fix';
        session.status = 'executing';
        break;

      case EventType.EVOLVE_STRUCTURAL_FIX_COMPLETED: {
        // completeStructuralFix()가 evaluateStage/structuralResult/evaluationResult/status를
        // 리셋한 결과를 resetState로 기록해두었으므로 그대로 복원한다 (null → undefined)
        const resetState = payload.resetState as
          | {
              evaluateStage: EvaluateStage | null;
              structuralResult: StructuralResult | null;
              evaluationResult: EvaluationResult | null;
              status: ExecuteStatus;
            }
          | undefined;
        if (resetState) {
          session.evaluateStage = resetState.evaluateStage ?? undefined;
          session.structuralResult = resetState.structuralResult ?? undefined;
          session.acCheckRuns = undefined;
          session.unblockedSinceEvaluation = undefined;
          session.evaluationResult = resetState.evaluationResult
            ? restoreEvaluation(session.spec, resetState.evaluationResult)
            : undefined;
          session.humanEyeCheck = undefined;
          session.status = resetState.status;
        }
        const fixTasks = payload.fixTasks;
        if (Array.isArray(fixTasks)) addFixArtifacts(session, fixTasks as FixTask[]);
        break;
      }

      case EventType.EVOLVE_SPEC_PATCHED: {
        const patchedSpec = payload.spec as Spec | undefined;
        const delta = payload.delta as SpecDelta | undefined;
        const generation = payload.generation as number | undefined;

        // 라이브는 패치를 적용하기 전에 recordEvolutionGeneration()으로 직전 세대를 남긴다.
        // 그 호출은 이벤트가 없으므로 같은 스냅샷을 여기서 패치 적용 전에 만든다
        if (delta && generation !== undefined) {
          session.evolutionHistory.push({
            generation: session.currentGeneration,
            spec: session.spec,
            evaluationScore: session.evaluationResult?.overallScore ?? 0,
            goalAlignment: session.evaluationResult?.goalAlignment ?? 0,
            delta,
          });
        }

        if (patchedSpec) {
          session.spec = normalizeSpec(patchedSpec);
        }
        if (generation !== undefined) {
          session.currentGeneration = generation;
        }
        session.evolveStage = 'patch';
        break;
      }

      case EventType.EVOLVE_RE_EXECUTION_STARTED: {
        session.evolveStage = 're_executing';
        session.status = 'executing';
        const reExecTaskIds = payload.taskIds as string[] | undefined;
        if (reExecTaskIds) applyReExecutionStarted(session, reExecTaskIds);
        break;
      }

      case EventType.EVOLVE_TASK_COMPLETED:
        applyEvolveTaskResult(session, readTaskResult(payload));
        break;

      case EventType.EVOLVE_TERMINATED: {
        const terminationReason = payload.reason as TerminationReason | undefined;
        if (terminationReason) {
          session.terminationReason = terminationReason;
          session.status = terminationReason === 'success' ? 'completed' : 'failed';
          session.evolveStage = undefined;
        }
        break;
      }

      // ─── Lateral Thinking ──────────────────────────────────────

      case EventType.EVOLVE_LATERAL_STARTED:
        session.evolveStage = 'lateral';
        session.status = 'executing';
        session.lateralCurrentPersona = payload.persona as string;
        session.lateralCurrentPattern = payload.pattern as string;
        break;

      case EventType.EVOLVE_LATERAL_COMPLETED: {
        const lateralPersona = payload.persona as string;
        if (lateralPersona) {
          session.lateralTriedPersonas.push(lateralPersona);
          session.lateralAttempts++;
        }
        session.lateralCurrentPersona = undefined;
        session.lateralCurrentPattern = undefined;
        break;
      }

      case EventType.EXECUTE_AUDIT_COMPLETED:
        session.auditResult = payload.auditResult as AuditResult;
        break;

      // ─── Role Agent ────────────────────────────────────────────

      // matches, consensus를 싣기 전의 이벤트로는 역할 상태를 복원하지 못한다.
      // 값이 있을 때만 반영해서 그 구간의 세션은 역할 상태가 빈 채로 재구성된다
      case EventType.ROLE_MATCH_COMPLETED: {
        const matches = payload.matches as RoleMatch[] | undefined;
        if (matches) session.roleMatches = matches;
        break;
      }

      case EventType.ROLE_CONSENSUS_COMPLETED: {
        const consensus = payload.consensus as RoleConsensus | undefined;
        if (consensus) session.roleConsensus = consensus;
        break;
      }

      case EventType.ROLE_STATE_CLEARED:
        session.roleMatches = undefined;
        session.roleConsensus = undefined;
        break;

      case EventType.EVOLVE_HUMAN_ESCALATION: {
        const gate = payload.gate as HumanGate | undefined;
        session.evolveStage = undefined;
        if (gate) {
          session.humanGates.push(structuredClone(gate));
          session.status = 'awaiting_human';
        } else {
          // 게이트가 생기기 전 이벤트는 그때처럼 실패 종료로 되살린다
          session.terminationReason = 'human_escalation';
          session.status = 'failed';
        }
        break;
      }

      case EventType.EVOLVE_HUMAN_GATE_RESOLVED: {
        const gate = session.humanGates.find((g) => g.gateId === payload.gateId);
        if (gate) {
          gate.status = 'resolved';
          gate.resolution = payload.resolution as HumanGateResolution;
        }
        if (payload.resumes === true) {
          session.status = 'executing';
        } else {
          // 뒤따르는 EVOLVE_TERMINATED 전에 프로세스가 끊겨도 대기 상태에 갇히지 않게 여기서 종료한다
          session.status = 'failed';
          session.terminationReason = 'human_escalation';
        }
        break;
      }

      // EXECUTE_PLAN_VALIDATED 등 — 세션 상태에 직접 영향 없음
      default:
        break;
    }
  }

  /**
   * 이전 payload 형식(spec 전체 없음)을 위한 최소 Spec 생성.
   * 재구성은 되지만 일부 데이터가 불완전할 수 있음.
   */
  private buildMinimalSpec(startPayload: { specId: string; goal: string }): Spec {
    return {
      version: '1.0',
      goal: startPayload.goal ?? '',
      constraints: [],
      acceptanceCriteria: [],
      ontologySchema: { entities: [], relations: [] },
      gestaltAnalysis: [],
      metadata: {
        specId: startPayload.specId ?? '',
        interviewSessionId: '',
        resolutionScore: 0,
        generatedAt: '',
      },
    };
  }
}
