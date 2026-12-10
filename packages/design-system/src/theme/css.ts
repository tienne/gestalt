import { colorCssText, resolveColorTheme } from './color.js';
import { MOTION_TOKENS } from './motion.js';
import { DESIGN_TOKEN_CSS_VARS, SHADOW_TONE_TOKENS, type ShadowTone } from './tokens.js';

/**
 * 공통 시각화 CSS. 색은 `--gestalt-color-*`만 읽는다. 기본 테마 값을 :root에 깔아 두어서
 * 스크립트가 돌지 않는 정지 HTML도 차콜과 시안으로 읽힌다.
 */

const v = (role: string) => `var(--gestalt-color-${role})`;

export const MOTION_CSS_VARS = Object.entries(MOTION_TOKENS)
  .map(([k, val]) => `${k}:${val}`)
  .join(';');

/** 테마 밝기별 그림자 선언. 색 테마를 까는 블록마다 그 밝기로 같이 넣는다 */
export function shadowCssVars(tone: ShadowTone): string {
  return Object.entries(SHADOW_TONE_TOKENS[tone])
    .map(([k, val]) => `${k}:${val}`)
    .join(';');
}

export function defaultThemeCss(selector = ':root'): string {
  const theme = resolveColorTheme();
  return `${selector}{${colorCssText(theme)};${MOTION_CSS_VARS};${DESIGN_TOKEN_CSS_VARS};${shadowCssVars(theme.tone)}}`;
}

/**
 * Digest와 Lens가 원래 쓰던 변수(--bg, --fg, --accent …)를 Gestalt 역할에 잇는다. 제품 CSS를 다시 쓰지 않고
 * 변수 이름만 이어서 기존 규칙과 SVG 클래스가 그대로 동작한다.
 * 옛 이름은 여기 한 곳에서만 잇는다. 구조도와 다이어리가 같은 이름을 다른 값으로 다시 이으면 --card 하나가
 * 화면마다 다른 색이 돼서, 다른 뜻이 필요하면 새 이름(--chip-soft)을 더하거나 역할 변수를 바로 읽는다
 */
export const DIGEST_VAR_BRIDGE = [
  `--bg:${v('surface-0')}`,
  `--fg:${v('text-primary')}`,
  `--muted:${v('text-secondary')}`,
  `--line:${v('line-subtle')}`,
  `--card:${v('surface-1')}`,
  `--accent:${v('accent-text')}`,
  `--accent-fill:${v('accent-fill')}`,
  `--on-accent:${v('on-accent')}`,
  `--warn:${v('warning-text')}`,
  `--chip:${v('surface-2')}`,
  `--chip-soft:color-mix(in srgb,${v('text-primary')} 6%,${v('surface-1')})`,
  `--hl:${v('highlight')}`,
].join(';');

/**
 * 상태 배지 한 모양. 바탕은 글자색 5% 반투명으로 살짝만 채우고 역할 글자색과 같은 색 테두리로 구분한다.
 * 색만으로 상태를 가르지 않도록 배지 안에는 늘 상태 이름 글자를 둔다
 */
export const BADGE_CSS =
  `.vs-badge{display:inline-flex;align-items:center;gap:var(--gestalt-space-1);font-size:var(--gestalt-type-caption-size);font-weight:var(--gestalt-weight-semibold);line-height:1.5;padding:0 var(--gestalt-space-2);border-radius:var(--gestalt-radius-pill);border:var(--gestalt-stroke-thin) solid currentColor;background:var(--gestalt-tint-badge);white-space:nowrap}` +
  `.vs-badge-neutral{color:${v('text-secondary')}}` +
  (['info', 'success', 'warning', 'danger'] as const)
    .map((k) => `.vs-badge-${k}{color:${v(`${k}-text`)}}`)
    .join('');

/**
 * 카드. 따로 열고 닫히는 묶음에만 쓴다. 테두리는 카드 바깥 한 줄뿐이고 안쪽은 간격으로만 가른다.
 * 카드 안 간격(space-2)이 카드 사이 간격(space-3)보다 한 단계 작다.
 * 접기 카드는 details.vs-card로 쓰고 열림 표시는 summary 오른쪽 꺾쇠가 돌아가는 것으로 보인다
 */
