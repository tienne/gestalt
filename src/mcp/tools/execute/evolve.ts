import type {
  PassthroughExecuteEngine,
  PassthroughEvolveFixResult,
  PassthroughEvolvePatchResult,
} from '#engine/execute/passthrough-engine.js';
import type { ExecuteInput } from '../../schemas.js';
import type { ExecuteSession, NextActionGuide } from '#core/core/types.js';
import { ProjectMemoryStore } from '#core/memory/project-memory-store.js';
import { gestaltNotify } from '#core/utils/notifier.js';
import type { IHostAdapter } from '../../host-adapter.js';
import { logger } from '#core/core/logger.js';
import {
  asMemoryNote,
  commitTrailerField,
  releaseActiveSession,
  sessionRuleContent,
} from './utils.js';
import { recordExecutionOutcome, sessionRecordFolder } from './outcome-record.js';
import { formatError } from '../tool-failure.js';
import { artifactCheckFields, formatVerificationFailure } from './execution.js';
import { blockedTaskNote, taskAttemptFields } from './blocked-tasks.js';
import { unfinishedAcs } from '#engine/execute/task-breaker.js';
import { errorMessage } from '#core/core/errors.js';
import { waitingHumanEye } from '#engine/execute/human-eye-checks.js';
import { sessionRepoRoot } from '#engine/execute/orchestrators/evaluation.js';
import { pendingDecisionFields } from '../pending-decisions.js';

export function handleEvolveFix(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  _adapter: IHostAdapter,
): string {
  if (!input.sessionId) return formatError('sessionId is required for evolve_fix action');

  const fixResult = engine.startStructuralFix(input.sessionId, input.fixTasks);
  if (!fixResult.ok) return formatError(fixResult.error.message);

  const { fixContext } = fixResult.value;

  if (fixContext) {
    const evolveFixGuide: NextActionGuide = {
      nextAction: 'evolve_fix',
      nextActionParams: { sessionId: fixResult.value.session.sessionId },
      hint: 'fixContext에 따라 lint/build/test 오류를 수정하세요.',
    };
    return JSON.stringify(
      {
        status: 'evolving',
        sessionId: fixResult.value.session.sessionId,
        stage: 'fix',
        fixContext,
        message:
          'Structural failures detected. Use fixContext to generate fix tasks, then re-submit with fixTasks.',
        ...evolveFixGuide,
      },
      null,
      2,
    );
  }

  const evolveFixAppliedGuide: NextActionGuide = {
    nextAction: 'evaluate',
    nextActionParams: { sessionId: fixResult.value.session.sessionId },
    hint: 'fixContext에 따라 lint/build/test 오류를 수정하세요.',
  };
  return JSON.stringify(
    {
      status: 'fix_applied',
      sessionId: fixResult.value.session.sessionId,
      message: 'Fix tasks recorded. Call evaluate to re-run structural checks.',
      ...evolveFixAppliedGuide,
    },
    null,
    2,
  );
}

