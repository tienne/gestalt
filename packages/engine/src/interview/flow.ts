import type {
  InterviewSession,
  ResolutionScore,
  ProjectType,
  GestaltPrinciple,
  RescoreMode,
} from '#core/core/types.js';
import { MAX_INTERVIEW_ROUNDS, RESOLUTION_THRESHOLD } from '#core/core/constants.js';
import { InterviewError, errorMessage } from '#core/core/errors.js';
import { type Result, ok, err } from '#core/core/result.js';
import { selectNextPrinciple } from '#core/gestalt/principles.js';
import type { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { resolveSessionOrigin } from '#core/utils/session-origin.js';
import { SessionManager, type InterviewOptions } from './session.js';
import { INTERVIEW_AGGREGATE_TYPE } from './repository.js';
import { detectProjectType } from './brownfield.js';
import { type RescoreSetting, recordScoreWithRescore, applyRescore } from './rescore.js';
import {
  ContextCompressor,
  UNCOMPRESSED_RECENT_ROUNDS,
  type CompressionContext,
} from './context-compressor.js';

export interface FlowStart {
  session: InterviewSession;
  projectType: ProjectType;
  detectedFiles: string[];
  /** 첫 질문에 쓸 원칙 */
  principle: GestaltPrinciple;
}

/**
 * 인터뷰에서 모델 호출을 뺀 나머지 흐름이다.
 *
 * normal 엔진은 질문과 채점을 LLM API로 받고 passthrough 엔진은 호출한 쪽이 넘긴 값으로 받는다.
 * 그 둘만 다르고 세션 시작, 원칙 선택, 라운드와 이벤트 기록, 압축, 완료는 여기 한 벌을 같이 쓴다.
 * 한쪽 엔진에만 고치면 다른 모드에서 같은 세션이 다르게 기록된다.
 */
export class InterviewFlow {
  readonly sessions: SessionManager;
  readonly threshold: number;
  readonly rescoreSetting: RescoreSetting;
  private compressor = new ContextCompressor();

  constructor(
    private eventStore: EventStore,
    options: InterviewOptions = {},
  ) {
    this.threshold = options.resolutionThreshold ?? RESOLUTION_THRESHOLD;
    this.rescoreSetting = options.rescore ?? 'record';
    this.sessions = new SessionManager(eventStore, options);
    this.sessions.loadFromStore();
  }

  begin(topic: string, cwd?: string): FlowStart {
    const { projectType, detectedFiles } = detectProjectType(cwd);
    if (detectedFiles.length > 0) {
      this.eventStore.append(INTERVIEW_AGGREGATE_TYPE, 'system', EventType.BROWNFIELD_DETECTED, {
        detectedFiles,
        projectType,
      });
    }

    const session = this.sessions.create(topic, projectType, resolveSessionOrigin(cwd));
    const principle = selectNextPrinciple({
      roundNumber: 1,
      dimensions: [],
      hasContradictions: false,
    });
    return { session, projectType, detectedFiles, principle };
  }

  /** 라운드 상한에 닿았으면 돌려줄 에러. 답은 이미 기록한 뒤에 본다 */
  roundLimitError(session: InterviewSession): InterviewError | null {
    if (session.rounds.length < MAX_INTERVIEW_ROUNDS) return null;
    return new InterviewError(
      `Maximum interview rounds (${MAX_INTERVIEW_ROUNDS}) reached. Complete the session (pass force=true if resolution is still below the threshold).`,
    );
  }

  /**
   * 다음 질문에 쓸 원칙을 고르고 기록한다.
   * override는 gate가 판정을 미뤄 다시 채점이 고른 원칙이다. 있으면 그걸 쓴다.
   */
  advancePrinciple(
    sessionId: string,
    score: ResolutionScore | null,
    override: GestaltPrinciple | null = null,
  ): { principle: GestaltPrinciple; roundNumber: number } {
    const roundNumber = this.sessions.get(sessionId).rounds.length + 1;
    const principle =
      override ??
      selectNextPrinciple({
        roundNumber,
        dimensions: score?.dimensions ?? [],
        hasContradictions: (score?.contradictions?.length ?? 0) > 0,
      });
    this.eventStore.append(
      INTERVIEW_AGGREGATE_TYPE,
      sessionId,
      EventType.GESTALT_PRINCIPLE_APPLIED,
      {
        principle,
        roundNumber,
      },
    );
    return { principle, roundNumber };
  }

  /** 채점을 세션에 넣고 다시 채점하기를 요청할 차례인지 돌려준다 */
  recordScore(sessionId: string, score: ResolutionScore): boolean {
    return recordScoreWithRescore(
      this.sessions,
      sessionId,
      score,
      this.rescoreSetting,
      this.threshold,
    );
  }

  applyRescore(
    sessionId: string,
    first: ResolutionScore,
    second: ResolutionScore,
    mode: RescoreMode,
  ): ReturnType<typeof applyRescore> {
    return applyRescore(
      this.sessions,
      sessionId,
      first,
      second,
      mode,
      this.rescoreSetting,
      this.threshold,
    );
  }

  /** 앞 라운드를 압축할 차례면 압축 프롬프트를 돌려준다 */
  pendingCompression(sessionId: string): CompressionContext | null {
    const session = this.sessions.get(sessionId);
    if (!this.compressor.needsCompression(session.rounds)) return null;
    return this.compressionContext(sessionId);
  }

  compressionContext(sessionId: string): CompressionContext {
    const session = this.sessions.get(sessionId);
    return this.compressor.buildCompressionContext(
      session.topic,
      session.rounds,
      session.compressedContext?.summary,
    );
  }

  /** 지금 요약을 만들 때 들어갈 라운드 수 */
  compressibleRounds(sessionId: string): number {
    const answered = this.sessions.get(sessionId).rounds.filter((r) => r.userResponse !== null);
    return Math.max(0, answered.length - UNCOMPRESSED_RECENT_ROUNDS);
  }

  /**
   * 요약을 세션에 남기고 요약에 들어간 라운드 수를 돌려준다.
   * 요약을 기다리는 사이 응답이 더 들어올 수 있으므로 요약 프롬프트를 만든 시점에 센 값을 넘겨받는다
   */
  storeCompression(
    sessionId: string,
    summary: string,
    roundsCompressed = this.compressibleRounds(sessionId),
  ): number {
    this.sessions.setCompressedContext(
      sessionId,
      this.compressor.buildCompressedContext(summary, roundsCompressed),
    );
    return roundsCompressed;
  }

  complete(sessionId: string, force = false): Result<InterviewSession, InterviewError> {
    try {
      return ok(this.sessions.complete(sessionId, { force }));
    } catch (e) {
      return err(new InterviewError(`Failed to complete: ${errorMessage(e)}`));
    }
  }
}
