import type {
  ExecuteSession,
  ExecutionPlan,
  TaskExecutionResult,
  FixTask,
  SpecPatch,
  HumanGateOptionId,
  EvaluationResult,
  TerminationCondition,
} from '#core/core/types.js';
import {
  ExecuteError,
  ExecuteSessionNotFoundError,
  TaskExecutionError,
  errorMessage,
} from '#core/core/errors.js';
import { type Result, ok, err } from '#core/core/result.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { ExecuteSessionManager } from '../session.js';
import { EXECUTE_AGGREGATE_TYPE } from '../repository.js';
import {
  EXECUTE_EXECUTION_SYSTEM_PROMPT,
  EVOLVE_STRUCTURAL_FIX_SYSTEM_PROMPT,
  EVOLVE_CONTEXTUAL_SYSTEM_PROMPT,
  buildStructuralFixPrompt,
  buildContextualEvolvePrompt,
  buildReExecutionPrompt,
  type ReExecutionAcs,
} from '../prompts.js';
import { DRIFT_THRESHOLD } from '#core/core/constants.js';
import type { ExecuteConfig } from '#core/core/config.js';
import { logger } from '#core/core/logger.js';
import { validateSpecPatch } from '../spec-patch-validator.js';
import { applySpecPatch, foldSpecChanges, type SpecChanges } from '../spec-patch-applier.js';
import { computeAcIdFloor, mergeCriteriaPatch } from '../../spec/acceptance-criteria.js';
import { findUnclaimedAcIds, identifyImpactedTasks } from '../impact-identifier.js';
import { findUnmetAcs, type UnmetAcs } from '../unmet-acs.js';
import { findPlanTask } from '../parallel-groups.js';
import {
  breakerHoldsSuccess,
  findOpenTaskBlock,
  personSkippedTaskIds,
  refusedSubmission,
  sessionNextTask,
  unfinishedAcs,
} from '../task-breaker.js';
import { acceptedResult, verificationFailureRecord, verifyReExecution } from '../change-audit.js';
import { recordWithCheckpoint, stackTaskCheckpoint } from '../task-checkpoint.js';
import { hasFailedAcCheck } from '../ac-checks.js';
import { blockedByHumanEye, humanEyeAcIds, waitingHumanEye } from '../human-eye-checks.js';
import { pendingRejections, readStoredCheck } from '../human-eye-sync.js';
import { checkTermination } from '../termination-detector.js';
import type { AgentRegistry } from '../../agent/registry.js';
import { mergeSystemPrompt } from '../../agent/prompt-resolver.js';
import { classifyStagnation } from '#core/resilience/stagnation-detector.js';
import {
  suggestPersona,
  buildLateralContext,
  buildEscalationContext,
  buildEscalationGate,
  gateOptionResumesSession,
} from '#core/resilience/lateral.js';
import type {
  LateralResult,
  LateralPersonaName,
  StagnationPattern,
} from '#core/resilience/types.js';
import type { RoleAgentRegistry } from '../../agent/role-agent-registry.js';
import type {
  ReExecutionContext,
  PassthroughEvolveFixResult,
  PassthroughEvolvePatchResult,
  PassthroughReExecuteResult,
  PassthroughGateResolveResult,
} from './types.js';

export class EvolutionOrchestrator {
  constructor(
    private sessionManager: ExecuteSessionManager,
    private eventStore: EventStore,
    private agentRegistry?: AgentRegistry,
    _roleAgentRegistry?: RoleAgentRegistry,
    private executeConfig?: ExecuteConfig,
  ) {}

