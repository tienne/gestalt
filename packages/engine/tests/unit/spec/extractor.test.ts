import { describe, it, expect } from 'vitest';
import { SpecExtractor } from '#engine/spec/extractor.js';
import type { InterviewSession } from '#core/core/types.js';
import { GestaltPrinciple } from '#core/core/types.js';
import type { LLMAdapter, LLMRequest, LLMResponse } from '#core/llm/types.js';

class MockLLM implements LLMAdapter {
  response = '';
  async chat(_req: LLMRequest): Promise<LLMResponse> {
    return { content: this.response, usage: { inputTokens: 0, outputTokens: 0 } };
  }
}

function makeSession(overrides: Partial<InterviewSession> = {}): InterviewSession {
  return {
    sessionId: 'test-session',
    topic: 'Test Feature',
    status: 'completed',
    projectType: 'greenfield',
    rounds: [
      {
        roundNumber: 1,
        question: 'What is the goal?',
        userResponse: 'Build a dashboard',
        gestaltFocus: GestaltPrinciple.CLOSURE,
        timestamp: new Date().toISOString(),
      },
    ],
    resolutionScore: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('SpecExtractor', () => {
  it('extracts spec data from LLM response', async () => {
    const llm = new MockLLM();
    llm.response = JSON.stringify({
      goal: 'Build a real-time analytics dashboard',
      constraints: ['Use React', 'Must support mobile'],
      acceptanceCriteria: ['Display charts', 'Export to CSV'],
      ontologySchema: {
        entities: [{ name: 'Dashboard', description: 'Main view', attributes: ['title'] }],
        relations: [{ from: 'Dashboard', to: 'Chart', type: 'contains' }],
      },
      gestaltAnalysis: [{ principle: 'closure', finding: 'Goal is clear', confidence: 0.9 }],
    });

    const extractor = new SpecExtractor(llm);
    const result = await extractor.extract(makeSession());

    expect(result.goal).toBe('Build a real-time analytics dashboard');
    expect(result.constraints).toHaveLength(2);
    expect(result.acceptanceCriteria).toHaveLength(2);
    expect(result.ontologySchema.entities).toHaveLength(1);
    expect(result.gestaltAnalysis).toHaveLength(1);
  });

  it('문자열과 레코드 AC를 살리고 criterion이 없는 항목은 버린다', async () => {
    const llm = new MockLLM();
    const record = { criterion: 'B', verifyBy: 'command', check: 'pnpm build' };
    llm.response = JSON.stringify({
      goal: 'g',
      constraints: [],
      acceptanceCriteria: ['A', record, { verifyBy: 'test' }, 3],
      ontologySchema: { entities: [], relations: [] },
      gestaltAnalysis: [],
    });

    const result = await new SpecExtractor(llm).extract(makeSession());

    expect(result.acceptanceCriteria).toEqual(['A', record]);
  });

  it('throws on empty rounds', async () => {
    const llm = new MockLLM();
    const extractor = new SpecExtractor(llm);
    const session = makeSession({ rounds: [] });

    await expect(extractor.extract(session)).rejects.toThrow('No completed interview rounds');
  });

  it('handles malformed LLM response gracefully', async () => {
    const llm = new MockLLM();
    llm.response = 'This is not JSON at all';
    const extractor = new SpecExtractor(llm);

    await expect(extractor.extract(makeSession())).rejects.toThrow('Failed to parse');
  });
});
