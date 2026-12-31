import type { InterviewSession } from '#core/core/types.js';
import { ResolutionThresholdError, SpecGenerationError } from '#core/core/errors.js';
import { RESOLUTION_THRESHOLD, MAX_SPEC_RETRIES } from '#core/core/constants.js';
import { type Result, err } from '#core/core/result.js';
import { SpecExtractor, type ExtractedData } from './extractor.js';
import type { LLMAdapter } from '#core/llm/types.js';
import { EventStore } from '#core/events/store.js';
import type { InterviewOptions } from '../interview/session.js';
import {
  checkSpecReadiness,
  storeSpec,
  type SpecOrigin,
  type StoredSpec,
  type StoreSpecOptions,
} from './finalize.js';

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
    options: StoreSpecOptions = {},
  ): Promise<Result<StoredSpec, SpecGenerationError | ResolutionThresholdError>> {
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
      options,
    );
  }

  /**
   * 인터뷰 없이 설명 텍스트로 스펙을 만든다. 프롬프트는 passthrough의 텍스트 경로와 같은 것을 쓴다.
   * `specPrompt`와 `systemPrompt`는 TextBasedSpecGenerator.buildSpecContext로 만든다.
   */
  async generateFromText(
    context: { systemPrompt: string; specPrompt: string },
    options: StoreSpecOptions = {},
  ): Promise<Result<StoredSpec, SpecGenerationError>> {
    return this.extractAndStore(
      () => this.extractor.extractFromPrompt(context.systemPrompt, context.specPrompt),
      { kind: 'text' },
      options,
    );
  }

  /** 모델 응답이 깨지거나 스키마에 안 맞으면 MAX_SPEC_RETRIES까지 다시 뽑는다 */
  private async extractAndStore(
    extract: () => Promise<ExtractedData>,
    origin: SpecOrigin,
    options: StoreSpecOptions = {},
  ): Promise<Result<StoredSpec, SpecGenerationError>> {
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < MAX_SPEC_RETRIES; attempt++) {
      try {
        const stored = storeSpec(this.eventStore, await extract(), origin, options);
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
