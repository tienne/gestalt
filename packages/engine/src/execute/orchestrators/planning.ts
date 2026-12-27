import { randomUUID } from 'node:crypto';
import type {
  Spec,
  ExecuteSession,
  ExecutionPlan,
  PlanningStepInput,
  PlanningStepResult,
  FigureGroundResult,
  ClosureResult,
  ProximityResult,
  ContinuityResult,
  DAGValidation,
  AtomicTask,
} from '#core/core/types.js';
import { GestaltPrinciple } from '#core/core/types.js';
import {
  ExecuteError,
  ExecuteSessionNotFoundError,
  InvalidPlanningStepError,
  PlanRepositoryError,
  errorMessage,
} from '#core/core/errors.js';
import { type Result, ok, err } from '#core/core/result.js';
import { missingAcs, resolveAcRef, resolveTaskAcRefs } from '#core/core/ac-refs.js';
import {
  PLANNING_PRINCIPLE_SEQUENCE,
  PLANNING_TOTAL_STEPS,
  PLANNING_PRINCIPLE_STRATEGIES,
  MAX_ATOMIC_TASKS,
  MAX_TASK_GROUPS,
} from '#core/core/constants.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { ExecuteSessionManager } from '../session.js';
import { EXECUTE_AGGREGATE_TYPE } from '../repository.js';
import {
  EXECUTE_SYSTEM_PROMPT,
  buildPlanSubmitPrompt,
  buildPlanningStepPrompt,
} from '../prompts.js';
import { validateDAG } from '../dag-validator.js';
import { computeParallelGroups } from '../parallel-groups.js';
import { assignModelHints } from '../model-hint.js';
import { checkDependencies, type DependencyWarning } from '../dependency-check.js';
import type { ExecuteCodeGraph } from '../code-graph-port.js';
import type { AgentRegistry } from '../../agent/registry.js';
import { mergeSystemPrompt } from '../../agent/prompt-resolver.js';
import type { RoleAgentRegistry } from '../../agent/role-agent-registry.js';
import type {
  ExecuteContext,
  PassthroughStartResult,
  PassthroughPlanStepResult,
  PassthroughPlanCompleteResult,
  PassthroughPlanAmendResult,
  PassthroughPlanSubmitResult,
  PlanProblem,
  PlanSubmitInput,
} from './types.js';
import {
  checkPublicApiAdditions,
  whyCannotAddPublicApi,
  type PublicApiAdditionInput,
} from '../public-api-additions.js';

/**
 * DAG가 무효라서 플래닝을 closure 이전으로 되감았다는 신호.
 * 순환은 closure의 dependsOn에서 생기므로 continuity만 다시 내서는 못 고친다.
 * executeContext는 다시 할 closure 단계의 프롬프트다.
 */
export class PlanningRewoundError extends InvalidPlanningStepError {
  constructor(
    message: string,
    public readonly dagValidation: DAGValidation,
    public readonly executeContext: ExecuteContext,
  ) {
    super(message);
    this.name = 'PlanningRewoundError';
  }
}

/** plan_submit으로 낸 계획이 검증에 떨어졌다는 신호. 세션에는 아무것도 저장하지 않았다 */
export class PlanRejectedError extends InvalidPlanningStepError {
  constructor(public readonly problems: PlanProblem[]) {
    super(
      `Plan rejected, nothing was saved. ${problems.map((p) => `${p.field}: ${p.message}`).join('; ')}`,
    );
    this.name = 'PlanRejectedError';
  }
}

const REWIND_PRINCIPLE = GestaltPrinciple.CLOSURE;
const CLOSURE_STEP_INDEX = PLANNING_PRINCIPLE_SEQUENCE.indexOf(GestaltPrinciple.CLOSURE);

function findClosureStep(session: ExecuteSession): ClosureResult | undefined {
  return session.planningSteps.find((s) => s.principle === 'closure') as ClosureResult | undefined;
}