export function handleEvolve(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  adapter: IHostAdapter,
): string {
  if (!input.sessionId) return formatError('sessionId is required for evolve action');

  const evolveResult = engine.startContextualEvolve(input.sessionId, input.terminateReason);
  if (!evolveResult.ok) return formatError(evolveResult.error.message);

  if (evolveResult.value.lateralContext) {
    const evolveLateralGuide: NextActionGuide = {
      nextAction: 'evolve_lateral_result',
      nextActionParams: { sessionId: evolveResult.value.session.sessionId },
      hint: 'lateralContext.lateralPrompt를 사용해 관점 전환 결과를 제출하세요.',
    };
    return JSON.stringify(
      {
        status: 'lateral_thinking',
        sessionId: evolveResult.value.session.sessionId,
        lateralContext: evolveResult.value.lateralContext,
        message: `Stagnation detected. Lateral thinking activated: ${evolveResult.value.lateralContext.persona} persona (attempt ${evolveResult.value.lateralContext.attemptNumber}/4). Use lateralContext to generate a lateral SpecPatch, then submit with evolve_lateral_result.`,
        ...evolveLateralGuide,
      },
      null,
      2,
    );
  }

  if (evolveResult.value.gate) {
    return formatHumanGate(evolveResult.value, true);
  }

  if (evolveResult.value.terminated) {
    recordExecutionOutcome(evolveResult.value.session, input.cwd);
    if (input.cwd) {
      try {
        releaseActiveSession(adapter, input.cwd, evolveResult.value.session.sessionId);
      } catch {
        /* ignore */
      }
    }
    gestaltNotify({
      event: 'terminated',
      message: `세션 종료: ${evolveResult.value.terminationReason ?? 'unknown'}`,
    });
    return JSON.stringify(
      {
        status: 'terminated',
        sessionId: evolveResult.value.session.sessionId,
        terminationReason: evolveResult.value.terminationReason,
        evolutionHistory: evolveResult.value.session.evolutionHistory.map((g) => ({
          generation: g.generation,
          score: g.evaluationScore,
          goalAlignment: g.goalAlignment,
          fieldsChanged: g.delta.fieldsChanged,
        })),
        ...pendingDecisionFields(sessionRepoRoot(evolveResult.value.session, input.cwd)),
        ...commitTrailerField(evolveResult.value.session),
        message: `Evolution terminated: ${evolveResult.value.terminationReason}.`,
      },
      null,
      2,
    );
  }

  const evolveGuide: NextActionGuide = {
    nextAction: 'evolve_patch',
    nextActionParams: { sessionId: evolveResult.value.session.sessionId },
    hint: 'evolveContext에 따라 specPatch를 작성하세요. 스펙은 맞고 코드만 덜 됐으면 specPatch를 {}로 내세요. 충족되지 않은 AC를 맡은 태스크가 재실행 대상으로 잡힙니다. 충족되지 않은 AC가 없으면 {}는 아무 태스크도 고르지 않으니 고칠 점을 AC에 적으세요.',
  };
  return JSON.stringify(
    {
      status: 'evolving',
      sessionId: evolveResult.value.session.sessionId,
      stage: 'evolve',
      evolveContext: evolveResult.value.evolveContext,
      message: 'Use evolveContext to generate a Spec patch, then submit with evolve_patch.',
      ...evolveGuide,
    },
    null,
    2,
  );
}

export async function handleEvolvePatch(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  adapter: IHostAdapter,
): Promise<string> {
  if (!input.sessionId) return formatError('sessionId is required for evolve_patch action');
  if (!input.specPatch) return formatError('specPatch is required for evolve_patch action');

  const patchResult = engine.submitSpecPatch(input.sessionId, input.specPatch);
  if (!patchResult.ok) return formatError(patchResult.error.message);
  await engine.captureReExecutionBaseline(input.sessionId, patchResult.value.impactedTaskIds);

  if (input.cwd) {
    try {
      const content = sessionRuleContent(patchResult.value.session, null);
      void adapter.writeActiveContext(content);
    } catch {
      // Rule file update failure should not block execution
    }
  }

  return formatPatchResult(patchResult.value, 'patch_applied', 'Spec patched.');
}

/** AC를 더하거나 고치지 않고 제약만 바꾼 패치가 아무 태스크도 고르지 않은 이유. 호출자가 끝냈거나 실패한 세션에는 다시 낼 패치가 없어 안 붙인다 */
function constraintOnlyNote(session: ExecuteSession): string {
  if (session.status !== 'executing' && session.status !== 'completed') return '';
  const delta = session.evolutionHistory.at(-1)?.delta;
  if (!delta?.fieldsChanged.includes('constraints')) return '';
  // AC 목록을 그대로 다시 실어도 fieldsChanged에는 acceptanceCriteria가 들어간다
  const ac = delta.acChanges;
  if (ac && ac.added.length + ac.modified.length > 0) return '';
  return ' 제약 변경만으로는 재실행 대상을 고르지 않습니다. 코드를 고쳐야 하는 제약이면 그 내용을 AC에도 적어 evolve_patch를 다시 내세요.';
}

