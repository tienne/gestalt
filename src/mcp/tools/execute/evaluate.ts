import type {
  PassthroughEvaluateResult,
  PassthroughExecuteEngine,
} from '#engine/execute/passthrough-engine.js';
import type { EvidenceRejection } from '#engine/execute/orchestrators/types.js';
import type { ExecuteInput } from '../../schemas.js';
import type { EvaluationResult, ExecuteSession, NextActionGuide } from '#core/core/types.js';
import { ProjectMemoryStore } from '#core/memory/project-memory-store.js';
import { gestaltNotify } from '#core/utils/notifier.js';
import type { IHostAdapter } from '../../host-adapter.js';
import { log } from '#core/core/log.js';
import {
  commitTrailerField,
  formatPlanError,
  releaseActiveSession,
  stripContextPrompts,
} from './utils.js';
import { formatError } from '../tool-failure.js';
import { errorMessage } from '#core/core/errors.js';
import {
  STRUCTURE_VERDICT_COMMAND,
  type StructureVerdict,
} from '#engine/execute/structure-verdict.js';
import { sessionRepoRoot } from '#engine/execute/orchestrators/evaluation.js';
import { unmetHumanEyeAcIds } from '#engine/execute/human-eye-checks.js';
import { humanEyeCheckId } from '#engine/execute/human-eye-pending.js';
import { unfinishedAcs, waitingTaskBlocks } from '#engine/execute/task-breaker.js';
import { findAc } from '#core/core/ac-refs.js';
import { blockedTaskNote, personDecidedFields, personDecidedNote } from './blocked-tasks.js';
import { recordExecutionOutcome, sessionRecordFolder } from './outcome-record.js';
import { assertPersonPresent } from './person-present.js';
import { acCheckRunFields, pendingDecisionFields } from '../pending-decisions.js';

/** 직접 채점했으면 안내 앞에 붙일 한 줄. 칸이 없는 옛 평가는 어느 쪽인지 몰라 알리지 않는다 */
function selfGradedNote({ grader, selfGraded }: EvaluationResult): string {
  if (!selfGraded) return '';
  return grader
    ? '채점은 구현한 세션이 직접 했어요.\n'
    : 'grader 선언이 없어 구현한 세션이 직접 채점한 것으로 기록했어요.\n';
}

/** plan_amend로 더한 이름. 통과한 평가에서도 계획을 나중에 넓혔다는 게 보여야 한다 */
function publicApiAdditionFields({ publicApiAdditions, structuralResult }: ExecuteSession) {
  if (!publicApiAdditions) return {};
  const check = structuralResult?.commands.find((c) => c.name === STRUCTURE_VERDICT_COMMAND);
  return {
    publicApiAdditions,
    ...(check ? { structureCheckOutput: check.output } : {}),
  };
}

function publicApiAdditionNote({ publicApiAdditions }: ExecuteSession): string {
  return publicApiAdditions
    ? '\n계획을 확정한 뒤 더한 공개 API가 있어요. publicApiAdditions의 이름과 이유를 사용자에게 알리세요.'
    : '';
}

function unplannedPublicApi(verdict?: StructureVerdict): string[] {
  return (verdict?.mismatches ?? [])
    .filter((m) => m.kind === 'unplanned-public-api')
    .map((m) => m.name);
}