function findProximityStep(session: ExecuteSession): ProximityResult | undefined {
  return session.planningSteps.find((s) => s.principle === 'proximity') as
    | ProximityResult
    | undefined;
}

function dagIssues(dag: DAGValidation): string[] {
  return [...(dag.cycleDetails ?? []), ...(dag.conflictDetails ?? [])];
}

// 호출자가 보고한 continuity를 믿지 않고 서버가 closure와 proximity 결과로 다시 계산한다
function validateServerDAG(closure: ClosureResult, proximity: ProximityResult): DAGValidation {
  return validateDAG(closure.atomicTasks, proximity.taskGroups);
}

interface ResolvedStep<T extends PlanningStepResult = PlanningStepResult> {
  step: T;
  /** 비어 있지 않으면 step을 저장하면 안 된다 */
  problems: string[];
}

/** 호스트가 순번이나 id로 가리킨 AC를 현재 스펙에 맞춰 둘 다 채운다. 못 맞춘 항목은 problems에 모은다 */
function resolveClassifiedAcs(
  spec: Spec,
  inputs: PlanSubmitInput['classifiedACs'] = [],
): ResolvedStep<FigureGroundResult> {
  const problems: string[] = [];
  const classifiedACs: FigureGroundResult['classifiedACs'] = [];
  for (const [i, item] of inputs.entries()) {
    const ref = resolveAcRef(spec, item);
    if (ref.ok) classifiedACs.push({ ...item, ...ref.value });
    else problems.push(`classifiedACs[${i}]: ${ref.error}`);
  }
  return { step: { principle: 'figure_ground', classifiedACs }, problems };
}

/**
 * AC를 못 맞춘 태스크도 step에 남긴다. 빼면 뒤 검사가 없는 태스크를 가리킨다고 잘못 알린다.
 * implicit 태스크의 순번은 전부터 검사하지 않아서 스펙에 없는 값도 받는다.
 */
function resolveAtomicTasks(
  spec: Spec,
  inputs: PlanSubmitInput['atomicTasks'] = [],
): ResolvedStep<ClosureResult> {
  const problems: string[] = [];
  const atomicTasks = inputs.map((task): AtomicTask => {
    const refs = resolveTaskAcRefs(spec, task, { allowUnknownIndex: task.isImplicit });
    if (refs.ok) return { ...task, ...refs.value };
    problems.push(`Task "${task.taskId}": ${refs.error}`);
    return { ...task, sourceAC: task.sourceAC ?? [] };
  });
  return { step: { principle: 'closure', atomicTasks }, problems };
}

function resolveStepAcRefs(spec: Spec, step: PlanningStepInput): ResolvedStep {
  if (step.principle === 'figure_ground') return resolveClassifiedAcs(spec, step.classifiedACs);
  if (step.principle === 'closure') return resolveAtomicTasks(spec, step.atomicTasks);
  return { step, problems: [] };
}

export class PlanningOrchestrator {
  constructor(
    private sessionManager: ExecuteSessionManager,
    private eventStore: EventStore,
    private agentRegistry?: AgentRegistry,
    _roleAgentRegistry?: RoleAgentRegistry,
    private codeGraph?: ExecuteCodeGraph,
  ) {}

  start(
    spec: Spec,
    opts: { codeGraphRepoRoot?: string; conductorPlan?: boolean; cwd?: string } = {},
  ): Result<PassthroughStartResult, ExecuteError> {
    try {
      const session = this.sessionManager.create(spec, {
        codeGraphRepoRoot: opts.codeGraphRepoRoot,
        conductorPlan: opts.conductorPlan,
        cwd: opts.cwd,
      });

      const executeContext = this.buildExecuteContext(session.spec, 1, []);

      return ok({ session, executeContext });
    } catch (e) {
      if (e instanceof PlanRepositoryError) return err(e);
      return err(new ExecuteError(`Failed to start execute session: ${errorMessage(e)}`));
    }
  }

