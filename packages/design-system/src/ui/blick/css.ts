import type { StatusRole } from '../../theme/status.js';
import { CARD_H, CARD_W } from './view.js';
import { STAGE_BODY_PX } from './stage-canvas.js';
import { roleTextVar } from './status.js';

// blick 화면 고유의 자리와 간격만 둔다. 색은 전부 --gestalt-* 역할 변수이고 배지, 단계 띠, 상대 시간 모양은 design-system 것을 그대로 쓴다

const v = (name: string) => `var(--gestalt-color-${name})`;
const ROLES: StatusRole[] = ['info', 'success', 'warning', 'danger', 'neutral'];
const CARD_W_PX = CARD_W;
const CARD_H_PX = CARD_H;
const CARD_MIN = CARD_H + 64;

// 레이아웃 폭과 중단점은 토큰이 없는 blick 고유 값이라 여기 한곳에 모은다
const MAIN_MAX_PX = 1600;
const WORKTREE_MAX_PX = 180;
const FILES_COL = 'minmax(160px,220px)';
const PANEL_COL = 'minmax(200px,260px)';
const PANE_MAX = '70vh';
const BP_NARROW_PX = 760;
export const BP_STACK_PX = 960;
/** 단계 세부 칸 하나의 최소 폭. 이보다 좁으면 interview와 spec 칸을 한 줄에 하나씩 쌓는다 */
const STAGE_MIN_PX = 360;

const BASE_CSS =
  `*,*::before,*::after{box-sizing:border-box}` +
  `body{margin:0;background:${v('background')};color:${v('text')};font-family:var(--gestalt-font-sans);font-size:var(--gestalt-type-body-size);line-height:var(--gestalt-type-body-line)}` +
  `.blick-head{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:var(--gestalt-gap-inline);padding:var(--gestalt-space-3) var(--gestalt-space-6);border-bottom:var(--gestalt-stroke-thin) solid ${v('border')};background:${v('background')}}` +
  `.blick-head h1{margin:0;font-family:var(--gestalt-font-heading);font-size:var(--gestalt-type-body-size)}` +
  `.blick-sub{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:${v('text-muted')};font-size:var(--gestalt-type-caption-size)}` +
  `.blick-main{padding:var(--gestalt-space-4) var(--gestalt-space-6);max-width:${MAIN_MAX_PX}px;margin:0 auto}` +
  `code{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size)}` +
  ROLES.map((r) => `.blick-role-${r}{color:${roleTextVar(r)}}`).join('');

const LIST_CSS =
  `.blick-filters{display:flex;flex-wrap:wrap;gap:var(--gestalt-space-1);margin-bottom:var(--gestalt-space-3)}` +
  `.blick-chip{gap:var(--gestalt-space-1)}` +
  `.blick-chip[aria-pressed="true"]{background:${v('accent-subtle')};color:${v('accent-text')}}` +
  `.blick-chip-count{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);color:${v('text-muted')}}` +
  `.blick-notice{margin:0 0 var(--gestalt-space-3);color:${v('text-muted')};font-size:var(--gestalt-type-caption-size)}` +
  `.blick-table-wrap{overflow-x:auto}` +
  `.blick-table-wrap.is-static{overflow:visible}` +
  `.blick-table-wrap:focus-visible,.blick-files:focus-visible{outline:var(--gestalt-focus-ring);outline-offset:var(--gestalt-space-half)}` +
  `.blick-table{width:100%;table-layout:auto}` +
  `.blick-table td{vertical-align:middle}` +
  `.blick-table thead th{white-space:nowrap}` +
  `.blick-group-head th{padding-top:var(--gestalt-space-4);font-size:var(--gestalt-type-caption-size);font-weight:var(--gestalt-weight-bold);color:${v('text-muted')};border-bottom-color:${v('border-strong')}}` +
  `.blick-group-head .vs-activity{margin-right:var(--gestalt-space-2)}` +
  `.blick-count{margin-left:var(--gestalt-space-2);font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size)}` +
  `.blick-row{cursor:pointer}` +
  `.blick-row:hover td,.blick-row:focus-within td{background:${v('surface')}}` +
  `.blick-c-icon{width:var(--gestalt-space-6)}` +
  `.blick-icon{display:inline-flex;align-items:center;justify-content:center;width:var(--gestalt-space-4);height:var(--gestalt-space-4);font-weight:var(--gestalt-weight-bold);line-height:1}` +
  `.blick-icon svg{width:100%;height:100%;fill:none;stroke:currentColor;stroke-width:var(--gestalt-stroke-base)}` +
  `.blick-icon.is-running{color:${roleTextVar('info')}}` +
  `.blick-icon.is-gate{color:${roleTextVar('warning')}}` +
  `.blick-icon.is-done{color:${roleTextVar('success')}}` +
  `.blick-icon.is-failed{color:${roleTextVar('danger')}}` +
  `.blick-icon.is-idle{color:${roleTextVar('neutral')}}` +
  `.blick-icon.is-idle circle{stroke-dasharray:var(--gestalt-dash-pending)}` +
  `.blick-c-title{min-width:0}` +
  `.blick-link{display:block;color:${v('text')};font-weight:var(--gestalt-weight-bold);text-decoration:none;overflow-wrap:anywhere}` +
  `.blick-c-title small{display:flex;gap:var(--gestalt-space-2);color:${v('text-muted')};font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size)}` +
  `.blick-c-title em{font-style:normal;color:${v('accent-text')}}` +
  `.blick-ms{flex-wrap:nowrap;gap:var(--gestalt-space-half)}` +
  `.blick-ms>[data-part="item"]{justify-content:center;min-width:var(--gestalt-space-4);padding:0 var(--gestalt-space-1);font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size)}` +
  `.blick-c-now{min-width:0}` +
  `.blick-c-now .vs-badge{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);margin-right:var(--gestalt-space-2)}` +
  `.blick-now-detail{color:${v('text-muted')};font-size:var(--gestalt-type-caption-size)}` +
  `.blick-c-score{text-align:right;font-family:var(--gestalt-font-mono);font-variant-numeric:tabular-nums;white-space:nowrap}` +
  `.blick-c-wt{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);color:${v('text-muted')};white-space:nowrap;max-width:${WORKTREE_MAX_PX}px;overflow:hidden;text-overflow:ellipsis}` +
  `.blick-c-ago{text-align:right}` +
  `.blick-row[hidden],.blick-group[hidden]{display:none}` +
  `@media (max-width:${BP_NARROW_PX}px){.blick-c-wt,.blick-table thead th:nth-child(6){display:none}}`;

