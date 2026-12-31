import type { InterviewSession, InterviewRound } from '#core/core/types.js';
import { ResolutionThresholdError, SpecGenerationError, errorMessage } from '#core/core/errors.js';
import { RESOLUTION_THRESHOLD } from '#core/core/constants.js';
import { type Result, err } from '#core/core/result.js';
import { EventStore } from '#core/events/store.js';
import { INTERVIEW_SYSTEM_PROMPT, buildSpecPrompt } from '#core/llm/prompts.js';
import type { AgentRegistry } from '../agent/registry.js';
import { mergeSystemPrompt, getActiveAgentNames } from '../agent/prompt-resolver.js';
import type { InterviewOptions } from '../interview/session.js';
import {
  checkSpecReadiness,
  storeSpec,
  type SpecBody,
  type SpecOrigin,
  type StoredSpec,
  type StoreSpecOptions,
} from './finalize.js';

export { TEXT_INPUT_SESSION_ID } from './finalize.js';

// ─── Types ──────────────────────────────────────────────────────

export interface SpecContext {
  systemPrompt: string;
  specPrompt: string;
  allRounds: { roundNumber: number; question: string; response: string; gestaltFocus: string }[];
  activeAgents?: string[];
}

export type ExternalSpec = SpecBody;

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
    options: StoreSpecOptions = {},
  ): Result<StoredSpec, SpecGenerationError | ResolutionThresholdError> {
    const readiness = checkSpecReadiness(session, this.resolutionThreshold, force);
    if (!readiness.ok) return readiness;

    return this.store(externalSpec, options, {
      kind: 'interview',
      session,
      readiness: readiness.value,
      force,
      threshold: this.resolutionThreshold,
      source: 'passthrough',
    });
  }

  validateAndStoreFromText(
    externalSpec: ExternalSpec,
    options: StoreSpecOptions = {},
  ): Result<StoredSpec, SpecGenerationError> {
    return this.store(externalSpec, options, { kind: 'text' });
  }

  private store(
    externalSpec: ExternalSpec,
    options: StoreSpecOptions,
    origin: SpecOrigin,
  ): Result<StoredSpec, SpecGenerationError> {
    try {
      return storeSpec(this.eventStore, externalSpec, origin, options);
    } catch (e) {
      return err(new SpecGenerationError(`Failed to validate spec: ${errorMessage(e)}`));
    }
  }
}