  resumePlanning(session: ExecuteSession): ExecuteContext | undefined {
    if (session.status !== 'planning' || session.planningSteps.length >= PLANNING_TOTAL_STEPS)
      return undefined;
    return this.buildExecuteContext(session.spec, session.currentStep, session.planningSteps);
  }

  planStep(
    sessionId: string,
    stepInput: PlanningStepInput,
  ): Result<PassthroughPlanStepResult, ExecuteError> {
    try {
      let session = this.sessionManager.get(sessionId);
      this.sessionManager.assertPlanRepository(sessionId);

      if (session.status !== 'planning') {
        return err(new ExecuteError(`Session is not in planning state: ${session.status}`));
      }

      // 의존 경고를 받은 호출자가 뒤 단계로 넘어간 뒤에도 closure를 고쳐 다시 낼 수 있게 한다
      const resubmitsClosure =
        stepInput.principle === 'closure' && session.planningSteps.length > CLOSURE_STEP_INDEX;

      // Validate step order
      const expectedStep = session.planningSteps.length + 1;
      const expectedPrinciple = PLANNING_PRINCIPLE_SEQUENCE[expectedStep - 1];
      if (!resubmitsClosure && stepInput.principle !== expectedPrinciple) {
        return err(
          new InvalidPlanningStepError(
            `Expected principle "${expectedPrinciple}" for step ${expectedStep}, got "${stepInput.principle}"`,
          ),
        );
      }

      const resolved = resolveStepAcRefs(session.spec, stepInput);
      const stepResult = resolved.step;

      // 한 단계씩 낼 때는 전부터 첫 문제 하나만 알린다
      const problem =
        resolved.problems[0] ??
        this.validateStepResult(session.spec, stepResult, findClosureStep(session))[0];
      if (problem !== undefined) return err(new InvalidPlanningStepError(problem));

      // 새 closure가 검증을 통과한 뒤에 되감아야 잘못 낸 closure 때문에 앞 결과를 잃지 않는다
      if (resubmitsClosure) {
        this.sessionManager.rewindPlanning(sessionId, CLOSURE_STEP_INDEX, {
          toPrinciple: GestaltPrinciple.CLOSURE,
          reason: 'caller_resubmitted_closure',
        });
        session = this.sessionManager.get(sessionId);
      }

      if (stepResult.principle === 'continuity') {
        const closureStep = findClosureStep(session);
        const proximityStep = findProximityStep(session);
        if (!closureStep || !proximityStep) {
          return err(
            new InvalidPlanningStepError(
              'Closure and Proximity steps must be completed before Continuity',
            ),
          );
        }
        const serverDAG = validateServerDAG(closureStep, proximityStep);
        if (!stepResult.dagValidation.isValid || !serverDAG.isValid) {
          return err(this.rewindToClosure(session, stepResult.dagValidation, serverDAG));
        }
      }

      this.sessionManager.addPlanningStep(sessionId, stepResult);

      const isLastStep = session.planningSteps.length >= PLANNING_TOTAL_STEPS;
      const closureStep = findClosureStep(session);
      const dependencyWarnings =
        closureStep && (stepResult.principle === 'closure' || isLastStep)
          ? this.checkDependencies(session, closureStep.atomicTasks)
          : undefined;

      if (isLastStep) {
        return ok({
          session: this.sessionManager.get(sessionId),
          isLastStep: true,
          dependencyWarnings,
        });
      }

      const nextStep = session.planningSteps.length + 1;
      const executeContext = this.buildExecuteContext(
        session.spec,
        nextStep,
        session.planningSteps,
      );

      return ok({
        session: this.sessionManager.get(sessionId),
        executeContext,
        isLastStep: false,
        dependencyWarnings,
      });
    } catch (e) {
      if (
        e instanceof ExecuteSessionNotFoundError ||
        e instanceof InvalidPlanningStepError ||
        e instanceof PlanRepositoryError
      ) {
        return err(e);
      }
      return err(new ExecuteError(`Failed to process planning step: ${errorMessage(e)}`));
    }
  }

