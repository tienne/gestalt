import type { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import type { ExecuteInput } from '../../schemas.js';
import type { NextActionGuide } from '#core/core/types.js';
import { ProjectMemoryStore } from '#core/memory/project-memory-store.js';
import { gestaltNotify } from '#core/utils/notifier.js';
import type { IHostAdapter } from '../../host-adapter.js';
import { log } from '#core/core/log.js';
import { formatPlanError, releaseActiveSession, stripContextPrompts } from './utils.js';
import { formatError } from '../tool-failure.js';
import { errorMessage } from '#core/core/errors.js';
import { sessionRepoRoot } from '#engine/execute/orchestrators/evaluation.js';
import { acCheckRunFields, pendingDecisionFields } from '../pending-decisions.js';

export async function handleEvaluate(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  adapter: IHostAdapter,
): Promise<string> {
  const verbose = input.verbose !== false;

  if (!input.sessionId) return formatError('sessionId is required for evaluate action');

  // 사람 판정만 오면 아래에서 Call 1로 빠져 진행 중이던 평가가 처음부터 다시 시작된다
  if (input.humanVerdicts && !input.evaluationResult) {
    return formatError('humanVerdicts must be submitted together with evaluationResult');
  }

  // Call 3: Submit contextual evaluation result
  if (input.evaluationResult) {
    const result = engine.submitEvaluation(
      input.sessionId,
      input.evaluationResult,
      input.humanVerdicts,
    );
    if (!result.ok) return formatPlanError(result.error, input.sessionId);

    const { evaluationResult } = result.value;
    const completedSession = result.value.session;

    // Update project memory on execution completion
    try {
      const memoryStore = new ProjectMemoryStore();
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

    if (input.cwd) {
      try {
        releaseActiveSession(adapter, input.cwd, completedSession.sessionId);
      } catch (e) {
        // 정리가 실패해도 평가 응답은 돌려준다
        log(`[evaluate] active session cleanup failed: ${errorMessage(e)}`);
      }
    }

    const score = evaluationResult!.overallScore;
    const alignment = evaluationResult!.goalAlignment;
    const thresholds = engine.getEvaluateThresholds();
    const failedChecks = (completedSession.acCheckRuns ?? []).filter((r) => r.result === 'failed');
    const failedNote =
      failedChecks.length > 0
        ? `, 실패한 명령 검사: ${failedChecks.map((r) => r.acId).join(', ')}`
        : '';
    const missHint =
      failedChecks.length > 0
        ? `명령 검사에 실패한 AC가 있으면 점수와 상관없이 성공이 아니에요(${failedChecks.map((r) => `${r.acId}: ${r.run}`).join(', ')}). evolve를 호출해 개선하세요.`
        : '점수 미달. evolve를 호출해 개선하세요.';
    const success = engine.meetsSuccessCondition(completedSession);
    gestaltNotify({
      event: success ? 'evaluation_success' : 'evaluation_failed',
      message: success
        ? `평가 성공 ✓ score: ${score.toFixed(2)}, alignment: ${alignment.toFixed(2)}`
        : `평가 미달 score: ${score.toFixed(2)}, alignment: ${alignment.toFixed(2)}${failedNote} — Evolve 진입`,
    });
    const evalCompleteExtra = success
      ? {
          hint: `구현 완료! score ≥ ${thresholds.success}, alignment ≥ ${thresholds.goalAlignment.toFixed(2)} 달성.`,
        }
      : {
          nextAction: 'evolve',
          nextActionParams: { sessionId: completedSession.sessionId },
          hint: missHint,
        };
    return JSON.stringify(
      {
        status: 'completed',
        sessionId: completedSession.sessionId,
        stage: 'complete',
        evaluationResult,
        ...acCheckRunFields(completedSession.acCheckRuns),
        ...pendingDecisionFields(sessionRepoRoot(completedSession, input.cwd)),
        message: `Evaluation complete. Overall score: ${score.toFixed(2)}, goal alignment: ${alignment.toFixed(2)}. Session is now completed.`,
        ...evalCompleteExtra,
      },
      null,
      2,
    );
  }

  // Call 2: Submit structural results
  if (input.structuralResult) {
    // 계획에 구조 칸이 있으면 만든 구조와 대조한 결과를 구조 검사 한 줄로 붙인다
    const structureVerdict = await engine.judgePlannedStructure(input.sessionId, input.cwd);
    const result = engine.submitStructuralResult(input.sessionId, input.structuralResult, {
      structureVerdict,
    });
    if (!result.ok) return formatPlanError(result.error, input.sessionId);

    const { stage, shortCircuited, contextualContext, evaluationResult } = result.value;

    if (shortCircuited) {
      gestaltNotify({
        event: 'structural_failed',
        message: 'Structural 검사 실패 — lint/build/test를 확인하세요',
      });
      const evalShortCircuitGuide: NextActionGuide = {
        nextAction: 'evolve_fix',
        nextActionParams: { sessionId: result.value.session.sessionId },
        hint: 'Structural 검사 실패. evolve_fix를 호출해 실패한 명령을 고치세요.',
      };
      return JSON.stringify(
        {
          status: 'completed',
          sessionId: result.value.session.sessionId,
          stage: 'complete',
          shortCircuited: true,
          evaluationResult,
          ...(structureVerdict ? { structureVerdict } : {}),
          ...acCheckRunFields(result.value.session.acCheckRuns),
          ...pendingDecisionFields(sessionRepoRoot(result.value.session, input.cwd)),
          message:
            structureVerdict && !structureVerdict.passed
              ? 'Structural checks failed: the built structure does not match plannedStructure (see structureVerdict.mismatches). Fix the code or the plan and retry.'
              : 'Structural checks failed. Evaluation short-circuited. Fix structural issues and retry.',
          ...evalShortCircuitGuide,
        },
        null,
        2,
      );
    }

    const evalContextualGuide: NextActionGuide = {
      nextAction: 'evaluate',
      nextActionParams: { sessionId: result.value.session.sessionId },
      hint: 'evaluationContext에 따라 각 AC를 검증하고 결과를 제출하세요.',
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
        message: [
          'Structural checks passed. Use contextualContext.evaluatePrompt with contextualContext.systemPrompt to generate the contextual evaluation.',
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
    nextActionParams: { sessionId: result.value.session.sessionId },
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