export const CARD_CSS =
  `.vs-card{border:var(--gestalt-stroke-thin) solid ${v('line-subtle')};border-radius:var(--gestalt-radius-panel);padding:var(--gestalt-space-3);background:${v('surface-1')};overflow-wrap:anywhere}` +
  `.vs-card+.vs-card{margin-top:var(--gestalt-gap-stack)}` +
  `.vs-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:var(--gestalt-gap-stack)}` +
  `.vs-cards>.vs-card{margin:0}` +
  `.vs-card.is-accent{border-color:${v('line-strong')};box-shadow:inset var(--gestalt-space-1) 0 0 ${v('line-strong')}}` +
  `details.vs-card>summary{display:flex;justify-content:space-between;align-items:center;gap:var(--gestalt-gap-inline);cursor:pointer;font-weight:var(--gestalt-weight-semibold);list-style:none}` +
  `details.vs-card>summary::-webkit-details-marker{display:none}` +
  `details.vs-card>summary::after{content:"";flex:none;width:var(--gestalt-space-2);height:var(--gestalt-space-2);border-right:var(--gestalt-stroke-base) solid ${v('text-secondary')};border-bottom:var(--gestalt-stroke-base) solid ${v('text-secondary')};transform:translateY(-25%) rotate(45deg)}` +
  `details.vs-card[open]>summary{margin-bottom:var(--gestalt-gap-inline)}` +
  `details.vs-card[open]>summary::after{transform:translateY(25%) rotate(-135deg)}`;

/**
 * 표. 목록 칸이라 행 사이 구분선 한 줄로만 가른다.
 * is-grid는 행과 열을 같이 읽어야 하는 표(대조표, 마크다운 표)에만 붙여 칸마다 닫는다. is-compact는 칸 여백을 한 단계 줄인다
 */
export const TABLE_CSS =
  `.vs-table{border-collapse:collapse;font-size:var(--gestalt-type-body-size)}` +
  `.vs-table th,.vs-table td{padding:var(--gestalt-space-2) var(--gestalt-space-3);border-bottom:var(--gestalt-stroke-thin) solid ${v('line-subtle')};text-align:left}` +
  `.vs-table thead th{color:${v('text-secondary')};font-size:var(--gestalt-type-caption-size);font-weight:var(--gestalt-weight-semibold)}` +
  `.vs-table tbody tr:has(a):hover td,.vs-table tbody tr:focus-within td{background:${v('surface-1')}}` +
  `.vs-table.is-compact th,.vs-table.is-compact td{padding:var(--gestalt-space-1) var(--gestalt-space-2)}` +
  `.vs-table.is-grid th,.vs-table.is-grid td{border:var(--gestalt-stroke-thin) solid ${v('line-subtle')}}` +
  `.vs-table.is-grid thead th{background:${v('surface-1')};color:${v('text-primary')}}`;

/**
 * 탭. 선택은 클래스가 아니라 aria-selected(탭 목록)나 aria-current(주소로 바뀌는 탭 링크)로 표시하고 아래 강조선으로 보인다
 */
export const TAB_CSS =
  `.vs-tabs{display:flex;flex-wrap:wrap;gap:var(--gestalt-space-half)}` +
  `.vs-tabs>[role="tab"],.vs-tabs>a{border:0;border-bottom:var(--gestalt-stroke-strong) solid transparent;background:none;color:${v('text-secondary')};padding:var(--gestalt-space-2) var(--gestalt-space-3);font:inherit;font-family:var(--gestalt-font-rounded);text-decoration:none;cursor:pointer}` +
  `.vs-tabs>[aria-selected="true"],.vs-tabs>[aria-current="page"]{color:${v('text-primary')};border-bottom-color:var(--gestalt-control-pressed-bg);font-weight:var(--gestalt-weight-semibold)}`;

/** 세 화면(영상 요약과 렌즈, 로컬 PR, 컨덕터)이 같이 싣는 배지, 카드, 표, 탭 */
export const SHARED_COMPONENT_CSS = `${BADGE_CSS}${CARD_CSS}${TABLE_CSS}${TAB_CSS}`;

