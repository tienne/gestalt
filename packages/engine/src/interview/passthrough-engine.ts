import type {
  InterviewSession,
  InterviewRound,
  ResolutionScore,
  ProjectType,
  GestaltPrinciple,
  RescoreMode,
  RescoreResult,
} from '#core/core/types.js';
import { PRINCIPLE_QUESTION_STRATEGIES } from '#core/core/constants.js';
import { InterviewError, errorMessage } from '#core/core/errors.js';
import { type Result, ok, err } from '#core/core/result.js';
import { selectNextPrinciple, getPrinciplePhaseLabel } from '#core/gestalt/principles.js';
import { computeResolutionScore } from '#core/gestalt/analyzer.js';
import type { SessionManager, InterviewOptions } from './session.js';
import { INTERVIEW_AGGREGATE_TYPE } from './repository.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import {
  INTERVIEW_SYSTEM_PROMPT,
  buildQuestionPrompt,
  buildResolutionPrompt,
  buildRescorePrompt,
} from '#core/llm/prompts.js';
import type { AgentRegistry } from '../agent/registry.js';
import { mergeSystemPrompt, getActiveAgentNames } from '../agent/prompt-resolver.js';
import type { CompressionContext } from './context-compressor.js';
import { InterviewFlow } from './flow.js';

// ─── Types ──────────────────────────────────────────────────────

export interface GestaltContext {
  systemPrompt: string;
  currentPrinciple: GestaltPrinciple;
  principleStrategy: string;
  phase: string;
  questionPrompt: string;
  scoringPrompt?: string;
  roundNumber: number;
  activeAgents?: string[];
}

export interface PassthroughStartResult {
  session: InterviewSession;
  projectType: ProjectType;
  detectedFiles: string[];
  gestaltContext: GestaltContext;
}

export interface PassthroughRespondResult {
  session: InterviewSession;
  resolutionScore: ResolutionScore | null;
  gestaltContext: GestaltContext;
  compressionContext?: { systemPrompt: string; compressionPrompt: string };
  needsCompression?: boolean;
  /**
   * 다시 채점하기를 요청할 차례면 붙는 프롬프트. record는 처음 기준값을 넘을 때 한 번, gate는 다시 채점을
   * 받기 전까지 넘을 때마다 붙고 off면 안 붙는다. 이때 nextAction은 rescore다
   */
  rescorePrompt?: string;
  nextAction?: 'rescore';
}

export interface PassthroughScoreResult {
  resolutionScore: ResolutionScore | null;
  scoringPrompt?: string;
  rescorePrompt?: string;
  nextAction?: 'rescore';
  /** rescore: true로 받은 채점의 비교 결과 */
  rescore?: RescoreResult;
  /** gate가 판정을 미뤘을 때 다음 질문을 만들 컨텍스트 */
  gestaltContext?: GestaltContext;
}

export interface RescoreOptions {
  rescore?: boolean;
  rescoreMode?: RescoreMode;
}

// ─── External resolution score shape (from caller LLM) ───────────

export interface ExternalResolutionScore {
  goalClarity: number;
  constraintClarity: number;
  successCriteria: number;
  priorityClarity: number;
  contextClarity?: number;
  contradictions?: string[];
}

// ─── Engine ─────────────────────────────────────────────────────

export class PassthroughEngine {
  private flow: InterviewFlow;
  private agentRegistry?: AgentRegistry;

  constructor(
    private eventStore: EventStore,
    agentRegistry?: AgentRegistry,
    options: InterviewOptions = {},
  ) {
    this.flow = new InterviewFlow(eventStore, options);
    this.agentRegistry = agentRegistry;
  }