/** 평가가 끝난 응답. Call 3과 사람 확인의 답 반영이 같이 쓴다 */
function formatCompletedEvaluation(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  result: PassthroughEvaluateResult,
): string {
  const { session, humanEyeChecks, warnings } = result;
  const { sessionId } = session;
  const evaluationResult = result.evaluationResult!;
  const score = evaluationResult.overallScore;
  const alignment = evaluationResult.goalAlignment;
  const scores = `score: ${score.toFixed(2)}, alignment: ${alignment.toFixed(2)}`;
  const base = {
    sessionId,
    stage: 'complete',
    evaluationResult,
    ...(evaluationResult.selfGraded !== undefined
      ? { selfGraded: evaluationResult.selfGraded }
      : {}),
    ...acCheckRunFields(session.acCheckRuns),
    ...personDecidedFields(session),
    ...publicApiAdditionFields(session),
    ...commitTrailerField(session),
    ...(warnings ? { warnings } : {}),
  };
  const graderNote = selfGradedNote(evaluationResult);
  const answersNote = `${personDecidedNote(session)}${publicApiAdditionNote(session)}`;
  const decisions = () => pendingDecisionFields(sessionRepoRoot(session, input.cwd));

  if (humanEyeChecks) {
    const waitingAcIds = humanEyeChecks.map((c) => c.acId);
    gestaltNotify({
      event: 'human_check_waiting',
      message: `사람 확인 대기 ${scores} — ${waitingAcIds.join(', ')}`,
    });
    return JSON.stringify(
      {
        status: 'awaiting_human_check',
        ...base,
        humanEyeChecks,
        waitingAcIds,
        ...decisions(),
        message: [
          'Evaluation is saved, but it does not succeed until a person looks at every humanEyeChecks item and answers. Never answer for them.',
          'If a person is here, show them each criterion and call evaluate with only sessionId, humanPresent: true and humanVerdicts (one answer per waitingAcIds item). If nobody is here, keep working on the PR and reviews but do not merge or report the work as done.',
          ...(warnings ? ['Tell the person every item in warnings.'] : []),
        ].join(' '),
        nextAction: 'evaluate',
        nextActionParams: { sessionId, humanVerdicts: [] },
        hint: `${graderNote}${waitingAcIds.join(', ')}은(는) 사람이 눈으로 보고 답해야 평가가 성공해요. 답이 다른 곳에서 적혔으면 sessionId와 빈 humanVerdicts만 보내 반영하세요. 평가는 다시 시작하지 않아요. 답이 나기 전에는 머지하지 마세요.${answersNote}`,
      },
      null,
      2,
    );
  }

  const success = engine.meetsSuccessCondition(session);
  const failure = success ? undefined : describeFailure(session);
  const next = nextAfterFailure(session);
  gestaltNotify({
    event: success ? 'evaluation_success' : 'evaluation_failed',
    message: success
      ? `평가 성공 ✓ ${scores}`
      : `평가 미달 ${scores}${failure!.note} — ${next.notice}`,
  });
  const thresholds = engine.getEvaluateThresholds();
  return JSON.stringify(
    {
      status: 'completed',
      ...base,
      message: `Evaluation complete. Overall score: ${score.toFixed(2)}, goal alignment: ${alignment.toFixed(2)}. Session is now completed.`,
      ...(failure
        ? {
            nextAction: next.action,
            nextActionParams: { sessionId, ...next.params },
            hint: `${graderNote}${failure.hint}${blockedTaskNote(session)}${answersNote}`,
          }
        : {
            // 미달이면 evolve나 resume으로 이어지는 중간 응답이라 여기서는 결정을 안 싣는다. 막힌 태스크의 결정은
            // guardBlockedTasks가 붙인다
            ...decisions(),
            hint: `${graderNote}구현 완료! score ≥ ${thresholds.success}, alignment ≥ ${thresholds.goalAlignment.toFixed(2)} 달성.${answersNote}`,
          }),
    },
    null,
    2,
  );
}

/** cwd를 빼면 다음 호출이 다른 폴더에서 근거를 찾을 수 있어 받은 값을 그대로 돌려준다 */
function evaluateParams(sessionId?: string, cwd?: string): Record<string, unknown> {
  return { sessionId, ...(cwd ? { cwd } : {}) };
}

