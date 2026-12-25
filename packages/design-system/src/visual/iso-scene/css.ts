import { BADGE_PAIR_GAP } from './layout.js';

/**
 * 아이소메트릭 장면 스타일. 여러 화면이 같이 싣는 VISUAL_CSS와 따로 둔다.
 * 면 그늘과 딱딱한 그림자는 이 장면에만 필요한 표현이라 장면을 쓰는 화면만 이 CSS를 싣는다.
 *
 * 면 색은 노드마다 `--iso-c`(계열 색이나 상태 색) 하나에서 나온다. 윗면은 바탕색과 섞어 옅게 만든 뒤 밝기 바닥을 두고
 * 옆면은 윗면에서 밝기만 내린다. 그래서 밝은 테마와 어두운 테마 모두 윗면이 가장 밝고 오른쪽 앞면이 가장 어둡다.
 */

const v = (role: string) => `var(--gestalt-color-${role})`;

const DERIVE = `--iso-top:oklch(from color-mix(in oklab,var(--iso-c) 38%,${v('surface-0')}) max(l,.62) c h);--iso-sl:oklch(from var(--iso-top) calc(l - .07) c h);--iso-sr:oklch(from var(--iso-top) calc(l - .2) c h)`;

/**
 * 상대 색(oklch from)을 못 읽는 브라우저용 기본값. 사용자 정의 속성은 어떤 값이든 받아서 같은 규칙에 두 번 적어도
 * 뒤 값이 이기고 fill에 대입될 때 무효가 되어 검정으로 떨어진다. 그래서 기본값을 먼저 두고 상대 색은 @supports 안에서만 덮는다.
 * 밝기를 직접 못 내리니 옆면은 계열 색을 더 진하게 섞어 윗면과 구분만 한다.
 */
const DERIVE_FALLBACK = `--iso-top:color-mix(in oklab,var(--iso-c) 38%,${v('surface-0')});--iso-sl:color-mix(in oklab,var(--iso-c) 60%,${v('surface-0')});--iso-sr:color-mix(in oklab,var(--iso-c) 82%,${v('surface-0')})`;

const DERIVED = '.iso-node,.iso-plinth,.iso-link,.iso-badge,.iso-tag,.iso-metric,.iso-legend li';

const TONE_ROLES: [string, string][] = [
  ['1', 'series-1'],
  ['2', 'series-2'],
  ['3', 'series-3'],
  ['4', 'series-4'],
  ['5', 'series-5'],
  ['6', 'series-6'],
  ['success', 'success-fill'],
  ['warning', 'warning-fill'],
  ['danger', 'danger-fill'],
  ['info', 'info-fill'],
  ['accent', 'accent-fill'],
  ['neutral', 'line-strong'],
];

const MARKS = ['success', 'warning', 'danger', 'info'] as const;

