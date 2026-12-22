import { describe, expect, it } from 'vitest';
import { AC_JSON_EXAMPLE, AC_VERIFICATION_RULES, buildSpecPrompt } from '#core/llm/prompts.js';

const rounds = [{ question: '목표는?', response: '결제' }];

describe('buildSpecPrompt의 AC 검증 방법', () => {
  it('AC 예시와 규칙 블록을 싣는다', () => {
    const prompt = buildSpecPrompt('결제', rounds, 'greenfield');
    expect(prompt).toContain(AC_JSON_EXAMPLE);
    expect(prompt).toContain(AC_VERIFICATION_RULES);
  });

  it('기존 테스트와 스크립트를 먼저 쓰라는 줄은 brownfield에만 붙는다', () => {
    const line = 'prefer its existing test files';
    expect(buildSpecPrompt('결제', rounds, 'brownfield')).toContain(line);
    expect(buildSpecPrompt('결제', rounds, 'greenfield')).not.toContain(line);
  });
});
