import { describe, expect, it } from 'vitest';
import { AC_RUN_MAX_LENGTH } from '#core/core/acceptance-criteria.js';
import {
  AC_JSON_EXAMPLE,
  AC_PATCH_CHECK_RULE,
  AC_VERIFICATION_RULES,
  buildSpecPrompt,
} from '#core/llm/prompts.js';

const rounds = [{ question: '목표는?', response: '결제' }];

describe('buildSpecPrompt의 AC 검증 방법', () => {
  it('AC 예시와 규칙 블록을 싣는다', () => {
    const prompt = buildSpecPrompt('결제', rounds, 'greenfield');
    expect(prompt).toContain(AC_JSON_EXAMPLE);
    expect(prompt).toContain(AC_VERIFICATION_RULES);
  });

  it('생성 규칙과 패치 규칙이 둘 다 run 길이 상한과 금지 문자를 알린다', () => {
    for (const rule of [AC_VERIFICATION_RULES, AC_PATCH_CHECK_RULE]) {
      expect(rule).toContain(`at most ${AC_RUN_MAX_LENGTH} characters`);
      expect(rule).toContain('no control or invisible characters');
    }
  });

  it('생성 규칙과 패치 규칙이 run에 넣지 않을 명령과 judge를 고르는 기준을 똑같이 알린다', () => {
    for (const rule of [AC_VERIFICATION_RULES, AC_PATCH_CHECK_RULE]) {
      expect(rule).toContain('only ordinary spaces');
      expect(rule).toContain('No destructive operations, no long-running servers');
      expect(rule).toContain('"exit-code" when exit code 0 proves the criterion');
      expect(rule).toContain('"human" when a person must read the output');
    }
  });

  it('기존 테스트와 스크립트를 먼저 쓰라는 줄은 brownfield에만 붙는다', () => {
    const line = 'prefer its existing test files';
    expect(buildSpecPrompt('결제', rounds, 'brownfield')).toContain(line);
    expect(buildSpecPrompt('결제', rounds, 'greenfield')).not.toContain(line);
  });
});
