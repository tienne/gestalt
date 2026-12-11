import {
  ENTER_KEYFRAMES,
  WIDGET_REVEAL_CSS,
  enterMotionCss,
  type EnterRoles,
} from '#design-system/visual/enter-motion.js';
import { STEP_SEC } from './svg.js';
import { SERIES_COUNT } from './svg-extended.js';

/**
 * Video Digest 도식의 정지 상태 CSS. 요약 뷰어와 시각화 문서 사이트가 같이 쓴다.
 * 문서 사이트는 예제 칸 밖으로 규칙이 새지 않게 scope를 붙여 부른다.
 * 채움 자리는 --accent-fill을 읽는다. 밝은 배경에서 글자용 강조색으로 채우면 그 위 글자 대비가 모자라서다.
 */
const RULES: ReadonlyArray<readonly [string, string]> = [
  ['.diagram', 'margin:8px 0'],
  [
    '.dg-scroll',
    'overflow-x:auto;border:1px solid var(--line);border-radius:var(--gestalt-radius-panel);background:var(--gestalt-color-background);padding:8px',
  ],
  ['.dg-svg', 'display:block;max-width:none;--dg-scan-dur:var(--gestalt-duration-fade-up)'],
  ['.dg-svg text', 'fill:var(--fg);font-size:13px;font-family:inherit'],
  ['.dg-svg rect', 'fill:var(--bg);stroke:var(--line)'],
  ['.dg-svg rect.dg-scan', 'fill:var(--accent-fill);stroke:none;opacity:0'],
  ['.dg-svg path,.dg-svg line', 'stroke:var(--muted);fill:none;stroke-width:1.2'],
  [
    '.dg-svg .mm-d0 rect,.dg-svg .dg-head rect',
    'fill:var(--accent-fill);stroke:var(--accent-fill)',
  ],
  [
    '.dg-svg .mm-d0 text,.dg-svg .dg-head text',
    'fill:var(--on-accent);font-size:14px;font-weight:var(--gestalt-weight-semibold)',
  ],
  [
    '.dg-svg .mm-d1 rect,.dg-flow rect,.dg-cycle rect,.dg-timeline rect',
    'stroke:var(--accent-fill)',
  ],
  [
    '.dg-svg rect.dg-cell',
    'fill:var(--gestalt-color-background);stroke:var(--line);stroke-dasharray:4 3',
  ],
  ['.dg-svg .dg-dot', 'fill:var(--accent-fill);stroke:none'],
  ['.dg-svg .dg-when text', 'fill:var(--accent);font-weight:var(--gestalt-weight-semibold)'],
  ['.dg-svg .dg-axis text', 'fill:var(--muted)'],
  ['.dg-svg .dg-arrow', 'fill:var(--muted);stroke:none'],
  [
    '.dg-bar',
    'display:flex;justify-content:flex-end;align-items:center;gap:var(--gestalt-gap-inline);margin-top:4px;font-size:.9em;color:var(--muted)',
  ],
  ['.dg-bar span', 'margin-right:auto'],
  ['.dg-outline', 'margin-top:4px;font-size:.92em'],
  ['.dg-outline summary', 'cursor:pointer;color:var(--muted)'],
  ['.dg-svg .dg-focus rect', 'fill:var(--hl);stroke:var(--accent-fill);stroke-width:2'],
  ['.dg-svg .dg-focus text', 'font-weight:var(--gestalt-weight-semibold)'],
  [
    '.dg-svg .dg-stat-value text',
    'fill:var(--accent);font-size:40px;font-weight:var(--gestalt-weight-semibold)',
  ],
  ['.dg-svg .dg-stat-label rect', 'fill:none;stroke:none'],
  ['.dg-svg .dg-spark circle', 'fill:var(--accent-fill);opacity:.45'],
  ['.dg-svg .dg-picked rect', 'fill:var(--hl);stroke:var(--accent-fill);stroke-width:3'],
  ['.dg-svg .dg-picked text', 'font-weight:var(--gestalt-weight-semibold)'],
  [
    '.dg-svg .dg-check',
    'stroke:var(--accent-fill);stroke-width:2;stroke-linecap:round;stroke-linejoin:round;fill:none',
  ],
  ['.dg-svg .dg-dim', 'opacity:.5'],
  ['.dg-svg .dg-decision polygon', 'fill:var(--bg);stroke:var(--accent-fill);stroke-width:1.5'],
  ['.dg-svg .dg-branch text', 'fill:var(--muted);font-size:var(--gestalt-type-caption-size)'],
  ['.dg-svg rect.dg-lane-alt', 'fill:color-mix(in srgb,var(--muted) 8%,transparent);stroke:none'],
  ['.dg-svg path.dg-lane-line', 'stroke:var(--line);stroke-width:1'],
  ['.dg-svg .dg-lane-label text', 'fill:var(--muted);font-weight:var(--gestalt-weight-semibold)'],
  ['.dg-swimlane rect', 'stroke:var(--accent-fill)'],
  ...Array.from(
    { length: SERIES_COUNT },
    (_, i) => [`.dg-svg .dg-s${i + 1}`, `--dg-c:var(--gestalt-color-series-${i + 1})`] as const,
  ),
  ['.dg-svg path.dg-grid', 'stroke:var(--line);stroke-width:1'],
  [
    '.dg-svg rect.dg-gbusy',
    'fill:color-mix(in srgb,var(--accent-fill) 10%,transparent);stroke:none',
  ],
  ['.dg-svg .dg-gtask rect', 'fill:var(--dg-c);stroke:none'],
  ['.dg-svg .dg-cat rect', 'stroke:var(--accent-fill)'],
  ['.dg-svg .dg-cat text', 'font-weight:var(--gestalt-weight-semibold)'],
  ['.dg-svg .dg-fitem rect', 'fill:none;stroke:none'],
  [
    '.dg-svg .dg-tcell rect',
    'fill:color-mix(in srgb,var(--dg-c) 32%,var(--bg));stroke:var(--dg-c);stroke-width:1',
  ],
  ['.dg-svg .dg-tgroup rect', 'fill:none;stroke:var(--dg-c);stroke-width:1.5'],
  ['.dg-svg .dg-tgroup text', 'font-weight:var(--gestalt-weight-semibold)'],
  // 계열색이 섞인 칸 위라 --muted는 다크에서 대비가 모자랄 수 있다. 글자색은 본문과 같이 두고 글자 크기로 이름과 가른다
  [
    '.dg-svg .dg-tvalue',
    'fill:var(--fg);font-size:var(--gestalt-type-caption-size);font-variant-numeric:tabular-nums',
  ],
  ['.dg-svg path.dg-ribbon', 'fill:var(--dg-c);fill-opacity:.35;stroke:none'],
  ['.dg-svg .dg-snode rect', 'fill:var(--dg-c);stroke:none'],
  ['.dg-svg .dg-snode.dg-sink rect', 'fill:var(--muted)'],
  [
    '.dg-svg .dg-snode text',
    'paint-order:stroke;stroke:var(--bg);stroke-width:3px;stroke-linejoin:round',
  ],
  ['.dg-svg .dg-axis.dg-gtitle text', 'fill:var(--fg);font-weight:var(--gestalt-weight-semibold)'],
  ['.dg-svg .dg-gnote text', 'font-size:11px'],
  [
    '.dg-svg .dg-gbadge rect',
    'fill:color-mix(in srgb,var(--dg-c) 18%,var(--bg));stroke:var(--dg-c)',
  ],
  [
    '.dg-svg .dg-axis.dg-gbadge text',
    'fill:var(--fg);font-size:11px;font-weight:var(--gestalt-weight-semibold)',
  ],
  [
    '.dg-svg .dg-gmark rect',
    'fill:color-mix(in srgb,var(--accent-fill) 8%,transparent);stroke:none',
  ],
  ['.dg-svg .dg-gdot', 'fill:var(--accent-fill);stroke:none'],
  ['.dg-svg .dg-gmark text', 'font-size:var(--gestalt-type-caption-size)'],
];

