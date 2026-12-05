import { randomUUID } from 'node:crypto';
import type { InterviewSession, Spec, InterviewRound } from '#core/core/types.js';
import { ResolutionThresholdError, SpecGenerationError } from '#core/core/errors.js';
import { RESOLUTION_THRESHOLD } from '#core/core/constants.js';
import { logger } from '#core/core/logger.js';
import { type Result, ok, err } from '#core/core/result.js';
import { specSchema } from './schema.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { resolveSessionOrigin } from '#core/utils/session-origin.js';
import { INTERVIEW_SYSTEM_PROMPT, buildSpecPrompt } from '#core/llm/prompts.js';
import type { AgentRegistry } from '../agent/registry.js';
import { mergeSystemPrompt, getActiveAgentNames } from '../agent/prompt-resolver.js';
import type { InterviewOptions } from '../interview/session.js';

export const TEXT_INPUT_SESSION_ID = 'text-input';

// ─── Types ──────────────────────────────────────────────────────

export interface SpecContext {
  systemPrompt: string;
  specPrompt: string;
  allRounds: { roundNumber: number; question: string; response: string; gestaltFocus: string }[];
  activeAgents?: string[];
}

export interface ExternalSpec {
  goal: string;
  constraints: string[];
  acceptanceCriteria: string[];
  ontologySchema: { entities: unknown[]; relations: unknown[] };
  gestaltAnalysis: unknown[];
}

// ─── Generator ──────────────────────────────────────────────────

export class PassthroughSpecGenerator {
  private agentRegistry?: AgentRegistry;
  private resolutionThreshold: number;

  constructor(
    private eventStore: EventStore,
    agentRegistry?: AgentRegistry,
    options: InterviewOptions = {},
  ) {
    this.agentRegistry = agentRegistry;
    this.resolutionThreshold = options.resolutionThreshold ?? RESOLUTION_THRESHOLD;
  }

  buildSpecContext(session: InterviewSession): SpecContext {
    const answeredRounds = session.rounds
      .filter((r): r is InterviewRound & { userResponse: string } => r.userResponse !== null)
      .map((r) => ({
        question: r.question,
        response: r.userResponse,
      }));

    const specPrompt = buildSpecPrompt(session.topic, answeredRounds, session.projectType);

    const systemPrompt = mergeSystemPrompt(INTERVIEW_SYSTEM_PROMPT, this.agentRegistry, 'spec');
    const activeAgents = getActiveAgentNames(this.agentRegistry, 'spec');

    return {
      systemPrompt,
      specPrompt,
      allRounds: session.rounds
        .filter((r) => r.userResponse !== null)
        .map((r) => ({
          roundNumber: r.roundNumber,
          question: r.question,
          response: r.userResponse!,
          gestaltFocus: r.gestaltFocus,
        })),
      ...(activeAgents.length > 0 && { activeAgents }),
    };
  }

  validateAndStore(
    session: InterviewSession,
    externalSpec: ExternalSpec,
    force = false,
    cwd?: string,
  ): Result<Spec, SpecGenerationError | ResolutionThresholdError> {
    // Validate resolution threshold
    const resolution = session.resolutionScore?.overall ?? 0.0;
    const thresholdExceeded = resolution < this.resolutionThreshold;

    if (!force && thresholdExceeded) {
      return err(new ResolutionThresholdError(resolution, this.resolutionThreshold));
    }

    if (session.status !== 'completed') {
      return err(
        new SpecGenerationError('Interview session must be completed before generating a spec'),
      );
    }

    try {
      const draft: Spec = {
        version: '1.0.0',
        goal: externalSpec.goal,
        constraints: externalSpec.constraints,
        acceptanceCriteria: externalSpec.acceptanceCriteria,
        ontologySchema: externalSpec.ontologySchema as Spec['ontologySchema'],
        gestaltAnalysis: externalSpec.gestaltAnalysis as Spec['gestaltAnalysis'],
        metadata: {
          specId: randomUUID(),
          interviewSessionId: session.sessionId,
          resolutionScore: resolution,
          generatedAt: new Date().toISOString(),
        },
      };

      // Validate against schema
      const validation = specSchema.safeParse(draft);
      if (!validation.success) {
        return err(new SpecGenerationError(`Spec validation failed: ${validation.error.message}`));
      }
      const spec: Spec = validation.data;

      // Record audit event if force override was used with subthreshold resolution
      if (force && thresholdExceeded) {
        this.eventStore.append('spec', spec.metadata.specId, EventType.SPEC_FORCE_OVERRIDE, {
          sessionId: session.sessionId,
          specId: spec.metadata.specId,
          resolutionScore: resolution,
          threshold: this.resolutionThreshold,
          timestamp: new Date().toISOString(),
        });
      }

      this.eventStore.append('spec', spec.metadata.specId, EventType.SPEC_GENERATED, {
        sessionId: session.sessionId,
        spec,
        goal: spec.goal,
        constraintCount: spec.constraints.length,
        criteriaCount: spec.acceptanceCriteria.length,
        source: 'passthrough',
        // 인터뷰가 남긴 자리를 이어받는다. 옛 인터뷰라 없으면 지금 자리를 남긴다
        ...(session.origin ?? resolveSessionOrigin(cwd)),
      });

      logger.info('spec.generated', {
        module: 'spec',
        sessionId: session.sessionId,
        specId: spec.metadata.specId,
      });

      return ok(spec);
    } catch (e) {
      return err(
        new SpecGenerationError(
          `Failed to validate spec: ${e instanceof Error ? e.message : String(e)}`,
        ),
      );
    }
  }

  validateAndStoreFromText(
    externalSpec: ExternalSpec,
    cwd?: string,
  ): Result<Spec, SpecGenerationError> {
    try {
      const draft: Spec = {
        version: '1.0.0',
        goal: externalSpec.goal,
        constraints: externalSpec.constraints,
        acceptanceCriteria: externalSpec.acceptanceCriteria,
        ontologySchema: externalSpec.ontologySchema as Spec['ontologySchema'],
        gestaltAnalysis: externalSpec.gestaltAnalysis as Spec['gestaltAnalysis'],
        metadata: {
          specId: randomUUID(),
          interviewSessionId: TEXT_INPUT_SESSION_ID,
          resolutionScore: null,
          generatedAt: new Date().toISOString(),
        },
      };

      const validation = specSchema.safeParse(draft);
      if (!validation.success) {
        return err(new SpecGenerationError(`Spec validation failed: ${validation.error.message}`));
      }
      const spec: Spec = validation.data;

      this.eventStore.append('spec', spec.metadata.specId, EventType.SPEC_GENERATED, {
        sessionId: TEXT_INPUT_SESSION_ID,
        spec,
        goal: spec.goal,
        constraintCount: spec.constraints.length,
        criteriaCount: spec.acceptanceCriteria.length,
        source: 'text',
        ...resolveSessionOrigin(cwd),
      });

      logger.info('spec.generated', {
        module: 'spec',
        sessionId: TEXT_INPUT_SESSION_ID,
        specId: spec.metadata.specId,
      });

      return ok(spec);
    } catch (e) {
      return err(
        new SpecGenerationError(
          `Failed to validate spec: ${e instanceof Error ? e.message : String(e)}`,
        ),
      );
    }
  }
}
