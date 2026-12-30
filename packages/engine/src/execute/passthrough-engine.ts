import type {
  Spec,
  ExecuteSession,
  PlanningStepInput,
  TaskExecutionResult,
  AcHumanVerdict,
  EvaluationInput,
  StructuralResult,
  FixTask,
  SpecPatch,
  RoleMatch,
  RolePerspective,
  RoleConsensus,
  BaselineCapture,
  HumanGateOptionId,
} from '#core/core/types.js';
import type { ExecuteCodeGraph } from './code-graph-port.js';
import type { StructureVerdict } from './structure-verdict.js';
import type { PublicApiAdditionInput } from './public-api-additions.js';
import { ExecuteError } from '#core/core/errors.js';
import { type Result } from '#core/core/result.js';
import {
  EVOLVE_SUCCESS_THRESHOLD,
  EVOLVE_GOAL_ALIGNMENT_THRESHOLD,
  TASK_BREAKER_THRESHOLD,
} from '#core/core/constants.js';
import { EventStore } from '#core/events/store.js';
import { breakerHoldsSuccess } from './task-breaker.js';
import { hasFailedAcCheck } from './ac-checks.js';
import { blockedByHumanEye } from './human-eye-checks.js';
import { ExecuteSessionManager } from './session.js';
import { meetsSuccessCondition } from './termination-detector.js';
import type { AgentRegistry } from '../agent/registry.js';
import type { RoleAgentRegistry } from '../agent/role-agent-registry.js';
import type { LateralResult } from '#core/resilience/types.js';
import { PlanningOrchestrator } from './orchestrators/planning.js';
import { ExecutionOrchestrator } from './orchestrators/execution.js';
import {
  EvaluationOrchestrator,
  type ResolveHumanEyeOptions,
  type StartEvaluationOptions,
} from './orchestrators/evaluation.js';
import { EvolutionOrchestrator } from './orchestrators/evolution.js';
import type { ExecuteConfig } from '#core/core/config.js';
import type {
  ExecuteContext,
  PassthroughStartResult,
  PassthroughPlanStepResult,
  PassthroughPlanCompleteResult,
  PassthroughPlanAmendResult,
  PassthroughPlanSubmitResult,
  PlanSubmitInput,
  PassthroughExecutionStartResult,
  PassthroughTaskSubmitResult,
  PassthroughRoleMatchResult,
  PassthroughRoleConsensusResult,
  PassthroughEvaluateResult,
  PassthroughEvolveFixResult,
  PassthroughEvolvePatchResult,
  PassthroughReExecuteResult,
  PassthroughGateResolveResult,
  TaskExecutionContext,
} from './orchestrators/types.js';

// Re-export all context/result types so existing importers
// (MCP handlers, benchmarks, tests) keep using this module's path unchanged.
export type {
  ExecuteContext,
  PassthroughStartResult,
  PassthroughPlanStepResult,
  PassthroughPlanCompleteResult,
  PassthroughPlanAmendResult,
  PassthroughPlanSubmitResult,
  PlanSubmitInput,
  TaskExecutionContext,
  PassthroughRoleMatchResult,
  PassthroughRoleConsensusResult,
  PassthroughExecutionStartResult,
  PassthroughTaskSubmitResult,
  StructuralEvaluateContext,
  ContextualEvaluateContext,
  PassthroughEvaluateResult,
  StructuralFixContext,
  ContextualEvolveContext,
  ReExecutionContext,
  PassthroughEvolveFixResult,
  PassthroughEvolvePatchResult,
  PassthroughReExecuteResult,
  PassthroughGateResolveResult,
} from './orchestrators/types.js';

// ─── Engine (thin facade) ──────────────────────────────────────

export class PassthroughExecuteEngine {
  private sessionManager: ExecuteSessionManager;
  private planningOrch: PlanningOrchestrator;
  private executionOrch: ExecutionOrchestrator;
  private evaluationOrch: EvaluationOrchestrator;
  private evolutionOrch: EvolutionOrchestrator;
  private evaluateThresholds: { success: number; goalAlignment: number };

