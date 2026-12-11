import { CATALOG } from '#design-system/visual/catalog.js';
import {
  FEATURE_STAGES,
  QUESTION_KEYS,
  VISUAL_CATALOG_IDS,
  VISUAL_DATA_SCHEMAS,
  onboardingSchema,
} from '#viewer/onboarding/schema.js';
import { describe, expect, it } from 'vitest';
import { minimalOnboarding } from './minimal.js';

describe('onboardingSchema', () => {
  it('가장 작은 IR을 받고 기본값을 채운다', () => {
    const ir = onboardingSchema.parse(minimalOnboarding());
    expect(ir.reader).toBe('developer');
    expect(ir.features[0]!.stages.map((s) => s.kind)).toEqual([...FEATURE_STAGES]);
  });

  it('고정 질문 네 개가 다 있어야 한다', () => {
    expect(QUESTION_KEYS).toEqual(['what', 'principle', 'why', 'start']);
    const ir = minimalOnboarding() as { questions: Record<string, unknown> };
    delete ir.questions['principle'];
    expect(onboardingSchema.safeParse(ir).success).toBe(false);
  });

  it('설명마다 개발자 말과 비개발자 말을 둘 다 받는다', () => {
    const ir = minimalOnboarding();
    (ir.questions.what.body as { nontech?: string }).nontech = undefined;
    expect(onboardingSchema.safeParse(ir).success).toBe(false);
  });

  it('근거 종류는 doc, commit, pr, code 넷뿐이다', () => {
    const ir = minimalOnboarding();
    (ir.evidence![0] as { kind: string }).kind = 'chat';
    expect(onboardingSchema.safeParse(ir).success).toBe(false);
  });

  it('verified는 빠뜨릴 수 없다', () => {
    const ir = minimalOnboarding();
    delete (ir.questions.why as { verified?: boolean }).verified;
    expect(onboardingSchema.safeParse(ir).success).toBe(false);
  });

  it('그림 칸은 svg나 html 원문 대신 카탈로그 id와 데이터만 받는다', () => {
    const ir = minimalOnboarding();
    (ir.questions.what as { visual?: unknown }).visual = { svg: '<svg/>' };
    expect(onboardingSchema.safeParse(ir).success).toBe(false);
  });

  it('받는 그림 id는 모두 디자인 시스템 카탈로그에 있다', () => {
    const ids = new Set(CATALOG.map((c) => c.id));
    for (const id of VISUAL_CATALOG_IDS) expect(ids.has(id), id).toBe(true);
  });

  it('그림 데이터 스키마는 원래 렌더러가 받는 모양을 따른다', () => {
    expect(
      VISUAL_DATA_SCHEMAS.flow.safeParse({ steps: [{ label: 'a' }, { label: 'b' }] }).success,
    ).toBe(true);
    expect(VISUAL_DATA_SCHEMAS.flow.safeParse({ steps: [{ label: 'a' }] }).success).toBe(false);
    expect(
      VISUAL_DATA_SCHEMAS.stepper.safeParse({
        title: '순서',
        items: [
          { id: 'a', label: '하나' },
          { id: 'b', label: '둘' },
        ],
      }).success,
    ).toBe(true);
    expect(
      VISUAL_DATA_SCHEMAS['group-map'].safeParse({
        groups: [{ name: '묶음', when: '언제', items: ['x'], href: 'javascript:alert(1)' }],
      }).success,
    ).toBe(false);
  });

  it('slug는 폴더 이름 규칙을 따른다', () => {
    const ir = minimalOnboarding();
    ir.slug = '../up';
    expect(onboardingSchema.safeParse(ir).success).toBe(false);
  });
});

describe('sequence 설명 줄', () => {
  const seq = (note?: string) => ({
    title: '호출',
    actors: [
      { id: 'u', label: '사용자' },
      { id: 's', label: '서버' },
    ],
    messages: [
      { id: 'm', from: 'u', to: 's', label: '요청', ...(note === undefined ? {} : { note }) },
    ],
  });

  it('note 없는 기존 IR을 그대로 받는다', () => {
    expect(VISUAL_DATA_SCHEMAS.sequence.safeParse(seq()).success).toBe(true);
  });

  it('note는 32자까지 받는다', () => {
    expect(VISUAL_DATA_SCHEMAS.sequence.safeParse(seq('가'.repeat(32))).success).toBe(true);
    expect(VISUAL_DATA_SCHEMAS.sequence.safeParse(seq('가'.repeat(33))).success).toBe(false);
    expect(VISUAL_DATA_SCHEMAS.sequence.safeParse(seq('')).success).toBe(false);
  });
});
