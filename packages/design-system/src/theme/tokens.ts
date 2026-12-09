import { MEDIA_TOKENS, PAPER_TOKENS } from './fixed-color.js';

/**
 * 테마에 따라 바뀌지 않는 디자인 토큰. 해석기를 거치지 않고 :root에 그대로 깐다.
 * 색은 바탕이 정해진 자리(paper, media)만 여기 들어오고 나머지 색은 해석기 역할이다.
 *
 * 층은 셋이다. primitive는 크기나 숫자 단계 이름이고 화면 코드는 직접 읽지 않는다.
 * semantic은 역할 이름이고 화면 코드가 읽는다. component는 화면 여럿이 같은 결정을 되풀이하는 자리에만 둔다.
 */

/** 간격 primitive. 4px 배수 단계에 배지 안쪽 세로 여백용 2px을 더했다 */
export const SPACE_STEPS = {
  '--gestalt-space-half': 2,
  '--gestalt-space-1': 4,
  '--gestalt-space-2': 8,
  '--gestalt-space-3': 12,
  '--gestalt-space-4': 16,
  '--gestalt-space-6': 24,
  '--gestalt-space-8': 32,
} as const;

export type SpaceStep = keyof typeof SPACE_STEPS;

/**
 * 단계 밖 px 값을 붙일 단계. 가장 가까운 단계로 가고 두 단계 한가운데면 위로 간다.
 * 6px이 8px로, 10px이 12px로 가는 결정이 이 규칙의 한가운데 경우라 다른 값도 같은 규칙을 따른다.
 */
export function spaceStepFor(px: number): SpaceStep {
  let best: SpaceStep = '--gestalt-space-half';
  let bestDiff = Infinity;
  for (const [name, value] of Object.entries(SPACE_STEPS) as [SpaceStep, number][]) {
    const diff = Math.abs(value - px);
    if (diff < bestDiff || (diff === bestDiff && value > SPACE_STEPS[best])) {
      best = name;
      bestDiff = diff;
    }
  }
  return best;
}

const px = (n: number) => `${n}px`;
const ref = (name: string) => `var(${name})`;

/** 간격 역할 이름. 묶음 안(inline)이 묶음 사이(stack)보다 한 단계 작고 섹션 사이는 그보다 크다 */
export const GAP_TOKENS = {
  '--gestalt-gap-inline': ref('--gestalt-space-2'),
  '--gestalt-gap-stack': ref('--gestalt-space-3'),
  '--gestalt-gap-section': ref('--gestalt-space-6'),
} as const;

export const RADIUS_STEPS = {
  '--gestalt-radius-sm': '4px',
  '--gestalt-radius-md': '6px',
  '--gestalt-radius-lg': '12px',
  '--gestalt-radius-full': '999px',
} as const;

/**
 * 모서리 역할 이름 네 개. 버튼, 입력칸, 선택은 control, 카드와 패널, 팝오버, 대화상자는 card, 알약은 pill, 배지와 작은 표식은 badge다.
 * 16px 이상은 두지 않는다
 */
export const RADIUS_TOKENS = {
  '--gestalt-radius-control': ref('--gestalt-radius-md'),
  '--gestalt-radius-card': ref('--gestalt-radius-lg'),
  '--gestalt-radius-pill': ref('--gestalt-radius-full'),
  '--gestalt-radius-badge': ref('--gestalt-radius-sm'),
} as const;

export const FONT_SIZE_STEPS = {
  '--gestalt-font-size-11': '11px',
  '--gestalt-font-size-12': '12px',
  '--gestalt-font-size-13': '13px',
  '--gestalt-font-size-14': '14px',
  '--gestalt-font-size-16': '16px',
  '--gestalt-font-size-20': '20px',
  '--gestalt-font-size-24': '24px',
  '--gestalt-font-size-28': '28px',
  '--gestalt-font-size-40': '40px',
} as const;

export const TEXT_TOKENS = {
  '--gestalt-text-caption': ref('--gestalt-font-size-12'),
  '--gestalt-text-body': ref('--gestalt-font-size-14'),
  '--gestalt-text-title': ref('--gestalt-font-size-20'),
  '--gestalt-text-headline': ref('--gestalt-font-size-28'),
  '--gestalt-text-display': ref('--gestalt-font-size-40'),
} as const;

/** 굵기 세 단계. 본문은 regular, 라벨과 강조는 medium, 제목은 strong이다. 700 이상은 쓰지 않는다 */
export const FONT_WEIGHT_TOKENS = {
  '--gestalt-weight-regular': '400',
  '--gestalt-weight-medium': '510',
  '--gestalt-weight-strong': '590',
} as const;

/** 자간 세 단계. 48px 이상은 display, 20~32px는 title, 15px는 body를 쓴다. 그 밖의 크기는 자간을 두지 않는다 */
export const TRACKING_TOKENS = {
  '--gestalt-tracking-display': '-0.022em',
  '--gestalt-tracking-title': '-0.012em',
  '--gestalt-tracking-body': '-0.011em',
} as const;

export type TrackingToken = keyof typeof TRACKING_TOKENS;