  /**
   * evolve_fix: Structural 실패 시 fix context를 반환하거나, fix 결과를 제출한다.
   * - fixTasks 없으면: fixContext 반환 (caller가 fix 생성)
   * - fixTasks 있으면: fix 기록 후 re-evaluate를 위한 상태 복원
   */
  startStructuralFix(
    sessionId: string,
    fixTasks?: FixTask[],
  ): Result<PassthroughEvolveFixResult, ExecuteError> {
    try {
      const session = this.sessionManager.get(sessionId);

      // Call 1: Return fix context (no fixTasks submitted)
      if (!fixTasks) {
        if (!session.structuralResult || session.structuralResult.allPassed) {
          return err(new ExecuteError('No structural failures to fix'));
        }

        this.sessionManager.startStructuralFix(sessionId);
        const failedCommands = session.structuralResult.commands.filter((c) => c.exitCode !== 0);

        return ok({
          session: this.sessionManager.get(sessionId),
          fixContext: {
            systemPrompt: mergeSystemPrompt(
              EVOLVE_STRUCTURAL_FIX_SYSTEM_PROMPT,
              this.agentRegistry,
              'evaluate',
            ),
            fixPrompt: buildStructuralFixPrompt(session.spec, failedCommands, session.taskResults),
            phase: 'evolving',
            stage: 'fix',
            failedCommands,
          },
        });
      }

      // Call 2: Submit fix results — completeStructuralFix()가 이벤트 스토어를 거쳐
      // evaluateStage/structuralResult/evaluationResult/status를 리셋한다.
      this.sessionManager.completeStructuralFix(sessionId, fixTasks);

      return ok({
        session: this.sessionManager.get(sessionId),
      });
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError) return err(e);
      return err(new ExecuteError(`Failed structural fix: ${errorMessage(e)}`));
    }
  }

  /**
   * evolve: Contextual evolution 시작.
   * - evaluationResult에서 gap 분석 후 evolveContext 반환
   * - caller가 SpecPatch를 생성
   * - terminateReason='caller'이면 즉시 종료
   */
  startContextualEvolve(
    sessionId: string,
    terminateReason?: 'caller',
  ): Result<PassthroughEvolveFixResult, ExecuteError> {
    try {
      const session = this.sessionManager.get(sessionId);

      if (terminateReason === 'caller') return ok(this.terminate(sessionId, 'caller'));

      const checked = this.evaluateTermination(session);
      if (!checked.ok) return checked;
      const { evaluationResult, termination } = checked.value;

      // 사람 답만 남은 세션이다. 점수가 안 오른다고 관점 전환이나 사람 게이트를 열면 답을 반영할 길이 막힌다
      if (termination && !waitingHumanEye(session)) {
        if (termination.reason === 'success') return ok(this.terminate(sessionId, 'success'));

        // Non-success → lateral thinking
        const pattern = classifyStagnation({
          evolutionHistory: session.evolutionHistory,
          currentScore: evaluationResult.overallScore,
          termination,
        });
        return ok(this.startNextPersona(session, evaluationResult, pattern));
      }

      return ok({
        session,
        evolveContext: {
          systemPrompt: mergeSystemPrompt(
            EVOLVE_CONTEXTUAL_SYSTEM_PROMPT,
            this.agentRegistry,
            'evaluate',
          ),
          evolvePrompt: buildContextualEvolvePrompt(
            session.spec,
            evaluationResult,
            session.evolutionHistory,
          ),
          phase: 'evolving',
          stage: 'evolve',
          evaluationResult,
          evolutionHistory: session.evolutionHistory,
        },
      });
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError) return err(e);
      return err(new ExecuteError(`Failed contextual evolve: ${errorMessage(e)}`));
    }
  }

  /**
   * evolve_patch: Spec 패치 제출 → 검증 → 적용 → impacted tasks 식별 → re-execute context 반환
   */
  submitSpecPatch(
    sessionId: string,
    patch: SpecPatch,
  ): Result<PassthroughEvolvePatchResult, ExecuteError> {
    try {
      const session = this.sessionManager.get(sessionId);

      const checked = this.precheckPatch(session, patch);
      if (!checked.ok) return checked;
      const plan = checked.value;
      const canReEvaluate = this.canReEvaluate(session);

      // Apply patch
      const generation = session.currentGeneration + 1;
      const { newSpec, delta } = applySpecPatch(
        session.spec,
        patch,
        generation,
        computeAcIdFloor(session),
      );

      // Record generation snapshot BEFORE applying
      this.sessionManager.recordEvolutionGeneration(sessionId, {
        generation: session.currentGeneration,
        spec: session.spec,
        evaluationScore: session.evaluationResult?.overallScore ?? 0,
        goalAlignment: session.evaluationResult?.goalAlignment ?? 0,
        delta,
      });

      // Apply patch to session
      this.sessionManager.patchSpec(sessionId, patch, newSpec, delta);

      // Identify impacted tasks
      const patched = this.sessionManager.get(sessionId);
      const changes = this.changesSinceEvaluation(patched);
      const unmet = this.unmetAcs(patched);
      const driftThreshold = this.executeConfig?.driftThreshold ?? DRIFT_THRESHOLD;
      const skipped = personSkippedTaskIds(patched);
      const impactedTaskIds = identifyImpactedTasks(
        plan.atomicTasks,
        patched.driftHistory,
        changes,
        driftThreshold,
        unmet.toFix.map((ac) => ac.acId),
      ).filter((id) => !skipped.includes(id));
      const heldAcIds = new Set(unfinishedAcs(patched).map((ac) => ac.acId));
      const acFields = {
        unclaimedAcIds: this.reExecutionAcs(patched).unclaimedIds,
        // 패치로 고친 AC는 승인을 기다리던 검사와 상관없이 재실행 대상에 든다. 막혔거나 건너뛴 태스크의 AC는 아니다
        waitingAcIds: unmet.waitingAcIds.filter(
          (id) => heldAcIds.has(id) || !changes.acChanges?.modified.includes(id),
        ),
      };

      if (impactedTaskIds.length === 0) {
        // evaluate는 executing 세션만 받는다. 돌릴 태스크가 없어도 재실행 단계를 열어야 재평가가 된다
        if (canReEvaluate) this.sessionManager.startReExecution(sessionId, []);
        return ok({
          session: this.sessionManager.get(sessionId),
          impactedTaskIds: [],
          ...acFields,
        });
      }

      // Start re-execution
      this.sessionManager.startReExecution(sessionId, impactedTaskIds);

      const updatedSession = this.sessionManager.get(sessionId);
      const reExecuteContext = this.buildReExecuteContext(updatedSession, impactedTaskIds);

      return ok({
        session: updatedSession,
        reExecuteContext: reExecuteContext ?? undefined,
        impactedTaskIds,
        ...acFields,
      });
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError) return err(e);
      return err(new ExecuteError(`Failed to submit spec patch: ${errorMessage(e)}`));
    }
  }

  /** 재실행 대상의 기준점을 새로 잡는다. submitSpecPatch와 submitLateralResult가 성공한 뒤, 호스트가 파일을 바꾸기 전에 부른다 */
  async captureReExecutionBaseline(sessionId: string, taskIds: string[]): Promise<void> {
    if (taskIds.length === 0) return;
    await stackTaskCheckpoint(this.sessionManager, sessionId, {
      reason: 're_execution_start',
      taskIds,
    });
  }

  /**
   * evolve_re_execute: Re-execution 중 태스크 결과 제출
   */
  async submitReExecuteTaskResult(
    sessionId: string,
    taskResult: TaskExecutionResult,
  ): Promise<Result<PassthroughReExecuteResult, ExecuteError>> {
    try {
      const session = this.sessionManager.get(sessionId);

      if (!session.executionPlan) {
        return err(new ExecuteError('No execution plan found'));
      }

      const found = findPlanTask(session.executionPlan, taskResult.taskId);
      if (!found.ok) return found;

      const verification = await verifyReExecution(session, taskResult);
      // git을 기다리는 사이에 막히거나 사람이 답했을 수 있어 대조 뒤의 세션으로 본다
      const refused = refusedSubmission(this.sessionManager.get(sessionId), taskResult.taskId);
      if (refused) return err(new TaskExecutionError(refused));

      if (verification && !verification.verified) {
        this.sessionManager.recordVerificationFailure(
          sessionId,
          verificationFailureRecord(taskResult.taskId, verification),
        );
        const failedSession = this.sessionManager.get(sessionId);
        // 막히지 않았으면 같은 태스크를 다시 내야 해서 다음 태스크를 안 준다
        const blocked = findOpenTaskBlock(failedSession, taskResult.taskId) !== undefined;
        const reExecuteContext = blocked ? this.buildReExecuteContext(failedSession) : null;
        return ok({
          session: failedSession,
          reExecuteContext: reExecuteContext ?? undefined,
          allTasksCompleted: blocked && reExecuteContext === null,
          verification,
        });
      }

      const accepted = acceptedResult(session, taskResult, verification);
      await recordWithCheckpoint(this.sessionManager, sessionId, taskResult.taskId, () =>
        this.sessionManager.addEvolveTaskResult(sessionId, accepted),
      );

      const updatedSession = this.sessionManager.get(sessionId);
      const nextContext = this.buildReExecuteContext(updatedSession);

      return ok({
        session: updatedSession,
        reExecuteContext: nextContext ?? undefined,
        allTasksCompleted: nextContext === null,
        verification,
      });
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError) return err(e);
      return err(
        new TaskExecutionError(`Failed to submit re-execute task result: ${errorMessage(e)}`),
      );
    }
  }

  /**
   * evolve_lateral: 다음 lateral persona를 suggest하거나 human_escalation 반환.
   * evolve에서 자동 분기되지만, caller가 명시적으로 다음 persona를 요청할 때도 사용.
   */
  startLateralEvolve(sessionId: string): Result<PassthroughEvolveFixResult, ExecuteError> {
    try {
      const session = this.sessionManager.get(sessionId);
      // 상태를 바꾸면 사람 답을 반영할 길이 막힌다. 부른 쪽은 돌려준 세션의 대기 상태로 알아본다
      if (waitingHumanEye(session)) return ok({ session });

      // lateral 재실행 뒤 성공했을 수 있어 종료 조건을 다시 본다
      const checked = this.evaluateTermination(session);
      if (!checked.ok) return checked;
      const { evaluationResult, termination } = checked.value;

      if (termination?.reason === 'success') return ok(this.terminate(sessionId, 'success'));

      // Classify stagnation for next persona suggestion
      const pattern = termination
        ? classifyStagnation({
            evolutionHistory: session.evolutionHistory,
            currentScore: evaluationResult.overallScore,
            termination,
          })
        : ('spinning' as const); // fallback if no termination yet

      return ok(this.startNextPersona(session, evaluationResult, pattern));
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError) return err(e);
      return err(new ExecuteError(`Failed lateral evolve: ${errorMessage(e)}`));
    }
  }

  /**
   * evolve_lateral_result: Lateral thinking 결과(specPatch) 제출.
   * 패치 검증을 통과해야 completeLateral()로 시도를 기록하고 submitSpecPatch()에 넘긴다.
   */
  submitLateralResult(
    sessionId: string,
    lateralResult: LateralResult,
  ): Result<PassthroughEvolvePatchResult, ExecuteError> {
    try {
      const session = this.sessionManager.get(sessionId);

      // 잘못된 패치 한 번에 페르소나 기회가 날아가지 않게, 시도 기록 전에 거른다
      const checked = this.precheckPatch(session, lateralResult.specPatch);
      if (!checked.ok) return checked;

      this.sessionManager.completeLateral(
        sessionId,
        lateralResult.persona,
        lateralResult.description,
      );

      // Delegate to existing submitSpecPatch
      return this.submitSpecPatch(sessionId, lateralResult.specPatch);
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError) return err(e);
      return err(new ExecuteError(`Failed to submit lateral result: ${errorMessage(e)}`));
    }
  }

  /** 기준에 못 미친 채 평가만 끝난 세션인지 본다. 성공했거나 종료된 세션은 다시 열지 않는다 */
  private canReEvaluate(session: ExecuteSession): boolean {
    return session.status === 'completed' && this.isBelowThreshold(session);
  }

  private isBelowThreshold(session: ExecuteSession): boolean {
    if (session.terminationReason) return false;
    const checked = this.evaluateTermination(session);
    return checked.ok && checked.value.termination?.reason !== 'success';
  }

  /**
   * 재실행으로 풀 AC와 사람을 기다리는 AC. 이미 성공했거나 종료된 세션, 사람 게이트가 열린 세션은
   * 충족되지 않은 AC가 있어도 비운다. 이 목록 때문에 세션이 다시 열리면 안 된다.
   */
  private unmetAcs(session: ExecuteSession): UnmetAcs {
    // lateral과 gate_resolve 뒤에 내는 패치는 executing 상태로 들어온다
    const patchable = session.status === 'completed' || session.status === 'executing';
    if (!patchable || !this.isBelowThreshold(session)) return { toFix: [], waitingAcIds: [] };
    return findUnmetAcs(session);
  }

  /** 직전 평가 뒤에 낸 패치를 전부 본다. 다시 평가하기 전에 또 패치하면 앞 패치의 변경도 아직 평가 전이다 */
  private changesSinceEvaluation(session: ExecuteSession): SpecChanges {
    const from = session.evaluatedGeneration ?? 0;
    return foldSpecChanges(
      session.evolutionHistory.filter((g) => g.generation >= from).map((g) => g.delta),
    );
  }

  /** 재실행 프롬프트에 실을 AC 상태. 결과를 낼 때마다 세션에서 다시 계산해 이어 받은 세션도 같은 값을 쓴다 */
  private reExecutionAcs(session: ExecuteSession): ReExecutionAcs {
    const changes = this.changesSinceEvaluation(session).acChanges ?? {
      added: [],
      removed: [],
      modified: [],
    };
    const unmet = this.unmetAcs(session).toFix;
    return {
      changes,
      unmet,
      unclaimedIds: findUnclaimedAcIds(session.executionPlan?.atomicTasks ?? [], [
        ...changes.added,
        ...changes.modified,
        ...unmet.map((ac) => ac.acId),
      ]),
    };
  }

  private precheckPatch(
    session: ExecuteSession,
    patch: SpecPatch,
  ): Result<ExecutionPlan, ExecuteError> {
    if (!session.executionPlan) return err(new ExecuteError('No execution plan found'));

    const idFloor = computeAcIdFloor(session);
    const validation = validateSpecPatch(patch, session.spec, idFloor);
    if (!validation.valid) {
      const msgs = validation.errors.map((e) => `${e.field}: ${e.message}`).join('; ');
      return err(new ExecuteError(`Invalid spec patch: ${msgs}`));
    }
    const dropped = this.droppedHumanEyeAcIds(session, patch, idFloor);
    if (dropped.length > 0) {
      return err(
        new ExecuteError(
          `Invalid spec patch: acceptanceCriteria: ${dropped.join(', ')} still needs a person to approve it. Keep its id with humanEye: true and verifyBy "manual". You may reword the criterion under the same id`,
        ),
      );
    }
    return ok(session.executionPlan);
  }

  /** 사람이 승인하지 않았는데 이 패치로 빠지거나 표시를 잃는 AC. 빠지면 확인 없이 성공한다 */
  private droppedHumanEyeAcIds(
    session: ExecuteSession,
    patch: SpecPatch,
    idFloor: number,
  ): string[] {
    if (!patch.acceptanceCriteria) return [];
    const { humanEyeCheck, spec } = session;
    // 못 읽었다는 경고는 평가가 싣는다. 목록을 못 읽으면 여기서는 세션에 남은 것만으로 본다
    const rejected = pendingRejections(session, readStoredCheck(session, []));
    const approved = humanEyeCheck?.status === 'confirmed' ? humanEyeCheck.acIds : [];
    const guarded = humanEyeAcIds(spec).filter(
      (id) => rejected.includes(id) || !approved.includes(id),
    );
    if (guarded.length === 0) return [];
    const { next } = mergeCriteriaPatch(spec.acceptanceCriteria, patch.acceptanceCriteria, idFloor);
    const kept = humanEyeAcIds({ ...spec, acceptanceCriteria: next });
    return guarded.filter((id) => !kept.includes(id));
  }

  /**
   * gate_resolve: 열린 게이트에 사람의 답을 받아 세션을 잇거나 종료한다.
   * patch_spec, manual_task는 executing으로 돌아가고 restart, abort는 human_escalation으로 종료한다.
   * 이어가도 진화 이력과 lateral 이력은 지우지 않는다. 진화 횟수 상한에 이미 닿아 있으므로
   * 다음 평가가 한 번만 성공 기준에 못 미쳐도 persona를 되풀이하지 않고 곧장 새 게이트를 연다.
   */
  resolveHumanGate(
    sessionId: string,
    answer: { gateId?: string; optionId: HumanGateOptionId; decision: string; rationale: string },
  ): Result<PassthroughGateResolveResult, ExecuteError> {
    try {
      const session = this.sessionManager.get(sessionId);
      if (session.status !== 'awaiting_human') {
        return err(
          new ExecuteError(
            `Session status is "${session.status}". gate_resolve needs a session awaiting human input.`,
          ),
        );
      }

      const gate = answer.gateId
        ? session.humanGates.find((g) => g.gateId === answer.gateId)
        : session.humanGates.find((g) => g.status === 'open');
      if (!gate) {
        return err(new ExecuteError(`Gate not found: ${answer.gateId ?? '(open gate)'}`));
      }
      if (gate.status !== 'open') {
        return err(new ExecuteError(`Gate ${gate.gateId} is already resolved.`));
      }
      const option = gate.options.find((o) => o.id === answer.optionId);
      if (!option) {
        return err(new ExecuteError(`Unknown option for gate ${gate.gateId}: ${answer.optionId}`));
      }

      const resumes = gateOptionResumesSession(answer.optionId);
      this.sessionManager.resolveHumanGate(
        sessionId,
        gate.gateId,
        {
          optionId: answer.optionId,
          decision: answer.decision,
          rationale: answer.rationale,
          resolvedAt: new Date().toISOString(),
        },
        resumes,
      );
      if (!resumes) this.sessionManager.terminate(sessionId, 'human_escalation');

      logger.info('execute.human_gate_resolved', {
        module: 'execute',
        sessionId,
        gateId: gate.gateId,
        optionId: answer.optionId,
      });

      // 다른 프로세스가 그사이 이벤트를 남겼으면 get()이 세션을 다시 만든다. 앞서 찾은 gate는 그 이전 사본이다
      const resolved = this.sessionManager.get(sessionId);
      return ok({
        session: resolved,
        gate: resolved.humanGates.find((g) => g.gateId === gate.gateId) ?? gate,
        nextAction: option.nextAction,
        resumes,
      });
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError) return err(e);
      return err(new ExecuteError(`Failed to resolve gate: ${errorMessage(e)}`));
    }
  }

  private openEscalationGate(sessionId: string): PassthroughEvolveFixResult {
    const session = this.sessionManager.get(sessionId);
    const evaluationResult = session.evaluationResult!;
    const blockedTask = session.executionPlan?.atomicTasks.find(
      (t) => t.taskId === session.nextTaskId,
    );
    const escalation = buildEscalationContext(
      session.lateralTriedPersonas as LateralPersonaName[],
      evaluationResult,
      session.evolutionHistory,
      blockedTask ? { taskId: blockedTask.taskId, title: blockedTask.title } : undefined,
    );
    const gate = buildEscalationGate(escalation);

    this.sessionManager.openHumanGate(sessionId, gate, {
      triedPersonas: session.lateralTriedPersonas,
      bestScore: Math.max(
        ...session.evolutionHistory.map((g) => g.evaluationScore),
        evaluationResult.overallScore,
      ),
    });

    logger.warn('execute.human_escalation', {
      module: 'execute',
      sessionId,
      gateId: gate.gateId,
      triedPersonas: session.lateralTriedPersonas,
    });

    return {
      session: this.sessionManager.get(sessionId),
      humanEscalation: escalation,
      gate,
    };
  }

  private terminate(sessionId: string, reason: 'caller' | 'success'): PassthroughEvolveFixResult {
    this.sessionManager.terminate(sessionId, reason);
    return {
      session: this.sessionManager.get(sessionId),
      terminated: true,
      terminationReason: reason,
    };
  }

  private evaluateTermination(
    session: ExecuteSession,
  ): Result<
    { evaluationResult: EvaluationResult; termination: TerminationCondition | null },
    ExecuteError
  > {
    const evaluationResult = session.evaluationResult;
    if (!evaluationResult) {
      return err(new ExecuteError('No evaluation result found. Run evaluate first.'));
    }
    const termination = checkTermination({
      evolutionHistory: session.evolutionHistory,
      currentScore: evaluationResult.overallScore,
      currentGoalAlignment: evaluationResult.goalAlignment,
      hasFailedAcCheck: hasFailedAcCheck(session),
      blockedByHumanEye: blockedByHumanEye(session),
      breakerHoldsSuccess: breakerHoldsSuccess(session),
      structuralFixCount: this.countStructuralFixes(session),
      contextualCount: session.evolutionHistory.length,
      successThreshold: this.executeConfig?.successThreshold,
      goalAlignmentThreshold: this.executeConfig?.goalAlignmentThreshold,
    });
    return ok({ evaluationResult, termination });
  }

  /** 아직 안 써 본 persona로 lateral을 시작한다. 다 써 봤으면 사람 게이트를 연다 */
  private startNextPersona(
    session: ExecuteSession,
    evaluationResult: EvaluationResult,
    pattern: StagnationPattern,
  ): PassthroughEvolveFixResult {
    const { sessionId } = session;
    const persona = suggestPersona(pattern, session.lateralTriedPersonas as LateralPersonaName[]);
    if (!persona) return this.openEscalationGate(sessionId);

    this.sessionManager.startLateral(sessionId, persona, pattern);
    return {
      session: this.sessionManager.get(sessionId),
      lateralContext: buildLateralContext(
        persona,
        pattern,
        session.spec,
        evaluationResult,
        session.evolutionHistory,
        session.lateralAttempts + 1,
      ),
    };
  }

  private countStructuralFixes(session: ExecuteSession): number {
    // Count from event history: how many EVOLVE_STRUCTURAL_FIX_STARTED events
    const events = this.eventStore.replay(EXECUTE_AGGREGATE_TYPE, session.sessionId);
    return events.filter((e) => e.eventType === EventType.EVOLVE_STRUCTURAL_FIX_STARTED).length;
  }

  /**
   * 재실행할 다음 태스크의 컨텍스트를 만든다. impactedTaskIds를 주면 그 안에서만 고른다.
   * 패치 직후에는 영향받은 태스크로 좁히고 이후 결과 제출 때는 안 끝난 태스크 전부에서 고른다.
   */
  private buildReExecuteContext(
    session: ExecuteSession,
    impactedTaskIds?: string[],
  ): ReExecutionContext | null {
    // failed는 끝난 것으로 안 쳐서 재실행에서 실패한 태스크를 다음에 다시 고른다
    const task = sessionNextTask(session, ['completed', 'skipped'], impactedTaskIds);
    if (!task) return null;

    const patchSummary = `Fields changed: ${this.changesSinceEvaluation(session).fieldsChanged.join(', ') || '(none)'}`;
    return {
      systemPrompt: mergeSystemPrompt(
        EXECUTE_EXECUTION_SYSTEM_PROMPT,
        this.agentRegistry,
        'execute',
      ),
      taskPrompt: buildReExecutionPrompt(
        task,
        session.spec,
        session.taskResults,
        patchSummary,
        this.reExecutionAcs(session),
      ),
      phase: 'evolving',
      stage: 're_execute',
      currentTask: task,
      impactedTaskIds: impactedTaskIds ?? [],
      patchSummary,
    };
  }
}
