import { describe, it, expect } from 'vitest';
import {
  buildLateralPrompt,
  formatEvolutionHistory,
  formatSpecGoalAndCriteria,
  formatUnsatisfiedCriteria,
} from '#core/resilience/prompts.js';
import type { Spec, EvaluationResult, EvolutionGeneration } from '#core/core/types.js';
import { normalizeAcceptanceCriteria } from '#core/core/acceptance-criteria.js';

// 기대 문자열은 lateral과 evolve 프롬프트가 각자 인라인으로 조립하던 시절의 출력과 같다.
// 서술 함수를 고치면 두 프롬프트가 함께 바뀌므로 여기서 꼴을 고정해 둔다.

function makeSpec(): Spec {
  return {
    version: '1.0.0',
    goal: 'Build auth system',
    constraints: ['Must use JWT', 'No plaintext passwords'],
    acceptanceCriteria: normalizeAcceptanceCriteria([
      'Users can register',
      'Users can login',
      'Users can reset password',
    ]),
    ontologySchema: {
      entities: [{ name: 'User', description: 'System user', attributes: ['email'] }],
      relations: [],
    },
    gestaltAnalysis: [],
    metadata: { specId: 'test', interviewSessionId: 'test', resolutionScore: 0.9, generatedAt: '' },
  };
}

function makeEvalResult(): EvaluationResult {
  return {
    verifications: [
      { acIndex: 0, satisfied: true, evidence: 'Done', gaps: [] },
      { acIndex: 1, satisfied: false, evidence: 'Partial', gaps: ['Missing OAuth', 'No 2FA'] },
      { acIndex: 7, satisfied: false, evidence: 'Unknown', gaps: ['Out of range'] },
    ],
    overallScore: 0.6,
    goalAlignment: 0.7,
    recommendations: ['Add OAuth support'],
  };
}

function makeHistory(): EvolutionGeneration[] {
  return [
    {
      generation: 1,
      spec: makeSpec(),
      evaluationScore: 0.5,
      goalAlignment: 0.625,
      delta: {
        fieldsChanged: ['acceptanceCriteria', 'constraints'],
        similarity: 0.9,
        generation: 1,
      },
    },
    {
      generation: 2,
      spec: makeSpec(),
      evaluationScore: 0.7,
      goalAlignment: 0.8,
      delta: { fieldsChanged: [], similarity: 1, generation: 2 },
    },
  ];
}

describe('formatUnsatisfiedCriteria', () => {
  it('만족하지 못한 AC만 gap과 함께 적고 범위 밖 index는 N/A로 적는다', () => {
    expect(formatUnsatisfiedCriteria(makeSpec(), makeEvalResult())).toBe(
      '  [1] AC-2 (manual) Users can login\n    gaps: Missing OAuth; No 2FA\n  [7] N/A\n    gaps: Out of range',
    );
  });

  it('전부 만족하면 빈 문자열이다', () => {
    const allSatisfied: EvaluationResult = {
      ...makeEvalResult(),
      verifications: [{ acIndex: 0, satisfied: true, evidence: 'Done', gaps: [] }],
    };
    expect(formatUnsatisfiedCriteria(makeSpec(), allSatisfied)).toBe('');
  });
});

describe('formatEvolutionHistory', () => {
  it('세대마다 점수를 소수 둘째 자리로 적고 바뀐 필드를 나열한다', () => {
    expect(formatEvolutionHistory(makeHistory())).toBe(
      '  Gen 1: score=0.50, goalAlign=0.63, delta=[acceptanceCriteria, constraints]\n' +
        '  Gen 2: score=0.70, goalAlign=0.80, delta=[]',
    );
  });

  it('이력이 없으면 빈 문자열이다', () => {
    expect(formatEvolutionHistory([])).toBe('');
  });
});

describe('formatSpecGoalAndCriteria', () => {
  it('goal과 constraints, AC를 번호를 붙여 적는다', () => {
    expect(formatSpecGoalAndCriteria(makeSpec())).toBe(
      '**Spec Goal** (IMMUTABLE): Build auth system\n' +
        '\n' +
        '**Current Constraints**: \n  [0] Must use JWT\n  [1] No plaintext passwords\n' +
        '\n' +
        '**Current Acceptance Criteria**: \n  [0] AC-1 (manual) Users can register\n  [1] AC-2 (manual) Users can login\n  [2] AC-3 (manual) Users can reset password',
    );
  });
});

describe('buildLateralPrompt', () => {
  it('이력이 없으면 Evolution History 아래에 (none)을 적는다', () => {
    const prompt = buildLateralPrompt(
      'simplicity',
      'oscillation',
      makeSpec(),
      makeEvalResult(),
      [],
      1,
    );
    expect(prompt).toContain('**Evolution History** (0 generations):\n  (none)\n');
  });

  it('미충족 AC가 없으면 Unsatisfied Criteria 아래에 (none)을 적는다', () => {
    const allSatisfied: EvaluationResult = {
      ...makeEvalResult(),
      verifications: [{ acIndex: 0, satisfied: true, evidence: 'Done', gaps: [] }],
    };
    const prompt = buildLateralPrompt(
      'simplicity',
      'oscillation',
      makeSpec(),
      allSatisfied,
      makeHistory(),
      1,
    );
    expect(prompt).toContain('**Unsatisfied Criteria**:\n  (none)\n');
    expect(prompt).toContain(
      '**Evolution History** (2 generations):\n' + formatEvolutionHistory(makeHistory()),
    );
  });

  it('스펙 서술을 패턴 설명 바로 뒤에 싣는다', () => {
    const prompt = buildLateralPrompt(
      'simplicity',
      'oscillation',
      makeSpec(),
      makeEvalResult(),
      [],
      1,
    );
    expect(prompt).toContain(
      'Convergence to a stable solution is needed.\n\n' +
        formatSpecGoalAndCriteria(makeSpec()) +
        '\n\n**Current Ontology**:',
    );
  });
});