  constructor(
    eventStore: EventStore,
    agentRegistry?: AgentRegistry,
    roleAgentRegistry?: RoleAgentRegistry,
    executeConfig?: ExecuteConfig,
    codeGraph?: ExecuteCodeGraph,
  ) {
    this.sessionManager = new ExecuteSessionManager(
      eventStore,
      executeConfig?.taskBreakerThreshold ?? TASK_BREAKER_THRESHOLD,
      executeConfig?.taskBaseline,
    );
    this.sessionManager.loadFromStore();
    this.evaluateThresholds = {
      success: executeConfig?.successThreshold ?? EVOLVE_SUCCESS_THRESHOLD,
      goalAlignment: executeConfig?.goalAlignmentThreshold ?? EVOLVE_GOAL_ALIGNMENT_THRESHOLD,
    };

    this.planningOrch = new PlanningOrchestrator(
      this.sessionManager,
      eventStore,
      agentRegistry,
      roleAgentRegistry,
      codeGraph,
    );
    this.executionOrch = new ExecutionOrchestrator(
      this.sessionManager,
      eventStore,
      agentRegistry,
      roleAgentRegistry,
      codeGraph,
    );
    this.evaluationOrch = new EvaluationOrchestrator(
      this.sessionManager,
      eventStore,
      agentRegistry,
      roleAgentRegistry,
      codeGraph,
      this.evaluateThresholds,
    );
    this.evolutionOrch = new EvolutionOrchestrator(
      this.sessionManager,
      eventStore,
      agentRegistry,
      roleAgentRegistry,
      executeConfig,
    );
  }

  getSessionManager(): ExecuteSessionManager {
    return this.sessionManager;
  }

  /** 평가 성공 판정 기준값. 설정이 없으면 상수 기본값이다 */
  getEvaluateThresholds(): { success: number; goalAlignment: number } {
    return this.evaluateThresholds;
  }

  /** 마지막 평가가 성공 조건을 채웠는지. evolve가 종료를 정할 때와 같은 조건을 쓴다 */
  meetsSuccessCondition(
    session: Pick<
      ExecuteSession,
      | 'spec'
      | 'evaluationResult'
      | 'acCheckRuns'
      | 'humanEyeCheck'
      | 'taskBlocks'
      | 'taskBreakerThreshold'
      | 'unblockedSinceEvaluation'
    >,
  ): boolean {
    if (!session.evaluationResult) return false;
    return meetsSuccessCondition({
      currentScore: session.evaluationResult.overallScore,
      currentGoalAlignment: session.evaluationResult.goalAlignment,
      hasFailedAcCheck: hasFailedAcCheck(session),
      blockedByHumanEye: blockedByHumanEye(session),
      breakerHoldsSuccess: breakerHoldsSuccess(session),
      successThreshold: this.evaluateThresholds.success,
      goalAlignmentThreshold: this.evaluateThresholds.goalAlignment,
    });
  }

  resumePlanning(session: ExecuteSession): ExecuteContext | undefined {
    return this.planningOrch.resumePlanning(session);
  }

  // ─── Planning ────────────────────────────────────────────────

  start(
    spec: Spec,
    opts: { codeGraphRepoRoot?: string; conductorPlan?: boolean; cwd?: string } = {},
  ): Result<PassthroughStartResult, ExecuteError> {
    return this.planningOrch.start(spec, opts);
  }

  planStep(
    sessionId: string,
    stepResult: PlanningStepInput,
  ): Result<PassthroughPlanStepResult, ExecuteError> {
    return this.planningOrch.planStep(sessionId, stepResult);
  }

  planSubmit(
    sessionId: string,
    plan: PlanSubmitInput,
    opts: { conductor?: { cwd?: string } } = {},
  ): Result<PassthroughPlanSubmitResult, ExecuteError> {
    return this.planningOrch.planSubmit(sessionId, plan, opts);
  }

  planComplete(sessionId: string): Result<PassthroughPlanCompleteResult, ExecuteError> {
    return this.planningOrch.planComplete(sessionId);
  }

  addPublicApi(
    sessionId: string,
    inputs: readonly PublicApiAdditionInput[],
  ): Result<PassthroughPlanAmendResult, ExecuteError> {
    return this.planningOrch.addPublicApi(sessionId, inputs);
  }

  // ─── Execution ───────────────────────────────────────────────

  captureBaseline(sessionId: string, cwd?: string): Promise<BaselineCapture> {
    return this.executionOrch.captureBaseline(sessionId, cwd);
  }

  startExecution(
    sessionId: string,
    capture?: BaselineCapture,
  ): Result<PassthroughExecutionStartResult, ExecuteError> {
    return this.executionOrch.startExecution(sessionId, capture);
  }

  submitTaskResult(
    sessionId: string,
    taskResult: TaskExecutionResult,
    cwd?: string,
  ): Promise<Result<PassthroughTaskSubmitResult, ExecuteError>> {
    return this.executionOrch.submitTaskResult(sessionId, taskResult, cwd);
  }

  roleMatch(
    sessionId: string,
    matchResult?: RoleMatch[],
  ): Result<PassthroughRoleMatchResult, ExecuteError> {
    return this.executionOrch.roleMatch(sessionId, matchResult);
  }