/** 근거가 틀려 돌려보내는 응답. 제출을 통째로 다시 받아야 해서 고칠 곳만 알린다 */
function formatEvidenceRejection(
  { sessionId, humanVerdicts, cwd }: ExecuteInput,
  { attempt, maxAttempts, failures, repoRoot }: EvidenceRejection,
): string {
  const guide: NextActionGuide = {
    nextAction: 'evaluate',
    nextActionParams: evaluateParams(sessionId, cwd),
    hint: 'rejected에 적힌 근거를 고쳐 evaluationResult 전체를 grader까지 넣어 같은 sessionId로 다시 내세요. 다음 제출에서도 틀린 AC는 미충족으로 바뀌어요.',
  };
  return JSON.stringify(
    {
      status: 'evidence_rejected',
      sessionId,
      stage: 'contextual',
      attempt,
      maxAttempts,
      rejected: failures,
      evidenceRoot: repoRoot,
      message: [
        'Nothing was saved. The evidence listed in rejected does not match the files under evidenceRoot or the commands already reported.',
        "itemIndex is the 0-based position in that AC's evidence array; an entry without itemIndex means the AC has no code or test location.",
        'Open the files, correct the evidence, and submit the whole evaluationResult again. If an AC turns out not to be met, set satisfied to false. ACs that still have wrong evidence next time are marked unsatisfied.',
        'Include evaluationResult.grader again. This submission was not saved, and leaving grader out records the evaluation as selfGraded.',
        ...(humanVerdicts?.length
          ? ['Submit the same humanVerdicts again. They were not saved either.']
          : []),
      ].join(' '),
      ...guide,
    },
    null,
    2,
  );
}

/** 근거 때문에 내린 AC가 있으면 앞에 붙인다. 점수만 미달로 보이면 구현을 고치러 가게 된다 */
function describeFailure(session: ExecuteSession): { note: string; hint: string } {
  const failure = describeBlocker(session);
  const lowered = Object.entries(session.evaluationResult?.scoreAdjustment?.reasons ?? {})
    .filter(([, reasons]) => reasons.includes('evidence'))
    .map(([acId]) => acId)
    .join(', ');
  if (!lowered) return failure;
  return {
    note: `, 근거 확인에 실패한 AC: ${lowered}${failure.note}`,
    hint: `근거 확인에 실패해 미충족으로 내린 AC가 있어요(${lowered}). verifications의 gaps를 확인하세요. ${failure.hint}`,
  };
}

interface FailureNext {
  action: 'evolve' | 'resume';
  params?: { terminateReason: 'caller' };
  notice: string;
}

function nextAfterFailure(session: ExecuteSession): FailureNext {
  if (waitsOnlyForBlockedTask(session))
    return { action: 'resume', notice: '막힌 태스크의 답을 기다립니다' };
  if (onlySkippedUnmet(session))
    return {
      action: 'evolve',
      params: { terminateReason: 'caller' },
      notice: '건너뛴 태스크만 남아 더 고칠 것이 없습니다',
    };
  return { action: 'evolve', notice: 'Evolve 진입' };
}

/** 미충족 AC. held는 막혔거나 기다리거나 건너뛴 태스크의 AC라 evolve를 돌려도 안 바뀐다 */
function unmetAcIds(session: ExecuteSession): { held: string[]; toFix: string[] } {
  const heldIds = new Set(unfinishedAcs(session).map((u) => u.acId));
  const unmet = (session.evaluationResult?.verifications ?? []).flatMap((v) => {
    const acId = v.satisfied ? undefined : findAc(session.spec, v)?.ac.id;
    return acId === undefined ? [] : [acId];
  });
  return {
    held: unmet.filter((id) => heldIds.has(id)),
    toFix: unmet.filter((id) => !heldIds.has(id)),
  };
}

function waitsOnlyForBlockedTask(session: ExecuteSession): boolean {
  return waitingTaskBlocks(session).length > 0 && unmetAcIds(session).toFix.length === 0;
}

function onlySkippedUnmet(session: ExecuteSession): boolean {
  const { held, toFix } = unmetAcIds(session);
  return waitingTaskBlocks(session).length === 0 && held.length > 0 && toFix.length === 0;
}

