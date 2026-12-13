import type { InterviewSession, Spec } from '#core/core/types.js';
import { ResolutionThresholdError, SpecGenerationError } from '#core/core/errors.js';
import { RESOLUTION_THRESHOLD, MAX_SPEC_RETRIES } from '#core/core/constants.js';
import { type Result, err } from '#core/core/result.js';
import { SpecExtractor, type ExtractedData } from './extractor.js';
import type { LLMAdapter } from '#core/llm/types.js';
import { EventStore } from '#core/events/store.js';
import type { InterviewOptions } from '../interview/session.js';
import { checkSpecReadiness, storeSpec, type SpecOrigin } from './finalize.js';

export class SpecGenerator {
  private extractor: SpecExtractor;
  private resolutionThreshold: number;

  constructor(
    llm: LLMAdapter,
    private eventStore: EventStore,
    options: InterviewOptions = {},
  ) {
    this.extractor = new SpecExtractor(llm);
    this.resolutionThreshold = options.resolutionThreshold ?? RESOLUTION_THRESHOLD;
  }

  async generate(
    session: InterviewSession,
    force = false,
    cwd?: string,
  ): Promise<Result<Spec, SpecGenerationError | ResolutionThresholdError>> {
    const readiness = checkSpecReadiness(session, this.resolutionThreshold, force);
    if (!readiness.ok) return readiness;

    return this.extractAndStore(
      () => this.extractor.extract(session),
      {
        kind: 'interview',
        session,
        readiness: readiness.value,
        force,
        threshold: this.resolutionThreshold,
      },
      cwd,
    );
  }

  /** 모델 응답이 깨지거나 스키마에 안 맞으면 MAX_SPEC_RETRIES까지 다시 뽑는다 */
  private async extractAndStore(
    extract: () => Promise<ExtractedData>,
    origin: SpecOrigin,
    cwd?: string,
  ): Promise<Result<Spec, SpecGenerationError>> {
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < MAX_SPEC_RETRIES; attempt++) {
      try {
        const stored = storeSpec(this.eventStore, await extract(), origin, cwd);
        if (stored.ok) return stored;
        lastError = stored.error;
      } catch (e) {
        lastError = e instanceof Error ? e : new Error(String(e));
      }
    }

    return err(
      new SpecGenerationError(
        `Failed after ${MAX_SPEC_RETRIES} attempts: ${lastError?.message ?? 'unknown error'}`,
      ),
    );
  }
}
