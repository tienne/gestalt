import type {
  AcceptanceCriterionInput,
  InterviewSession,
  GestaltAnalysis,
  OntologySchema,
} from '#core/core/types.js';
import { buildSpecPrompt, INTERVIEW_SYSTEM_PROMPT } from '#core/llm/prompts.js';
import { SpecGenerationError, errorMessage } from '#core/core/errors.js';
import type { LLMAdapter } from '#core/llm/types.js';
import { readLlmJson } from '../interview/llm-json.js';

export interface ExtractedData {
  goal: string;
  constraints: string[];
  acceptanceCriteria: AcceptanceCriterionInput[];
  ontologySchema: OntologySchema;
  gestaltAnalysis: GestaltAnalysis[];
}

export class SpecExtractor {
  constructor(private llm: LLMAdapter) {}

  async extract(session: InterviewSession): Promise<ExtractedData> {
    const completedRounds = session.rounds
      .filter((r) => r.userResponse)
      .map((r) => ({
        question: r.question,
        response: r.userResponse!,
      }));

    if (completedRounds.length === 0) {
      throw new SpecGenerationError('No completed interview rounds to extract from');
    }

    const prompt = buildSpecPrompt(session.topic, completedRounds, session.projectType);
    return this.extractFromPrompt(INTERVIEW_SYSTEM_PROMPT, prompt);
  }

  /** 이미 만든 프롬프트로 스펙을 뽑는다. 텍스트 기반 생성이 인터뷰 없이 이 자리로 들어온다 */
  async extractFromPrompt(systemPrompt: string, specPrompt: string): Promise<ExtractedData> {
    const response = await this.llm.chat({
      system: systemPrompt,
      messages: [{ role: 'user', content: specPrompt }],
      temperature: 0.3,
    });
    return parseSpecResponse(response.content);
  }
}

function parseSpecResponse(content: string): ExtractedData {
  const parsed = readLlmJson(content);
  if (parsed.kind === 'missing') {
    throw new SpecGenerationError('Failed to parse LLM response as JSON');
  }
  if (parsed.kind === 'invalid') {
    throw new SpecGenerationError(`Failed to parse spec data: ${errorMessage(parsed.error)}`);
  }

  try {
    const data = parsed.value;
    return {
      goal: asString(data['goal'], 'Undefined goal'),
      constraints: asStringArray(data['constraints']),
      acceptanceCriteria: parseAcceptanceCriteriaLenient(data['acceptanceCriteria']),
      ontologySchema: parseOntology(data['ontologySchema']),
      gestaltAnalysis: parseGestaltAnalysis(data['gestaltAnalysis']),
    };
  } catch (e) {
    throw new SpecGenerationError(`Failed to parse spec data: ${errorMessage(e)}`);
  }
}

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string');
}

/** 문자열과 criterion이 있는 객체를 둘 다 남긴다. 규칙 검사와 id 부여는 뒤의 specSchema가 한다 */
function parseAcceptanceCriteriaLenient(value: unknown): AcceptanceCriterionInput[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (v): v is AcceptanceCriterionInput =>
      typeof v === 'string' ||
      (typeof v === 'object' &&
        v !== null &&
        typeof (v as { criterion?: unknown }).criterion === 'string'),
  );
}

function parseOntology(value: unknown): OntologySchema {
  if (!value || typeof value !== 'object') {
    return { entities: [], relations: [] };
  }

  const obj = value as Record<string, unknown>;
  const entities = Array.isArray(obj['entities'])
    ? (obj['entities'] as Array<Record<string, unknown>>).map((e) => ({
        name: asString(e['name'], 'Unknown'),
        description: asString(e['description'], ''),
        attributes: asStringArray(e['attributes']),
      }))
    : [];

  const relations = Array.isArray(obj['relations'])
    ? (obj['relations'] as Array<Record<string, unknown>>).map((r) => ({
        from: asString(r['from'], ''),
        to: asString(r['to'], ''),
        type: asString(r['type'], ''),
      }))
    : [];

  return { entities, relations };
}

function parseGestaltAnalysis(value: unknown): GestaltAnalysis[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is Record<string, unknown> => typeof v === 'object' && v !== null)
    .map((v) => ({
      principle: asString(v['principle'], 'closure') as GestaltAnalysis['principle'],
      finding: asString(v['finding'], ''),
      ...(typeof v['confidence'] === 'number' && { confidence: v['confidence'] }),
    }));
}
