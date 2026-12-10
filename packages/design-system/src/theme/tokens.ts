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

/** 모서리 역할. 16px 이상은 누르는 큰 카드(card)와 지도(map), 알약(pill)에만 쓴다 */
export const RADIUS_ROLE_TOKENS = {
  '--gestalt-radius-tab': '8px',
  '--gestalt-radius-input': '10px',
  '--gestalt-radius-panel': '12px',
  '--gestalt-radius-dialog': '12px',
  '--gestalt-radius-prompt-card': '14px',
  '--gestalt-radius-card': '20px',
  '--gestalt-radius-map': '22px',
  '--gestalt-radius-pill': '999px',
} as const;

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

const SANS_STACK = FONT_TOKENS['--gestalt-font-sans'];

/**
 * 서체 역할 두 개. heading은 제목, rounded는 버튼과 탭, 알약 같은 컨트롤 글자다. 라벨과 용어는 mono를 그대로 쓴다.
 * 웹 글꼴을 받지 않아서 Pretendard와 SF Pro Rounded가 없는 기기에서는 목록 뒤쪽 시스템 글꼴로 넘어간다
 */
export const FONT_ROLE_TOKENS = {
  '--gestalt-font-heading':
    '"Pretendard",-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo",system-ui,sans-serif',
  '--gestalt-font-rounded': `ui-rounded,"SF Pro Rounded",${SANS_STACK}`,
} as const;

/**
 * 굵기 네 단계. 본문은 regular, 라벨과 강조는 semibold, 제목은 bold, 대문자 라벨은 heavy다.
 * Pretendard 정적 글꼴에는 650과 750 굵기 파일이 없어 브라우저가 가까운 굵기 파일로 그린다
 */
export const WEIGHT_STEP_TOKENS = {
  '--gestalt-weight-regular': '400',
  '--gestalt-weight-semibold': '600',
  '--gestalt-weight-bold': '650',
  '--gestalt-weight-heavy': '750',
} as const;

/** 글자 크기 역할. 크기, 줄 높이, 자간을 한 묶음으로 둔다 */
export const TYPE_TOKENS = {
  '--gestalt-type-caption-size': '11.5px',
  '--gestalt-type-caption-line': '15.5px',
  '--gestalt-type-body-size': '15px',
  '--gestalt-type-body-line': '1.45',
  '--gestalt-type-title-size': '20px',
  '--gestalt-type-title-line': '24px',
  '--gestalt-type-title-tracking': '-0.015em',
  '--gestalt-type-headline-size': '36px',
  '--gestalt-type-headline-line': '41px',
  '--gestalt-type-headline-tracking': '-0.017em',
  '--gestalt-type-display-size': '44px',
  '--gestalt-type-display-line': '47.5px',
  '--gestalt-type-display-tracking': '-0.023em',
  '--gestalt-type-eyebrow-size': '11px',
  '--gestalt-type-eyebrow-weight': ref('--gestalt-weight-heavy'),
  '--gestalt-type-eyebrow-tracking': '0.118em',
  '--gestalt-type-eyebrow-case': 'uppercase',
} as const;

/** 테두리 대신 쓰는 1px 링. border와 달리 상자 크기를 바꾸지 않아 그림자와 한 줄로 겹쳐 쓴다 */
export const RING_TOKENS = {
  '--gestalt-ring': `0 0 0 var(--gestalt-hairline) ${ref('--gestalt-color-line-subtle')}`,
} as const;

export type ShadowTone = 'light' | 'dark';

const ink = (percent: number) =>
  `color-mix(in srgb,var(--gestalt-color-text-primary) ${percent}%,transparent)`;

/**
 * 그림자 네 개. 링은 따로 겹쳐 쓴다(`box-shadow: var(--gestalt-ring), var(--gestalt-shadow-card)`).
 * panel과 tab-active는 링 자리에 밝은 테두리를 스스로 갖고 있어서 링을 겹치지 않는다.
 * 어두운 테마는 취향 캔버스에서 옮긴 값이다. 밝은 테마는 구조를 그대로 두고 검정 대신 글자색을 섞으며
 * 바깥 그림자 불투명도는 어두운 값의 0.3배(퍼센트 정수로 반올림), 흰 테두리는 불투명도를 그대로 두고 글자색으로 바꿔 도출했다
 */
const DARK_SHADOWS = {
  '--gestalt-shadow-card': '0 1px 2px rgba(0,0,0,.3),0 4px 14px rgba(0,0,0,.25)',
  '--gestalt-shadow-raised': '0 2px 6px rgba(0,0,0,.35),0 18px 48px rgba(0,0,0,.5)',
  '--gestalt-shadow-panel':
    '0 0 0 var(--gestalt-hairline) rgba(255,255,255,.06),0 10px 40px rgba(0,0,0,.5)',
  '--gestalt-shadow-tab-active':
    '0 0 0 var(--gestalt-hairline) rgba(255,255,255,.07),0 1px 3px rgba(0,0,0,.35)',
} as const;

export type ShadowToken = keyof typeof DARK_SHADOWS;

export const SHADOW_TONE_TOKENS: Record<ShadowTone, Record<ShadowToken, string>> = {
  dark: DARK_SHADOWS,
  light: {
    '--gestalt-shadow-card': `0 1px 2px ${ink(9)},0 4px 14px ${ink(8)}`,
    '--gestalt-shadow-raised': `0 2px 6px ${ink(11)},0 18px 48px ${ink(15)}`,
    '--gestalt-shadow-panel': `0 0 0 var(--gestalt-hairline) ${ink(6)},0 10px 40px ${ink(15)}`,
    '--gestalt-shadow-tab-active': `0 0 0 var(--gestalt-hairline) ${ink(7)},0 1px 3px ${ink(11)}`,
  },
};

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
  '--gestalt-layer-popover': '30',
  '--gestalt-layer-dialog': '40',
  '--gestalt-dialog-backdrop': 'rgba(0,0,0,.5)',
} as const;

export const DESIGN_TOKENS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(SPACE_STEPS).map(([k, n]) => [k, px(n)])),
  ...GAP_TOKENS,
  ...RADIUS_ROLE_TOKENS,
  ...WEIGHT_STEP_TOKENS,
  ...TYPE_TOKENS,
  ...FONT_TOKENS,
  ...FONT_ROLE_TOKENS,
  ...TINT_TOKENS,
  ...RING_TOKENS,
  ...STROKE_TOKENS,
  ...COMPONENT_TOKENS,
  ...PAPER_TOKENS,
  ...MEDIA_TOKENS,
};

/** `:root{...}` 선언 블록 안에 넣을 문자열 */
export const DESIGN_TOKEN_CSS_VARS = Object.entries(DESIGN_TOKENS)
  .map(([k, val]) => `${k}:${val}`)
  .join(';');
