import { real } from '#core/utils/parent-worktree.js';
import { githubRepositoryName } from '#engine/harness-review/related-repos.js';
import { isDeepStrictEqual } from 'node:util';
import type {
  PassthroughExecuteEngine,
  PassthroughPlanCompleteResult,
} from '#engine/execute/passthrough-engine.js';
import type { ExecuteInput } from '../../schemas.js';
import type { ExecuteSession, PlanningStepInput, NextActionGuide } from '#core/core/types.js';
import type { IHostAdapter } from '../../host-adapter.js';
import { formatPlanError, stripContextPrompts } from './utils.js';
import { formatError } from '../tool-failure.js';
import { sanitizeSurfaceContext, getStageLabel } from '#core/gestalt/surface-labels.js';
import { specSchema, storedSpecSchema } from '#engine/spec/schema.js';
import { validateFinalizedSession } from '#conductor/conductor/prepared-plan.js';
import { PlanRejectedError, PlanningRewoundError } from '#engine/execute/orchestrators/planning.js';
import { pendingDecisionFields } from '../pending-decisions.js';
import { initialRepositoryError } from '#engine/execute/session.js';
import type { DependencyWarning } from '#engine/execute/dependency-check.js';
import { sessionNextTask, sessionReadyTaskIds } from '#engine/execute/task-breaker.js';

export function handleStart(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  _adapter: IHostAdapter,
): string {
  const verbose = input.verbose !== false;

  if (!input.spec) return formatError('spec is required for start action');

  const result = engine.start(input.spec as Parameters<typeof engine.start>[0], {
    codeGraphRepoRoot: input.codeGraphRepoRoot,
    conductorPlan: input.action === 'prepare_conductor',
    cwd: input.cwd,
  });
  if (!result.ok) return formatPlanError(result.error);

  const { session, executeContext } = result.value;
  const startGuide = planSubmitGuide(session.sessionId, input.action === 'prepare_conductor');
  const sanitizedStartContext = sanitizeSurfaceContext(
    executeContext as unknown as Record<string, unknown>,
  );
  return JSON.stringify(
    {
      status: 'started',
      sessionId: session.sessionId,
      specId: session.specId,
      executeContext: verbose ? sanitizedStartContext : stripContextPrompts(sanitizedStartContext),
      ...pendingDecisionFields(input.codeGraphRepoRoot ?? input.cwd),
      message:
        'Execute session started. Use the executeContext.planSubmitPrompt with executeContext.systemPrompt to generate the whole plan, then send it once with plan_submit.',
      ...startGuide,
    },
    null,
    2,
  );
}

function planSubmitGuide(sessionId: string, conductor: boolean): NextActionGuide {
  return {
    nextAction: 'plan_submit',
    nextActionParams: { sessionId, ...(conductor ? { conductor: true } : {}) },
    hint: 'executeContext.planSubmitPrompt로 네 단계를 차례로 추론하고 결과를 plan에 실어 plan_submit을 한 번 부르세요. 한 단계씩 내려면 executeContext.planningPrompt로 추론해 plan_step을 부르면 됩니다.',
  };
}

