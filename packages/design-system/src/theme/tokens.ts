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

/** 간격 semantic. 묶음 안(inline)이 묶음 사이(stack)보다 한 단계 작고 섹션 사이는 그보다 크다 */
export const GAP_TOKENS = {
  '--gestalt-gap-inline': ref('--gestalt-space-2'),
  '--gestalt-gap-stack': ref('--gestalt-space-3'),
  '--gestalt-gap-section': ref('--gestalt-space-6'),
} as const;

export const RADIUS_STEPS = {
  '--gestalt-radius-sm': '4px',
  '--gestalt-radius-md': '8px',
  '--gestalt-radius-lg': '12px',
  '--gestalt-radius-full': '999px',
} as const;

/** 모서리 semantic. 버튼, 입력칸, 선택은 control을, 대화상자와 팝오버는 overlay를, 그 밖에 lg 모서리를 쓰는 묶음 상자는 panel을 바로 읽는다 */
export const RADIUS_TOKENS = {
  '--gestalt-radius-control': ref('--gestalt-radius-sm'),
  '--gestalt-radius-card': ref('--gestalt-radius-md'),
  '--gestalt-radius-panel': ref('--gestalt-radius-lg'),
  '--gestalt-radius-overlay': ref('--gestalt-radius-lg'),
  '--gestalt-radius-pill': ref('--gestalt-radius-full'),
} as const;

export const FONT_SIZE_STEPS = {
  '--gestalt-font-size-11': '11px',
  '--gestalt-font-size-12': '12px',
  '--gestalt-font-size-13': '13px',
  '--gestalt-font-size-14': '14px',
  '--gestalt-font-size-16': '16px',
  '--gestalt-font-size-20': '20px',
  '--gestalt-font-size-24': '24px',
} as const;

export const TEXT_TOKENS = {
  '--gestalt-text-caption': ref('--gestalt-font-size-12'),
  '--gestalt-text-body': ref('--gestalt-font-size-14'),
  '--gestalt-text-title': ref('--gestalt-font-size-20'),
} as const;

/** 글꼴 두 벌. 화면마다 sans 스택이 달라 Pretendard 포함 여부가 갈리던 것을 하나로 모은다 */
export const FONT_TOKENS = {
  '--gestalt-font-sans':
    '-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Pretendard",system-ui,sans-serif',
  '--gestalt-font-mono': 'ui-monospace,SFMono-Regular,Menlo,monospace',
} as const;

/**
 * 높이 두 단계와 활성 하나. raised는 표면 위에 한 번 뜬 것, overlay는 화면 위를 덮는 팝오버와 떠 있는 플레이어다.
 * active는 에이전트가 지금 작업하는 자리를 띄운다. 그림자만으로 표시하지 않고 info-subtle 바탕, info-fill 테두리와 같이 쓴다
 */
export const SHADOW_TOKENS = {
  '--gestalt-shadow-raised': '0 1px 3px rgba(0,0,0,.12)',
  '--gestalt-shadow-overlay': '0 8px 24px rgba(0,0,0,.24)',
  '--gestalt-shadow-active':
    '0 0 0 1px var(--gestalt-color-info-fill), var(--gestalt-shadow-overlay)',
} as const;

/** 선 굵기. 점선 패턴은 빈 자리(아직 정해지지 않음) 뜻 하나에만 쓴다 */
export const STROKE_TOKENS = {
  '--gestalt-stroke-thin': '1px',
  '--gestalt-stroke-base': '1.5px',
  '--gestalt-stroke-strong': '2.5px',
  '--gestalt-dash-pending': '4 3',
} as const;

/** component 토큰. 모서리는 semantic 이름이 이미 역할이라 여기 두지 않는다 */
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
  ...FONT_TOKENS,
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
