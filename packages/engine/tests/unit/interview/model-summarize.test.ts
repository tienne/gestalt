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

  it('summary 키가 없는 산문 응답은 본문을 요약으로 쓴다', async () => {
    expect(await summarize('  카드 결제만 지원하고 환불은 범위 밖이다\n')).toBe(
      '카드 결제만 지원하고 환불은 범위 밖이다',
    );
  });

  it('빈 응답은 null이다', async () => {
    expect(await summarize('   ')).toBeNull();
  });
});