export function handlePrepareConductor(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  adapter: IHostAdapter,
): string {
  try {
    if ((input.spec && (input.sessionId || input.planId)) || (input.sessionId && input.planId))
      return formatError('Select one of spec, sessionId or planId');
    const root = real(input.codeGraphRepoRoot ?? input.cwd ?? process.cwd());
    const passedAs = (['codeGraphRepoRoot', 'cwd'] as const).find(
      (key) => input[key] !== undefined,
    );
    const target = githubRepositoryName(root);
    const belongsToTarget = (candidate: ExecuteSession) =>
      candidate.targetRepository?.name === target &&
      candidate.targetRepository &&
      githubRepositoryName(candidate.targetRepository.root) === target;
    let session: ExecuteSession | undefined;
    if (input.sessionId) {
      session = engine.getSession(input.sessionId);
    } else {
      const spec = input.spec ? specSchema.parse(input.spec) : undefined;
      if (!spec && !input.planId) return formatError('spec, sessionId or planId is required');
      const matches = engine
        .getSessionManager()
        .listPersisted()
        .filter(
          (candidate) =>
            !candidate.assignedWorktree &&
            (input.planId
              ? candidate.executionPlan?.planId === input.planId
              : candidate.specId === spec?.metadata.specId &&
                (candidate.status === 'planning' || candidate.status === 'plan_complete') &&
                belongsToTarget(candidate)),
        );
      const ready = input.planId
        ? matches
        : matches.filter((candidate) => {
            // 이름을 더한 계획은 주문으로 못 넘긴다. 후보에 두면 같은 Spec으로 계획을 새로 못 세운다
            if (candidate.publicApiAdditions) return false;
            try {
              return Boolean(validateFinalizedSession(candidate));
            } catch {
              return false;
            }
          });
      const candidates = ready.length
        ? ready
        : matches.filter((candidate) => candidate.status === 'planning');
      if (candidates.length > 1)
        return formatError('실행 세션이 여러 개예요. 세션이나 계획 ID를 골라 주세요');
      session = candidates[0];
      if (session && spec && !isDeepStrictEqual(storedSpecSchema.parse(session.spec), spec))
        return formatError('저장된 실행 세션의 Spec 내용이 선택한 Spec과 달라요');
      if (!session && spec) {
        if (!target) {
          throw initialRepositoryError(root, passedAs);
        }
        return handleStart(engine, { ...input, codeGraphRepoRoot: root, spec }, adapter);
      }
    }
    if (!session) return formatError('지정한 실행 계획을 찾지 못했어요');
    if (
      session.assignedWorktree ||
      (session.status !== 'planning' && session.status !== 'plan_complete')
    )
      return formatError('구현을 시작하기 전의 원본 실행 세션을 골라 주세요');
    engine.getSessionManager().selectConductorPlan(session.sessionId, root, target);
    if (session.status === 'plan_complete' && session.executionPlan)
      return formatConductorReady(session);
    const executeContext = engine.resumePlanning(session);
    const context = executeContext
      ? sanitizeSurfaceContext(executeContext as unknown as Record<string, unknown>)
      : undefined;
    return JSON.stringify({
      status: 'planning',
      sessionId: session.sessionId,
      specId: session.specId,
      stepsCompleted: session.planningSteps.length,
      executeContext: input.verbose === false ? stripContextPrompts(context) : context,
      ...pendingDecisionFields(root),
      ...(session.planningSteps.length === 0
        ? planSubmitGuide(session.sessionId, true)
        : {
            nextAction: context ? 'plan_step' : 'plan_complete',
            nextActionParams: {
              sessionId: session.sessionId,
              ...(context ? {} : { conductor: true }),
            },
          }),
    });
  } catch (error) {
    return formatPlanError(error, input.sessionId);
  }
}

function formatConductorReady(
  session: ExecuteSession,
  dependencyWarnings: DependencyWarning[] = [],
): string {
  if (!session.conductorPlan || !session.targetRepository)
    throw new Error(
      '계획의 기준 레포가 기록되지 않았어요. 현재 레포에서 Spec으로 계획을 다시 준비해 주세요',
    );
  const plan = validateFinalizedSession(session);
  return JSON.stringify({
    status: 'ready_for_conductor',
    sessionId: session.sessionId,
    specId: plan.specId,
    planId: plan.planId,
    ...warningFields(dependencyWarnings),
  });
}

// 경고가 없으면 필드를 아예 싣지 않아 기존 응답 모양을 그대로 둔다
function warningFields(warnings: DependencyWarning[] | undefined): {
  dependencyWarnings?: DependencyWarning[];
} {
  return warnings && warnings.length > 0 ? { dependencyWarnings: warnings } : {};
}

const RESUBMIT_CLOSURE_HINT =
  'dependencyWarnings를 보고 고칠 의존이 있으면 stepResult.principle을 closure로 두고 plan_step을 다시 내세요. 그 뒤 proximity와 continuity를 다시 냅니다. 경고가 맞지 않으면 그대로 다음 단계를 내도 됩니다.';

const RESUBMIT_PLAN_HINT =
  '네 단계는 저장했고 계획은 아직 확정하지 않았습니다. dependencyWarnings를 보고 고칠 의존이 있으면 고친 계획 전체를 plan_submit으로 다시 내세요. 경고가 맞지 않거나 같은 경고가 다시 오면 plan_complete를 불러 그대로 확정하세요.';