export function diagramCss(scope = ''): string {
  const pre = (sel: string) =>
    sel
      .split(',')
      .map((x) => scope + x.trim())
      .join(',');
  return RULES.map(([sel, body]) => `${pre(sel)}{${body}}`).join('\n') + '\n';
}

/** 격자 고르기는 스캔 줄 차례(--n)를 따른다. 단계가 다 튀어나온 뒤(pop 길이)에 훑기 시작한다 */
const SCAN_AT = `calc(var(--vs-enter-base,0s) + var(--n,0) * var(--vs-enter-step,${STEP_SEC}s) + var(--gestalt-duration-pop))`;
/** 스캔이 끝나는 자리. 선택 강조와 체크, 흐려지기가 여기서 시작한다 */
const PICK_AT = `calc(var(--vs-enter-base,0s) + var(--n,0) * var(--vs-enter-step,${STEP_SEC}s) + var(--gestalt-duration-pop) + var(--dg-scan-dur))`;

/** 도식 진입 자리. 공용 진입 모션(enter-motion)에 도식 클래스만 잇는다 */
const DIGEST_ENTER_ROLES: EnterRoles = {
  up: '>.conclusion',
  mark: '>.conclusion strong',
  pop: '.dg-step',
  draw: '.dg-svg path.dg-line',
  trail: '.dg-arrow',
  fade: '.dg-dot,.dg-cell,.dg-spark',
  frame: '.dg-when,.dg-axis,.dg-branch,.dg-lane-label',
};