/** 점수 말고 성공을 막은 이유가 있으면 그걸 먼저 알린다 */
function describeBlocker(session: ExecuteSession): { note: string; hint: string } {
  if (waitsOnlyForBlockedTask(session)) {
    return {
      note: ', 막힌 태스크 있음',
      hint: '막힌 태스크와 거기에 의존하는 태스크의 AC만 미충족이에요. evolve를 부르지 말고 사람 답이 나면 같은 sessionId로 resume을 불러 이어가세요.',
    };
  }
  if (onlySkippedUnmet(session)) {
    const acIds = unmetAcIds(session).held.join(', ');
    return {
      note: `, 건너뛴 태스크의 AC만 미충족: ${acIds}`,
      hint: `사람이 건너뛴 태스크의 AC만 미충족이에요(${acIds}). evolve로 더 고칠 게 없으니 무엇을 건너뛰었는지 사람에게 알리고 terminateReason: "caller"로 evolve를 불러 끝내세요.`,
    };
  }
  const failedChecks = (session.acCheckRuns ?? []).filter((r) => r.result === 'failed');
  if (failedChecks.length > 0) {
    return {
      note: `, 실패한 명령 검사: ${failedChecks.map((r) => r.acId).join(', ')}`,
      hint: `명령 검사에 실패한 AC가 있어요(${failedChecks.map((r) => `${r.acId}: ${r.run}`).join(', ')}). 점수와 상관없이 성공이 아니에요. evolve를 호출해 개선하세요.`,
    };
  }
  const rejected = session.humanEyeCheck?.failedAcIds?.join(', ');
  if (rejected) {
    return {
      note: `, 사람이 거절한 AC: ${rejected}`,
      hint: `사람이 보고 거절한 AC가 있어요(${rejected}). 점수와 상관없이 성공이 아니에요. evolve를 호출해 고친 뒤 다시 평가하고 사람 확인을 받으세요.`,
    };
  }
  const unmet = unmetHumanEyeAcIds(session.spec, session.evaluationResult!).join(', ');
  if (unmet) {
    return {
      note: `, 미충족인 사람 확인 AC: ${unmet}`,
      hint: `사람이 눈으로 볼 AC가 미충족이라(${unmet}) 점수와 상관없이 성공이 아니고 사람에게 묻지도 않았어요. evolve를 호출해 고친 뒤 다시 평가하세요.`,
    };
  }
  return { note: '', hint: '점수 미달. evolve를 호출해 개선하세요.' };
}

/** 워커나 봇 세션이 사람 대신 보낸 판정이면 안 받는 이유를 돌려준다 */
async function refusePersonAnswer(
  engine: PassthroughExecuteEngine,
  { sessionId, humanVerdicts, cwd }: ExecuteInput,
): Promise<string | undefined> {
  if (!humanVerdicts?.length) return undefined;
  const id = humanEyeCheckId(sessionId!);
  const flag = humanVerdicts.some((v) => !v.passed) ? '--reject' : '--approve';
  try {
    await assertPersonPresent(
      engine.getSession(sessionId!),
      cwd,
      `gestalt conductor decision resolve ${id} ${flag}`,
    );
    return undefined;
  } catch (e) {
    return `humanVerdicts를 받지 않았어요: ${errorMessage(e)}`;
  }
}