export function handlePlanSubmit(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  _adapter: IHostAdapter,
): string {
  const { sessionId, plan, conductor } = input;
  if (!sessionId) return formatError('sessionId is required for plan_submit action');
  if (!plan) return formatError('plan is required for plan_submit action');

  const result = engine.planSubmit(
    sessionId,
    plan,
    conductor ? { conductor: { cwd: input.codeGraphRepoRoot ?? input.cwd } } : {},
  );
  if (!result.ok) {
    return result.error instanceof PlanRejectedError
      ? formatRejected(sessionId, result.error, conductor)
      : formatPlanError(result.error, sessionId);
  }

  const { session, executionPlan, dependencyWarnings } = result.value;
  if (!executionPlan) {
    const guide: NextActionGuide = {
      nextAction: 'plan_complete',
      nextActionParams: { sessionId, ...(conductor ? { conductor } : {}) },
      hint: RESUBMIT_PLAN_HINT,
    };
    return JSON.stringify(
      {
        status: 'planning_complete',
        sessionId,
        stepsCompleted: session.planningSteps.length,
        message:
          'The plan passed validation but is not finalized because of dependency warnings. Fix it and call plan_submit again, or call plan_complete to accept it as is.',
        ...warningFields(dependencyWarnings),
        ...guide,
      },
      null,
      2,
    );
  }
  return formatFinalizedPlan({ session, executionPlan, dependencyWarnings }, conductor);
}

function formatRejected(sessionId: string, error: PlanRejectedError, conductor?: boolean): string {
  const guide: NextActionGuide = {
    nextAction: 'plan_submit',
    nextActionParams: { sessionId, ...(conductor ? { conductor } : {}) },
    hint: '저장한 것은 없습니다. problems를 모두 고친 뒤 계획 전체를 plan_submit으로 다시 내세요.',
  };
  return JSON.stringify(
    {
      error: `Plan rejected with ${error.problems.length} problem(s). Nothing was saved.`,
      status: 'plan_rejected',
      sessionId,
      problems: error.problems,
      ...guide,
    },
    null,
    2,
  );
}

export function handlePlanStep(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  _adapter: IHostAdapter,
): string {
  const verbose = input.verbose !== false;

  if (!input.sessionId) return formatError('sessionId is required for plan_step action');
  if (!input.stepResult) return formatError('stepResult is required for plan_step action');

  const stepResult = buildStepResult(input.stepResult);
  if (!stepResult)
    return formatError('Invalid stepResult: missing required fields for the given principle');

  const result = engine.planStep(input.sessionId, stepResult);
  if (!result.ok) {
    if (result.error instanceof PlanningRewoundError) {
      return formatRewound(input.sessionId, result.error, verbose);
    }
    return formatPlanError(result.error, input.sessionId);
  }

  const { session, executeContext, isLastStep, dependencyWarnings } = result.value;
  const hasWarnings = (dependencyWarnings?.length ?? 0) > 0;

  if (isLastStep) {
    const planStepLastGuide: NextActionGuide = {
      nextAction: 'plan_complete',
      nextActionParams: {
        sessionId: session.sessionId,
        ...(session.conductorPlan ? { conductor: true } : {}),
      },
      hint: hasWarnings
        ? `4단계 Planning 완료. plan_complete 전에 의존 경고를 확인하세요. ${RESUBMIT_CLOSURE_HINT}`
        : '4단계 Planning 완료. plan_complete를 호출하세요.',
    };
    return JSON.stringify(
      {
        status: 'planning_complete',
        sessionId: session.sessionId,
        stepsCompleted: session.planningSteps.length,
        isLastStep: true,
        message: 'All planning steps completed. Call plan_complete to assemble the execution plan.',
        ...warningFields(dependencyWarnings),
        ...planStepLastGuide,
      },
      null,
      2,
    );
  }

  const currentStage = getStageLabel(executeContext?.currentPrinciple ?? 'next');
  const planStepGuide: NextActionGuide = {
    nextAction: 'plan_step',
    nextActionParams: { sessionId: session.sessionId },
    hint: hasWarnings
      ? `다음 단계: ${currentStage}. ${RESUBMIT_CLOSURE_HINT}`
      : `다음 단계: ${currentStage}. executeContext.planningPrompt를 사용하세요.`,
  };
  const sanitizedStepContext = sanitizeSurfaceContext(
    executeContext as unknown as Record<string, unknown>,
  );
  return JSON.stringify(
    {
      status: 'planning',
      sessionId: session.sessionId,
      stepsCompleted: session.planningSteps.length,
      isLastStep: false,
      executeContext: verbose ? sanitizedStepContext : stripContextPrompts(sanitizedStepContext),
      message: `Step ${session.planningSteps.length}/${4} complete. Use the executeContext.planningPrompt to generate the next step.`,
      ...warningFields(dependencyWarnings),
      ...planStepGuide,
    },
    null,
    2,
  );
}

