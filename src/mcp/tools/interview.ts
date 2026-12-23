import type { InterviewEngine } from '#engine/interview/engine.js';
import type { InterviewInput } from '../schemas.js';
import type { ResolutionScore } from '#core/core/types.js';
import type { RelatedSpecOptions } from '#core/memory/memory-context-injector.js';
import { ProjectMemoryStore } from '#core/memory/project-memory-store.js';
import { resolveInterviewSessionId } from '../session-selector.js';
import {
  completedReply,
  compressedReply,
  loadTopicMemory,
  memoryStartFields,
  rememberCompression,
} from './interview-common.js';
import { pendingDecisionFields } from './pending-decisions.js';
import { formatError } from './tool-failure.js';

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
          ...pendingDecisionFields(input.cwd),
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
          resolutionScore: formatScore(resolutionScore),
          ...(needsCompression && { needsCompression }),
          message: respondMessage(resolutionScore, needsCompression === true),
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
          resolutionScore: formatScore(result.value),
        },
        null,
        2,
      );
    }

    case 'complete': {
      if (!input.sessionId) return formatError('sessionId is required for complete action');

      const result = engine.complete(input.sessionId, input.force);
      if (!result.ok) return formatError(result.error.message);

      return completedReply(
        result.value,
        'Interview completed. You can now generate a spec with ges_generate_spec.',
      );
    }

    case 'compress': {
      if (!input.sessionId) return formatError('sessionId is required for compress action');

      // compressedSummary가 없으면 엔진이 LLM으로 요약한다
      const result = await engine.compress(input.sessionId, input.compressedSummary);
      if (!result.ok) return formatError(result.error.message);
      rememberCompression(input.sessionId, result.value.summary, new ProjectMemoryStore(input.cwd));
      return compressedReply(input.sessionId, result.value.roundsCompressed);
    }

    default: {
      const _exhaustive: never = input.action;
      return formatError(`Unknown action: ${_exhaustive}`);
    }
  }
}

function formatScore(score: ResolutionScore) {
  return {
    overall: score.overall.toFixed(2),
    isReady: score.isReady,
    dimensions: score.dimensions.map((d) => ({
      name: d.name,
      clarity: d.clarity.toFixed(2),
      principle: d.gestaltPrinciple,
    })),
    contradictions: score.contradictions ?? [],
  };
}

function respondMessage(score: ResolutionScore, needsCompression: boolean): string {
  if (score.isReady) {
    return 'Resolution threshold met! You can now complete the interview and generate a spec.';
  }
  if (needsCompression) {
    return 'Earlier rounds are getting long. Call compress to summarize them, then keep answering.';
  }
  return `Resolution: ${(score.overall * 100).toFixed(0)}% — continue answering to increase resolution.`;
}