export const VISUAL_CSS = `
.vs-fig{margin:0;padding:16px;border:1px solid ${v('line-subtle')};border-radius:var(--gestalt-radius-panel);background:${v('surface-0')};color:${v('text-primary')};font:var(--gestalt-type-body-size)/var(--gestalt-type-body-line) var(--gestalt-font-sans);display:flex;flex-direction:column;gap:var(--gestalt-gap-stack);min-width:0}
.vs-fig:focus-visible,.vs-fig [tabindex]:focus-visible,.vs-fig button:focus-visible,.vs-fig a:focus-visible{outline:2px solid ${v('focus')};outline-offset:2px}
.vs-title{font-family:var(--gestalt-font-heading);font-weight:var(--gestalt-weight-bold)}
.vs-body{min-width:0;overflow-x:auto}
.vs-cap,.vs-src,.vs-axis{margin:0;font-size:var(--gestalt-type-caption-size);color:${v('text-secondary')}}
.vs-src a{color:${v('accent-text')}}
.vs-muted{color:${v('text-secondary')}}
.vs-h{margin:0 0 8px;font-family:var(--gestalt-font-heading);font-size:var(--gestalt-type-body-size)}
.vs-ctl{display:flex;align-items:center;gap:var(--gestalt-gap-inline);flex-wrap:wrap}
.vs-ctl button,.vs-live-ctl button{font:inherit;color:${v('text-primary')};background:${v('surface-1')};border:1px solid ${v('line-subtle')};border-radius:var(--gestalt-radius-input);font-family:var(--gestalt-font-rounded);padding:6px 12px;min-height:36px;cursor:pointer}
.vs-ctl button[aria-disabled="true"]{opacity:.45;cursor:default}
.vs-pos{font-size:var(--gestalt-type-body-size);color:${v('text-secondary')};font-variant-numeric:tabular-nums}
[data-at],[data-focus-at],.vs-strike{transition:opacity var(--gestalt-duration-base,200ms) var(--gestalt-ease-base,ease),transform var(--gestalt-duration-base,200ms) var(--gestalt-ease-base,ease),background-color var(--gestalt-duration-color,150ms) var(--gestalt-ease-color,ease),fill var(--gestalt-duration-color,150ms) var(--gestalt-ease-color,ease)}
.vs-off{opacity:.1;transform:translateY(4px)}
svg .vs-off{transform:none}
.vs-stat{display:flex;flex-direction:column;gap:4px}
.vs-stat-v{font-size:var(--gestalt-type-display-size);line-height:var(--gestalt-type-display-line);letter-spacing:var(--gestalt-type-display-tracking);color:${v('text-primary')};font-variant-numeric:tabular-nums}
.vs-stat-v small,.vs-big small,.sl-num small{font-size:.45em;margin-left:4px;color:${v('text-primary')}}
.vs-big b{font-size:var(--gestalt-type-display-size);letter-spacing:var(--gestalt-type-display-tracking);line-height:1;color:${v('text-primary')}}
.vs-big p{margin:6px 0 0}
.vs-bars{display:flex;flex-direction:column;gap:var(--gestalt-gap-inline)}
.vs-bar-row{display:grid;grid-template-columns:minmax(64px,auto) 1fr auto;gap:var(--gestalt-gap-inline);align-items:center}
.vs-bar-l{font-size:var(--gestalt-type-body-size)}
.vs-bar-t{height:14px;background:${v('surface-1')};border-radius:var(--gestalt-radius-pill);overflow:hidden}
.vs-bar{display:block;height:100%;background:${v('text-secondary')};border-radius:var(--gestalt-radius-pill)}
.vs-bar-row.is-focus .vs-bar,.vs-bar-row.vs-focus .vs-bar{background:${v('accent-fill')}}
.vs-bar-row.is-focus .vs-bar-l,.vs-bar-row.vs-focus .vs-bar-l{font-weight:var(--gestalt-weight-bold)}
.vs-bar-v{font-size:var(--gestalt-type-body-size);font-variant-numeric:tabular-nums;min-width:3em;text-align:right}
.vs-cols{display:flex;align-items:flex-end;gap:14px;height:calc(var(--vs-h) + 48px)}
.vs-col{display:flex;flex-direction:column;align-items:center;gap:4px;flex:1}
.vs-col-bar{width:100%;max-width:48px;background:${v('series-2')};border-radius:var(--gestalt-radius-tab) var(--gestalt-radius-tab) 0 0}
.vs-col-bar.is-last{background:${v('series-1')}}
.vs-svg{display:block;width:100%;height:auto;max-width:640px}
.vs-svg text{fill:${v('text-primary')};font-size:var(--gestalt-type-caption-size);font-family:inherit}
.vs-svg .vs-tick{fill:${v('text-secondary')};font-size:var(--gestalt-type-caption-size)}
.vs-svg .vs-grid{stroke:${v('line-subtle')}}
${[1, 2, 3, 4, 5, 6].map((n) => `.vs-s${n}{--vs-c:${v(`series-${n}`)}}`).join('')}
.vs-svg polyline{stroke:var(--vs-c);stroke-width:var(--gestalt-stroke-strong)}
.vs-svg g[class^="vs-s"]>circle,.vs-svg g[class^="vs-s"]>rect,.vs-svg g[class^="vs-s"]>path{fill:var(--vs-c);stroke:var(--vs-c)}
.vs-svg .vs-stroke-only{fill:none!important;stroke-width:var(--gestalt-stroke-strong)}
.vs-svg .vs-ring{fill:${v('surface-0')}!important;stroke-width:var(--gestalt-stroke-strong)}
.vs-svg .vs-end{font-weight:var(--gestalt-weight-bold)}
.vs-band rect{fill:${v('highlight')};opacity:0}
.vs-band text{fill:${v('text-secondary')};opacity:0}
.vs-band.vs-focus rect,.vs-band.vs-focus text{opacity:1}
[data-vs]:not([data-vs-current]) .vs-band:last-of-type rect{opacity:1}
.vs-legend{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:var(--gestalt-gap-inline) 14px;font-size:var(--gestalt-type-caption-size)}
.vs-legend li{display:flex;align-items:center;gap:var(--gestalt-gap-inline)}
.vs-legend svg line{stroke:var(--vs-c);stroke-width:var(--gestalt-stroke-strong)}
.vs-key{width:12px;height:12px;border-radius:var(--gestalt-radius-tab);background:var(--vs-c)}
.vs-donut{position:relative;width:180px;height:180px}
.vs-donut svg{width:180px;height:180px}
.vs-donut-track{fill:none;stroke:${v('surface-1')};stroke-width:22}
.vs-donut-arc{fill:none;stroke:${v('series-1')};stroke-width:22;transition:stroke-dasharray var(--gestalt-duration-fade-up,400ms) var(--gestalt-ease-base,ease)}
.vs-donut-c{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:2px}
.vs-donut-c b{font-size:var(--gestalt-type-headline-size);letter-spacing:var(--gestalt-type-headline-tracking);font-variant-numeric:tabular-nums}
.vs-donut-l{margin:0}
${CARD_CSS}
.vs-card h4{margin:0 0 6px}
.vs-card dl{display:grid;grid-template-columns:auto 1fr;gap:4px var(--gestalt-gap-stack);margin:0;font-size:var(--gestalt-type-body-size)}
.vs-card dt{color:${v('text-secondary')}}.vs-card dd{margin:0}
.vs-dots{display:grid;grid-template-columns:repeat(10,16px);gap:4px}
.vs-dot{width:16px;height:16px;border-radius:50%;border:1.5px solid ${v('text-secondary')}}
.vs-dot.is-on{background:${v('series-1')};border-color:${v('series-1')}}
.vs-dot.vs-off{opacity:1;transform:none;background:transparent;border-color:${v('text-secondary')}}
.vs-dots-l{margin:0}
.vs-layers{display:flex;flex-direction:column;gap:4px}
.vs-layer{display:flex;justify-content:space-between;gap:var(--gestalt-gap-stack);padding:8px 12px;border:1px solid ${v('line-subtle')};border-radius:var(--gestalt-radius-panel);background:${v('surface-1')}}
.vs-layer.vs-focus{background:${v('highlight')};border-color:${v('accent-fill')};font-weight:var(--gestalt-weight-bold)}
.vs-layer.vs-focus::before{content:"현재";font-size:var(--gestalt-type-caption-size);color:${v('on-accent')};background:${v('accent-fill')};padding:0 6px;border-radius:var(--gestalt-radius-pill);margin-right:auto;order:-1}
.vs-groups{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:var(--gestalt-gap-stack)}
.vs-group{display:flex;flex-direction:column;gap:var(--gestalt-gap-inline);height:100%;box-sizing:border-box;padding:12px 14px;border:1px solid ${v('line-subtle')};border-top:3px solid var(--vs-c);border-radius:var(--gestalt-radius-panel);background:${v('surface-1')};color:${v('text-primary')};text-decoration:none}
a.vs-group:hover{border-color:var(--vs-c)}
a.vs-group:focus-visible{outline:var(--gestalt-stroke-strong) solid ${v('focus')};outline-offset:2px}
.vs-group-h{display:flex;align-items:center;gap:var(--gestalt-gap-inline)}
.vs-group-n{flex:none;display:grid;place-items:center;width:24px;height:24px;border:var(--gestalt-stroke-strong) solid var(--vs-c);border-radius:var(--gestalt-radius-tab);font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);font-weight:var(--gestalt-weight-bold)}
.vs-group-when{font-size:var(--gestalt-type-body-size);color:${v('text-secondary')}}
.vs-group-chips{display:flex;flex-wrap:wrap;gap:4px}
.vs-group-chip{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);padding:0 8px;border-radius:var(--gestalt-radius-pill);background:color-mix(in srgb,var(--vs-c) 13%,transparent)}
.vs-scale{display:grid;grid-template-columns:1fr 1fr;gap:var(--gestalt-gap-stack);position:relative;padding-top:18px}
.vs-beam{position:absolute;top:6px;left:10%;right:10%;height:4px;background:${v('text-secondary')};transform:rotate(var(--vs-tilt));border-radius:var(--gestalt-radius-pill)}
.vs-pan{border:1px solid ${v('line-subtle')};border-radius:var(--gestalt-radius-panel);padding:10px;background:${v('surface-1')}}
.vs-pan h4{margin:0 0 6px}.vs-pan ul{margin:0;padding-left:18px}
.vs-pan-l{border-top:4px solid ${v('line-strong')}}.vs-pan-r{border-top:4px solid ${v('series-2')}}
.vs-verdict{margin:0;font-weight:var(--gestalt-weight-bold);color:${v('text-primary')}}
.vs-edge line{stroke:${v('text-secondary')};stroke-width:var(--gestalt-stroke-base)}
.vs-edge.is-pending line{stroke-dasharray:var(--gestalt-dash-pending)}
.vs-edge.is-active line{stroke:${v('info-fill')}}
.vs-edge-dot{fill:${v('info-fill')};animation:vs-flow var(--gestalt-motion-activity,1200ms) var(--gestalt-ease-linear,linear) infinite}
@keyframes vs-flow{from{transform:translate(0,0)}to{transform:translate(var(--vs-dx),var(--vs-dy))}}
.vs-activity{display:inline-block;width:10px;height:10px;border-radius:50%;border:var(--gestalt-stroke-base) solid ${v('info-fill')};border-top-color:transparent;vertical-align:middle;animation:vs-spin var(--gestalt-motion-activity,1200ms) var(--gestalt-ease-linear,linear) infinite}
@keyframes vs-spin{to{transform:rotate(360deg)}}
.vs-edge text{fill:${v('text-secondary')};font-size:var(--gestalt-type-caption-size)}
.vs-arrowhead{fill:${v('text-secondary')}}
.vs-node rect{fill:${v('surface-1')};stroke:var(--vs-c);stroke-width:var(--gestalt-stroke-base)}
.vs-node.vs-focus rect,.vs-node.is-focus rect{fill:${v('highlight')};stroke-width:var(--gestalt-stroke-strong)}
.vs-node.is-human rect{stroke:${v('warning-fill')}}
.vs-node:focus{outline:none}.vs-node:focus-visible rect{stroke:${v('focus')};stroke-width:var(--gestalt-stroke-strong)}
.vs-log{list-style:none;margin:0;padding:0;max-height:220px;overflow:auto;border:1px solid ${v('line-subtle')};border-radius:var(--gestalt-radius-panel)}
.vs-ev{display:grid;grid-template-columns:auto auto auto 1fr;gap:var(--gestalt-gap-inline);align-items:center;padding:6px 10px;border-bottom:1px solid ${v('line-subtle')};font-size:var(--gestalt-type-body-size)}
.vs-ev time{font-variant-numeric:tabular-nums;color:${v('text-secondary')}}
.vs-ev.is-new{animation:vs-new var(--gestalt-duration-fade-up,400ms) var(--gestalt-ease-base,ease)}
@keyframes vs-new{from{background:${v('highlight')}}to{background:transparent}}
.vs-src-badge{font-size:var(--gestalt-type-caption-size);padding:0 6px;border:1px solid ${v('line-subtle')};border-radius:var(--gestalt-radius-pill)}
.vs-live-ctl{display:flex;gap:var(--gestalt-gap-inline);align-items:center}
${BADGE_CSS}
${TAB_CSS}
${['success', 'warning', 'danger', 'info'].map((k) => `.vs-${k}-text{color:${v(`${k}-text`)}}`).join('')}
.vs-badges{display:flex;flex-wrap:wrap;gap:var(--gestalt-gap-inline);margin:0}
${TABLE_CSS}
.vs-fig .vs-table{width:100%}
.vs-table td.vs-off{opacity:.15;transform:none}
.vs-dur{display:flex;border-radius:var(--gestalt-radius-panel);overflow:hidden;min-height:34px}
.vs-seg{display:flex;align-items:center;gap:4px;padding:4px 8px;font-size:var(--gestalt-type-caption-size);color:${v('surface-0')};background:var(--vs-c);white-space:nowrap;overflow:hidden}
.vs-seg+.vs-seg{border-left:2px solid ${v('surface-0')}}
.vs-prose{margin:0}
.vs-cite{font-size:var(--gestalt-type-caption-size);padding:0 6px;border-radius:var(--gestalt-radius-pill);background:${v('surface-1')};color:${v('accent-text')};text-decoration:none;border:1px solid ${v('line-subtle')}}
.vs-quote{margin:0;padding:12px 16px;border-left:4px solid ${v('line-strong')};background:${v('surface-1')};border-radius:0 var(--gestalt-radius-panel) var(--gestalt-radius-panel) 0}
.vs-quote p{margin:0;font-size:var(--gestalt-type-body-size)}.vs-quote footer{margin-top:6px;font-size:var(--gestalt-type-caption-size);color:${v('text-secondary')}}
.vs-lines{list-style:none;margin:0;padding:0;font:var(--gestalt-type-body-size)/1.6 var(--gestalt-font-mono)}
.vs-lines li{padding:2px 8px;border-radius:var(--gestalt-radius-tab)}
.vs-lines li.vs-focus,.vs-lines li.is-target{background:${v('highlight')};color:${v('text-primary')}}
.vs-ln{display:inline-block;width:2em;color:${v('text-secondary')};user-select:none}
.vs-diff{list-style:none;margin:0;padding:0;font:var(--gestalt-type-body-size)/1.6 var(--gestalt-font-mono)}
.vs-diff li{padding:2px 8px}
.vs-diff-sym{display:inline-block;width:1.4em;font-weight:var(--gestalt-weight-bold)}
${['added', 'removed', 'changed'].map((d) => `.vs-diff-${d}{background:${v(`diff-${d}-bg`)}}.vs-diff-${d} .vs-diff-sym{color:${v(`diff-${d}-text`)}}`).join('')}
.vs-formula{display:flex;flex-wrap:wrap;align-items:center;gap:var(--gestalt-gap-stack)}
.vs-term{display:flex;flex-direction:column;padding:8px 12px;border:1px solid ${v('line-subtle')};border-radius:var(--gestalt-radius-panel);background:${v('surface-1')}}
.vs-term b{font-size:var(--gestalt-type-title-size);letter-spacing:var(--gestalt-type-title-tracking);font-variant-numeric:tabular-nums}
.vs-term small{color:${v('text-secondary')}}
.vs-term.is-result{border-color:${v('line-strong')}}.vs-term.is-result b{color:${v('text-primary')}}
.vs-op{font-size:var(--gestalt-type-title-size);letter-spacing:var(--gestalt-type-title-tracking);color:${v('text-secondary')}}
.vs-wave{fill:${v('text-secondary')}}
.vs-wave.vs-focus{fill:${v('accent-fill')}}
.vs-script li{opacity:.6}.vs-script li.vs-focus{opacity:1}
.vs-chapters{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:var(--gestalt-gap-inline)}
.vs-chapters li{border:1px solid ${v('line-subtle')};border-radius:var(--gestalt-radius-panel);padding:10px;background:${v('surface-1')};display:flex;flex-direction:column}
.vs-chapters li b{color:${v('text-secondary')}}
.vs-chapters li.vs-focus{background:${v('accent-fill')};color:${v('on-accent')};border-color:${v('accent-fill')}}
.vs-chapters li.vs-focus b{color:${v('on-accent')}}
.vs-capture{display:grid;gap:var(--gestalt-gap-stack)}
.vs-shot{border:1px solid ${v('line-subtle')};border-radius:var(--gestalt-radius-panel);padding:6px;background:${v('surface-1')}}
.vs-zoom{font:var(--gestalt-type-title-size)/1.5 var(--gestalt-font-mono);padding:10px 14px;border:2px solid ${v('line-strong')};border-radius:var(--gestalt-radius-panel);background:${v('highlight')}}
.vs-judge{list-style:none;margin:0;padding:0;display:grid;gap:var(--gestalt-gap-inline)}
.vs-judge li{border:1px solid ${v('line-subtle')};border-radius:var(--gestalt-radius-panel);padding:8px 12px;background:${v('surface-1')}}
.vs-judge small{color:${v('text-secondary')}}.vs-judge p{margin:2px 0 0}
.vs-strike.is-struck{text-decoration:line-through;text-decoration-color:${v('diff-removed-text')};text-decoration-thickness:2px;color:${v('text-secondary')}}
.vs-judge-rev{border-color:${v('line-strong')}!important}.vs-judge-rev p{color:${v('text-primary')};font-weight:var(--gestalt-weight-bold)}
.vs-slots{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:var(--gestalt-gap-inline)}
.vs-slots li{border:var(--gestalt-stroke-thin) dashed ${v('line-subtle')};border-radius:var(--gestalt-radius-panel);padding:10px;display:flex;flex-direction:column;gap:4px}
.vs-slots b{color:${v('text-primary')}}
.vs-slide{position:relative;aspect-ratio:16/9;width:100%;max-width:640px;background:${v('surface-0')};color:${v('text-primary')};border:1px solid ${v('line-subtle')};border-radius:var(--gestalt-radius-panel);padding:6% 7%;display:flex;flex-direction:column;justify-content:center;gap:var(--gestalt-gap-stack);overflow:hidden}
.vs-slide.is-inverse{background:${v('text-primary')};color:${v('surface-0')};border-color:${v('text-primary')}}
.vs-slide.is-inverse .sl-sub,.vs-slide.is-inverse footer{color:${v('surface-0')};opacity:.85}
.vs-slide footer{position:absolute;left:7%;right:7%;bottom:4%;display:flex;justify-content:space-between;font-size:var(--gestalt-type-caption-size);color:${v('text-secondary')}}
.sl-kicker{margin:0;color:${v('text-secondary')};font-weight:var(--gestalt-weight-bold);font-size:var(--gestalt-type-body-size)}
.sl-hero{margin:0;font-family:var(--gestalt-font-heading);font-size:clamp(var(--gestalt-type-title-size),4vw,var(--gestalt-type-headline-size));letter-spacing:var(--gestalt-type-headline-tracking);line-height:1.2}
.sl-h{margin:0;font-family:var(--gestalt-font-heading);font-size:clamp(var(--gestalt-type-body-size),2.6vw,var(--gestalt-type-title-size));letter-spacing:var(--gestalt-type-title-tracking)}
.sl-sub,.sl-meta{margin:0;color:${v('text-secondary')}}
.sl-chap-n{font-size:var(--gestalt-type-display-size);letter-spacing:var(--gestalt-type-display-tracking);line-height:1}
.sl-num{font-size:var(--gestalt-type-display-size);letter-spacing:var(--gestalt-type-display-tracking);line-height:1;color:${v('text-primary')}}
.sl-2col{display:grid;grid-template-columns:1fr 1fr;gap:var(--gestalt-gap-stack)}
.sl-2col section{border:1px solid ${v('line-subtle')};border-radius:var(--gestalt-radius-panel);padding:8px 12px}
.sl-2col section.is-accent{border-color:${v('line-strong')};box-shadow:inset 0 4px 0 ${v('line-strong')}}
.sl-2col h4{margin:0 0 4px}.sl-2col ul{margin:0;padding-left:18px}
.sl-quote{margin:0;font-size:clamp(var(--gestalt-type-title-size),3.4vw,var(--gestalt-type-headline-size));letter-spacing:var(--gestalt-type-headline-tracking);border-left:6px solid ${v('line-strong')};padding-left:14px}
.sl-list,.sl-proc{margin:0;padding-left:20px;display:grid;gap:var(--gestalt-gap-inline);font-size:clamp(var(--gestalt-type-body-size),2vw,var(--gestalt-type-title-size));letter-spacing:var(--gestalt-type-title-tracking)}
.sl-proc{list-style:none;padding:0;grid-auto-flow:column;grid-auto-columns:1fr}
.sl-proc li{border-top:4px solid ${v('line-strong')};padding-top:6px;display:flex;flex-direction:column}
.sl-proc b{color:${v('text-primary')}}
.sl-img{flex:1;border:var(--gestalt-stroke-thin) dashed ${v('line-subtle')};border-radius:var(--gestalt-radius-panel);display:flex;align-items:center;justify-content:center;color:${v('text-secondary')};min-height:80px}
.sl-qa{margin:0;display:grid;gap:4px}.sl-qa dt{font-weight:var(--gestalt-weight-bold)}.sl-qa dd{margin:0 0 6px;color:${v('text-secondary')}}
.vs-product{${DIGEST_VAR_BRIDGE};color:${v('text-primary')}}
@media (prefers-reduced-motion:reduce){:root:not([data-gestalt-motion="full"]) :is([data-at],[data-focus-at],.vs-strike,.vs-donut-arc){transition:none!important}:root:not([data-gestalt-motion="full"]) .vs-ev.is-new{animation:none}:root:not([data-gestalt-motion="full"]) .vs-activity{animation:none;border-top-color:${v('info-fill')}}:root:not([data-gestalt-motion="full"]) .vs-edge-dot{display:none}}
:root[data-gestalt-motion="reduce"] [data-at],:root[data-gestalt-motion="reduce"] [data-focus-at],:root[data-gestalt-motion="reduce"] .vs-donut-arc{transition:none!important}
:root[data-gestalt-motion="reduce"] .vs-ev.is-new{animation:none}
:root[data-gestalt-motion="reduce"] .vs-activity{animation:none;border-top-color:${v('info-fill')}}
:root[data-gestalt-motion="reduce"] .vs-edge-dot{display:none}
@media print{.vs-ctl,.vs-live-ctl,.vs-edge-dot{display:none}.vs-activity{animation:none;border-top-color:${v('info-fill')}}.vs-off{opacity:1!important;transform:none!important}}
@media (max-width:520px){.vs-fig{padding:12px}.sl-2col{grid-template-columns:1fr}.sl-proc{grid-auto-flow:row}.vs-bar-row{grid-template-columns:1fr auto}.vs-bar-t{grid-column:1/-1;grid-row:2}.vs-ev{grid-template-columns:auto 1fr}.vs-dots{grid-template-columns:repeat(10,12px)}.vs-dot{width:12px;height:12px}}
`;