const DETAIL_CSS =
  `.blick-detail{display:flex;flex-direction:column;gap:var(--gestalt-gap-stack)}` +
  `.blick-d-head{display:flex;flex-wrap:wrap;align-items:center;gap:var(--gestalt-gap-inline)}` +
  `.blick-d-head h2{margin:0;min-width:0;flex:1;font-family:var(--gestalt-font-heading);font-size:var(--gestalt-type-body-size);overflow-wrap:anywhere}` +
  `.blick-mono{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);color:${v('text-muted')}}` +
  `.blick-muted{margin:0;color:${v('text-muted')};font-size:var(--gestalt-type-caption-size)}` +
  `.blick-pills{gap:var(--gestalt-space-2)}` +
  `.blick-pill b{font-weight:var(--gestalt-weight-bold)}` +
  `.blick-pill em{font-style:normal;font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);color:${v('text-muted')}}` +
  `.blick-pill.is-empty{color:${v('text-muted')};border-style:dashed}` +
  `.blick-order-link{font-size:var(--gestalt-type-caption-size);color:${v('accent-text')};text-decoration:none}` +
  `.blick-order-link:hover{text-decoration:underline}` +
  `.blick-order-link:focus-visible{outline:var(--gestalt-focus-ring);outline-offset:var(--gestalt-space-half)}` +
  `.blick-stages{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,${STAGE_MIN_PX}px),1fr));gap:var(--gestalt-space-2);align-items:start}` +
  `.blick-stage>details{padding:var(--gestalt-space-2) var(--gestalt-space-3);border-radius:var(--gestalt-radius-panel);box-shadow:var(--gestalt-ring);background:${v('surface')}}` +
  `.blick-stage summary b{margin-right:var(--gestalt-space-1);font-weight:var(--gestalt-weight-bold)}` +
  `.blick-qa{margin:var(--gestalt-space-2) 0 0;display:grid;gap:var(--gestalt-space-2)}` +
  `.blick-qa dt,.blick-qa dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}` +
  `.blick-qa-q{font-weight:var(--gestalt-weight-bold)}` +
  `.blick-qa-a.is-empty,.blick-qa-none{color:${v('text-muted')};font-size:var(--gestalt-type-caption-size)}` +
  `.blick-qa-none{margin:var(--gestalt-space-2) 0 0}` +
  `.blick-d-body{display:grid;grid-template-columns:${FILES_COL} minmax(0,1fr) ${PANEL_COL};gap:var(--gestalt-gap-stack);align-items:start}` +
  `.blick-files,.blick-panel{padding:var(--gestalt-space-3);border-radius:var(--gestalt-radius-panel);box-shadow:var(--gestalt-ring);background:${v('surface')};min-width:0}` +
  `.blick-files{max-height:${PANE_MAX};overflow:auto}` +
  `.blick-files h3{margin:0 0 var(--gestalt-space-2);font-size:var(--gestalt-type-caption-size);color:${v('text-muted')}}` +
  `.blick-tree{margin:0;padding-left:var(--gestalt-space-3);list-style:none;font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size)}` +
  `.blick-files>.blick-tree{padding-left:0}` +
  `.blick-tree li{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}` +
  `.blick-tree .is-dir>span{color:${v('text-muted')}}` +
  `.blick-panel dl{margin:0;display:grid;gap:var(--gestalt-space-1)}` +
  `.blick-panel dt{font-size:var(--gestalt-type-caption-size);color:${v('text-muted')}}` +
  `.blick-panel dd{margin:0 0 var(--gestalt-space-2);overflow-wrap:anywhere}` +
  `.blick-panel [data-score]{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-title-size);letter-spacing:var(--gestalt-type-title-tracking);font-variant-numeric:tabular-nums}` +
  `.blick-panel .blick-muted[data-score]{font-size:var(--gestalt-type-caption-size)}` +
  `.blick-canvas{position:relative;overflow:hidden;min-height:${CARD_MIN}px;max-height:${PANE_MAX};border-radius:var(--gestalt-radius-panel);box-shadow:var(--gestalt-ring);background:${v('background')};touch-action:pan-y;cursor:grab}` +
  `.blick-canvas:focus-visible{outline:var(--gestalt-focus-ring);outline-offset:var(--gestalt-space-half)}` +
  `.blick-canvas.is-dragging{cursor:grabbing}` +
  `.blick-canvas.is-follow .blick-world{transition:transform var(--gestalt-duration-fade-up) var(--gestalt-ease-base)}` +
  `.blick-cam{position:absolute;right:var(--gestalt-space-2);bottom:var(--gestalt-space-2);z-index:3;display:flex;align-items:center;gap:var(--gestalt-space-1);padding:var(--gestalt-space-1);border-radius:var(--gestalt-radius-input);box-shadow:var(--gestalt-ring);background:${v('surface')};cursor:auto}` +
  `.blick-cam [data-scope="button"]{min-width:var(--gestalt-control-height);padding:0 var(--gestalt-space-2)}` +
  `.blick-cam-zoom{min-width:5ch;text-align:center;font-variant-numeric:tabular-nums;font-size:var(--gestalt-type-caption-size);color:${v('text-muted')}}` +
  `.blick-canvas.is-empty{display:flex;align-items:center;justify-content:center;cursor:auto}` +
  `.blick-world{position:absolute;left:0;top:0;transform-origin:0 0}` +
  `.blick-edges{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}` +
  `.blick-card{position:absolute;width:${CARD_W_PX}px;z-index:1}` +
  `.blick-card.is-open{z-index:2}` +
  `.blick-card-head{all:unset;box-sizing:border-box;display:flex;flex-direction:column;gap:var(--gestalt-space-1);width:100%;height:${CARD_H_PX}px;padding:var(--gestalt-space-3);border:var(--gestalt-stroke-thin) solid ${v('border')};border-radius:var(--gestalt-radius-panel);background:${v('surface-raised')};cursor:pointer}` +
  `.blick-card-head:focus-visible{outline:var(--gestalt-focus-ring);outline-offset:var(--gestalt-space-half)}` +
  `.blick-card.is-ground .blick-card-head{background:${v('surface')}}` +
  `.blick-card.is-running .blick-card-head{border-color:${v('info-fill')}}` +
  `.blick-card.is-active .blick-card-head{background:${v('info-subtle')};box-shadow:var(--gestalt-shadow-tab-active)}` +
  `.blick-card.is-failed .blick-card-head{border-color:${v('danger-fill')}}` +
  `.blick-card.is-idle .blick-card-head{border-style:dashed;color:${v('text-muted')}}` +
  `.blick-card-tech{display:flex;justify-content:space-between;gap:var(--gestalt-space-2);font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);color:${v('text-muted')}}` +
  `.blick-card-title{display:flex;align-items:center;justify-content:space-between;gap:var(--gestalt-space-2);min-width:0}` +
  `.blick-card-title b{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}` +
  `.blick-card-meta{display:flex;gap:var(--gestalt-space-3);font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);color:${v('text-muted')}}` +
  `.blick-card-progress{color:${v('text')}}` +
  `.blick-bar{display:block;margin-top:auto;height:var(--gestalt-space-1);border-radius:var(--gestalt-radius-pill);background:${v('border')};overflow:hidden}` +
  `.blick-bar i{display:block;height:100%;background:currentColor}` +
  ROLES.map(
    (r) =>
      `.blick-card[data-role="${r}"] .blick-bar{color:${r === 'neutral' ? v('border-strong') : v(`${r}-fill`)}}`,
  ).join('') +
  `.blick-tag{flex:none;padding:0 var(--gestalt-space-1);border:var(--gestalt-stroke-thin) solid;border-radius:var(--gestalt-radius-pill);font-size:var(--gestalt-type-caption-size);letter-spacing:.04em}` +
  `.blick-tag.is-figure{color:${v('accent-text')};border-color:${v('accent-fill')};background:${v('accent-subtle')}}` +
  `.blick-tag.is-ground{color:${v('text-muted')};border-color:${v('border')}}` +
  `.blick-tag.is-evolve{color:${v('series-4')};border-color:${v('series-4')}}` +
  `.blick-tasks{margin:var(--gestalt-space-1) 0 0;padding:var(--gestalt-space-1);list-style:none;border-radius:var(--gestalt-radius-panel);box-shadow:var(--gestalt-ring);background:${v('surface-raised')}}` +
  `.blick-tasks[hidden]{display:none}` +
  `.blick-task{font-size:var(--gestalt-type-caption-size)}` +
  `.blick-task code{font-size:var(--gestalt-type-caption-size);color:${v('text-muted')}}` +
  `.blick-task-title{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}` +
  `.blick-detail-missing,.blick-detail-error{padding:var(--gestalt-space-6) 0}` +
  `.blick-view[hidden],.blick-list[hidden]{display:none}` +
  `@media (max-width:${BP_STACK_PX}px){.blick-d-body{grid-template-columns:minmax(0,1fr)}}` +
  // 강제 색 모드는 box-shadow를 지워 링 윤곽과 활성 카드 머리의 테두리 그림자가 사라지므로 border로 되살린다
  `@media (forced-colors:active){.blick-stage>details,.blick-files,.blick-panel,.blick-canvas,.blick-cam,.blick-tasks,.blick-card.is-active .blick-card-head{border:var(--gestalt-stroke-thin) solid}}`;