/** evolve_patch와 evolve_lateral_result가 같이 쓰는 응답. 빈 대상일 때의 status와 첫 문장만 다르다 */
function formatPatchResult(
  result: PassthroughEvolvePatchResult,
  emptyStatus: 'patch_applied' | 'lateral_patch_applied',
  applied: string,
): string {
  const { session, impactedTaskIds, reExecuteContext, unclaimedAcIds, waitingAcIds } = result;
  const { sessionId } = session;
  const unseen = session.humanEyeCheck?.status === 'waiting' ? session.humanEyeCheck.acIds : [];
  const eyeWaiting = waitingAcIds.filter((id) => unseen.includes(id));
  const heldByTask = new Set(unfinishedAcs(session).map((u) => u.acId));
  const taskWaiting = waitingAcIds.filter((id) => heldByTask.has(id) && !unseen.includes(id));
  const commandWaiting = waitingAcIds.filter((id) => !unseen.includes(id) && !heldByTask.has(id));
  const eyeHint =
    eyeWaiting.length > 0
      ? ` ${eyeWaiting.join(', ')}은(는) 사람이 눈으로 보고 답해야 해서 재실행 대상에서 뺐습니다. evaluate로 다시 평가하면 확인을 새로 올립니다.`
      : '';
  const commandHint =
    commandWaiting.length > 0
      ? ` ${commandWaiting.join(', ')}은(는) 사람의 명령 승인이나 판정을 기다려서 재실행 대상에서 뺐습니다. 명령 승인을 기다리면 승인이나 거절 답을 받은 뒤 evaluate를 부르세요. 판정을 기다리면 결과를 볼 사람이 있을 때 humanPresent: true로 evaluate를 부르세요. 사람이 없으면 기다리지 말고 evaluate로 계속하세요.`
      : '';
  const taskHint =
    taskWaiting.length > 0
      ? ` ${taskWaiting.join(', ')}은(는) 막혔거나 사람이 건너뛴 태스크의 AC라서 재실행 대상에서 뺐습니다. 미충족으로 남습니다.`
      : '';
  const waitingHint = commandHint + eyeHint + taskHint + blockedTaskNote(session);
  const acFields = {
    ...(unclaimedAcIds.length > 0 ? { unclaimedAcIds } : {}),
    ...(waitingAcIds.length > 0 ? { waitingAcIds } : {}),
  };

  if (impactedTaskIds.length === 0) {
    const base = { status: emptyStatus, sessionId, impactedTaskIds: [], ...acFields };
    const constraintNote = constraintOnlyNote(session);
    // evaluate가 거절할 세션에 evaluate를 부르라고 안내하지 않는다
    if (session.status !== 'executing') {
      return JSON.stringify(
        {
          ...base,
          message: `${applied} No tasks need re-execution. This session is "${session.status}" and cannot be re-evaluated.${constraintNote}`,
        },
        null,
        2,
      );
    }
    const guide: NextActionGuide = {
      nextAction: 'evaluate',
      nextActionParams: { sessionId },
      hint:
        (unclaimedAcIds.length > 0
          ? `${unclaimedAcIds.join(', ')}을(를) 맡은 태스크가 계획에 없습니다. 직접 구현한 뒤 evaluate로 다시 평가하세요.`
          : '재실행할 태스크가 없습니다. evaluate로 다시 평가하세요.') +
        constraintNote +
        waitingHint,
    };
    return JSON.stringify(
      {
        ...base,
        message:
          (unclaimedAcIds.length > 0
            ? `${applied} No task in the plan owns ${unclaimedAcIds.join(', ')}. Implement them yourself, then call evaluate to re-assess.`
            : `${applied} No tasks need re-execution. Call evaluate to re-assess.`) +
          constraintNote,
        ...guide,
      },
      null,
      2,
    );
  }

  if (!reExecuteContext) {
    const guide: NextActionGuide = {
      nextAction: 'evaluate',
      nextActionParams: { sessionId },
      hint: `재실행 대상이 모두 막혔거나 막힌 태스크를 기다립니다. 사람 답이 나기 전에는 evaluate로 나머지만 다시 평가할 수 있습니다.${waitingHint}`,
    };
    return JSON.stringify(
      {
        status: 're_executing',
        sessionId,
        impactedTaskIds,
        ...acFields,
        message: `${applied} None of the ${impactedTaskIds.length} affected tasks can run until a person answers for the blocked task.`,
        ...guide,
      },
      null,
      2,
    );
  }

  const guide: NextActionGuide = {
    nextAction: 'evolve_re_execute',
    nextActionParams: { sessionId },
    hint:
      'impactedTaskIds의 태스크를 재실행하세요.' +
      (unclaimedAcIds.length > 0
        ? ` ${unclaimedAcIds.join(', ')}을(를) 맡은 태스크가 계획에 없습니다. 재실행하는 태스크 중 맞는 곳에서 구현하고 맞는 태스크가 없으면 직접 구현한 뒤 평가하세요.`
        : '') +
      waitingHint,
  };
  return JSON.stringify(
    {
      status: 're_executing',
      sessionId,
      impactedTaskIds,
      ...acFields,
      reExecuteContext,
      message: `${applied} ${impactedTaskIds.length} tasks need re-execution. Use reExecuteContext to implement the task.`,
      ...guide,
    },
    null,
    2,
  );
}