/** 글자 크기(px)에 붙일 자간 토큰. 정한 구간 밖이면 null이다 */
export function trackingFor(px: number): TrackingToken | null {
  if (px >= 48) return '--gestalt-tracking-display';
  if (px >= 20 && px <= 32) return '--gestalt-tracking-title';
  if (px === 15) return '--gestalt-tracking-body';
  return null;
}

/**
 * 반투명 채움. 글자색을 섞으므로 어두운 배경에서는 밝게, 밝은 배경에서는 어둡게 뒤집힌다.
 * 배지와 알약 바탕은 5%, 작은 카드는 2%, 입력칸 테두리는 8%다
 */
export const TINT_TOKENS = {
  '--gestalt-tint-badge': 'color-mix(in srgb, var(--gestalt-color-text-primary) 5%, transparent)',
  '--gestalt-tint-card': 'color-mix(in srgb, var(--gestalt-color-text-primary) 2%, transparent)',
  '--gestalt-tint-input-line':
    'color-mix(in srgb, var(--gestalt-color-text-primary) 8%, transparent)',
} as const;

/** 반투명 채움 비율. 테스트와 문서 견본이 같은 값을 읽는다 */
export const TINT_RATIOS = {
  '--gestalt-tint-badge': 0.05,
  '--gestalt-tint-card': 0.02,
  '--gestalt-tint-input-line': 0.08,
} as const;

/**
 * 글꼴 세 벌. 화면마다 sans 스택이 달라 Pretendard 포함 여부가 갈리던 것을 하나로 모은다.
 * serif는 섹션 제목 같은 큰 디스플레이 글자에만 쓴다. 혼자 열리는 HTML이라 웹 글꼴을 받지 않고 시스템 serif만 고른다.
 * 라틴 글자가 먼저 고르고 한글은 목록 뒤쪽 명조로 넘어간다
 */
export const FONT_TOKENS = {
  '--gestalt-font-sans':
    '-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Pretendard",system-ui,sans-serif',
  '--gestalt-font-mono': 'ui-monospace,SFMono-Regular,Menlo,monospace',
  '--gestalt-font-serif':
    '"New York",ui-serif,"Iowan Old Style","Apple Garamond",Georgia,"AppleMyungjo","Nanum Myeongjo","Noto Serif KR","Noto Serif CJK KR","Noto Serif",serif',
} as const;

/**
 * 깊이는 표면 단계와 헤어라인 테두리로 나누고 바깥 그림자는 overlay 하나만 둔다. overlay는 화면 위를 덮는 팝오버와
 * 대화상자에만 쓴다. 기능 그룹 화면의 떠 있는 컨트롤과 시트도 테두리로 나눈다. edge는 border를 둘 수 없는 자리(종이 쪽, 캔버스 보드)에 안쪽으로 긋는 헤어라인이다.
 * active는 에이전트가 지금 작업하는 자리를 띄운다. 그림자만으로 표시하지 않고 info-subtle 바탕, info-fill 테두리와 같이 쓴다
 */
export const SHADOW_TOKENS = {
  '--gestalt-shadow-overlay': '0 8px 24px rgba(0,0,0,.24)',
  '--gestalt-shadow-edge': 'inset 0 0 0 var(--gestalt-hairline) var(--gestalt-color-line-subtle)',
  '--gestalt-shadow-active': '0 0 0 var(--gestalt-hairline) var(--gestalt-color-info-fill)',
} as const;

/** 선 굵기. 점선 패턴은 빈 자리(아직 정해지지 않음) 뜻 하나에만 쓴다 */
export const STROKE_TOKENS = {
  '--gestalt-hairline': '1px',
  '--gestalt-stroke-thin': '1px',
  '--gestalt-stroke-base': '1.5px',
  '--gestalt-stroke-strong': '2.5px',
  '--gestalt-dash-pending': '4 3',
} as const;

/** component 토큰. 모서리는 역할 이름이 이미 쓰임새를 말해서 여기 두지 않는다 */
export const COMPONENT_TOKENS = {
  '--gestalt-control-height': '28px',
  '--gestalt-control-pressed-bg': 'var(--gestalt-color-accent-fill)',
  '--gestalt-focus-ring': '2px solid var(--gestalt-color-focus)',
  '--gestalt-popover-shadow': ref('--gestalt-shadow-overlay'),
  '--gestalt-layer-popover': '30',
  '--gestalt-layer-dialog': '40',
  '--gestalt-dialog-backdrop': 'rgba(0,0,0,.5)',
} as const;

export const DESIGN_TOKENS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(SPACE_STEPS).map(([k, n]) => [k, px(n)])),
  ...GAP_TOKENS,
  ...RADIUS_STEPS,
  ...RADIUS_TOKENS,
  ...FONT_SIZE_STEPS,
  ...TEXT_TOKENS,
  ...FONT_WEIGHT_TOKENS,
  ...TRACKING_TOKENS,
  ...FONT_TOKENS,
  ...TINT_TOKENS,
  ...SHADOW_TOKENS,
  ...STROKE_TOKENS,
  ...COMPONENT_TOKENS,
  ...PAPER_TOKENS,
  ...MEDIA_TOKENS,
};

/** `:root{...}` 선언 블록 안에 넣을 문자열 */
export const DESIGN_TOKEN_CSS_VARS = Object.entries(DESIGN_TOKENS)
  .map(([k, val]) => `${k}:${val}`)
  .join(';');