  start(
    topic: string,
    cwd?: string,
    memoryContextStr?: string,
  ): Result<PassthroughStartResult, InterviewError> {
    try {
      const { session, projectType, detectedFiles, principle } = this.flow.begin(topic, cwd);
      const gestaltContext = this.buildGestaltContext(topic, principle, 1, [], projectType);

      if (memoryContextStr) {
        gestaltContext.systemPrompt = `${gestaltContext.systemPrompt}\n\n${memoryContextStr}`;
      }

      return ok({
        session,
        projectType,
        detectedFiles,
        gestaltContext,
      });
    } catch (e) {
      return err(new InterviewError(`Failed to start interview: ${errorMessage(e)}`));
    }
  }

  respond(
    sessionId: string,
    response: string,
    generatedQuestion: string,
    externalScore?: ExternalResolutionScore,
  ): Result<PassthroughRespondResult, InterviewError> {
    try {
      const sessions = this.flow.sessions;
      const session = sessions.get(sessionId);

      // 호스트는 직전 응답의 gestaltContext.currentPrinciple로 질문을 만들었다.
      // 그 원칙을 라운드에 남겨야 어느 차원을 물었는지가 기록과 맞는다
      const principle =
        this.appliedPrinciple(sessionId, session.rounds.length + 1) ??
        (session.rounds.length > 0
          ? session.rounds[session.rounds.length - 1]!.gestaltFocus
          : selectNextPrinciple({ roundNumber: 1, dimensions: [], hasContradictions: false }));

      // If there's no pending round (no unanswered question), add one
      const lastRound = session.rounds[session.rounds.length - 1];
      if (!lastRound || lastRound.userResponse !== null) {
        sessions.addQuestion(sessionId, generatedQuestion, principle);
      } else {
        // Update the question text if the round exists but has no response yet
        lastRound.question = generatedQuestion;
      }

      sessions.recordResponse(sessionId, response);

      const limit = this.flow.roundLimitError(session);
      if (limit) return err(limit);

      // Compute resolution score if provided externally
      let resolutionScore: ResolutionScore | null = null;
      let rescorePrompt: string | undefined;
      if (externalScore) {
        resolutionScore = this.computeScore(session, externalScore);
        const rejected = rejectUnbackedReadyScore(session, resolutionScore);
        if (rejected) return err(rejected);
        // 같이 온 점수는 직전 respond의 scoringPrompt로 매긴 것이라 이번 답을 못 봤다.
        // 다시 채점도 그 범위로 물어야 흔들림에 새 답으로 늘어난 몫이 안 섞인다
        const scored = session.rounds.slice(0, -1);
        rescorePrompt = this.recordScore(
          sessionId,
          resolutionScore,
          scored.some((r) => r.userResponse) ? scored : session.rounds,
        );
      }

      const { principle: nextPrinciple } = this.flow.advancePrinciple(sessionId, resolutionScore);

      // Build context for next question generation (with scoring prompt for current round)
      const gestaltContext = this.buildGestaltContext(
        session.topic,
        nextPrinciple,
        session.rounds.length + 1,
        toPromptRounds(session.rounds),
        session.projectType,
        true, // include scoring prompt
      );

      const compressionContext = this.flow.pendingCompression(sessionId) ?? undefined;

      return ok({
        session: sessions.get(sessionId),
        resolutionScore,
        gestaltContext,
        ...(compressionContext ? { compressionContext, needsCompression: true } : {}),
        ...(rescorePrompt && { rescorePrompt, nextAction: 'rescore' as const }),
      });
    } catch (e) {
      return err(new InterviewError(`Failed to process response: ${errorMessage(e)}`));
    }
  }

