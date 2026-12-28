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

  it('여러 스펙에 나온 단어보다 드문 단어가 겹친 스펙을 앞에 둔다', () => {
    const goals = ['쿠폰 할인 안내', '쿠폰 할인 배너', '쿠폰 할인 메일', '정산 통계 화면'];
    expect(find('쿠폰 할인 정산 통계', goals, 1)).toEqual([goals[3]]);
  });

  it.each([
    ['로그인 기능을 만들고 싶어', '로그인 기능을 만든다'],
    ['쿠폰 기능 만들어줘', '쿠폰을 발급한다'],
    ['로그인을 추가하고 싶다', 'GitHub 로그인'],
    ['쿠폰을 추가한다', '쿠폰 발급 화면'],
    ['새 로그인', 'GitHub 로그인'],
    ['I want to add login', 'Login with GitHub'],
    ['로그인 기능이 필요해', '로그인 기능을 만든다'],
    ['로그인 고쳐줘', 'GitHub 로그인'],
    ['로그인을 붙여줘', 'GitHub 로그인'],
    ['알림 보내줘', '알림을 보낸다'],
    ['로그인 하고 싶은데', 'GitHub 로그인'],
    ['로그인 하고싶어', 'GitHub 로그인'],
    ['로그인 하려고', 'GitHub 로그인'],
    ['로그인 필요', 'GitHub 로그인'],
    ['로그인 고쳐줄래', 'GitHub 로그인'],
    ['로그인 됐으면 좋겠어', 'GitHub 로그인'],
    ['로그인해줘', 'GitHub 로그인'],
    ['로그인 붙여 주세요', 'GitHub 로그인'],
    ['로그인 붙여 줘', 'GitHub 로그인'],
    ['로그인 고쳐 줄래', 'GitHub 로그인'],
    ['로그인 바꿔 줘', 'GitHub 로그인'],
    ['로그인 채워 주세요', 'GitHub 로그인'],
    ['로그인 넣어 줘', 'GitHub 로그인'],
    ['로그인 막아 줘', 'GitHub 로그인'],
    ['로그인 올려 줘', 'GitHub 로그인'],
    ['로그인 맞춰 줘', 'GitHub 로그인'],
    ['로그인 추가해 줘', 'GitHub 로그인'],
    ['로그인 수정해 주세요', 'GitHub 로그인'],
    ['로그인 처리해 줄래', 'GitHub 로그인'],
    ['로그인 옮겨 줘', 'GitHub 로그인'],
    ['로그인 나눠 줘', 'GitHub 로그인'],
    ['로그인 켜 줘', 'GitHub 로그인'],
    ['로그인 보내 줘', 'GitHub 로그인'],
    ['로그인 없애 줘', 'GitHub 로그인'],
    ['로그인 구현', 'GitHub 로그인'],
    ['로그인 구현해줘', 'GitHub 로그인'],
    ['로그인 개선해줘', 'GitHub 로그인'],
    ['로그인 개선해 주세요', 'GitHub 로그인'],
    ['로그인 구현하고 싶어', 'GitHub 로그인'],
    ['로그인 구현하려고', 'GitHub 로그인'],
    ['로그인 구현하기', 'GitHub 로그인'],
    ['로그인 구현한다', 'GitHub 로그인'],
    ['로그인 구현해보자', 'GitHub 로그인'],
    ['로그인 개선하고 싶어', 'GitHub 로그인'],
    ['로그인 개선하려고', 'GitHub 로그인'],
    ['로그인 개선하기', 'GitHub 로그인'],
    ['로그인 개선한다', 'GitHub 로그인'],
    ['안내 주세요', '안내 문구'],
    ['로그인 해 주세요', '로그인 기능'],
    ['로그인 만드는 것', '로그인 기능'],
    ['로그인 만든 것', '로그인 기능'],
  ])('부탁하는 말은 빼고 찾는다: %s', (topic, goal) => {
    expect(find(topic, [goal])).toEqual([goal]);
  });

  it.each([
    [
      '성능 개선해줘',
      '상품 목록 화면의 이미지 지연 로딩과 캐시 적용으로 첫 진입 렌더링 성능 개선',
      ['성능 지표 화면'],
    ],
    [
      '결제 구현해줘',
      '카드와 간편결제 수단을 지원하는 주문서 화면의 결제 모듈 구현',
      ['결제 내역', '알림 설정'],
    ],
  ])('"구현"과 "개선"까지 겹친 긴 스펙을 먼저 찾는다: %s', (topic, goal, others) => {
    expect(find(topic, [goal, ...others])).toEqual([goal]);
  });

  it.each([
    ['로그인 화면 구현해줘', '로그인 기능 구현'],
    ['로그인 화면 개선해줘', '로그인 성능 개선'],
    ['결제 화면 개선해줘', '결제 UX 개선'],
    ['알림 설정 구현해줘', '알림 구현'],
    ['검색 필터 구현해줘', '매장 검색 구현'],
  ])('주제 명사 하나와 "구현"이나 "개선"이 겹치면 찾는다: %s', (topic, goal) => {
    expect(find(topic, [goal, '쿠폰 목록'])).toEqual([goal]);
  });

  it.each([
    ['매장 예약', '사용자가 매장을 예약한다'],
    ['매장 예약', '사용자가 매장을 예약했다'],
    ['회원 로그인', '회원이 GitHub으로 로그인한다'],
    ['확정', '예약이 확정된다. 확정을 알린다'],
    ['람다', '람다 배포 자동화'],
  ])('서술어에 붙은 명사와 "다"로 끝나는 명사를 찾는다: %s', (topic, goal) => {
    expect(find(topic, [goal])).toEqual([goal]);
  });

  it('서술어와 영어 기능어만 겹치면 관련 스펙으로 보지 않는다', () => {
    expect(find('배너를 넣는다 그리고 붙인다', ['팝업을 넣는다 버튼을 붙인다'])).toEqual([]);
    expect(find('배너를 넣었다 그리고 붙였다', ['팝업을 넣었다 버튼을 붙였다'])).toEqual([]);
    expect(find('how to do this', ['how to do that'])).toEqual([]);
  });

  it.each([
    ['훅 설정', '알림 설정 화면'],
    ['앱 결제', '웹 결제 화면'],
    ['앱 결제', '앱스토어 결제 화면'],
    ['앱 결제', '차의 결제 화면'],
    ['코드 리뷰', '상품 리뷰 작성 화면'],
    ['쿠폰 정산해줘', '쿠폰 발급 화면'],
    ['쿠폰 정산해줄래', '쿠폰 발급 화면'],
    ['쿠폰 정산해주세요', '쿠폰 발급 화면'],
    ['필요경비 정산', '월 정산 화면'],
    ['도서 대여해 줘', '도서 목록 화면'],
    ['성능 개선', '성능 지표 화면'],
    ['구현 계획', '여행 계획 공유'],
    ['결제 구현체', '결제 화면'],
    ['기능 구현', '기능 목록'],
    ['구현하기 버튼', '버튼 색상'],
    ['build cache', 'Image cache eviction policy'],
  ])('짧거나 흔한 명사도 주제 단어로 센다: %s', (topic, goal) => {
    expect(find(topic, [goal])).toEqual([]);
  });

  it.each([
    ['훅', '웹 앱에 훅을 붙인다'],
    ['기능 정리', '기능 정리'],
  ])('짧거나 흔한 말로만 된 주제도 찾는다: %s', (topic, goal) => {
    expect(find(topic, [goal])).toEqual([goal]);
  });

  it.each([
    ['process', 'processes'],
    ['query', 'queries'],
    ['box', 'boxes'],
    ['status', 'statuses'],
    ['cache', 'caches'],
    ['response', 'responses'],
    ['cookie', 'cookies'],
    ['PR', 'PRs'],
  ])('단수와 복수를 같은 말로 본다: %s, %s', (one, many) => {
    expect(find(one, [many])).toEqual([many]);
    expect(find(many, [one])).toEqual([one]);
  });

  it.each([
    ['로그 수집', '로그인 정보 수집'],
    ['보관 목록', '보관함 목록'],
    ['사용자 관리', '비사용자 관리 정책'],
    ['가게 예약', '가게부 예약 이체'],
    ['가입 시 알림', '시도 알림 발송'],
    ['회의 알림', '알림 3회 발송'],
    ['1000원 할인', '원가 할인 계산'],
    ['port', 'Monthly report dashboard'],
    ['report export', 'port export settings'],
  ])('글자가 일부만 같은 낱말은 섞지 않는다: %s', (topic, goal) => {
    expect(find(topic, [goal])).toEqual([]);
  });

  it.each([
    ['회원 가입', '회원가입'],
    ['단계 결제 화면', '결제단계 간소화'],
    ['사용자 목록', '사용자들의 목록'],
  ])('붙여 쓴 말과 복수형을 앞뒤 어느 쪽이든 찾는다: %s', (topic, goal) => {
    expect(find(topic, [goal])).toEqual([goal]);
  });

  it.each([
    ['로그인할 때 알림', '로그인 알림 발송'],
    ['로그인해 알림', '로그인 알림'],
    ['로그인 시 알림', '로그인시 알림 발송'],
    ['예약할 매장', '매장 예약'],
    ['예약한 매장', '매장 예약'],
    ['확정된 예약', '예약 확정'],
    ['확정될 예약', '예약 확정'],
    ['확정됐을 때 예약', '예약 확정'],
    ['예약했을 때 알림', '예약 알림'],
    ['예약중 표시', '예약 표시'],
    ['예약됨 표시', '예약 표시'],
    ['화면 노출', '화면에만 노출'],
  ])('명사에 활용이나 조사가 한 글자 더 남아도 찾는다: %s', (topic, goal) => {
    expect(find(topic, [goal])).toEqual([goal]);
  });

  it.each([
    ['앱 결제', '앱의 결제 화면'],
    ['웹 로그인', '웹에서 로그인'],
    ['훅 설정', '훅이 설정을 읽는다'],
    ['앱 결제', '앱으로 결제한다'],
    ['앱 로그인', '앱과 웹 로그인'],
  ])('한 글자 명사는 조사가 붙어도 찾는다: %s, %s', (topic, goal) => {
    expect(find(topic, [goal])).toEqual([goal]);
  });

  it('주제가 길면 겹친 비율로, 짧으면 주제 단어가 들어 있는지로 고른다', () => {
    const longTopic = '쿠폰 할인 매장 지도 예약 알림 결제 정산 통계 권한';
    const longGoal =
      '쿠폰 할인 배너 이미지 업로드 관리 화면 접근성 점검 다국어 번역 검수 일정 공유 댓글 신고 ' +
      '차단 통계 보고서 권한 감사 기록 백업 복구 테마 글꼴';
    const unrelated =
      '쿠폰 할인 배너 이미지 업로드 관리 화면 접근성 점검 다국어 번역 검수 일정 공유';

    expect(find(longTopic, [unrelated])).toEqual([]);
    expect(find('쿠폰 할인 매장 지도', [longGoal])).toEqual([longGoal]);
    expect(find(longTopic, ['쿠폰 할인'])).toEqual(['쿠폰 할인']);
  });

  it('개수를 넘기지 않고 1등보다 한참 덜 닮은 스펙은 뺀다', () => {
    const same = Array.from({ length: 3 }, () => '쿠폰 할인 계산');
    expect(find('쿠폰 할인 계산', same, 2)).toHaveLength(2);

    const goals = [
      '쿠폰 할인 계산 저장',
      '쿠폰 할인 안내 메일 발송 예약 관리 통계 화면 권한 로그 알림',
    ];
    expect(find('쿠폰 할인 계산 저장', goals)).toEqual([goals[0]]);
  });

  it('실제로 쓰는 길이의 goal과 주제는 뒷부분 낱말까지 비교한다', () => {
    const filler = '안녕 '.repeat(500);
    const goal = `${filler}쿠폰 할인`;

    expect(find('쿠폰 할인', [goal])).toEqual([goal]);
    expect(find(`${filler}쿠폰 할인`)).toEqual([GOALS[1]]);
  });

  it('긴 goal은 앞부분만 비교하고 자르지 않은 스펙을 돌려준다', () => {
    const longGoal = `쿠폰 할인 ${'가'.repeat(3000)} 매장 지도`;

    expect(find('쿠폰 할인', [longGoal])).toEqual([longGoal]);
    expect(find('매장 지도', [longGoal])).toEqual([]);
  });

  it('긴 주제도 앞부분만 비교한다', () => {
    const filler = '가'.repeat(3000);

    expect(find(`쿠폰 할인 ${filler}`)).toEqual([GOALS[1]]);
    expect(find(`${filler} 쿠폰 할인`)).toEqual([]);
    expect(find(`${filler} 쿠폰 할인 구현해줘`)).toEqual([]);
  });

  it('찾을 단어가 없거나 goal이 문자열이 아니어도 던지지 않는다', () => {
    expect(find('')).toEqual([]);
    expect(find('쿠폰 할인', [])).toEqual([]);
    expect(find('쿠폰 할인', [undefined as unknown as string, GOALS[1]!])).toEqual([GOALS[1]]);
  });
});