export async function handleEvolveReExecute(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  _adapter: IHostAdapter,
): Promise<string> {
  if (!input.sessionId) return formatError('sessionId is required for evolve_re_execute action');
  if (!input.reExecuteTaskResult)
    return formatError('reExecuteTaskResult is required for evolve_re_execute action');

  const reExecResult = await engine.submitReExecuteTaskResult(
    input.sessionId,
    input.reExecuteTaskResult,
  );
  if (!reExecResult.ok) return formatError(reExecResult.error.message);

  const {
    session,
    reExecuteContext: nextContext,
    allTasksCompleted,
    verification,
  } = reExecResult.value;
  if (verification && !verification.verified) {
    return formatVerificationFailure(
      reExecResult.value,
      input.reExecuteTaskResult.taskId,
      verification,
      {
        nextAction: 'evolve_re_execute',
        nextFields: nextContext ? { reExecuteContext: nextContext } : {},
      },
    );
  }
  const attempts = taskAttemptFields(session, input.reExecuteTaskResult.taskId);
  const blockedNote = blockedTaskNote(session);

  if (allTasksCompleted) {
    const reExecDoneGuide: NextActionGuide = {
      nextAction: 'evaluate',
      nextActionParams: { sessionId: reExecResult.value.session.sessionId },
      hint: blockedNote
        ? `더 재실행할 태스크가 없습니다. evaluate를 다시 호출하세요.${blockedNote}`
        : '재실행 완료. evaluate를 다시 호출하세요.',
    };
    return JSON.stringify(
      {
        status: 're_execute_complete',
        sessionId: reExecResult.value.session.sessionId,
        ...artifactCheckFields(verification),
        ...attempts,
        message: blockedNote
          ? 'No task can run right now because of blocked tasks. Call evaluate to re-assess the rest.'
          : 'All impacted tasks re-executed. Call evaluate to re-assess.',
        ...reExecDoneGuide,
      },
      null,
      2,
    );
  }

  const reExecGuide: NextActionGuide = {
    nextAction: 'evolve_re_execute',
    nextActionParams: { sessionId: reExecResult.value.session.sessionId },
    hint: `재실행 계속. 남은 태스크를 완료하세요.${blockedNote}`,
  };
  return JSON.stringify(
    {
      status: 're_executing',
      sessionId: reExecResult.value.session.sessionId,
      reExecuteContext: nextContext,
      ...artifactCheckFields(verification),
      ...attempts,
      message: 'Task recorded. Use reExecuteContext to implement the next re-execution task.',
      ...reExecGuide,
    },
    null,
    2,
  );
}