  /**
   * 네 단계를 한 번에 받는다. 하나라도 틀리면 문제를 모두 모아 PlanRejectedError로 돌려주고 저장하지 않는다.
   * 세션에 저장되는 단계와 이벤트는 planStep을 네 번 부르고 planComplete를 부른 것과 같다.
   *
   * 의존 경고가 있으면 네 단계만 저장하고 확정하지 않는다. 확정한 계획은 못 고치기 때문이다.
   * 고친 계획을 planSubmit으로 다시 내거나 planComplete로 그대로 확정한다.
   */
  planSubmit(
    sessionId: string,
    plan: PlanSubmitInput,
    opts: { conductor?: { cwd?: string } } = {},
  ): Result<PassthroughPlanSubmitResult, ExecuteError> {
    try {
      const session = this.sessionManager.get(sessionId);
      this.sessionManager.assertPlanRepository(
        sessionId,
        opts.conductor?.cwd,
        undefined,
        opts.conductor !== undefined,
      );

      if (session.status !== 'planning') {
        const next =
          session.status === 'plan_complete' ? '. Call plan_complete to read the saved plan' : '';
        return err(new ExecuteError(`Session is not in planning state: ${session.status}${next}`));
      }

      const { steps, problems } = this.checkPlan(session.spec, plan);
      if (problems.length > 0) return err(new PlanRejectedError(problems));

      if (session.planningSteps.length > 0) {
        this.sessionManager.rewindPlanning(sessionId, 0, {
          toPrinciple: GestaltPrinciple.FIGURE_GROUND,
          reason: 'caller_resubmitted_plan',
        });
      }
      for (const step of steps) this.sessionManager.addPlanningStep(sessionId, step);

      const dependencyWarnings = this.checkDependencies(session, steps[1].atomicTasks);
      if (dependencyWarnings.length > 0) {
        return ok({ session: this.sessionManager.get(sessionId), dependencyWarnings });
      }

      if (opts.conductor) {
        this.sessionManager.selectConductorPlan(sessionId, opts.conductor.cwd);
      }
      return this.planComplete(sessionId);
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError || e instanceof PlanRepositoryError) {
        return err(e);
      }
      return err(new ExecuteError(`Failed to submit plan: ${errorMessage(e)}`));
    }
  }

  /** 확정한 계획에 빠진 공개 API 이름을 이유와 함께 더한다. 하나라도 틀리면 아무것도 저장하지 않는다 */
  addPublicApi(
    sessionId: string,
    inputs: readonly PublicApiAdditionInput[],
  ): Result<PassthroughPlanAmendResult, ExecuteError> {
    try {
      const session = this.sessionManager.get(sessionId);
      const refusal = whyCannotAddPublicApi(session);
      if (refusal) return err(new ExecuteError(`공개 API 이름을 더하지 않았어요. ${refusal}`));
      const { additions, problems } = checkPublicApiAdditions(session, inputs);
      if (problems.length > 0) {
        return err(new ExecuteError(`공개 API 이름을 더하지 않았어요. ${problems.join('. ')}`));
      }
      const addedAt = new Date().toISOString();
      const added = additions.map((a) => ({ ...a, addedAt }));
      this.sessionManager.addPublicApi(sessionId, added);
      return ok({ session: this.sessionManager.get(sessionId), added });
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError) return err(e);
      return err(new ExecuteError(`Failed to amend plan: ${errorMessage(e)}`));
    }
  }

  planComplete(sessionId: string): Result<PassthroughPlanCompleteResult, ExecuteError> {
    try {
      const session = this.sessionManager.get(sessionId);
      this.sessionManager.assertPlanRepository(sessionId);

      if (session.status === 'plan_complete' && session.executionPlan)
        return ok({
          session,
          executionPlan: session.executionPlan,
          dependencyWarnings: this.checkDependencies(session, session.executionPlan.atomicTasks),
        });
      if (session.status !== 'planning')
        return err(new ExecuteError(`Cannot finalize plan in state "${session.status}"`));

      if (session.planningSteps.length < PLANNING_TOTAL_STEPS) {
        return err(
          new ExecuteError(
            `Planning is not complete: ${session.planningSteps.length}/${PLANNING_TOTAL_STEPS} steps done`,
          ),
        );
      }

      // Assemble ExecutionPlan from all steps
      const fgStep = session.planningSteps.find((s) => s.principle === 'figure_ground') as
        | FigureGroundResult
        | undefined;
      const closureStep = findClosureStep(session);
      const proximityStep = findProximityStep(session);
      const continuityStep = session.planningSteps.find((s) => s.principle === 'continuity') as
        | ContinuityResult
        | undefined;

      if (!fgStep || !closureStep || !proximityStep || !continuityStep) {
        return err(new ExecuteError('Missing planning step results'));
      }

      const serverDAG = validateServerDAG(closureStep, proximityStep);
      const dependencyWarnings = serverDAG.isValid
        ? this.checkDependencies(session, closureStep.atomicTasks)
        : [];

      this.eventStore.append(EXECUTE_AGGREGATE_TYPE, sessionId, EventType.EXECUTE_PLAN_VALIDATED, {
        callerValid: continuityStep.dagValidation.isValid,
        serverValid: serverDAG.isValid,
        dependencyWarnings: dependencyWarnings.map((w) => w.kind),
      });

      // 저장된 continuity가 검증 없이 들어온 무효 DAG일 수 있다
      if (!continuityStep.dagValidation.isValid || !serverDAG.isValid) {
        return err(this.rewindToClosure(session, continuityStep.dagValidation, serverDAG));
      }

      // Auto-assign per-task model hints for Passthrough sub-agent spawning
      const atomicTasks = assignModelHints(closureStep.atomicTasks);

      const parallelGroups = computeParallelGroups(atomicTasks, serverDAG.topologicalOrder);

      const plan: ExecutionPlan = {
        planId: randomUUID(),
        specId: session.specId,
        classifiedACs: fgStep.classifiedACs,
        atomicTasks,
        taskGroups: proximityStep.taskGroups,
        dagValidation: serverDAG,
        parallelGroups,
        ...(continuityStep.plannedStructure
          ? { plannedStructure: continuityStep.plannedStructure }
          : {}),
        createdAt: new Date().toISOString(),
      };

      this.sessionManager.completePlan(sessionId, plan);

      return ok({
        session: this.sessionManager.get(sessionId),
        executionPlan: plan,
        dependencyWarnings,
      });
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError || e instanceof PlanRepositoryError) {
        return err(e);
      }
      return err(new ExecuteError(`Failed to complete plan: ${errorMessage(e)}`));
    }
  }

  // ─── Validation helpers ───────────────────────────────────────

  private checkDependencies(session: ExecuteSession, tasks: AtomicTask[]): DependencyWarning[] {
    return checkDependencies(tasks, {
      codeGraph: this.codeGraph,
      repoRoot: session.codeGraphRepoRoot,
    });
  }

  /** 네 단계를 planStep과 같은 함수로 검사하고 문제를 모두 모은다 */
  private checkPlan(
    spec: Spec,
    plan: PlanSubmitInput,
  ): {
    steps: [FigureGroundResult, ClosureResult, ProximityResult, ContinuityResult];
    problems: PlanProblem[];
  } {
    const figureGround = resolveClassifiedAcs(spec, plan.classifiedACs);
    const closure = resolveAtomicTasks(spec, plan.atomicTasks);
    const proximity: ProximityResult = { principle: 'proximity', taskGroups: plan.taskGroups };
    const continuity: ContinuityResult = {
      principle: 'continuity',
      dagValidation: plan.dagValidation,
      ...(plan.plannedStructure ? { plannedStructure: plan.plannedStructure } : {}),
    };

    const inField = (field: PlanProblem['field'], messages: string[]): PlanProblem[] =>
      messages.map((message) => ({ field, message }));
    const problems = [
      ...inField('classifiedACs', [
        ...figureGround.problems,
        ...this.validateFigureGround(spec, figureGround.step),
      ]),
      ...inField('atomicTasks', [...closure.problems, ...this.validateClosure(closure.step)]),
      // 태스크가 없으면 그룹마다 없는 태스크를 가리킨다는 문제가 덩달아 나온다
      ...(closure.step.atomicTasks.length > 0
        ? inField('taskGroups', this.validateProximity(closure.step, proximity))
        : []),
    ];
    problems.push(
      ...inField(
        'dagValidation',
        this.validateSubmittedDAG(closure.step, proximity, continuity, problems.length === 0),
      ),
    );

    return { steps: [figureGround.step, closure.step, proximity, continuity], problems };
  }

  /**
   * 앞 단계에 문제가 있어도 순환은 같이 알린다. 충돌은 앞 단계 검사와 겹치므로 앞이 깨끗할 때만 싣는다.
   */
  private validateSubmittedDAG(
    closure: ClosureResult,
    proximity: ProximityResult,
    continuity: ContinuityResult,
    earlierStepsClean: boolean,
  ): string[] {
    const ids = closure.atomicTasks.map((t) => t.taskId);
    // taskId가 겹치면 위상 정렬이 순환이 없어도 있다고 답한다
    if (new Set(ids).size !== ids.length) return [];

    const server = validateServerDAG(closure, proximity);
    const serverIssues = [
      ...(server.cycleDetails ?? []),
      ...(earlierStepsClean ? (server.conflictDetails ?? []) : []),
    ];
    if (serverIssues.length > 0 || continuity.dagValidation.isValid) return serverIssues;

    const reported = dagIssues(continuity.dagValidation);
    return reported.length > 0 ? reported : ['isValid is false but no details were given'];
  }

  private validateStepResult(
    spec: Spec,
    stepResult: PlanningStepResult,
    closureStep: ClosureResult | undefined,
  ): string[] {
    switch (stepResult.principle) {
      case 'figure_ground':
        return this.validateFigureGround(spec, stepResult);
      case 'closure':
        return this.validateClosure(stepResult);
      case 'proximity':
        return this.validateProximity(closureStep, stepResult);
      case 'continuity':
        return []; // Cross-validated separately
      default:
        return [`Unknown principle: ${(stepResult as PlanningStepResult).principle}`];
    }
  }

  private validateFigureGround(spec: Spec, result: FigureGroundResult): string[] {
    const { classifiedACs } = result;
    if (!classifiedACs || classifiedACs.length === 0) {
      return ['classifiedACs is required and must not be empty'];
    }

    const missing = missingAcs(spec, classifiedACs);
    return missing.length > 0 ? [`ACs not classified: ${missing.join(', ')}`] : [];
  }

  private validateClosure(result: ClosureResult): string[] {
    const { atomicTasks } = result;
    if (!atomicTasks || atomicTasks.length === 0) {
      return ['atomicTasks is required and must not be empty'];
    }

    const problems: string[] = [];
    if (atomicTasks.length > MAX_ATOMIC_TASKS) {
      problems.push(`Too many atomic tasks: ${atomicTasks.length} (max ${MAX_ATOMIC_TASKS})`);
    }

    // Check taskId uniqueness
    const taskIds = new Set<string>();
    for (const task of atomicTasks) {
      if (taskIds.has(task.taskId)) problems.push(`Duplicate taskId: ${task.taskId}`);
      taskIds.add(task.taskId);
    }

    // Check dependsOn references
    for (const task of atomicTasks) {
      for (const dep of task.dependsOn) {
        if (!taskIds.has(dep)) {
          problems.push(`Task "${task.taskId}" depends on non-existent task "${dep}"`);
        }
      }
    }

    return problems;
  }

  private validateProximity(
    closureStep: ClosureResult | undefined,
    result: ProximityResult,
  ): string[] {
    const { taskGroups } = result;
    if (!taskGroups || taskGroups.length === 0) {
      return ['taskGroups is required and must not be empty'];
    }

    const problems: string[] = [];
    if (taskGroups.length > MAX_TASK_GROUPS) {
      problems.push(`Too many task groups: ${taskGroups.length} (max ${MAX_TASK_GROUPS})`);
    }

    if (!closureStep) {
      return [...problems, 'Closure step must be completed before Proximity'];
    }

    const validTaskIds = new Set(closureStep.atomicTasks.map((t) => t.taskId));
    const assignedTaskIds = new Set<string>();

    // Check groupId uniqueness
    const groupIds = new Set<string>();
    for (const group of taskGroups) {
      if (groupIds.has(group.groupId)) problems.push(`Duplicate groupId: ${group.groupId}`);
      groupIds.add(group.groupId);

      for (const tid of group.taskIds) {
        if (!validTaskIds.has(tid)) {
          problems.push(`Group "${group.groupId}" references invalid task "${tid}"`);
        } else if (assignedTaskIds.has(tid)) {
          problems.push(`Task "${tid}" is assigned to multiple groups`);
        }
        assignedTaskIds.add(tid);
      }
    }

    // Check all tasks are grouped
    for (const tid of validTaskIds) {
      if (!assignedTaskIds.has(tid)) problems.push(`Task "${tid}" is not assigned to any group`);
    }

    return problems;
  }

  /**
   * closure부터 다시 하도록 planningSteps를 figure_ground까지만 남긴다.
   * 호출자와 서버 중 한쪽이라도 무효라고 하면 되감는다. 서버가 못 찾은 문제는 호출자 보고에서 가져온다.
   */
  private rewindToClosure(
    session: ExecuteSession,
    callerDAG: DAGValidation,
    serverDAG: DAGValidation,
  ): PlanningRewoundError {
    const dagValidation = serverDAG.isValid ? callerDAG : serverDAG;
    const keepSteps = PLANNING_PRINCIPLE_SEQUENCE.indexOf(REWIND_PRINCIPLE);
    const issues = dagIssues(dagValidation);

    this.sessionManager.rewindPlanning(session.sessionId, keepSteps, {
      toPrinciple: REWIND_PRINCIPLE,
      reason: serverDAG.isValid ? 'caller_reported_invalid' : 'server_detected_invalid',
      dagValidation,
    });

    const rewound = this.sessionManager.get(session.sessionId);
    const executeContext = this.buildExecuteContext(
      rewound.spec,
      keepSteps + 1,
      rewound.planningSteps,
    );

    return new PlanningRewoundError(
      `Dependency DAG is invalid (${issues.join('; ') || 'reported invalid without details'}). ` +
        `Planning was rewound to step ${keepSteps + 1} — fix the dependsOn relations and resubmit every step from there.`,
      dagValidation,
      executeContext,
    );
  }

  // ─── Context builder ──────────────────────────────────────────

  private buildExecuteContext(
    spec: Spec,
    stepNumber: number,
    previousSteps: PlanningStepResult[],
  ): ExecuteContext {
    const principle = PLANNING_PRINCIPLE_SEQUENCE[stepNumber - 1]!;
    const planningPrompt = buildPlanningStepPrompt(spec, stepNumber, previousSteps);

    return {
      systemPrompt: mergeSystemPrompt(EXECUTE_SYSTEM_PROMPT, this.agentRegistry, 'execute'),
      planningPrompt,
      currentPrinciple: principle,
      principleStrategy: PLANNING_PRINCIPLE_STRATEGIES[principle]!,
      phase: 'planning',
      stepNumber,
      totalSteps: PLANNING_TOTAL_STEPS,
      spec,
      previousSteps,
      // 이미 낸 단계가 있으면 plan_step으로 이어 가면 되므로 첫 단계에만 싣는다
      ...(previousSteps.length === 0 ? { planSubmitPrompt: buildPlanSubmitPrompt(spec) } : {}),
    };
  }
}
