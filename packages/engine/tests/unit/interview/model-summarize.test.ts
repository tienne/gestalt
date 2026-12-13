import { describe, it, expect } from 'vitest';
import { LlmInterviewModel } from '#engine/interview/model.js';
import type { LLMAdapter, LLMRequest, LLMResponse } from '#core/llm/types.js';

class FixedLLM implements LLMAdapter {
  constructor(private readonly content: string) {}

  async chat(_request: LLMRequest): Promise<LLMResponse> {
    return { content: this.content, usage: { inputTokens: 1, outputTokens: 1 } };
  }
}

function summarize(content: string) {
  const llm = new FixedLLM(content);
  return new LlmInterviewModel(llm, llm, 0.8).summarize({
    systemPrompt: 'system',
    compressionPrompt: 'compress',
  });
}

describe('LlmInterviewModel.summarize', () => {
  it('summary 문자열이 있으면 앞뒤 공백을 걷어 쓴다', async () => {
    expect(await summarize('{"summary": "  카드 결제만 지원  "}')).toBe('카드 결제만 지원');
  });

  it('summary 키가 있는데 값이 비었거나 문자열이 아니면 null이다', async () => {
    expect(await summarize('{"summary": ""}')).toBeNull();
    expect(await summarize('{"summary": "   "}')).toBeNull();
    expect(await summarize('{"summary": 3}')).toBeNull();
    expect(await summarize('{"summary": null}')).toBeNull();
  });

  it('JSON 객체를 읽었는데 summary 키가 없으면 원문을 요약으로 쓰지 않는다', async () => {
    expect(await summarize('{"Summary": "x"}')).toBeNull();
    expect(await summarize('{"요약": "x"}')).toBeNull();
    expect(await summarize('{"text": "x"}')).toBeNull();
    expect(await summarize('{}')).toBeNull();
    expect(await summarize('```json\n{"Summary": "x"}\n```')).toBeNull();
  });

  it('닫는 괄호가 잘린 JSON에 summary 키가 보이면 null이다', async () => {
    expect(await summarize('{"summary": "카드 결제만')).toBeNull();
  });

  it('닫는 괄호가 잘린 JSON은 키 이름이 달라도 null이다', async () => {
    expect(await summarize('{"Summary":"card payments only"')).toBeNull();
    expect(await summarize('{"요약": "카드 결제만')).toBeNull();
    expect(await summarize('```json\n{"text": "카드 결제만')).toBeNull();
    expect(await summarize('요약은 이렇습니다 "SUMMARY": "카드 결제만')).toBeNull();
  });

  it('summary 키가 없는 산문 응답은 본문을 요약으로 쓴다', async () => {
    expect(await summarize('  카드 결제만 지원하고 환불은 범위 밖이다\n')).toBe(
      '카드 결제만 지원하고 환불은 범위 밖이다',
    );
  });

  it('빈 응답은 null이다', async () => {
    expect(await summarize('   ')).toBeNull();
  });
});
