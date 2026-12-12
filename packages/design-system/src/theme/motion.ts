/**
 * 공통 모션 여덟 종류. 모션은 데이터에 명시된 상태를 바꾸는 수단이라 상태마다 무엇을 남기고 무엇을 움직이는지 정한다.
 * 모션 축소(prefers-reduced-motion)나 정지 출력(인쇄, PDF)에서는 최종 상태를 바로 그린다.
 * motion-activity와 motion-ambient는 끝나는 상태 없이 계속 돈다. activity는 한 화면에 하나만 돌고 motion-live 하이라이트와 같이 돌지 않는다.
 * ambient는 장면 안 배경 움직임(선 위 토큰, 전파)이라 여럿이 같이 돌 수 있지만 장면이 화면에 보일 때만 돈다.
 */

export type MotionId =
  | 'motion-enter'
  | 'motion-reveal'
  | 'motion-emphasis'
  | 'motion-data'
  | 'motion-navigate'
  | 'motion-live'
  | 'motion-activity'
  | 'motion-ambient';

export interface MotionSpec {
  id: MotionId;
  name: string;
  /** 언제 시작하는가 */
  trigger: string;
  start: string;
  end: string;
  /** 상태가 바뀌어도 자리를 지키는 것. 축, 레이블, 배치 */
  keep: string[];
  /** 움직이는 대상 */
  moving: string[];
  /** 움직임을 줄였을 때 보이는 것과 남는 조작 */
  reduced: string;
  /** 반복, 되감기, 이벤트 추가를 어떻게 다루는가 */
  replay: string;
  /** 지속 시간과 이징. CSS 변수 이름과 값 */
  timing: { duration: string; easing: string; stagger?: string };
  /** 기존 제품에서 같은 일을 하는 자리 */
  existing: string[];
}

/**
 * 모션 지속 시간과 이징. 누름 피드백(press), 색 전환(color), 기본 전환(base), 작게 시작해 살짝 넘치며 커지는 등장(pop), 안내 카드(guide), 아래에서 떠오르기(fade-up), 화면 진입(view-in)이다.
 */
export const MOTION_STEP_TOKENS = {
  '--gestalt-duration-press': '120ms',
  '--gestalt-duration-color': '150ms',
  '--gestalt-duration-base': '200ms',
  '--gestalt-duration-pop': '450ms',
  '--gestalt-duration-guide': '320ms',
  '--gestalt-duration-fade-up': '400ms',
  '--gestalt-duration-view-in': '200ms',
  '--gestalt-ease-color': 'ease',
  '--gestalt-ease-base': 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  '--gestalt-ease-pop': 'cubic-bezier(0.2, 1.3, 0.4, 1)',
  '--gestalt-ease-guide': 'cubic-bezier(0.2, 0.9, 0.25, 1)',
  '--gestalt-ease-view-in': 'ease-out',
} as const;

export const MOTION_TOKENS = {
  '--gestalt-motion-stagger': '80ms',
  '--gestalt-motion-activity': '1200ms',
  '--gestalt-motion-ambient': '3200ms',
  '--gestalt-motion-flash': '1500ms',
  '--gestalt-ease-linear': 'linear',
  ...MOTION_STEP_TOKENS,
} as const;

