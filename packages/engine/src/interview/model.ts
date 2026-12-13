import type {
  GestaltPrinciple,
  InterviewRound,
  ProjectType,
  ResolutionScore,
} from '#core/core/types.js';
import type { LLMAdapter } from '#core/llm/types.js';
import { QuestionGenerator } from './questions.js';
import { ResolutionScorer } from './resolution.js';
import type { CompressionContext } from './context-compressor.js';
import { readLlmJsonObject } from './llm-json.js';

export interface QuestionRequest {
  topic: string;
  principle: GestaltPrinciple;
  rounds: InterviewRound[];
  projectType: ProjectType;
  /** 기본 인터뷰 시스템 프롬프트 대신 쓸 값. 첫 질문에 프로젝트 메모리를 실을 때 넘긴다 */
  systemPrompt?: string;
}

/**
 * 인터뷰에서 모델이 생각해야 하는 자리다. 나머지 흐름은 InterviewFlow가 맡는다.
 *
 * normal 모드는 이 인터페이스를 LLM API로 채운다(LlmInterviewModel).
 * passthrough 모드에는 구현이 없다. 서버가 프롬프트를 내주면 호출한 쪽 모델이 답을 만들어 값으로 넘긴다.
 * PassthroughEngine은 그 값을 InterviewFlow에 그대로 넣는다.
 */
export interface InterviewModel {
  question(request: QuestionRequest): Promise<string>;
  score(
    topic: string,
    rounds: InterviewRound[],
    projectType: ProjectType,
  ): Promise<ResolutionScore>;
  /** 새 호출로 한 번 더 채점한다. 앞 채점을 못 본 상태여야 점수가 흔들리는지 알 수 있다 */
  rescore(
    topic: string,
    rounds: InterviewRound[],
    projectType: ProjectType,
  ): Promise<ResolutionScore>;
  /** 앞 라운드 요약. 요약을 못 받았으면 null */
  summarize(context: CompressionContext): Promise<string | null>;
}

const SUMMARY_KEY = /"summary"\s*:/i;
/** 코드펜스나 중괄호로 시작하면 산문이 아니라 구조화 응답을 보내려던 것이다 */
const STRUCTURED_START = /^\s*(```|\{)/;

export class LlmInterviewModel implements InterviewModel {
  private questions: QuestionGenerator;
  private scorer: ResolutionScorer;

  /**
   * @param frugalLlm 채점용 저비용 어댑터. 채점은 정해진 기준에 점수를 매기는 일이라
   *   질문 생성만큼의 모델이 필요 없다.
   */
  constructor(
    private llm: LLMAdapter,
    frugalLlm: LLMAdapter,
    threshold: number,
  ) {
    this.questions = new QuestionGenerator(llm);
    this.scorer = new ResolutionScorer(frugalLlm, threshold);
  }

  async question(request: QuestionRequest): Promise<string> {
    const { question } = await this.questions.generate(
      request.topic,
      request.principle,
      request.rounds,
      request.projectType,
      request.systemPrompt,
    );
    return question;
  }

  score(topic: string, rounds: InterviewRound[], projectType: ProjectType) {
    return this.scorer.score(topic, rounds, projectType);
  }

  rescore(topic: string, rounds: InterviewRound[], projectType: ProjectType) {
    return this.scorer.rescore(topic, rounds, projectType);
  }

  async summarize(context: CompressionContext): Promise<string | null> {
    const response = await this.llm.chat({
      system: context.systemPrompt,
      messages: [{ role: 'user', content: context.compressionPrompt }],
      temperature: 0.3,
    });
    const parsed = readLlmJsonObject(response.content);
    const summary = parsed?.['summary'];
    if (typeof summary === 'string' && summary.trim() !== '') return summary.trim();
    // JSON 객체를 읽었는데 summary가 없거나 비었으면 원문을 요약으로 남기지 않는다. 키 이름이 다른 응답도 여기서 걸린다
    if (parsed) return null;
    // 닫는 괄호가 잘린 JSON은 객체로 안 읽힌다. 구조화 응답으로 시작했거나 키가 보이면 같은 이유로 버린다
    if (STRUCTURED_START.test(response.content) || SUMMARY_KEY.test(response.content)) return null;
    // 키가 없으면 산문 응답으로 보고 본문을 요약으로 쓴다
    const raw = response.content.trim();
    return raw === '' ? null : raw;
  }
}
