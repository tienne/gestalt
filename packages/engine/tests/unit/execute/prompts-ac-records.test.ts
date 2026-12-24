import { describe, it, expect } from 'vitest';
import {
  buildClosurePrompt,
  buildContextualEvaluationPrompt,
  buildContextualEvolvePrompt,
  buildEvaluationPrompt,
  buildFigureGroundPrompt,
} from '#engine/execute/prompts.js';
import { AC_PATCH_CHECK_RULE } from '#core/llm/prompts.js';
import { buildLateralPrompt } from '#core/resilience/prompts.js';
import { AuditEngine } from '#engine/execute/audit-engine.js';
import { SpecTemplateRegistry } from '#engine/spec/templates.js';
import { normalizeAcceptanceCriteria } from '#core/core/acceptance-criteria.js';
import type { ClassifiedAC, EvaluationResult, Spec } from '#core/core/types.js';

// AC가 문자열에서 레코드로 바뀌면서 템플릿 리터럴에 그대로 끼우던 자리가 [object Object]를 찍게 된다.
// AC를 싣는 프롬프트마다 레코드 스펙으로 만들어 그 문자열이 없는지 본다.

const OBJECT = '[object Object]';

const spec: Spec = {
  version: '1.0',
  goal: '인증 시스템',
  constraints: ['JWT'],
  acceptanceCriteria: normalizeAcceptanceCriteria([
    '가입한다',
    { criterion: '빌드가 통과한다', verifyBy: 'command', check: 'pnpm build' },
    { criterion: '만료 토큰은 401', verifyBy: 'test', check: 'tests/auth.test.ts' },
  ]),
  ontologySchema: { entities: [], relations: [] },
  gestaltAnalysis: [],
  metadata: { specId: 's', interviewSessionId: 'i', resolutionScore: 0.9, generatedAt: '' },
};

const classified: ClassifiedAC[] = spec.acceptanceCriteria.map((ac, acIndex) => ({
  acIndex,
  acId: ac.id,
  acText: ac.criterion,
  classification: 'figure',
  priority: 'high',
  reasoning: 'core',
}));

const evaluation: EvaluationResult = {
  verifications: [
    { acIndex: 0, satisfied: true, evidence: 'ok', gaps: [] },
    { acIndex: 1, satisfied: false, evidence: 'no', gaps: ['빌드 실패'] },
    { acIndex: 2, satisfied: false, evidence: 'no', gaps: ['테스트 없음'] },
  ],
  overallScore: 0.4,
  goalAlignment: 0.5,
  recommendations: [],
};

const prompts: Record<string, () => string> = {
  'figure-ground': () => buildFigureGroundPrompt(spec),
  closure: () => buildClosurePrompt(spec, classified),
  evaluation: () => buildEvaluationPrompt(spec, classified, []),
  'contextual evaluation': () =>
    buildContextualEvaluationPrompt(spec, classified, [], { commands: [], allPassed: true }),
  evolve: () => buildContextualEvolvePrompt(spec, evaluation, []),
  lateral: () => buildLateralPrompt('multistability', 'spinning', spec, evaluation, [], 1),
  audit: () => new AuditEngine().buildAuditContext(spec, 'code').auditPrompt,
  template: () => new SpecTemplateRegistry().buildTemplateContext('rest-api') ?? '',
};

describe('AC 레코드를 싣는 프롬프트', () => {
  for (const [name, build] of Object.entries(prompts)) {
    it(`${name} 프롬프트에 [object Object]가 없다`, () => {
      const prompt = build();
      expect(prompt.length).toBeGreaterThan(0);
      expect(prompt).not.toContain(OBJECT);
    });
  }

  it('스펙의 AC를 싣는 프롬프트는 id와 문장을 함께 적는다', () => {
    for (const name of ['figure-ground', 'contextual evaluation', 'audit'] as const) {
      const prompt = prompts[name]!();
      expect(prompt).toContain('AC-2');
      expect(prompt).toContain('빌드가 통과한다');
    }
  });

  it('패치를 받는 프롬프트는 check 규칙을 싣는다', () => {
    for (const name of ['evolve', 'lateral'] as const) {
      expect(prompts[name]!()).toContain(AC_PATCH_CHECK_RULE);
    }
  });

  // 예시에 verifyBy: manual이 있으면 LLM이 그대로 베껴서 유지하는 AC의 `check`가 지워진다
  it('evolve와 lateral 예시는 유지하는 AC에 verifyBy를 싣지 않는다', () => {
    for (const name of ['evolve', 'lateral'] as const) {
      const prompt = prompts[name]!();
      expect(prompt).toContain('{"id": "AC-1", "criterion": "kept or modified AC"}');
      expect(prompt).toContain('omit verifyBy and check so the current values are preserved');
      expect(prompt).toContain('Never downgrade verifyBy to manual');
    }
  });

  it.each(['evaluation', 'contextual evaluation'])(
    '%s 프롬프트는 근거를 kind별 항목 배열로 보여 준다',
    (name) => {
      const prompt = prompts[name]!();
      const examples = [...prompt.matchAll(/"evidence": (\[[\s\S]*?\n? *\]),\n/g)].map((m) =>
        JSON.parse(m[1]!),
      );
      expect(examples[0]).toMatchObject([
        { kind: 'code' },
        { kind: 'test' },
        { kind: 'command' },
        { kind: 'note' },
      ]);
      expect(prompt).not.toMatch(/"evidence": "/);
      for (const kind of ['code', 'test', 'command', 'note']) {
        expect(prompt).toContain(`  - ${kind}: `);
      }
      expect(prompt).toContain('satisfied=true needs at least one code or test item');
    },
  );

  it('acText에는 문장만 적으라고 알린다', () => {
    expect(prompts['figure-ground']!()).toContain('without the [n] AC-x (method) prefix');
  });

  it('들여쓴 여러 줄 문장을 acText로 옮겨 적어도 분류를 찾는다', () => {
    const multiline: Spec = {
      ...spec,
      acceptanceCriteria: normalizeAcceptanceCriteria(['첫 줄\n둘째 줄']),
    };
    const prompt = buildContextualEvaluationPrompt(
      multiline,
      [{ ...classified[0]!, acText: '첫 줄\n      둘째 줄' }],
      [],
      { commands: [], allPassed: true },
    );
    expect(prompt).toContain('(figure/high)');
    expect(prompt).not.toContain('(unclassified)');
  });

  it.each([true, false])('사람 확인 AC(%s)가 있을 때만 그 채점 기준을 싣는다', (humanEye) => {
    const look = { criterion: '색이 맞다', verifyBy: 'manual' as const };
    const prompt = buildContextualEvaluationPrompt(
      {
        ...spec,
        acceptanceCriteria: normalizeAcceptanceCriteria([humanEye ? { ...look, humanEye } : look]),
      },
      [],
      [],
      { commands: [], allPassed: true },
    );
    expect(prompt.includes('confirmed on screen by a person')).toBe(humanEye);
  });
});