  score(
    sessionId: string,
    externalScore?: ExternalResolutionScore,
    options: RescoreOptions = {},
  ): Result<PassthroughScoreResult, InterviewError> {
    try {
      const session = this.flow.sessions.get(sessionId);

      if (options.rescore) {
        if (!externalScore) {
          return err(new InterviewError('rescore: true에는 resolutionScore가 필요합니다.'));
        }
        return this.rescore(sessionId, externalScore, options.rescoreMode ?? 'same-context');
      }

      if (externalScore) {
        const resolutionScore = this.computeScore(session, externalScore);
        const rejected = rejectUnbackedReadyScore(session, resolutionScore);
        if (rejected) return err(rejected);
        const rescorePrompt = this.recordScore(sessionId, resolutionScore, session.rounds);
        return ok({
          resolutionScore,
          ...(rescorePrompt && { rescorePrompt, nextAction: 'rescore' as const }),
        });
      }

      // No external score — return scoring prompt for the caller
      const scoringPrompt = buildResolutionPrompt(
        session.topic,
        answeredPromptRounds(toPromptRounds(session.rounds)),
        session.projectType,
      );
      return ok({ resolutionScore: session.resolutionScore, scoringPrompt });
    } catch (e) {
      return err(new InterviewError(`Failed to score: ${errorMessage(e)}`));
    }
  }

  /**
   * 호출한 쪽이 만든 요약을 세션에 남긴다. 요약을 만들 프롬프트는 compressionContext()로 받는다.
   */
  compress(
    sessionId: string,
    summary: string,
  ): Result<{ session: InterviewSession; roundsCompressed: number }, InterviewError> {
    try {
      const roundsCompressed = this.flow.storeCompression(sessionId, summary);
      return ok({ session: this.flow.sessions.get(sessionId), roundsCompressed });
    } catch (e) {
      return err(new InterviewError(`Failed to compress: ${errorMessage(e)}`));
    }
  }

  compressionContext(sessionId: string): CompressionContext {
    return this.flow.compressionContext(sessionId);
  }

  complete(sessionId: string, force = false): Result<InterviewSession, InterviewError> {
    return this.flow.complete(sessionId, force);
  }

  getSession(sessionId: string): InterviewSession {
    return this.flow.sessions.get(sessionId);
  }

  getSessionManager(): SessionManager {
    return this.flow.sessions;
  }

  getLatestSession(): InterviewSession | null {
    return this.flow.sessions.getLatest();
  }

  listSessions(): InterviewSession[] {
    return this.flow.sessions.list();
  }

  // ─── Private helpers ────────────────────────────────────────────

  /** 호출한 쪽이 넘긴 점수를 세션 기준값으로 다시 계산한다 */
  private computeScore(
    session: InterviewSession,
    external: ExternalResolutionScore,
  ): ResolutionScore {
    return computeResolutionScore(rawScore(external), session.projectType, this.flow.threshold);
  }

  /** 채점을 세션에 넣는다. 다시 채점하기를 요청할 차례면 rounds로 만든 프롬프트를 돌려준다 */
  private recordScore(
    sessionId: string,
    score: ResolutionScore,
    rounds: InterviewRound[],
  ): string | undefined {
    if (!this.flow.recordScore(sessionId, score)) return undefined;

    const session = this.flow.sessions.get(sessionId);
    return buildRescorePrompt(session.topic, toPromptRounds(rounds), session.projectType);
  }

  private rescore(
    sessionId: string,
    externalScore: ExternalResolutionScore,
    mode: RescoreMode,
  ): Result<PassthroughScoreResult, InterviewError> {
    if (this.flow.rescoreSetting === 'off') {
      return err(new InterviewError('interview.rescore가 off라 다시 채점을 받지 않습니다.'));
    }
    const state = this.flow.sessions.rescoreState(sessionId);
    if (state === 'done') {
      return err(
        new InterviewError(
          '이미 다시 채점한 인터뷰입니다. 다시 채점하기는 인터뷰마다 한 번만 받습니다.',
        ),
      );
    }
    const session = this.flow.sessions.get(sessionId);
    const first = session.resolutionScore;
    if (state === 'none' || !first) {
      return err(
        new InterviewError(
          `아직 기준값(${this.flow.threshold})을 넘은 채점이 없습니다. 다시 채점하기는 처음 넘은 채점 뒤에 받습니다.`,
        ),
      );
    }

    const second = this.computeScore(session, externalScore);
    const { resolutionScore, rescore, principle } = this.flow.applyRescore(
      sessionId,
      first,
      second,
      mode,
    );
    if (!principle) return ok({ resolutionScore, rescore });

    // gate가 판정을 미뤘으면 다음 질문은 흔들린 차원부터 묻는다
    const { roundNumber } = this.flow.advancePrinciple(sessionId, null, principle);
    const gestaltContext = this.buildGestaltContext(
      session.topic,
      principle,
      roundNumber,
      toPromptRounds(session.rounds),
      session.projectType,
    );
    return ok({ resolutionScore, rescore, gestaltContext });
  }

