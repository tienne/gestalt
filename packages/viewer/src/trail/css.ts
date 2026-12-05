import type { StatusRole } from '#design-system/theme/status.js';
import { CARD_H, CARD_W } from './detail-model.js';
import { roleTextVar } from './status.js';

// trail 화면 고유의 자리와 간격만 둔다. 색은 전부 --gestalt-* 역할 변수이고 배지, 단계 띠, 상대 시간 모양은 design-system 것을 그대로 쓴다

const v = (name: string) => `var(--gestalt-color-${name})`;
const ROLES: StatusRole[] = ['info', 'success', 'warning', 'danger', 'neutral'];
const CARD_W_PX = CARD_W;
const CARD_H_PX = CARD_H;
const CARD_MIN = CARD_H + 64;

// 레이아웃 폭과 중단점은 토큰이 없는 trail 고유 값이라 여기 한곳에 모은다
const MAIN_MAX_PX = 1600;
const WORKTREE_MAX_PX = 180;
const FILES_COL = 'minmax(160px,220px)';
const PANEL_COL = 'minmax(200px,260px)';
const PANE_MAX = '70vh';
const BP_NARROW_PX = 760;
const BP_STACK_PX = 960;

const BASE_CSS =
  `*,*::before,*::after{box-sizing:border-box}` +
  `body{margin:0;background:${v('background')};color:${v('text')};font-family:var(--gestalt-font-sans);font-size:var(--gestalt-text-body);line-height:1.5}` +
  `.trail-head{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:var(--gestalt-gap-inline);padding:var(--gestalt-space-3) var(--gestalt-space-6);border-bottom:var(--gestalt-stroke-thin) solid ${v('border')};background:${v('background')}}` +
  `.trail-head h1{margin:0;font-size:var(--gestalt-font-size-16)}` +
  `.trail-sub{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:${v('text-muted')};font-size:var(--gestalt-text-caption)}` +
  `.trail-main{padding:var(--gestalt-space-4) var(--gestalt-space-6);max-width:${MAIN_MAX_PX}px;margin:0 auto}` +
  `code{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-text-caption)}` +
  ROLES.map((r) => `.trail-role-${r}{color:${roleTextVar(r)}}`).join('');

const LIST_CSS =
  `.trail-filters{display:flex;flex-wrap:wrap;gap:var(--gestalt-space-1);margin-bottom:var(--gestalt-space-3)}` +
  `.trail-chip{gap:var(--gestalt-space-1)}` +
  `.trail-chip[aria-pressed="true"]{background:${v('accent-subtle')};color:${v('accent-text')}}` +
  `.trail-chip-count{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-font-size-11);color:${v('text-muted')}}` +
  `.trail-notice{margin:0 0 var(--gestalt-space-3);color:${v('text-muted')};font-size:var(--gestalt-text-caption)}` +
  `.trail-table-wrap{overflow-x:auto}` +
  `.trail-table-wrap:focus-visible,.trail-files:focus-visible{outline:var(--gestalt-focus-ring);outline-offset:var(--gestalt-space-half)}` +
  `.trail-table{width:100%;table-layout:auto}` +
  `.trail-table td{vertical-align:middle}` +
  `.trail-table thead th{white-space:nowrap}` +
  `.trail-group-head th{padding-top:var(--gestalt-space-4);font-size:var(--gestalt-text-caption);font-weight:600;color:${v('text-muted')};border-bottom-color:${v('border-strong')}}` +
  `.trail-group-head .vs-activity{margin-right:var(--gestalt-space-2)}` +
  `.trail-count{margin-left:var(--gestalt-space-2);font-family:var(--gestalt-font-mono);font-size:var(--gestalt-font-size-11)}` +
  `.trail-row{cursor:pointer}` +
  `.trail-row:hover td,.trail-row:focus-within td{background:${v('surface')}}` +
  `.trail-c-icon{width:var(--gestalt-space-6)}` +
  `.trail-icon{display:inline-flex;align-items:center;justify-content:center;width:var(--gestalt-space-4);height:var(--gestalt-space-4);font-weight:700;line-height:1}` +
  `.trail-icon svg{width:100%;height:100%;fill:none;stroke:currentColor;stroke-width:var(--gestalt-stroke-base)}` +
  `.trail-icon.is-running{color:${roleTextVar('info')}}` +
  `.trail-icon.is-gate{color:${roleTextVar('warning')}}` +
  `.trail-icon.is-done{color:${roleTextVar('success')}}` +
  `.trail-icon.is-failed{color:${roleTextVar('danger')}}` +
  `.trail-icon.is-idle{color:${roleTextVar('neutral')}}` +
  `.trail-icon.is-idle circle{stroke-dasharray:var(--gestalt-dash-pending)}` +
  `.trail-c-title{min-width:0}` +
  `.trail-link{display:block;color:${v('text')};font-weight:600;text-decoration:none;overflow-wrap:anywhere}` +
  `.trail-c-title small{display:flex;gap:var(--gestalt-space-2);color:${v('text-muted')};font-family:var(--gestalt-font-mono);font-size:var(--gestalt-font-size-11)}` +
  `.trail-c-title em{font-style:normal;color:${v('accent-text')}}` +
  `.trail-ms{flex-wrap:nowrap;gap:var(--gestalt-space-half)}` +
  `.trail-ms>[data-part="item"]{justify-content:center;min-width:var(--gestalt-space-4);padding:0 var(--gestalt-space-1);font-family:var(--gestalt-font-mono);font-size:var(--gestalt-font-size-11)}` +
  `.trail-c-now{min-width:0}` +
  `.trail-c-now .vs-badge{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-font-size-11);margin-right:var(--gestalt-space-2)}` +
  `.trail-now-detail{color:${v('text-muted')};font-size:var(--gestalt-text-caption)}` +
  `.trail-c-score{text-align:right;font-family:var(--gestalt-font-mono);font-variant-numeric:tabular-nums;white-space:nowrap}` +
  `.trail-c-wt{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-text-caption);color:${v('text-muted')};white-space:nowrap;max-width:${WORKTREE_MAX_PX}px;overflow:hidden;text-overflow:ellipsis}` +
  `.trail-c-ago{text-align:right}` +
  `.trail-row[hidden],.trail-group[hidden]{display:none}` +
  `@media (max-width:${BP_NARROW_PX}px){.trail-c-wt,.trail-table thead th:nth-child(6){display:none}}`;