export function handleEvolveLateral(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  adapter: IHostAdapter,
): string {
  if (!input.sessionId) return formatError('sessionId is required for evolve_lateral action');

  const lateralResult = engine.startLateralEvolve(input.sessionId);
  if (!lateralResult.ok) return formatError(lateralResult.error.message);

  const { session } = lateralResult.value;
  const waiting = waitingHumanEye(session);
  if (waiting) {
    const waitingAcIds = waiting.acIds;
    return JSON.stringify(
      {
        status: 'awaiting_human_check',
        sessionId: session.sessionId,
        waitingAcIds,
        ...pendingDecisionFields(sessionRepoRoot(session, input.cwd)),
        message:
          'Only a person can move this session forward, so lateral thinking did not start. A person must look at every waitingAcIds item and answer. Never answer for them.',
        nextAction: 'evaluate',
        nextActionParams: { sessionId: session.sessionId, humanVerdicts: [] },
      },
      null,
      2,
    );
  }

  if (lateralResult.value.gate) {
    return formatHumanGate(lateralResult.value, false);
  }

  if (lateralResult.value.terminated) {
    recordExecutionOutcome(lateralResult.value.session, input.cwd);
    if (input.cwd) {
      try {
        releaseActiveSession(adapter, input.cwd, lateralResult.value.session.sessionId);
      } catch {
        /* ignore */
      }
    }
    return JSON.stringify(
      {
        status: 'terminated',
        sessionId: lateralResult.value.session.sessionId,
        terminationReason: lateralResult.value.terminationReason,
        ...pendingDecisionFields(sessionRepoRoot(lateralResult.value.session, input.cwd)),
        ...commitTrailerField(lateralResult.value.session),
        message: `Evolution terminated: ${lateralResult.value.terminationReason}.`,
      },
      null,
      2,
    );
  }

  if (lateralResult.value.lateralContext) {
    return JSON.stringify(
      {
        status: 'lateral_thinking',
        sessionId: lateralResult.value.session.sessionId,
        lateralContext: lateralResult.value.lateralContext,
        message: `Lateral thinking: ${lateralResult.value.lateralContext.persona} persona (attempt ${lateralResult.value.lateralContext.attemptNumber}/4). Use lateralContext to generate a lateral SpecPatch, then submit with evolve_lateral_result.`,
      },
      null,
      2,
    );
  }

  return formatError('Unexpected state in evolve_lateral');
}

export async function handleEvolveLateralResult(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  _adapter: IHostAdapter,
): Promise<string> {
  if (!input.sessionId)
    return formatError('sessionId is required for evolve_lateral_result action');
  if (!input.lateralResult)
    return formatError('lateralResult is required for evolve_lateral_result action');

  const lrResult = engine.submitLateralResult(input.sessionId, input.lateralResult);
  if (!lrResult.ok) return formatError(lrResult.error.message);
  await engine.captureReExecutionBaseline(input.sessionId, lrResult.value.impactedTaskIds);

  return formatPatchResult(lrResult.value, 'lateral_patch_applied', 'Lateral spec patch applied.');
}