export const MOTIONS: MotionSpec[] = [
  {
    id: 'motion-enter',
    name: '진입',
    trigger: '장표가 현재 장이 되거나 카드가 화면에 35% 이상 들어올 때 한 번',
    start: '요소가 아래로 12px 내려가 투명한 상태',
    end: '요소가 제자리에 완전히 보이는 상태',
    keep: ['장표 머리와 꼬리', '읽는 순서(--i 차례)'],
    moving: ['제목', '본문 블록', '도식 노드'],
    reduced: '처음부터 최종 상태로 그린다. 순서는 문서 순서로 읽힌다',
    replay: '다시 재생 버튼이 시작 상태로 되돌렸다가 같은 차례로 다시 띄운다',
    timing: {
      duration: '--gestalt-duration-fade-up',
      easing: '--gestalt-ease-base',
      stagger: '--gestalt-motion-stagger',
    },
    existing: [
      'Presentation data-anim, data-delay',
      '그림 진입 런타임(visual/enter-motion)의 .vs-armed/.vs-play. 영상 요약과 렌즈의 요약 카드, 온보딩 그림이 같이 쓴다',
    ],
  },
  {
    id: 'motion-reveal',
    name: '순차 공개',
    trigger: '클릭, 다음 버튼, 오른쪽 화살표, 단계 슬라이더',
    start: '전체 틀(축, 격자, 노드 자리)은 보이고 공개할 항목은 흐리거나 숨긴 상태',
    end: '모든 항목이 보이고 마지막 항목이 강조된 상태',
    keep: ['축과 눈금', '격자 윤곽', '노드 배치', '이미 공개한 항목'],
    moving: ['다음 차례 항목', '연결선과 도착점(한 단위로 함께)'],
    reduced:
      '단계 버튼과 위치 표시(단계 n / N)는 그대로 남고 항목은 전환 없이 바로 바뀐다. 정지 출력은 최종 단계다',
    replay: '이전 버튼과 왼쪽 화살표로 되감는다. 처음 단계에서 이전은 aria-disabled가 된다',
    timing: { duration: '--gestalt-duration-view-in', easing: '--gestalt-ease-view-in' },
    existing: [
      'Lens 단계 버튼과 정수 슬라이더',
      'Presentation 클릭 공개(fragment)',
      '분기 공개 조합(combo-branch-reveal)',
      '위젯 단계 공개(visual/enter-motion의 WIDGET_REVEAL_CSS)',
    ],
  },
  {
    id: 'motion-emphasis',
    name: '강조',
    trigger: '설명 차례가 바뀌거나 사용자가 항목에 초점을 둘 때',
    start: '모든 항목이 같은 무게로 보이는 상태',
    end: '강조 대상만 강조 채움과 라벨을 갖고 나머지는 보조 글자색으로 낮아진 상태',
    keep: ['막대와 셀의 위치', '값 라벨', '범례'],
    moving: ['강조 색', '테두리', '음영 구간'],
    reduced: '색과 테두리가 바로 바뀌고 강조 대상 이름이 라벨로 함께 붙는다',
    replay: '강조 대상을 다시 고르면 이전 강조가 풀린다',
    timing: { duration: '--gestalt-duration-color', easing: '--gestalt-ease-color' },
    existing: [
      'Architecture 이웃 강조',
      'Digest 허브 focus, 격자 picked',
      '축과 구간 음영 조합(combo-axis-band)',
      '그림 진입의 형광펜 자리(visual/enter-motion의 mark)',
    ],
  },
  {
    id: 'motion-data',
    name: '데이터 전환',
    trigger: '조건 토글, 카운트업 시작, 판단 갱신',
    start: '이전 값(또는 0)과 그 값의 라벨',
    end: '새 값과 그 값의 라벨, 출처',
    keep: ['축 눈금과 분모', '항목 순서', '단위 표기'],
    moving: ['막대 길이', '호 길이', '숫자'],
    reduced: '최종 값을 바로 쓴다. 카운트업 없이 분자와 분모가 처음부터 보인다',
    replay: '토글을 다시 누르면 이전 값으로 돌아간다. 원문 측정값만 쓰고 사이 값은 만들지 않는다',
    timing: { duration: '--gestalt-duration-fade-up', easing: '--gestalt-ease-base' },
    existing: [
      'Lens 막대 전환(toggleBars)',
      'Execute Evolution 추세선',
      '도넛과 숫자 동기화 조합(combo-donut-sync)',
      '그림 진입의 막대 자리(visual/enter-motion의 grow)',
    ],
  },
  {
    id: 'motion-navigate',
    name: '탐색',
    trigger: '목차, 지도 칸, 검색 결과를 고르거나 확대와 이동을 할 때',
    start: '전체 지도와 이전 위치',
    end: '같은 지도에서 현재 위치만 테두리와 라벨로 표시된 상태',
    keep: ['지도 배치', '범례', '키보드 초점'],
    moving: ['현재 위치 표시', '화면 이동'],
    reduced: '스크롤과 이동이 즉시 일어나고 현재 위치는 aria-current로 알린다',
    replay: '뒤로 가기나 이전 위치 버튼이 이전 상태를 복원한다',
    timing: { duration: '--gestalt-duration-base', easing: '--gestalt-ease-base' },
    existing: [
      'Architecture, Code Graph 확대와 이동',
      'Digest 목차와 시간 링크',
      '챕터 지도 조합(combo-chapter-map)',
    ],
  },
  {
    id: 'motion-live',
    name: '실시간 갱신',
    trigger: '새 이벤트가 들어올 때',
    start: '기존 이벤트 목록과 읽던 위치, 선택',
    end: '새 이벤트가 끝에 붙고 읽던 위치와 선택은 그대로인 상태',
    keep: ['읽던 스크롤 위치', '선택한 항목', '이벤트 순서'],
    moving: ['새 행의 짧은 하이라이트'],
    reduced: '하이라이트 없이 행만 붙고 새 항목 수를 라이브 영역에 알린다',
    replay: '이벤트는 시간순으로만 쌓인다. 되감기는 하지 않고 필터로 좁힌다',
    timing: { duration: '--gestalt-duration-fade-up', easing: '--gestalt-ease-base' },
    existing: ['Peer 도구 호출과 메시지', 'Conductor 작업 회차 타임라인'],
  },
  {
    id: 'motion-activity',
    name: '진행 중 표시',
    trigger: '대상이 진행 중 상태로 바뀔 때 시작하고 다른 상태로 바뀌면 멈춘다',
    start: '진행 중 기호와 라벨이 붙은 대상',
    end: '끝나는 상태가 없다. 대상 상태가 바뀌면 기호가 그 상태의 정지 기호로 바뀐다',
    keep: ['대상 배치', '진행 중 라벨', '연결선 색'],
    moving: ['진행 중 기호의 회전', '진행 중 연결선 위를 흐르는 점 하나'],
    reduced:
      '회전과 흐르는 점을 멈춘다. 멈춘 기호와 진행 중 라벨은 그대로 보이고 연결선은 info-fill 실선 색만 남는다',
    replay:
      '1.2초 주기로 끊김 없이 반복한다. 한 화면에 하나만 돌고 진행 중인 대상이 여럿이면 사용자가 보는 대상만 돌고 나머지는 멈춘 기호로 그린다. motion-live 새 행 하이라이트와 겹치면 하이라이트가 끝난 뒤 돈다',
    timing: { duration: '--gestalt-motion-activity', easing: '--gestalt-ease-linear' },
    existing: ['실행 흐름 뷰어(blick)의 진행 중 묶음 제목과 지금 고치는 카드 배지, 진행 중 알약'],
  },
  {
    id: 'motion-ambient',
    name: '장면 배경 흐름',
    trigger: '아이소메트릭 장면이 화면에 들어오면 시작하고 화면 밖으로 나가면 멈춘다',
    start: '연결선 위 정해진 자리에 놓인 토큰과 기지국 전파 호',
    end: '끝나는 상태가 없다. 단계가 바뀌어도 선이 보이는 동안 계속 흐른다',
    keep: ['노드 배치', '연결선 경로', '이름표', '지표 값'],
    moving: ['연결선을 따라 흐르는 토큰(편지, 봉인한 편지, 열쇠, 점)', '전파 호의 깜빡임'],
    reduced:
      '토큰은 렌더러가 놓은 정지 자리(선을 토큰 수보다 하나 많게 나눈 자리)에 그대로 있고 전파 호는 깜빡이지 않고 보인다. 단계 버튼과 상태 전환은 그대로 쓴다',
    replay:
      '3.2초 주기로 끊김 없이 반복하고 선 양 끝 12% 구간에서 흐려진다. 한 선에 토큰은 셋까지다. 단계가 바뀌어 지표 값이 달라지면 그 카드만 1.5초 동안 한 번 깜빡인다(--gestalt-motion-flash)',
    timing: { duration: '--gestalt-motion-ambient', easing: '--gestalt-ease-linear' },
    existing: ['디자인 시스템 문서 사이트의 아이소메트릭 장면 예시'],
  },
];

export const motionById = (id: string): MotionSpec | undefined => MOTIONS.find((m) => m.id === id);
