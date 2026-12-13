import type { InterviewEngine } from '#engine/interview/engine.js';
import type { InterviewInput } from '../schemas.js';
import type { RelatedSpecOptions } from '#core/memory/memory-context-injector.js';
import { resolveInterviewSessionId } from '../session-selector.js';
import { loadTopicMemory, memoryStartFields, rememberCompression } from './interview-memory.js';

export async function handleInterview(
  engine: InterviewEngine,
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
      const result = await engine.start(topic, input.cwd, memory.prompt);
      if (!result.ok) return formatError(result.error.message);

      const { session, firstQuestion, projectType, detectedFiles } = result.value;
      return JSON.stringify(
        {
          status: 'started',
          sessionId: session.sessionId,
          projectType,
          detectedFiles,
          question: firstQuestion,
          roundNumber: 1,
          ...memoryStartFields(memory),
          message: `Interview started for "${topic}" (${projectType}). Please answer the question below.`,
        },
        null,
        2,
      );
    }

    case 'respond': {
      if (!input.sessionId) return formatError('sessionId is required for respond action');
      if (!input.response) return formatError('response is required for respond action');

      const result = await engine.respond(input.sessionId, input.response);
      if (!result.ok) return formatError(result.error.message);

      const { session, nextQuestion, resolutionScore, needsCompression } = result.value;
      return JSON.stringify(
        {
          status: 'in_progress',
          sessionId: session.sessionId,
          roundNumber: session.rounds.length,
          question: nextQuestion,
          resolutionScore: {
            overall: resolutionScore.overall.toFixed(2),
            isReady: resolutionScore.isReady,
            dimensions: resolutionScore.dimensions.map((d) => ({
              name: d.name,
              clarity: d.clarity.toFixed(2),
              principle: d.gestaltPrinciple,
            })),
            contradictions: resolutionScore.contradictions ?? [],
          },
          ...(needsCompression && { needsCompression }),
          message: resolutionScore.isReady
            ? 'Resolution threshold met! You can now complete the interview and generate a spec.'
            : needsCompression
              ? 'Earlier rounds are getting long. Call compress to summarize them, then keep answering.'
              : `Resolution: ${(resolutionScore.overall * 100).toFixed(0)}% — continue answering to increase resolution.`,
        },
        null,
        2,
      );
    }

    case 'score': {
      if (!input.sessionId) return formatError('sessionId is required for score action');

      const result = await engine.score(input.sessionId);
      if (!result.ok) return formatError(result.error.message);

      return JSON.stringify(
        {
          status: 'scored',
          resolutionScore: {
            overall: result.value.overall.toFixed(2),
            isReady: result.value.isReady,
            dimensions: result.value.dimensions.map((d) => ({
              name: d.name,
              clarity: d.clarity.toFixed(2),
              principle: d.gestaltPrinciple,
            })),
            contradictions: result.value.contradictions ?? [],
          },
        },
        null,
        2,
      );
    }

    case 'complete': {
      if (!input.sessionId) return formatError('sessionId is required for complete action');

      const result = engine.complete(input.sessionId, input.force);
      if (!result.ok) return formatError(result.error.message);

      return JSON.stringify(
        {
          status: 'completed',
          sessionId: result.value.sessionId,
          totalRounds: result.value.rounds.length,
          finalResolutionScore: result.value.resolutionScore?.overall.toFixed(2) ?? 'N/A',
          forced: result.value.forcedComplete === true,
          message: 'Interview completed. You can now generate a spec with ges_generate_spec.',
        },
        null,
        2,
      );
    }

    case 'compress': {
      if (!input.sessionId) return formatError('sessionId is required for compress action');

      // compressedSummary가 없으면 엔진이 LLM으로 요약한다
      const result = await engine.compress(input.sessionId, input.compressedSummary);
      if (!result.ok) return formatError(result.error.message);
      rememberCompression(input.sessionId, result.value.summary);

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

    default: {
      const _exhaustive: never = input.action;
      return formatError(`Unknown action: ${_exhaustive}`);
    }
  }
}

function formatError(message: string): string {
  return JSON.stringify({ error: message }, null, 2);
}
