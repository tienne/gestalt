import { describe, it, expect } from 'vitest';
import type { SpecHistoryEntry } from '#core/core/types.js';
import { searchSpecs } from '#core/memory/spec-search.js';

const GOALS = [
  '인터뷰 질문을 다듬고 답변 요약을 화면에 보여준다',
  '장바구니에서 쿠폰 할인 금액을 계산한다',
  '지도에 가까운 매장을 표시한다',
  'Payment checkout flow with saved cards',
  '회원 가입 폼의 입력 오류를 알려준다',
  'GitHub 로그인으로 관리자 페이지에 들어간다',
];

function specsOf(goals: string[]): SpecHistoryEntry[] {
  return goals.map((goal, i) => ({
    specId: `spec-${i}`,
    goal,
    createdAt: '2026-01-01T00:00:00.000Z',
    sourceType: 'interview',
  }));
}

const find = (topic: string, goals = GOALS, topK = 3) =>
  searchSpecs(topic, specsOf(goals), topK).map((s) => s.goal);

describe('searchSpecs', () => {
  it('한글 주제로 관련 있는 스펙만 찾는다', () => {
    expect(find('쿠폰 할인 계산')).toEqual([GOALS[1]]);
  });

  it.each(['인터뷰를 요약', '인터뷰에서 나온 요약', '인터뷰에서도 요약을'])(
    '조사가 붙어도 같은 말로 본다: %s',
    (topic) => {
      expect(find(topic)).toEqual([GOALS[0]]);
    },
  );

  it('붙여 쓴 말도 찾는다', () => {
    expect(find('쿠폰할인 장바구니')).toEqual([GOALS[1]]);
  });

  it('영어 주제는 대소문자와 복수형을 가리지 않는다', () => {
    expect(find('Improve the CHECKOUT for payments')).toEqual([GOALS[3]]);
  });

  it('한글과 영어가 섞인 주제도 찾는다', () => {
    expect(find('github 계정으로 관리자 인증')).toEqual([GOALS[5]]);
  });

  it('맞는 스펙이 없으면 빈 배열을 낸다', () => {
    expect(find('항공권 최저가 알림')).toEqual([]);
    expect(find('Weather forecast widget')).toEqual([]);
  });

  it('여러 단어 중 하나만 겹치면 관련 스펙으로 보지 않는다', () => {
    expect(find('매장 직원 근무표')).toEqual([]);
  });

  it('비슷하게 생긴 다른 낱말은 섞지 않는다', () => {
    expect(find('인터페이스 요약')).toEqual([]);
  });

  it('주제가 한 단어면 그 단어만으로 찾는다', () => {
    expect(find('로그인')).toEqual([GOALS[5]]);
  });

  it('더 많이 겹친 스펙을 앞에 두고 개수를 지킨다', () => {
    const goals = [
      '쿠폰 할인 내역을 메일로 보낸다',
      '쿠폰 할인 계산',
      '쿠폰 할인 계산 결과를 저장한다',
      ...GOALS.slice(2),
    ];
    expect(find('쿠폰 할인 계산', goals, 2)).toEqual([goals[1], goals[2]]);
  });

  it('찾을 단어가 없거나 goal이 문자열이 아니어도 던지지 않는다', () => {
    expect(find('')).toEqual([]);
    expect(find('쿠폰 할인', [])).toEqual([]);
    expect(find('쿠폰 할인', [undefined as unknown as string, GOALS[1]!])).toEqual([GOALS[1]]);
  });
});