export async function handleEvaluate(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  adapter: IHostAdapter,
): Promise<string> {
  const verbose = input.verbose !== false;

  if (!input.sessionId) return formatError('sessionId is required for evaluate action');

  // 사람 판정만 오면 아래에서 Call 1로 빠져 진행 중이던 평가가 처음부터 다시 시작된다
  if (input.humanVerdicts && !input.evaluationResult) {
    if (!input.structuralResult && engine.isWaitingHumanEye(input.sessionId)) {
      const { sessionId, humanVerdicts, cwd } = input;
      const refusal = input.humanPresent ? await refusePersonAnswer(engine, input) : undefined;
      const resolved = engine.resolveHumanEye(sessionId, {
        humanPresent: input.humanPresent && refusal === undefined,
        humanVerdicts,
        cwd,
      });
      if (!resolved.ok) return formatPlanError(resolved.error, sessionId);
      const { value } = resolved;
      recordExecutionOutcome(value.session, cwd);
      return formatCompletedEvaluation(
        engine,
        input,
        refusal ? { ...value, warnings: [refusal, ...(value.warnings ?? [])] } : value,
      );
    }
    return formatError('humanVerdicts must be submitted together with evaluationResult');
  }

  // Call 3: Submit contextual evaluation result
  if (input.evaluationResult) {
    const result = engine.submitEvaluation(
      input.sessionId,
      input.evaluationResult,
      input.humanVerdicts,
      input.cwd,
    );
    if (!result.ok) return formatPlanError(result.error, input.sessionId);

    // 저장하지 않은 제출이라 메모리 기록과 활성 세션 정리로 넘어가지 않는다
    if (result.value.evidenceRejection) {
      return formatEvidenceRejection(input, result.value.evidenceRejection);
    }

    const { evaluationResult } = result.value;
    const completedSession = result.value.session;

    // Update project memory on execution completion
    try {
      const memoryStore = new ProjectMemoryStore(sessionRecordFolder(completedSession, input.cwd));
      const completedTasks = completedSession.taskResults
        .filter((t) => t.status === 'completed')
        .map((t) => t.taskId);
      const failedTasks = completedSession.taskResults
        .filter((t) => t.status === 'failed')
        .map((t) => t.taskId);
      const score = evaluationResult?.overallScore ?? 0;
      const goalAlign = evaluationResult?.goalAlignment ?? 0;
      memoryStore.upsertExecution({
        executeSessionId: completedSession.sessionId,
        specId: completedSession.specId,
        completedTasks,
        failedTasks,
        resultSummary: `Score: ${score.toFixed(2)}, goalAlignment: ${goalAlign.toFixed(2)}`,
        completedAt: new Date().toISOString(),
      });
    } catch (e) {
      // 메모리 갱신이 실패해도 평가 응답은 돌려준다
      log(`[evaluate] project memory update failed: ${errorMessage(e)}`);
    }

    recordExecutionOutcome(completedSession, input.cwd);

    if (input.cwd) {
      try {
        releaseActiveSession(adapter, input.cwd, completedSession.sessionId);
      } catch (e) {
        // 정리가 실패해도 평가 응답은 돌려준다
        log(`[evaluate] active session cleanup failed: ${errorMessage(e)}`);
      }
    }

    return formatCompletedEvaluation(engine, input, result.value);
  }

  // Call 2: Submit structural results
  if (input.structuralResult) {
    // 계획에 구조 칸이 있으면 만든 구조와 대조한 결과를 구조 검사 한 줄로 붙인다
    const structureVerdict = await engine.judgePlannedStructure(input.sessionId, input.cwd);
    const result = engine.submitStructuralResult(input.sessionId, input.structuralResult, {
      structureVerdict,
      cwd: input.cwd,
    });
    if (!result.ok) return formatPlanError(result.error, input.sessionId);

    const { stage, shortCircuited, contextualContext, evaluatorPacket, evaluationResult } =
      result.value;

    if (shortCircuited) {
      gestaltNotify({
        event: 'structural_failed',
        message: 'Structural 검사 실패 — lint/build/test를 확인하세요',
      });
      const { session } = result.value;
      const unplanned = unplannedPublicApi(structureVerdict);
      const amendHint =
        unplanned.length > 0
          ? ` 계획에 없던 공개 API(${unplanned.map((name) => JSON.stringify(name)).join(', ')})는 실수로 공개했으면 코드를 고치세요. 꼭 공개해야 하는 이름이면 plan_amend의 publicApiAdditions에 이름마다 이유를 적어 더하고 사용자에게 알리세요.`
          : '';
      const evalShortCircuitGuide: NextActionGuide = {
        nextAction: 'evolve_fix',
        nextActionParams: { sessionId: session.sessionId },
        hint: `Structural 검사 실패. evolve_fix를 호출해 실패한 명령을 고치세요.${amendHint}${personDecidedNote(session)}${publicApiAdditionNote(session)}`,
      };
      return JSON.stringify(
        {
          status: 'completed',
          sessionId: session.sessionId,
          stage: 'complete',
          shortCircuited: true,
          evaluationResult,
          ...(structureVerdict ? { structureVerdict } : {}),
          ...(unplanned.length > 0 ? { unplannedPublicApi: unplanned } : {}),
          ...(session.publicApiAdditions ? { publicApiAdditions: session.publicApiAdditions } : {}),
          ...acCheckRunFields(session.acCheckRuns),
          ...personDecidedFields(session),
          ...commitTrailerField(session),
          message:
            structureVerdict && !structureVerdict.passed
              ? 'Structural checks failed: the built structure does not match plannedStructure (see structureVerdict.mismatches). Fix the code and retry. Only public API names that really have to be public can be added to the plan with plan_amend.'
              : 'Structural checks failed. Evaluation short-circuited. Fix structural issues and retry.',
          ...evalShortCircuitGuide,
        },
        null,
        2,
      );
    }

    const evalContextualGuide: NextActionGuide = {
      nextAction: 'evaluate',
      nextActionParams: evaluateParams(result.value.session.sessionId, input.cwd),
      hint: `이 대화를 물려받지 않는 새 서브에이전트에 evaluatorPacket만 건네 채점을 맡기고 돌려받은 결과에 grader: { mode: "subagent" }를 붙여 evaluationResult로 제출하세요. 직접 채점했으면 mode를 same_session으로 하고 reason에 이유를 적으세요.${publicApiAdditionNote(result.value.session)}`,
    };
    return JSON.stringify(
      {
        status: 'evaluating',
        sessionId: result.value.session.sessionId,
        stage,
        ...(structureVerdict ? { structureVerdict } : {}),
        contextualContext: verbose
          ? contextualContext
          : stripContextPrompts(contextualContext as unknown as Record<string, unknown>),
        evaluatorPacket,
        message: [
          'Structural checks passed. Hand evaluatorPacket, and nothing from the implementation work, to a separate subagent with a fresh context that does not inherit this conversation, and let it grade. Submit its result with grader { mode: "subagent" }.',
          'Only if you cannot start such a subagent, grade it yourself using contextualContext.evaluatePrompt with contextualContext.systemPrompt, and submit grader { mode: "same_session", reason }.',
          ...(contextualContext?.humanChecks
            ? [
                'Show each contextualContext.humanChecks item (criterion, run, exitCode, output) to the person and submit their pass/fail answers as humanVerdicts together with evaluationResult. Never answer for them.',
              ]
            : []),
        ].join(' '),
        ...evalContextualGuide,
      },
      null,
      2,
    );
  }

  // Call 1: Start evaluation → return structural commands
  const result = engine.startEvaluation(input.sessionId, input.cwd, {
    humanPresent: input.humanPresent,
  });
  if (!result.ok) return formatPlanError(result.error, input.sessionId);

  const evalStructuralGuide: NextActionGuide = {
    nextAction: 'evaluate',
    nextActionParams: evaluateParams(result.value.session.sessionId, input.cwd),
    hint: 'structuralContext에 따라 lint/build/test와 acChecks를 실행하고 결과를 제출하세요.',
  };
  return JSON.stringify(
    {
      status: 'evaluating',
      sessionId: result.value.session.sessionId,
      stage: 'structural',
      structuralContext: result.value.structuralContext,
      message:
        'Run structural checks (lint, build, test) and every structuralContext.acChecks item, then submit results with structuralResult.',
      ...evalStructuralGuide,
    },
    null,
    2,
  );
}