export function handlePlanComplete(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  _adapter: IHostAdapter,
): string {
  if (!input.sessionId) return formatError('sessionId is required for plan_complete action');
  const verbose = input.verbose !== false;

  if (input.conductor) {
    try {
      engine
        .getSessionManager()
        .selectConductorPlan(input.sessionId, input.codeGraphRepoRoot ?? input.cwd);
    } catch (error) {
      return formatPlanError(error, input.sessionId);
    }
  }

  const result = engine.planComplete(input.sessionId);
  if (!result.ok) {
    if (result.error instanceof PlanningRewoundError) {
      return formatRewound(input.sessionId, result.error, verbose);
    }
    return formatPlanError(result.error, input.sessionId);
  }

  return formatFinalizedPlan(result.value, input.conductor);
}

function formatFinalizedPlan(result: PassthroughPlanCompleteResult, conductor?: boolean): string {
  const { session, executionPlan, dependencyWarnings } = result;
  if (conductor) {
    try {
      return formatConductorReady(session, dependencyWarnings);
    } catch (error) {
      return formatPlanError(error, session.sessionId);
    }
  }

  const planSummary = {
    totalTasks: executionPlan.atomicTasks.length,
    groupCount: executionPlan.taskGroups.length,
    criticalPathLength: executionPlan.dagValidation.criticalPath.length,
    parallelGroupCount: executionPlan.parallelGroups?.length ?? 0,
  };
  const planCompleteGuide: NextActionGuide = {
    nextAction: 'execute_start',
    nextActionParams: { sessionId: session.sessionId },
    hint:
      dependencyWarnings.length > 0
        ? '실행 계획이 확정됐습니다. 남은 의존 경고(dependencyWarnings)를 진행 패널에 함께 보여주고 execute_start를 호출하세요.'
        : '실행 계획이 준비됐습니다. execute_start를 호출하세요.',
  };
  return JSON.stringify(
    {
      status: 'plan_complete',
      sessionId: session.sessionId,
      planSummary,
      executionPlan: {
        planId: executionPlan.planId,
        specId: executionPlan.specId,
        totalTasks: executionPlan.atomicTasks.length,
        totalGroups: executionPlan.taskGroups.length,
        dagValid: executionPlan.dagValidation.isValid,
        criticalPathLength: executionPlan.dagValidation.criticalPath.length,
        classifiedACs: executionPlan.classifiedACs,
        atomicTasks: executionPlan.atomicTasks,
        taskGroups: executionPlan.taskGroups,
        dagValidation: executionPlan.dagValidation,
        parallelGroups: executionPlan.parallelGroups,
      },
      nextStep:
        'Call execute_start to begin task execution. Tasks will run in topological order — critical path has ' +
        planSummary.criticalPathLength +
        ' tasks.',
      message:
        'Execution plan assembled and validated. Call execute_start to begin task execution.',
      ...warningFields(dependencyWarnings),
      ...planCompleteGuide,
    },
    null,
    2,
  );
}

export function handlePlanAmend(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  _adapter: IHostAdapter,
): string {
  const { sessionId, publicApiAdditions } = input;
  if (!sessionId) return formatError('sessionId is required for plan_amend action');
  if (!publicApiAdditions) {
    return formatError('publicApiAdditions is required for plan_amend action');
  }

  const result = engine.addPublicApi(sessionId, publicApiAdditions);
  if (!result.ok) return formatPlanError(result.error, sessionId);

  const { session, added } = result.value;
  return JSON.stringify(
    {
      status: 'plan_amended',
      sessionId,
      added,
      publicApiAdditions: session.publicApiAdditions,
      plannedPublicApi: session.executionPlan?.plannedStructure?.publicApi,
      message:
        'Added to the public API names the structure check accepts. The original plan is unchanged. Tell the user every added name and its reason.',
      ...nextAfterAmend(session),
    },
    null,
    2,
  );
}

const REPORT_ADDED = '더한 이름과 이유를 사용자에게 알리세요.';