export const ISO_SCENE_CSS = `
.iso-scene{--iso-ink:${v('text-primary')};--iso-c:${v('line-strong')}}
.iso-stage-wrap{min-width:0;overflow-x:auto}
.iso-svg{display:block;width:100%;height:auto;margin-inline:auto}
.iso-stage{fill:${v('surface-1')}}
.iso-dts .iso-stage{fill:var(--gestalt-color-sheet,${v('surface-1')})}
.iso-grid-line{fill:none;stroke:${v('line-subtle')};stroke-width:.6}
.iso-wks .iso-grid-line{opacity:.55}
${TONE_ROLES.map(([k, r]) => `.iso-tone-${k}{--iso-c:${v(r)}}`).join('')}
${DERIVED}{${DERIVE_FALLBACK}}
.iso-slot,.iso-win{fill:var(--iso-sr)}
@supports (color:oklch(from currentColor l c h)){${DERIVED}{${DERIVE}}.iso-slot{fill:oklch(from var(--iso-sl) calc(l - .3) c h)}.iso-win{fill:oklch(from var(--iso-sl) calc(l - .24) c h)}}
.iso-plinth{--iso-c:${v('line-strong')}}
.iso-node.is-pwned{--iso-c:${v('danger-fill')}}
.iso-top{fill:var(--iso-top)}
.iso-side{fill:var(--iso-sl)}
.iso-shade{fill:var(--iso-sr);stroke:var(--iso-sr);stroke-width:.5}
.iso-edge{fill:none;stroke:var(--iso-ink);stroke-width:var(--gestalt-stroke-base);stroke-linejoin:round;stroke-linecap:round}
.iso-top.iso-edge{fill:var(--iso-top)}
.iso-thin{stroke-width:var(--gestalt-stroke-thin);opacity:.5}
.iso-dts .iso-hull{stroke-width:var(--gestalt-stroke-thin)}
.iso-lattice{fill:none;stroke:var(--iso-ink);stroke-width:var(--gestalt-stroke-base);stroke-linecap:round}
.iso-wave{fill:none;stroke:var(--iso-c);stroke-width:var(--gestalt-stroke-strong);stroke-linecap:round}
.iso-led,.iso-g-led{fill:${v('success-fill')}}
.iso-ghost{fill:color-mix(in oklab,${v('surface-0')} 50%,transparent);stroke:${v('line-strong')};stroke-width:var(--gestalt-stroke-base);stroke-dasharray:var(--gestalt-dash-pending)}
.iso-plate{display:none;fill:${v('success-subtle')};stroke:${v('success-fill')};stroke-width:var(--gestalt-stroke-strong);stroke-linejoin:round}
.iso-node.is-on>.iso-plate{display:inline}
.iso-node.is-warn .iso-edge{stroke:${v('danger-text')}}
.iso-node.is-warn .iso-wave,.iso-node.is-pwned .iso-wave{stroke:${v('danger-text')}}
.iso-g-line{fill:none;stroke:var(--iso-ink);stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.iso-g-fill{fill:var(--iso-top)}
.iso-g-deep{fill:var(--iso-c)}
.iso-g-ink{fill:var(--iso-ink)}
.iso-stand .iso-g-line{stroke-width:1.4}
.iso-badge{display:none}
.iso-badge-bg{fill:${v('surface-0')};stroke:var(--iso-ink);stroke-width:var(--gestalt-stroke-base)}
.iso-b-shield,.iso-b-lock{--iso-c:${v('success-fill')}}
.iso-b-pwned,.iso-b-warn{--iso-c:${v('danger-fill')}}
.iso-node.is-shield>.iso-b-shield,.iso-node.is-lock>.iso-b-lock,.iso-node.is-pwned>.iso-b-pwned,.iso-node.is-warn:not(.is-pwned)>.iso-b-warn,.iso-link.is-lock>.iso-b-lock{display:inline}
.iso-node.is-shield.is-lock>.iso-b-lock{transform:translate(-${BADGE_PAIR_GAP}px,0)}
.iso-t{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);font-weight:var(--gestalt-weight-semibold);fill:var(--iso-ink)}
.iso-face{font-weight:var(--gestalt-weight-bold);opacity:.8}
.iso-tag-bg{fill:${v('surface-0')};stroke:var(--iso-ink);stroke-width:var(--gestalt-stroke-base)}
.iso-tag-shadow{fill:var(--iso-ink)}
.iso-bar-track{fill:${v('line-subtle')}}
.iso-bar{fill:${v('success-fill')}}
${MARKS.map((m) => `.iso-mark-${m}>.iso-tag-bg{stroke:${v(`${m}-text`)}}.iso-mark-${m}>.iso-tag-shadow{fill:${v(`${m}-text`)}}.iso-mark-${m}>.iso-t{fill:${v(`${m}-text`)}}.iso-mark-${m}{--iso-c:${v(`${m}-fill`)}}`).join('')}
.iso-tags.is-on .iso-name>.iso-tag-bg{stroke:${v('success-text')}}
.iso-tags.is-on .iso-name>.iso-tag-shadow{fill:${v('success-text')}}
.iso-tags.is-pwned .iso-name>.iso-tag-bg,.iso-tags.is-warn .iso-name>.iso-tag-bg{stroke:${v('danger-text')}}
.iso-tags.is-pwned .iso-name>.iso-tag-shadow,.iso-tags.is-warn .iso-name>.iso-tag-shadow{fill:${v('danger-text')}}
.iso-link-line{fill:none;stroke:var(--iso-ink);stroke-width:var(--gestalt-stroke-strong);stroke-linejoin:round;stroke-linecap:round}
.iso-arrow{fill:var(--iso-ink)}
.iso-link.is-dashed .iso-link-line{stroke:${v('text-secondary')};stroke-width:var(--gestalt-stroke-base);stroke-dasharray:var(--gestalt-dash-pending)}
.iso-link.is-dashed .iso-arrow{fill:${v('text-secondary')}}
${MARKS.map((m) => `.iso-link.iso-tone-${m} .iso-link-line{stroke:${v(`${m}-text`)}}.iso-link.iso-tone-${m} .iso-arrow{fill:${v(`${m}-text`)}}`).join('')}
.iso-link.iso-tone-accent .iso-link-line{stroke:${v('accent-fill')}}.iso-link.iso-tone-accent .iso-arrow{fill:${v('accent-fill')}}
.iso-tok-bg{fill:${v('surface-0')};stroke:var(--iso-ink);stroke-width:var(--gestalt-stroke-thin)}
.iso-tok-dot{fill:var(--iso-c);stroke:var(--iso-ink);stroke-width:var(--gestalt-stroke-thin)}
.iso-panel-bg{fill:${v('surface-0')};stroke:var(--iso-ink);stroke-width:var(--gestalt-stroke-base)}
.iso-ptitle{font-weight:var(--gestalt-weight-bold)}
.iso-pnum{fill:${v('text-secondary')}}
.iso-pline-bg{fill:transparent}
${MARKS.map((m) => `.iso-pline.is-mark.iso-pmark-${m}>.iso-pline-bg{fill:${v(`${m}-subtle`)};stroke:${v(`${m}-text`)};stroke-width:var(--gestalt-stroke-thin)}.iso-pline.is-mark.iso-pmark-${m}>.iso-t{fill:${v(`${m}-text`)}}`).join('')}
.iso-hide{opacity:0;visibility:hidden}
.iso-node,.iso-tags,.iso-link,.iso-panel,.iso-tag{transition:opacity var(--gestalt-duration-guide) var(--gestalt-ease-guide),visibility var(--gestalt-duration-guide)}
.iso-metrics{display:flex;flex-wrap:wrap;gap:var(--gestalt-space-2)}
.iso-metric{position:relative;display:grid;grid-template-columns:auto 1fr;align-items:center;column-gap:var(--gestalt-space-2);min-width:9em;padding:var(--gestalt-space-2) var(--gestalt-space-3);background:${v('surface-0')};border:var(--gestalt-stroke-base) solid var(--iso-ink);border-bottom-width:calc(var(--gestalt-stroke-strong) + var(--gestalt-stroke-base));border-radius:var(--gestalt-radius-input);overflow:hidden}
.iso-metric::before{content:"";position:absolute;inset:0 auto 0 0;width:0;background:${v('success-fill')}}
.iso-metric.is-changed::before{width:var(--gestalt-space-1)}
.iso-metric.iso-mark-danger.is-changed::before{background:${v('danger-fill')}}
.iso-metric.iso-mark-danger.is-changed .iso-m-value{color:${v('danger-text')}}
.iso-mini{width:1.6em;height:1.6em;grid-row:span 2}
.iso-m-label{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);color:${v('text-secondary')};text-transform:uppercase;letter-spacing:.04em}
.iso-m-value{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-title-size);font-weight:var(--gestalt-weight-bold);font-variant-numeric:tabular-nums}
.iso-metric:not(:has(.iso-mini)) .iso-m-label,.iso-metric:not(:has(.iso-mini)) .iso-m-value{grid-column:1 / -1}
.iso-legend{display:flex;flex-wrap:wrap;gap:var(--gestalt-space-2) var(--gestalt-space-4);margin:0;padding:0;list-style:none;font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);color:${v('text-secondary')}}
.iso-legend li{display:flex;align-items:center;gap:var(--gestalt-space-1)}
.iso-key{width:.8em;height:.8em;border-radius:var(--gestalt-radius-pill);background:var(--iso-c);border:var(--gestalt-stroke-thin) solid var(--iso-ink)}
.iso-key-glyph{width:1.4em;height:1.4em}
.iso-node.is-on>.iso-plate{animation:iso-pop var(--gestalt-duration-pop) var(--gestalt-ease-pop)}
.iso-metric.is-flash{animation:iso-flash var(--gestalt-motion-flash) var(--gestalt-ease-base)}
.iso-wave{animation:iso-wave var(--gestalt-motion-ambient) var(--gestalt-ease-linear) infinite;animation-delay:calc(var(--i) * var(--gestalt-motion-stagger) * 4)}
@keyframes iso-pop{from{opacity:0}to{opacity:1}}
@keyframes iso-flash{0%,40%{background:${v('success-subtle')}}100%{background:${v('surface-0')}}}
@keyframes iso-wave{0%{opacity:0}30%{opacity:1}80%,100%{opacity:0}}
@media (prefers-reduced-motion:reduce){:root:not([data-gestalt-motion="full"]) .iso-scene *{animation:none!important;transition:none!important}}
@media print{.iso-scene *{animation:none!important}.iso-wave{opacity:1}.iso-stage-wrap{overflow:visible}.iso-svg{min-width:0!important}}
`;