// 세션은 살아 있으므로 active-session을 지우지 않는다. 사람의 답은 gate_resolve로 받는다
function formatHumanGate(result: PassthroughEvolveFixResult, withHistory: boolean): string {
  const { session, gate, humanEscalation } = result;
  gestaltNotify({
    event: 'human_escalation',
    message: '⚠️ Human Gate — 모든 Lateral Thinking 소진, 사람의 판단이 필요해요',
  });
  const guide: NextActionGuide = {
    nextAction: 'gate_resolve',
    nextActionParams: { sessionId: session.sessionId, gateResolution: { gateId: gate!.gateId } },
    hint: 'gate.question과 gate.options를 사람에게 보여주고, 고른 optionId와 결정, 이유를 gateResolution에 담아 제출하세요.',
  };
  return JSON.stringify(
    {
      status: 'awaiting_human',
      sessionId: session.sessionId,
      gate,
      escalationContext: humanEscalation,
      ...(withHistory
        ? {
            evolutionHistory: session.evolutionHistory.map((g) => ({
              generation: g.generation,
              score: g.evaluationScore,
              goalAlignment: g.goalAlignment,
              fieldsChanged: g.delta.fieldsChanged,
            })),
          }
        : {}),
      message:
        'All lateral thinking personas exhausted. The session is waiting for a human decision — call gate_resolve with the chosen option.',
      ...guide,
    },
    null,
    2,
  );
}

export function handleGateResolve(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  adapter: IHostAdapter,
): string {
  if (!input.sessionId) return formatError('sessionId is required for gate_resolve action');
  if (!input.gateResolution)
    return formatError('gateResolution is required for gate_resolve action');

  const result = engine.resolveHumanGate(input.sessionId, input.gateResolution);
  if (!result.ok) return formatError(result.error.message);

  const { session, gate, nextAction, resumes } = result.value;
  const resolution = gate.resolution!;

  // 게이트는 이미 해소됐으므로 memory 기록이 실패해도 응답은 낸다. 대신 빠졌다는 사실을 응답에 싣는다
  let memoryRecorded = true;
  try {
    const memoryStore = new ProjectMemoryStore(sessionRecordFolder(session, input.cwd));
    memoryStore.addArchitectureDecision({
      decision: `[Escalation:${resolution.optionId}] ${asMemoryNote(resolution.decision)}`,
      rationale: asMemoryNote(resolution.rationale),
      ...(resumes ? {} : { outcome: `execute session terminated (${resolution.optionId})` }),
      specId: session.specId,
      timestamp: resolution.resolvedAt,
    });
  } catch (e) {
    memoryRecorded = false;
    logger.warn('execute.gate_memory_failed', {
      module: 'execute',
      sessionId: session.sessionId,
      gateId: gate.gateId,
      error: errorMessage(e),
    });
  }

  if (!resumes) recordExecutionOutcome(session, input.cwd);
  if (!resumes && input.cwd) {
    try {
      releaseActiveSession(adapter, input.cwd, session.sessionId);
    } catch {
      /* ignore */
    }
  }

  const hints: Record<string, string> = {
    patch_spec: '사람의 결정을 반영한 specPatch를 evolve_patch로 제출하세요.',
    manual_task: '사람이 처리한 결과가 반영됐으면 evaluate로 다시 검증하세요.',
    restart: '태스크를 더 잘게 쪼갠 새 스펙으로 start를 다시 부르세요.',
    abort: '세션이 종료됐어요. 더 할 일이 없어요.',
  };
  return JSON.stringify(
    {
      status: resumes ? 'gate_resolved' : 'terminated',
      sessionId: session.sessionId,
      gateId: gate.gateId,
      resolution,
      sessionStatus: session.status,
      ...(resumes
        ? {}
        : {
            terminationReason: session.terminationReason,
            ...pendingDecisionFields(sessionRepoRoot(session, input.cwd)),
          }),
      ...commitTrailerField(session),
      memoryRecorded,
      nextAction,
      ...(nextAction && nextAction !== 'start'
        ? { nextActionParams: { sessionId: session.sessionId } }
        : {}),
      hint: hints[resolution.optionId],
    },
    null,
    2,
  );
}