/** 고치는 중이면 하던 단계로 돌아가는 안내. 재평가의 구조 검사를 이미 시작했으면 앞 단계로 되돌리지 않는다 */
function nextInEvolve(session: ExecuteSession): NextActionGuide | undefined {
  const { sessionId } = session;
  if (session.evaluateStage === 'structural') return undefined;
  if (session.evolveStage === 're_executing') {
    const next = sessionNextTask(session, ['completed', 'skipped']);
    if (!next) return undefined;
    return {
      nextAction: 'evolve_re_execute',
      nextActionParams: { sessionId },
      hint: `${REPORT_ADDED} 이어서 다음 태스크(${next.taskId})를 다시 실행하고 결과를 evolve_re_execute로 내세요.`,
    };
  }
  if (session.evolveStage === 'lateral') {
    return {
      nextAction: 'evolve_lateral_result',
      nextActionParams: { sessionId },
      hint: `${REPORT_ADDED} 이어서 lateralResult를 evolve_lateral_result로 내세요.`,
    };
  }
  // fixTasks를 낸 뒤에도 evolveStage는 fix로 남는다. 그때는 structuralResult가 비어 있다
  if (session.evolveStage === 'fix' && session.structuralResult?.allPassed === false) {
    return {
      nextAction: 'evolve_fix',
      nextActionParams: { sessionId },
      hint: `${REPORT_ADDED} 고친 내용을 fixTasks에 실어 evolve_fix를 부르세요. 고친 코드가 없으면 fixTasks를 []로 보내세요.`,
    };
  }
  return undefined;
}

function nextAfterAmend(session: ExecuteSession): NextActionGuide {
  const { sessionId } = session;
  if (session.status === 'plan_complete') {
    return {
      nextAction: 'execute_start',
      nextActionParams: { sessionId },
      hint: `${REPORT_ADDED} 이어서 execute_start를 호출하세요.`,
    };
  }
  if (session.status === 'completed') {
    return {
      nextAction: 'evolve_fix',
      nextActionParams: { sessionId, fixTasks: [] },
      hint: `${REPORT_ADDED} 구조 검사에서 떨어진 세션이라 evolve_fix로 다시 연 뒤 evaluate를 부르세요. 코드도 고쳤거나 다른 명령도 떨어졌으면 고친 내용을 fixTasks에 실으세요.`,
    };
  }
  const evolveGuide = nextInEvolve(session);
  if (evolveGuide) return evolveGuide;
  const nextTaskId = sessionReadyTaskIds(session)[0];
  return nextTaskId
    ? {
        nextAction: 'execute_task',
        nextActionParams: { sessionId },
        hint: `${REPORT_ADDED} 이어서 다음 태스크(${nextTaskId})를 실행하세요.`,
      }
    : {
        nextAction: 'evaluate',
        nextActionParams: { sessionId },
        hint: `${REPORT_ADDED} 이어서 evaluate를 sessionId만으로 불러 구조 검사부터 시작하세요.`,
      };
}

// error 필드를 함께 실어 이 응답을 성공으로 읽고 다음 단계로 넘어가는 호출자를 막는다
function formatRewound(sessionId: string, error: PlanningRewoundError, verbose: boolean): string {
  const { dagValidation, executeContext } = error;
  const stage = getStageLabel(executeContext.currentPrinciple);
  const guide: NextActionGuide = {
    nextAction: 'plan_step',
    nextActionParams: { sessionId },
    hint: `의존 관계 DAG가 유효하지 않아 ${stage} 단계로 되감았습니다. cycleDetails와 conflictDetails를 보고 dependsOn을 고친 뒤 ${stage}부터 다시 제출하세요.`,
  };
  const sanitizedContext = sanitizeSurfaceContext(
    executeContext as unknown as Record<string, unknown>,
  );
  return JSON.stringify(
    {
      error: error.message,
      status: 'plan_rewound',
      sessionId,
      rewoundToStep: executeContext.stepNumber,
      hasCycles: dagValidation.hasCycles,
      cycleDetails: dagValidation.cycleDetails ?? [],
      conflictDetails: dagValidation.conflictDetails ?? [],
      executeContext: verbose ? sanitizedContext : stripContextPrompts(sanitizedContext),
      ...guide,
    },
    null,
    2,
  );
}

function buildStepResult(raw: NonNullable<ExecuteInput['stepResult']>): PlanningStepInput | null {
  switch (raw.principle) {
    case 'figure_ground':
      if (!raw.classifiedACs) return null;
      return { principle: 'figure_ground', classifiedACs: raw.classifiedACs };
    case 'closure':
      if (!raw.atomicTasks) return null;
      return { principle: 'closure', atomicTasks: raw.atomicTasks };
    case 'proximity':
      if (!raw.taskGroups) return null;
      return { principle: 'proximity', taskGroups: raw.taskGroups };
    case 'continuity':
      if (!raw.dagValidation) return null;
      return {
        principle: 'continuity',
        dagValidation: raw.dagValidation,
        ...(raw.plannedStructure ? { plannedStructure: raw.plannedStructure } : {}),
      };
    default:
      return null;
  }
}