// 줄인 모션: 계속 도는 표시는 design-system VISUAL_CSS가 멈추고 여기서는 blick이 더한 전환을 끈다
const MOTION_CSS =
  `@media (prefers-reduced-motion:reduce){:root:not([data-gestalt-motion="full"]) .blick-app *{transition:none!important;animation:none!important}}` +
  `:root[data-gestalt-motion="reduce"] .blick-app *{transition:none!important;animation:none!important}`;

export const BLICK_CSS = `${BASE_CSS}${LIST_CSS}${DETAIL_CSS}${MOTION_CSS}`;

/** 묶음 목록(renderGroupedList)만 쓰는 화면용. body와 머리줄 규칙(BASE_CSS)은 싣지 않는다 */
export const BLICK_LIST_CSS = LIST_CSS;

const STAGE_CSS =
  `.blick-stage-body{max-height:${STAGE_BODY_PX - 8}px;overflow:auto;padding:var(--gestalt-space-2);font-size:var(--gestalt-type-caption-size)}` +
  `.blick-stage-body .blick-qa{margin:0}` +
  `.blick-stage-facts{margin:0;display:grid;grid-template-columns:auto minmax(0,1fr);gap:var(--gestalt-space-1) var(--gestalt-space-2)}` +
  `.blick-stage-facts dt{color:${v('text-muted')}}` +
  `.blick-stage-facts dd{margin:0;overflow-wrap:anywhere}` +
  `.blick-rounds,.blick-stage-steps{margin:0 0 var(--gestalt-space-2);padding:0;list-style:none;display:grid;gap:var(--gestalt-space-1)}` +
  `.blick-rounds li,.blick-stage-steps li{display:flex;flex-wrap:wrap;align-items:center;gap:var(--gestalt-space-2)}` +
  `.blick-stage-body .blick-order-link{display:inline-block;margin-top:var(--gestalt-space-2)}` +
  `[data-unknown]{color:${v('text-muted')}}` +
  `@media (prefers-reduced-motion:reduce){:root:not([data-gestalt-motion="full"]) .blick-stage-canvas *{transition:none!important;animation:none!important}}` +
  `:root[data-gestalt-motion="reduce"] .blick-stage-canvas *{transition:none!important;animation:none!important}`;

/**
 * 단계 캔버스(renderStageCanvas)와 상세 칸(renderFilesPane, renderActivityPanel)을 쓰는 화면용.
 * body와 머리줄 규칙(BASE_CSS)은 싣지 않는다. 파일 칸의 초점 테두리는 목록 표와 한 규칙이라 BLICK_LIST_CSS에 있다
 */
export const BLICK_STAGE_CSS = `${DETAIL_CSS}${STAGE_CSS}`;