/** 공용 자리에 없는 도식 전용 모션. focus 강조는 세 번만 돌고 격자 고르기는 스캔 줄이 한 번 훑은 뒤 고른 칸을 켠다 */
const DIGEST_ENTER_EXTRA = {
  hide: [
    ['.dg-ribbon,.dg-svg .dg-check', 'opacity:0'],
    ['.dg-svg .dg-picked rect', 'fill:var(--bg);stroke:var(--line);stroke-width:1'],
    ['.dg-svg .dg-picked text', 'font-weight:var(--gestalt-weight-regular)'],
    ['.dg-svg .dg-dim', 'opacity:1'],
  ],
  play: [
    [
      '.dg-focus',
      `animation:dg-ping .8s ease-in-out 3;animation-delay:calc(var(--vs-enter-base,0s) + var(--i,0) * var(--vs-enter-step,${STEP_SEC}s) + var(--gestalt-duration-pop));transform-box:fill-box;transform-origin:center`,
    ],
    [
      '.dg-ribbon',
      `animation:vs-enter-fade var(--gestalt-duration-fade-up) var(--gestalt-ease-base) calc(var(--vs-enter-base,0s) + var(--n,0) * var(--vs-enter-step,${STEP_SEC}s)) backwards`,
    ],
    ['.dg-svg rect.dg-scan', `animation:dg-scan var(--dg-scan-dur) linear ${SCAN_AT} both`],
    [
      '.dg-svg .dg-picked rect',
      `animation:dg-pick var(--gestalt-duration-fade-up) var(--gestalt-ease-base) ${PICK_AT} backwards`,
    ],
    [
      '.dg-svg .dg-check',
      `animation:vs-enter-fade var(--gestalt-duration-guide) var(--gestalt-ease-base) ${PICK_AT} backwards`,
    ],
    [
      '.dg-svg .dg-dim',
      `animation:dg-dim var(--gestalt-duration-fade-up) var(--gestalt-ease-base) ${PICK_AT} backwards`,
    ],
  ],
} as const;

const DIGEST_KEYFRAMES = `@keyframes dg-ping{0%,100%{transform:none}50%{transform:scale(1.08)}}
@keyframes dg-scan{0%{opacity:0;transform:translateX(0)}10%,90%{opacity:.7}100%{opacity:0;transform:translateX(var(--w,0px))}}
@keyframes dg-pick{from{fill:var(--bg);stroke:var(--line);stroke-width:1}}
@keyframes dg-dim{from{opacity:1}}
`;

/**
 * 도식 진입 규칙만. 온보딩은 공용 그림 진입 규칙과 키프레임, 위젯 단계 공개 규칙을 따로 싣기 때문에
 * 그 규칙이 두 번 실리지 않게 이것만 부른다
 */
export function diagramEnterCss(scope = ''): string {
  return (
    enterMotionCss(DIGEST_ENTER_ROLES, {
      scope,
      step: `${STEP_SEC}s`,
      markHeight: '42%',
      extra: DIGEST_ENTER_EXTRA,
    }) + DIGEST_KEYFRAMES
  );
}

/**
 * 도식 진입 모션 전부. 진입 런타임(gestaltEnter)이 카드에 .vs-armed를 붙이면 시작 상태로 숨기고 .vs-play가 붙을 때 차례로 띄운다.
 * 위젯 단계 공개(WIDGET_REVEAL_CSS)도 같이 싣는다. 영상 요약과 렌즈, 문서 사이트의 위젯 런타임도 vs-revealed를 붙여서다.
 * 문서 사이트도 다시 재생 버튼에서 같은 시간표를 쓰려고 scope를 붙여 부른다
 */
export function diagramMotionCss(scope = ''): string {
  return `${ENTER_KEYFRAMES}\n${diagramEnterCss(scope)}${WIDGET_REVEAL_CSS}`;
}
