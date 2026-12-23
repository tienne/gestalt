import { describe, it, expect } from 'vitest';
import { buildContextualEvolvePrompt } from '#engine/execute/prompts.js';
import {
  formatEvolutionHistory,
  formatSpecGoalAndCriteria,
  formatUnsatisfiedCriteria,
} from '#core/resilience/prompts.js';
import type { Spec, EvaluationResult, EvolutionGeneration } from '#core/core/types.js';
import { normalizeAcceptanceCriteria } from '#core/core/acceptance-criteria.js';

function makeSpec(): Spec {
  return {
    version: '1.0.0',
    goal: 'Build auth system',
    constraints: ['Must use JWT'],
    acceptanceCriteria: normalizeAcceptanceCriteria(['Users can register', 'Users can login']),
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
      { acIndex: 1, satisfied: false, evidence: 'Partial', gaps: ['Missing OAuth'] },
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
      goalAlignment: 0.6,
      delta: { fieldsChanged: ['acceptanceCriteria'], similarity: 0.9, generation: 1 },
    },
  ];
}

describe('buildContextualEvolvePrompt', () => {
  it('스펙 서술과 미충족 AC를 lateral 프롬프트와 같은 서술 함수로 싣는다', () => {
    const prompt = buildContextualEvolvePrompt(makeSpec(), makeEvalResult(), []);
    expect(prompt).toContain(
      '## Contextual Evolution — Spec Patch Generation\n\n' +
        formatSpecGoalAndCriteria(makeSpec()) +
        '\n\n**Current Ontology**:',
    );
    expect(prompt).toContain(
      '**Unsatisfied Criteria**:\n' +
        formatUnsatisfiedCriteria(makeSpec(), makeEvalResult()) +
        '\n\n**Recommendations**: Add OAuth support',
    );
  });

  it('이력이 있으면 점수 줄 바로 뒤에 Evolution History 블록을 붙인다', () => {
    const prompt = buildContextualEvolvePrompt(makeSpec(), makeEvalResult(), makeHistory());
    expect(prompt).toContain(
      '**Evaluation Score**: 0.60 | **Goal Alignment**: 0.70\n' +
        '\n**Evolution History** (1 generations):\n' +
        formatEvolutionHistory(makeHistory()) +
        '\n\nGenerate a Spec patch',
    );
  });

  it('이력이 없으면 Evolution History 블록을 싣지 않는다', () => {
    const prompt = buildContextualEvolvePrompt(makeSpec(), makeEvalResult(), []);
    expect(prompt).not.toContain('Evolution History');
    expect(prompt).toContain(
      '**Evaluation Score**: 0.60 | **Goal Alignment**: 0.70\n\n\nGenerate a Spec patch',
    );
  });
});