  /** 직전 respond가 이 라운드용으로 고른 원칙. 첫 라운드나 기록이 없으면 null */
  private appliedPrinciple(sessionId: string, roundNumber: number): GestaltPrinciple | null {
    const applied = this.eventStore
      .replay(INTERVIEW_AGGREGATE_TYPE, sessionId)
      .filter(
        (e) =>
          e.eventType === EventType.GESTALT_PRINCIPLE_APPLIED &&
          (e.payload as { roundNumber?: unknown }).roundNumber === roundNumber,
      );
    const last = applied[applied.length - 1];
    return last ? (last.payload as { principle: GestaltPrinciple }).principle : null;
  }

  private buildGestaltContext(
    topic: string,
    principle: GestaltPrinciple,
    roundNumber: number,
    previousRounds: { question: string; response: string | null }[],
    projectType: ProjectType,
    includeScoringPrompt = false,
  ): GestaltContext {
    const questionPrompt = buildQuestionPrompt(topic, principle, previousRounds, projectType);
    const phase = getPrinciplePhaseLabel(roundNumber);

    const systemPrompt = mergeSystemPrompt(
      INTERVIEW_SYSTEM_PROMPT,
      this.agentRegistry,
      'interview',
    );
    const activeAgents = getActiveAgentNames(this.agentRegistry, 'interview');

    const context: GestaltContext = {
      systemPrompt,
      currentPrinciple: principle,
      principleStrategy: PRINCIPLE_QUESTION_STRATEGIES[principle],
      phase,
      questionPrompt,
      roundNumber,
      ...(activeAgents.length > 0 && { activeAgents }),
    };

    if (includeScoringPrompt) {
      context.scoringPrompt = buildResolutionPrompt(
        topic,
        answeredPromptRounds(previousRounds),
        projectType,
      );
    }

    return context;
  }
}

type PromptRound = { question: string; response: string | null };

function toPromptRounds(rounds: InterviewRound[]): PromptRound[] {
  return rounds.map((r) => ({ question: r.question, response: r.userResponse }));
}

function answeredPromptRounds(rounds: PromptRound[]): PromptRound[] {
  return rounds.filter((r) => r.response);
}

function rawScore(external: ExternalResolutionScore) {
  return {
    goalClarity: external.goalClarity,
    constraintClarity: external.constraintClarity,
    successCriteria: external.successCriteria,
    priorityClarity: external.priorityClarity,
    contextClarity: external.contextClarity,
    contradictions: external.contradictions ?? [],
  };
}

// 답을 하나도 안 받은 세션은 근거가 없으니 임계값 이상 점수를 받지 않는다.
// 공백만 보낸 답은 답으로 치지 않는다.
// 임계값 미만은 막지 않는다 — 시작 직전 상태를 낮게 기록하는 건 정상 흐름이다.
function rejectUnbackedReadyScore(
  session: InterviewSession,
  resolutionScore: ResolutionScore,
): InterviewError | null {
  if (!resolutionScore.isReady) return null;
  const answered = session.rounds.some((r) => (r.userResponse ?? '').trim() !== '');
  if (answered) return null;
  return new InterviewError(
    `답변한 라운드가 없는 세션에 임계값 이상 해상도(${resolutionScore.overall.toFixed(2)})를 기록할 수 없습니다. 먼저 respond로 사용자 답변을 받으세요.`,
  );
}