const DETAIL_CSS =
  `.trail-detail{display:flex;flex-direction:column;gap:var(--gestalt-gap-stack)}` +
  `.trail-d-head{display:flex;flex-wrap:wrap;align-items:center;gap:var(--gestalt-gap-inline)}` +
  `.trail-d-head h2{margin:0;min-width:0;flex:1;font-size:var(--gestalt-font-size-16);overflow-wrap:anywhere}` +
  `.trail-mono{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-font-size-11);color:${v('text-muted')}}` +
  `.trail-muted{margin:0;color:${v('text-muted')};font-size:var(--gestalt-text-caption)}` +
  `.trail-pills{gap:var(--gestalt-space-2)}` +
  `.trail-pill b{font-weight:600}` +
  `.trail-pill em{font-style:normal;font-family:var(--gestalt-font-mono);font-size:var(--gestalt-font-size-11);color:${v('text-muted')}}` +
  `.trail-pill.is-empty{color:${v('text-muted')};border-style:dashed}` +
  `.trail-d-body{display:grid;grid-template-columns:${FILES_COL} minmax(0,1fr) ${PANEL_COL};gap:var(--gestalt-gap-stack);align-items:start}` +
  `.trail-files,.trail-panel{padding:var(--gestalt-space-3);border:var(--gestalt-stroke-thin) solid ${v('border')};border-radius:var(--gestalt-radius-panel);background:${v('surface')};min-width:0}` +
  `.trail-files{max-height:${PANE_MAX};overflow:auto}` +
  `.trail-files h3{margin:0 0 var(--gestalt-space-2);font-size:var(--gestalt-text-caption);color:${v('text-muted')}}` +
  `.trail-tree{margin:0;padding-left:var(--gestalt-space-3);list-style:none;font-family:var(--gestalt-font-mono);font-size:var(--gestalt-font-size-11)}` +
  `.trail-files>.trail-tree{padding-left:0}` +
  `.trail-tree li{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}` +
  `.trail-tree .is-dir>span{color:${v('text-muted')}}` +
  `.trail-panel dl{margin:0;display:grid;gap:var(--gestalt-space-1)}` +
  `.trail-panel dt{font-size:var(--gestalt-font-size-11);color:${v('text-muted')}}` +
  `.trail-panel dd{margin:0 0 var(--gestalt-space-2);overflow-wrap:anywhere}` +
  `.trail-panel [data-score]{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-font-size-20);font-variant-numeric:tabular-nums}` +
  `.trail-panel .trail-muted[data-score]{font-size:var(--gestalt-text-caption)}` +
  `.trail-canvas{position:relative;overflow:hidden;min-height:${CARD_MIN}px;max-height:${PANE_MAX};border:var(--gestalt-stroke-thin) solid ${v('border')};border-radius:var(--gestalt-radius-panel);background:${v('background')};touch-action:pan-y;cursor:grab}` +
  `.trail-canvas:focus-visible{outline:var(--gestalt-focus-ring);outline-offset:var(--gestalt-space-half)}` +
  `.trail-canvas.is-dragging{cursor:grabbing}` +
  `.trail-canvas.is-follow .trail-world{transition:transform var(--gestalt-motion-slow) var(--gestalt-ease-move)}` +
  `.trail-cam{position:absolute;right:var(--gestalt-space-2);bottom:var(--gestalt-space-2);z-index:3;display:flex;align-items:center;gap:var(--gestalt-space-1);padding:var(--gestalt-space-1);border:var(--gestalt-stroke-thin) solid ${v('border')};border-radius:var(--gestalt-radius-control);background:${v('surface')};cursor:auto}` +
  `.trail-cam [data-scope="button"]{min-width:var(--gestalt-control-height);padding:0 var(--gestalt-space-2)}` +
  `.trail-cam-zoom{min-width:5ch;text-align:center;font-variant-numeric:tabular-nums;font-size:var(--gestalt-font-size-11);color:${v('text-muted')}}` +
  `.trail-canvas.is-empty{display:flex;align-items:center;justify-content:center;cursor:auto}` +
  `.trail-world{position:absolute;left:0;top:0;transform-origin:0 0}` +
  `.trail-edges{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}` +
  `.trail-card{position:absolute;width:${CARD_W_PX}px;z-index:1}` +
  `.trail-card.is-open{z-index:2}` +
  `.trail-card-head{all:unset;box-sizing:border-box;display:flex;flex-direction:column;gap:var(--gestalt-space-1);width:100%;height:${CARD_H_PX}px;padding:var(--gestalt-space-3);border:var(--gestalt-stroke-thin) solid ${v('border')};border-radius:var(--gestalt-radius-card);background:${v('surface-raised')};cursor:pointer}` +
  `.trail-card-head:focus-visible{outline:var(--gestalt-focus-ring);outline-offset:var(--gestalt-space-half)}` +
  `.trail-card.is-ground .trail-card-head{background:${v('surface')}}` +
  `.trail-card.is-running .trail-card-head{border-color:${v('info-fill')}}` +
  `.trail-card.is-active .trail-card-head{background:${v('info-subtle')};box-shadow:var(--gestalt-shadow-active)}` +
  `.trail-card.is-failed .trail-card-head{border-color:${v('danger-fill')}}` +
  `.trail-card.is-idle .trail-card-head{border-style:dashed;color:${v('text-muted')}}` +
  `.trail-card-tech{display:flex;justify-content:space-between;gap:var(--gestalt-space-2);font-family:var(--gestalt-font-mono);font-size:var(--gestalt-font-size-11);color:${v('text-muted')}}` +
  `.trail-card-title{display:flex;align-items:center;justify-content:space-between;gap:var(--gestalt-space-2);min-width:0}` +
  `.trail-card-title b{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}` +
  `.trail-card-meta{display:flex;gap:var(--gestalt-space-3);font-family:var(--gestalt-font-mono);font-size:var(--gestalt-font-size-11);color:${v('text-muted')}}` +
  `.trail-card-progress{color:${v('text')}}` +
  `.trail-bar{display:block;margin-top:auto;height:var(--gestalt-space-1);border-radius:var(--gestalt-radius-pill);background:${v('border')};overflow:hidden}` +
  `.trail-bar i{display:block;height:100%;background:currentColor}` +
  ROLES.map(
    (r) =>
      `.trail-card[data-role="${r}"] .trail-bar{color:${r === 'neutral' ? v('border-strong') : v(`${r}-fill`)}}`,
  ).join('') +
  `.trail-tag{flex:none;padding:0 var(--gestalt-space-1);border:var(--gestalt-stroke-thin) solid;border-radius:var(--gestalt-radius-sm);font-size:var(--gestalt-font-size-11);letter-spacing:.04em}` +
  `.trail-tag.is-figure{color:${v('accent-text')};border-color:${v('accent-fill')};background:${v('accent-subtle')}}` +
  `.trail-tag.is-ground{color:${v('text-muted')};border-color:${v('border')}}` +
  `.trail-tag.is-evolve{color:${v('series-4')};border-color:${v('series-4')}}` +
  `.trail-tasks{margin:var(--gestalt-space-1) 0 0;padding:var(--gestalt-space-1);list-style:none;border:var(--gestalt-stroke-thin) solid ${v('border')};border-radius:var(--gestalt-radius-card);background:${v('surface-raised')};box-shadow:var(--gestalt-shadow-raised)}` +
  `.trail-tasks[hidden]{display:none}` +
  `.trail-task{font-size:var(--gestalt-text-caption)}` +
  `.trail-task code{font-size:var(--gestalt-font-size-11);color:${v('text-muted')}}` +
  `.trail-task-title{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}` +
  `.trail-detail-missing,.trail-detail-error{padding:var(--gestalt-space-6) 0}` +
  `.trail-view[hidden],.trail-list[hidden]{display:none}` +
  `@media (max-width:${BP_STACK_PX}px){.trail-d-body{grid-template-columns:minmax(0,1fr)}}`;

// 줄인 모션: 계속 도는 표시는 design-system VISUAL_CSS가 멈추고 여기서는 trail이 더한 전환을 끈다
const MOTION_CSS =
  `@media (prefers-reduced-motion:reduce){:root:not([data-gestalt-motion="full"]) .trail-app *{transition:none!important;animation:none!important}}` +
  `:root[data-gestalt-motion="reduce"] .trail-app *{transition:none!important;animation:none!important}`;

export const TRAIL_CSS = `${BASE_CSS}${LIST_CSS}${DETAIL_CSS}${MOTION_CSS}`;
