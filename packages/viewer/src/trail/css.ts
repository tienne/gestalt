import type { StatusRole } from '#design-system/theme/status.js';
import { roleTextVar } from './status.js';

// trail 화면 고유의 자리와 간격만 둔다. 색은 전부 --gestalt-* 역할 변수이고 배지, 단계 띠, 상대 시간 모양은 design-system 것을 그대로 쓴다

const v = (name: string) => `var(--gestalt-color-${name})`;
const ROLES: StatusRole[] = ['info', 'success', 'warning', 'danger', 'neutral'];

const BASE_CSS =
  `*,*::before,*::after{box-sizing:border-box}` +
  `body{margin:0;background:${v('background')};color:${v('text')};font-family:var(--gestalt-font-sans);font-size:var(--gestalt-text-body);line-height:1.5}` +
  `.trail-head{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:var(--gestalt-gap-inline);padding:var(--gestalt-space-3) var(--gestalt-space-6);border-bottom:var(--gestalt-stroke-thin) solid ${v('border')};background:${v('background')}}` +
  `.trail-head h1{margin:0;font-size:var(--gestalt-font-size-16)}` +
  `.trail-sub{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:${v('text-muted')};font-size:var(--gestalt-text-caption)}` +
  `.trail-main{padding:var(--gestalt-space-4) var(--gestalt-space-6);max-width:1280px;margin:0 auto}` +
  `code{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-text-caption)}` +
  ROLES.map((r) => `.trail-role-${r}{color:${roleTextVar(r)}}`).join('');

const LIST_CSS =
  `.trail-filters{display:flex;flex-wrap:wrap;gap:var(--gestalt-space-1);margin-bottom:var(--gestalt-space-3)}` +
  `.trail-chip{gap:var(--gestalt-space-1)}` +
  `.trail-chip[aria-pressed="true"]{background:${v('accent-subtle')};color:${v('accent-text')}}` +
  `.trail-chip-count{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-font-size-11);color:${v('text-muted')}}` +
  `.trail-notice{margin:0 0 var(--gestalt-space-3);color:${v('text-muted')};font-size:var(--gestalt-text-caption)}` +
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
  `.trail-ms .ui-step{justify-content:center;min-width:var(--gestalt-space-4);padding:0 var(--gestalt-space-1);font-family:var(--gestalt-font-mono);font-size:var(--gestalt-font-size-11)}` +
  `.trail-c-now{min-width:0}` +
  `.trail-c-now .vs-badge{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-font-size-11);margin-right:var(--gestalt-space-2)}` +
  `.trail-now-detail{color:${v('text-muted')};font-size:var(--gestalt-text-caption)}` +
  `.trail-c-score{text-align:right;font-family:var(--gestalt-font-mono);font-variant-numeric:tabular-nums;white-space:nowrap}` +
  `.trail-c-wt{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-text-caption);color:${v('text-muted')};white-space:nowrap;max-width:180px;overflow:hidden;text-overflow:ellipsis}` +
  `.trail-c-ago{text-align:right}` +
  `.trail-row[hidden],.trail-group[hidden]{display:none}` +
  `@media (max-width:760px){.trail-c-wt,.trail-table thead th:nth-child(6){display:none}}`;

// 줄인 모션: 계속 도는 표시는 design-system VISUAL_CSS가 멈추고 여기서는 trail이 더한 전환을 끈다
const MOTION_CSS =
  `@media (prefers-reduced-motion:reduce){:root:not([data-gestalt-motion="full"]) .trail-app *{transition:none!important;animation:none!important}}` +
  `:root[data-gestalt-motion="reduce"] .trail-app *{transition:none!important;animation:none!important}`;

export const TRAIL_CSS = `${BASE_CSS}${LIST_CSS}${MOTION_CSS}`;
