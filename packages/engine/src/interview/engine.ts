import type {
  InterviewSession,
  ResolutionScore,
  ProjectType,
  GestaltPrinciple,
} from '#core/core/types.js';
import { logger } from '#core/core/logger.js';
import { InterviewError, errorMessage } from '#core/core/errors.js';
import { type Result, ok, err } from '#core/core/result.js';
import { INTERVIEW_SYSTEM_PROMPT } from '#core/llm/prompts.js';
import type { InterviewOptions } from './session.js';
import type { LLMAdapter } from '#core/llm/types.js';
import { EventStore } from '#core/events/store.js';
import { InterviewFlow } from './flow.js';
import { LlmInterviewModel, type InterviewModel } from './model.js';

export interface StartResult {
  session: InterviewSession;
  firstQuestion: string;
  projectType: ProjectType;
  detectedFiles: string[];
}

export interface RespondResult {
  session: InterviewSession;
  nextQuestion: string;
  resolutionScore: ResolutionScore;
  /** 앞 라운드를 압축할 차례면 true. compress()를 부르면 LLM이 요약해 세션에 남긴다 */
  needsCompression?: boolean;
}

export interface CompressResult {
  session: InterviewSession;
  roundsCompressed: number;
  summary: string;
}

export class InterviewEngine {
  private flow: InterviewFlow;
  private model: InterviewModel;

  /**
   * @param llm 질문 생성에 쓰는 기본 어댑터
   * @param frugalLlm 해상도 점수 산정용 저비용 어댑터. 없으면 `llm`을 그대로 쓴다.
   *   점수 산정은 정해진 기준에 점수를 매기는 작업이라 질문 생성만큼의 모델이 필요 없다.
   */
  constructor(
    llm: LLMAdapter,
    eventStore: EventStore,
    frugalLlm?: LLMAdapter,
    options: InterviewOptions = {},
  ) {
    this.flow = new InterviewFlow(eventStore, options);
    this.model = new LlmInterviewModel(llm, frugalLlm ?? llm, this.flow.threshold);
  }

  /**
   * @param memoryContext 프로젝트 메모리에서 뽑은 과거 맥락. 있으면 첫 질문의 시스템 프롬프트에 붙인다
   */
  async start(
    topic: string,
    cwd?: string,
    memoryContext?: string,
  ): Promise<Result<StartResult, InterviewError>> {
    try {
      const { session, projectType, detectedFiles, principle } = this.flow.begin(topic, cwd);

      const firstQuestion = await this.model.question({
        topic,
        principle,
        rounds: [],
        projectType,
        ...(memoryContext && { systemPrompt: `${INTERVIEW_SYSTEM_PROMPT}\n\n${memoryContext}` }),
      });
      this.flow.sessions.addQuestion(session.sessionId, firstQuestion, principle);

      return ok({ session, firstQuestion, projectType, detectedFiles });
    } catch (e) {
      return err(new InterviewError(`Failed to start interview: ${errorMessage(e)}`));
    }
  }

  async respond(
    sessionId: string,
    response: string,
  ): Promise<Result<RespondResult, InterviewError>> {
    try {
      this.flow.sessions.recordResponse(sessionId, response);

      const session = this.flow.sessions.get(sessionId);
      const limit = this.flow.roundLimitError(session);
      if (limit) return err(limit);

      const resolutionScore = await this.model.score(
        session.topic,
        session.rounds,
        session.projectType,
      );
      const afterRescore = await this.recordScore(sessionId, resolutionScore);

      const { principle } = this.flow.advancePrinciple(sessionId, resolutionScore, afterRescore);
      const nextQuestion = await this.model.question({
        topic: session.topic,
        principle,
        rounds: session.rounds,
        projectType: session.projectType,
      });
      this.flow.sessions.addQuestion(sessionId, nextQuestion, principle);

      return ok({
        session: this.flow.sessions.get(sessionId),
        nextQuestion,
        resolutionScore,
        ...(this.flow.pendingCompression(sessionId) && { needsCompression: true }),
      });
    } catch (e) {
      return err(new InterviewError(`Failed to process response: ${errorMessage(e)}`));
    }
  }

  async score(sessionId: string): Promise<Result<ResolutionScore, InterviewError>> {
    try {
      const session = this.flow.sessions.get(sessionId);
      const resolutionScore = await this.model.score(
        session.topic,
        session.rounds,
        session.projectType,
      );
      await this.recordScore(sessionId, resolutionScore);
      return ok(resolutionScore);
    } catch (e) {
      return err(new InterviewError(`Failed to score: ${errorMessage(e)}`));
    }
  }

  /**
   * 앞 라운드를 요약해 세션에 남긴다. summary가 비어 있지 않으면 그대로 쓰고 비었으면 LLM이 요약한다.
   */
  async compress(
    sessionId: string,
    summary?: string,
  ): Promise<Result<CompressResult, InterviewError>> {
    try {
      const coverage = this.flow.compressibleRounds(sessionId);
      const given = summary?.trim();
      const text = given
        ? given
        : (await this.model.summarize(this.flow.compressionContext(sessionId)))?.trim();
      if (!text) return err(new InterviewError('Failed to compress: empty summary'));
      const roundsCompressed = this.flow.storeCompression(sessionId, text, coverage);
      return ok({ session: this.flow.sessions.get(sessionId), roundsCompressed, summary: text });
    } catch (e) {
      return err(new InterviewError(`Failed to compress: ${errorMessage(e)}`));
    }
  }

  /**
   * 채점을 기록하고 다시 채점할 차례면 같은 모델로 한 번 더 부른다.
   * gate가 판정을 미뤘으면 다음 질문에 쓸 원칙을 돌려준다.
   */
  private async recordScore(
    sessionId: string,
    score: ResolutionScore,
  ): Promise<GestaltPrinciple | null> {
    if (!this.flow.recordScore(sessionId, score)) return null;

    const session = this.flow.sessions.get(sessionId);
    let second: ResolutionScore;
    try {
      second = await this.model.rescore(session.topic, session.rounds, session.projectType);
    } catch (e) {
      // 다시 채점이 실패해도 인터뷰는 이어간다. gate면 다음에 넘을 때 다시 부른다
      const error = errorMessage(e);
      logger.warn('interview.rescore.failed', { sessionId, error });
      this.flow.sessions.recordRescoreFailure(sessionId, error);
      return null;
    }
    return this.flow.applyRescore(sessionId, score, second, 'isolated').principle;
  }

  complete(sessionId: string, force = false): Result<InterviewSession, InterviewError> {
    return this.flow.complete(sessionId, force);
  }

  getSession(sessionId: string): InterviewSession {
    return this.flow.sessions.get(sessionId);
  }

  getLatestSession(): InterviewSession | null {
    return this.flow.sessions.getLatest();
  }

  listSessions(): InterviewSession[] {
    return this.flow.sessions.list();
  }
}