  roleConsensus(
    sessionId: string,
    perspectives?: RolePerspective[],
    consensus?: RoleConsensus,
  ): Result<PassthroughRoleConsensusResult, ExecuteError> {
    return this.executionOrch.roleConsensus(sessionId, perspectives, consensus);
  }

  hydrateSuggestedFiles(
    context: TaskExecutionContext,
    repoRoot: string,
  ): Promise<TaskExecutionContext> {
    return this.executionOrch.hydrateSuggestedFiles(context, repoRoot);
  }

  // ─── Evaluation ──────────────────────────────────────────────

  startEvaluation(
    sessionId: string,
    cwd?: string,
    opts: StartEvaluationOptions = {},
  ): Result<PassthroughEvaluateResult, ExecuteError> {
    return this.evaluationOrch.startEvaluation(sessionId, cwd, opts);
  }

  judgePlannedStructure(sessionId: string, cwd?: string): Promise<StructureVerdict | undefined> {
    return this.evaluationOrch.judgePlannedStructure(sessionId, cwd);
  }

  submitStructuralResult(
    sessionId: string,
    structuralResult: StructuralResult,
    opts: { structureVerdict?: StructureVerdict; cwd?: string } = {},
  ): Result<PassthroughEvaluateResult, ExecuteError> {
    return this.evaluationOrch.submitStructuralResult(sessionId, structuralResult, opts);
  }

  submitEvaluation(
    sessionId: string,
    evaluationResult: EvaluationInput,
    humanVerdicts: AcHumanVerdict[] = [],
    cwd?: string,
  ): Result<PassthroughEvaluateResult, ExecuteError> {
    return this.evaluationOrch.submitEvaluation(sessionId, evaluationResult, humanVerdicts, cwd);
  }

  /** 평가가 끝나고 사람 확인만 기다리는 세션인지. 없는 세션이면 false다 */
  isWaitingHumanEye(sessionId: string): boolean {
    return this.evaluationOrch.isWaitingHumanEye(sessionId);
  }

  /** 사람 확인의 답을 세션에 반영한다. 평가는 다시 시작하지 않는다 */
  resolveHumanEye(
    sessionId: string,
    opts: ResolveHumanEyeOptions = {},
  ): Result<PassthroughEvaluateResult, ExecuteError> {
    return this.evaluationOrch.resolveHumanEye(sessionId, opts);
  }

  // ─── Session accessors ───────────────────────────────────────

  getSession(sessionId: string): ExecuteSession {
    return this.sessionManager.get(sessionId);
  }

  listSessions(): ExecuteSession[] {
    return this.sessionManager.list();
  }

  // ─── Evolution ───────────────────────────────────────────────

  startStructuralFix(
    sessionId: string,
    fixTasks?: FixTask[],
  ): Result<PassthroughEvolveFixResult, ExecuteError> {
    return this.evolutionOrch.startStructuralFix(sessionId, fixTasks);
  }

  startContextualEvolve(
    sessionId: string,
    terminateReason?: 'caller',
  ): Result<PassthroughEvolveFixResult, ExecuteError> {
    return this.evolutionOrch.startContextualEvolve(sessionId, terminateReason);
  }

  submitSpecPatch(
    sessionId: string,
    patch: SpecPatch,
  ): Result<PassthroughEvolvePatchResult, ExecuteError> {
    return this.evolutionOrch.submitSpecPatch(sessionId, patch);
  }

  captureReExecutionBaseline(sessionId: string, taskIds: string[]): Promise<void> {
    return this.evolutionOrch.captureReExecutionBaseline(sessionId, taskIds);
  }

  submitReExecuteTaskResult(
    sessionId: string,
    taskResult: TaskExecutionResult,
  ): Promise<Result<PassthroughReExecuteResult, ExecuteError>> {
    return this.evolutionOrch.submitReExecuteTaskResult(sessionId, taskResult);
  }

  startLateralEvolve(sessionId: string): Result<PassthroughEvolveFixResult, ExecuteError> {
    return this.evolutionOrch.startLateralEvolve(sessionId);
  }

  submitLateralResult(
    sessionId: string,
    lateralResult: LateralResult,
  ): Result<PassthroughEvolvePatchResult, ExecuteError> {
    return this.evolutionOrch.submitLateralResult(sessionId, lateralResult);
  }

  resolveHumanGate(
    sessionId: string,
    answer: { gateId?: string; optionId: HumanGateOptionId; decision: string; rationale: string },
  ): Result<PassthroughGateResolveResult, ExecuteError> {
    return this.evolutionOrch.resolveHumanGate(sessionId, answer);
  }
}
