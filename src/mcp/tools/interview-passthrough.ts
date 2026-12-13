import type { PassthroughEngine } from '#engine/interview/passthrough-engine.js';
import type { InterviewInput } from '../schemas.js';
import type { ResolutionScore } from '#core/core/types.js';
import { gestaltNotify } from '#core/utils/notifier.js';
import type { RelatedSpecOptions } from '#core/memory/memory-context-injector.js';
import { sanitizeSurfaceContext } from '#core/gestalt/surface-labels.js';
import { resolveInterviewSessionId } from '../session-selector.js';
import { errorMessage } from '#core/core/errors.js';
import { loadTopicMemory, memoryStartFields, rememberCompression } from './interview-memory.js';

export async function handleInterviewPassthrough(
  engine: PassthroughEngine,
  rawInput: InterviewInput,
  memoryOptions?: RelatedSpecOptions,
): Promise<string> {
  const resolved = resolveInterviewSessionId(engine, rawInput.sessionId);
  if (!resolved.ok) return formatError(resolved.error);
  const input: InterviewInput = { ...rawInput, sessionId: resolved.sessionId };

  switch (input.action) {
    case 'start': {
      const topic = input.topic ?? 'Untitled project';

      const memory = await loadTopicMemory(topic, input.cwd, memoryOptions);
      const result = engine.start(topic, input.cwd, memory.prompt);
      if (!result.ok) return formatError(result.error.message);

      const { session, projectType, detectedFiles, gestaltContext } = result.value;
      return JSON.stringify(
        {
          status: 'started',
          sessionId: session.sessionId,
          projectType,
          detectedFiles,
          gestaltContext: sanitizeSurfaceContext(gestaltContext),
          roundNumber: 1,
          ...memoryStartFields(memory),
          message: `Interview started for "${topic}" (${projectType}). Use the returned questionPrompt with the systemPrompt to generate the first question.`,
        },
        null,
        2,
      );
    }

    case 'respond': {
      if (!input.sessionId) return formatError('sessionId is required for respond action');
      if (!input.response) return formatError('response is required for respond action');
      if (!input.generatedQuestion)
        return formatError('generatedQuestion is required for respond action in passthrough mode');

      const result = engine.respond(
        input.sessionId,
        input.response,
        input.generatedQuestion,
        input.resolutionScore,
      );
      if (!result.ok) return formatError(result.error.message);

      const {
        session,
        resolutionScore,
        gestaltContext,
        compressionContext,
        needsCompression,
        rescorePrompt,
      } = result.value;
      return JSON.stringify(
        {
          status: 'in_progress',
          sessionId: session.sessionId,
          roundNumber: session.rounds.length,
          gestaltContext: sanitizeSurfaceContext(gestaltContext),
          ...(needsCompression ? { compressionContext, needsCompression } : {}),
          resolutionScore: resolutionScore ? formatScore(resolutionScore) : null,
          ...(rescorePrompt && { rescorePrompt, nextAction: 'rescore' }),
          message: rescorePrompt
            ? RESCORE_MESSAGE
            : resolutionScore?.isReady
              ? 'Resolution threshold met! You can complete the interview and generate a spec.'
              : needsCompression
                ? 'Use compressionContext to compress previous rounds, then continue with the returned questionPrompt.'
                : 'Use the returned questionPrompt to generate the next question. Use the scoringPrompt to compute resolution scores.',
        },
        null,
        2,
      );
    }

    case 'score': {
      if (!input.sessionId) return formatError('sessionId is required for score action');

      const result = engine.score(input.sessionId, input.resolutionScore, {
        rescore: input.rescore,
        rescoreMode: input.rescoreMode,
      });
      if (!result.ok) return formatError(result.error.message);

      const { resolutionScore, scoringPrompt, rescorePrompt, rescore, gestaltContext } =
        result.value;
      return JSON.stringify(
        {
          status: rescore ? 'rescored' : 'scored',
          resolutionScore: resolutionScore ? formatScore(resolutionScore) : null,
          scoringPrompt: scoringPrompt ?? null,
          ...(rescorePrompt && { rescorePrompt, nextAction: 'rescore' }),
          ...(rescore && { rescore }),
          ...(gestaltContext && { gestaltContext: sanitizeSurfaceContext(gestaltContext) }),
          message: scoringPrompt
            ? 'Use the scoringPrompt to compute resolution scores, then call score again with the resolutionScore parameter.'
            : rescorePrompt
              ? RESCORE_MESSAGE
              : gestaltContext
                ? 'The rescore disagreed with the earlier score, so the interview is not ready yet. Generate the next question with the returned questionPrompt and continue with respond.'
                : rescore
                  ? 'Rescore recorded.'
                  : undefined,
        },
        null,
        2,
      );
    }

    case 'compress': {
      if (!input.sessionId) return formatError('sessionId is required for compress action');

      // Call 2: 호출한 쪽이 만든 요약을 받아 남긴다
      if (input.compressedSummary) {
        const result = engine.compress(input.sessionId, input.compressedSummary);
        if (!result.ok) return formatError(result.error.message);
        rememberCompression(input.sessionId, input.compressedSummary);
        const { roundsCompressed } = result.value;
        return JSON.stringify(
          {
            status: 'compressed',
            sessionId: input.sessionId,
            roundsCompressed,
            message: `Context compressed (${roundsCompressed} rounds summarized). Continue with respond action.`,
          },
          null,
          2,
        );
      }

      // Call 1: 요약을 만들 프롬프트를 돌려준다
      try {
        return JSON.stringify(
          {
            status: 'compressing',
            sessionId: input.sessionId,
            compressionContext: engine.compressionContext(input.sessionId),
            message:
              'Use compressionContext.systemPrompt + compressionContext.compressionPrompt to generate a summary, then submit with compressedSummary.',
          },
          null,
          2,
        );
      } catch (e) {
        return formatError(errorMessage(e));
      }
    }

    case 'complete': {
      if (!input.sessionId) return formatError('sessionId is required for complete action');

      const result = engine.complete(input.sessionId, input.force);
      if (!result.ok) return formatError(result.error.message);

      gestaltNotify({
        event: 'interview_complete',
        message: `인터뷰 완료 — ${result.value.rounds.length}라운드, 해상도: ${result.value.resolutionScore?.overall.toFixed(2) ?? 'N/A'}`,
      });

      return JSON.stringify(
        {
          status: 'completed',
          sessionId: result.value.sessionId,
          totalRounds: result.value.rounds.length,
          finalResolutionScore: result.value.resolutionScore?.overall.toFixed(2) ?? 'N/A',
          forced: result.value.forcedComplete === true,
          message: 'Interview completed. Use ges_generate_spec to generate a spec.',
        },
        null,
        2,
      );
    }
  }
}

const RESCORE_MESSAGE =
  'Resolution crossed the threshold. Before completing, hand rescorePrompt to a subagent that has not seen this interview, then call score with rescore: true, rescoreMode: "isolated", and its resolutionScore. If you cannot start a subagent, score it yourself and pass rescoreMode: "same-context".';

function formatScore(score: ResolutionScore) {
  return {
    overall: score.overall.toFixed(2),
    isReady: score.isReady,
    dimensions: score.dimensions.map((d) => ({
      name: d.name,
      clarity: d.clarity.toFixed(2),
      label: d.label,
    })),
    contradictions: score.contradictions ?? [],
  };
}

function formatError(message: string): string {
  return JSON.stringify({ error: message }, null, 2);
}
