/**
 * 제품 화면(영상 요약과 렌즈, 로컬 PR, 컨덕터, 실행 흐름 뷰어)이 같이 싣는 일반 UI 규칙.
 * 요소는 docs/design-system.md의 data-scope와 data-part로 고르고 상태는 뜻이 맞는 ARIA 속성이 있으면 그걸로, 없으면 data-state와 data-tone으로 고른다.
 * 숫자를 직접 적지 않고 semantic 토큰과 component 토큰만 읽는다.
 */
const v = (role: string) => `var(--gestalt-color-${role})`;

// 포커스 링은 컴포넌트가 아니라 기반 규칙이라 맨 앞에 둔다. 이 문자열만 실어도 키보드 초점이 보인다
const FOCUS_CSS = `:focus-visible{outline:var(--gestalt-focus-ring);outline-offset:var(--gestalt-space-half)}`;

// 화면에서는 숨기고 스크린 리더에는 읽힌다. 1px과 clip은 모양 값이 아니라 숨김 기법이다
const SR_ONLY_CSS = `.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}`;

/**
 * 조각 요소 선택자. scope는 :where()에 넣어 우선순위를 속성 하나 몫(클래스 하나와 같다)으로 맞춘다.
 * 기능 그룹 화면이 자기 클래스 하나로 위치나 크기를 고치던 규칙이 지금처럼 이기게 하려는 것이다
 */
const part = (scope: string, p: string) => `:where([data-scope="${scope}"])[data-part="${p}"]`;

/** 옮기는 동안은 예전 .ui-* 클래스와 data 속성 선택자를 같이 건다 */
const S = {
  button: [
    '.ui-button',
    part('button', 'root'),
    part('toggle-group', 'item'),
    part('dialog', 'close'),
    `:where([data-scope="popover"][data-part="trigger"])[data-variant="button"]`,
  ],
  quietButton: ['.ui-button.is-quiet', `${part('button', 'root')}[data-variant="quiet"]`],
  toggleGroup: ['.ui-toggle-group', part('toggle-group', 'root')],
  toggleItem: [
    '.ui-toggle-group>.ui-button',
    `${part('toggle-group', 'root')}>${part('toggle-group', 'item')}`,
  ],
  field: ['.ui-input', '.ui-select', part('field', 'root')],
  disclosure: ['.ui-disclosure', part('disclosure', 'root')],
  quietDisclosure: [
    '.ui-disclosure.is-quiet',
    `${part('disclosure', 'root')}[data-variant="quiet"]`,
  ],
  popover: ['.ui-popover', part('popover', 'root')],
  popoverPanel: ['.ui-popover-panel', part('popover', 'content')],
  dialog: ['.ui-dialog', part('dialog', 'content')],
  empty: ['.ui-empty', part('empty', 'root')],
  steps: ['.ui-steps', part('steps', 'root')],
  step: ['.ui-step', part('steps', 'item')],
  stepDone: ['.ui-step.is-done', `${part('steps', 'item')}[data-state="done"]`],
  stepCurrent: ['.ui-step.is-active', `${part('steps', 'item')}[data-state="current"]`],
  stepWarning: ['.ui-step.is-gate', `${part('steps', 'item')}[data-tone="warning"]`],
  stepDanger: ['.ui-step.is-fail', `${part('steps', 'item')}[data-tone="danger"]`],
  taskRow: ['.ui-task-row', part('task-row', 'root')],
  taskRowActive: ['.ui-task-row.is-busy', `${part('task-row', 'root')}[data-state="active"]`],
  taskRowAgo: ['.ui-task-row>.ui-ago', `${part('task-row', 'root')}>${part('ago', 'root')}`],
  ago: ['.ui-ago', part('ago', 'root')],
} as const;

/** 선택자 목록마다 같은 꼬리(:hover 같은 것)를 붙여 쉼표로 잇는다 */
const on = (sels: readonly string[], tail = '') => sels.map((x) => x + tail).join(',');

/** 버튼. 눌림 상태가 있는 버튼(aria-pressed)과 토글 묶음 item, 대화상자 close, 버튼 모양 팝오버 trigger도 같은 모양을 쓴다 */
export const BUTTON_CSS =
  `${on(S.button)}{display:inline-flex;align-items:center;justify-content:center;gap:var(--gestalt-space-1);min-height:var(--gestalt-control-height);padding:0 var(--gestalt-space-3);border:var(--gestalt-stroke-thin) solid ${v('border')};border-radius:var(--gestalt-radius-control);background:${v('surface')};color:${v('text')};font:inherit;line-height:1.2;cursor:pointer}` +
  `${on(S.button, ':hover')}{border-color:${v('border-strong')}}` +
  `${on(S.button, '[aria-pressed="true"]')}{background:var(--gestalt-control-pressed-bg);border-color:var(--gestalt-control-pressed-bg);color:${v('on-accent')}}` +
  `${on(S.button, '[aria-disabled="true"]')},${on(S.button, ':disabled')}{color:${v('text-muted')};border-color:${v('border')};cursor:not-allowed}` +
  // 조용한 버튼도 눌리면 눌림 바탕을 그대로 보여야 해서 눌리지 않은 때만 바탕을 걷는다
  `${on(S.quietButton, ':not([aria-pressed="true"])')}{border-color:transparent;background:none}` +
  `${on(S.quietButton, ':not([aria-pressed="true"]):hover')}{border-color:${v('border')}}`;

/** 토글 묶음. 안의 item은 버튼 모양이고 묶음 안에서는 알약 모양으로 붙는다 */
export const TOGGLE_GROUP_CSS =
  `${on(S.toggleGroup)}{display:inline-flex;flex-wrap:wrap;align-items:center;gap:var(--gestalt-space-1)}` +
  `${on(S.toggleItem)}{border-radius:var(--gestalt-radius-pill)}`;

/** 입력칸과 선택 */
export const FIELD_CSS =
  `${on(S.field)}{min-height:var(--gestalt-control-height);padding:0 var(--gestalt-space-2);border:var(--gestalt-stroke-thin) solid ${v('border')};border-radius:var(--gestalt-radius-control);background:${v('background')};color:${v('text')};font:inherit}` +
  `${on(S.field, ':hover')}{border-color:${v('border-strong')}}` +
  `${on(S.field, '::placeholder')}{color:${v('text-muted')}}`;

/** 접기. 네이티브 details의 열림 표시를 그대로 쓰고 summary 모양만 맞춘다. quiet는 본문 곁에 붙는 작은 접기다 */
export const DISCLOSURE_CSS =
  `${on(S.disclosure, '>summary')}{cursor:pointer}` +
  `${on(S.quietDisclosure, '>summary')}{margin-top:var(--gestalt-gap-inline);color:${v('text-muted')};font-size:var(--gestalt-text-caption)}`;

/** 팝오버. root(details) 안에 content를 띄운다. 닫기 동작은 POPOVER_JS가 맡는다 */
export const POPOVER_CSS =
  `${on(S.popover)}{position:relative}` +
  `${on(S.popover, '>summary')}{list-style:none;cursor:pointer}` +
  `${on(S.popover, '>summary::-webkit-details-marker')}{display:none}` +
  `${on(S.popoverPanel)}{position:absolute;z-index:var(--gestalt-layer-popover);padding:var(--gestalt-space-3);border:var(--gestalt-stroke-thin) solid ${v('border')};border-radius:var(--gestalt-radius-overlay);background:${v('surface-raised')};color:${v('text')};box-shadow:var(--gestalt-popover-shadow)}`;

/** 대화상자. showModal()이 맨 위 층에 올리므로 layer-dialog는 모달이 아닌 자리를 위해 둔다 */
export const DIALOG_CSS =
  `${on(S.dialog)}{z-index:var(--gestalt-layer-dialog);padding:var(--gestalt-space-3);border:var(--gestalt-stroke-thin) solid ${v('border')};border-radius:var(--gestalt-radius-overlay);background:${v('surface')};color:${v('text')}}` +
  `${on(S.dialog, '::backdrop')}{background:var(--gestalt-dialog-backdrop)}`;

/** 비어 있음 상태. 목록이나 본문 자리에 내용이 없다는 걸 가운데 흐린 글자로 알린다 */
export const EMPTY_CSS = `${on(S.empty)}{padding:var(--gestalt-space-8) 0;text-align:center;color:${v('text-muted')}}`;

/**
 * 단계 띠. root(ol) 안에 item(li)을 둔다.
 * 끝남, 지금, 아직은 data-state(done, current, pending)로 고르고 사람 판단 대기와 실패는 data-tone(warning, danger)으로 덮는다.
 * 지금 단계에는 aria-current="step"을 같이 단다. 진행 중은 바탕만이 아니라 info-fill 테두리로도 보인다
 */
export const STEPS_CSS =
  `${on(S.steps)}{display:flex;flex-wrap:wrap;align-items:center;gap:var(--gestalt-space-1);margin:0;padding:0;list-style:none}` +
  `${on(S.step)}{display:inline-flex;align-items:center;gap:var(--gestalt-space-1);padding:var(--gestalt-space-half) var(--gestalt-space-2);border:var(--gestalt-stroke-thin) solid ${v('border')};border-radius:var(--gestalt-radius-pill);background:${v('surface')};color:${v('text-muted')};font-size:var(--gestalt-text-caption);white-space:nowrap}` +
  `${on(S.stepDone)}{border-color:transparent;background:${v('success-subtle')};color:${v('success-text')}}` +
  `${on(S.stepCurrent)}{border-color:${v('info-fill')};background:${v('info-subtle')};color:${v('info-text')}}` +
  `${on(S.stepWarning)}{border-color:transparent;background:${v('warning-subtle')};color:${v('warning-text')}}` +
  `${on(S.stepDanger)}{border-color:transparent;background:${v('danger-subtle')};color:${v('danger-text')}}` +
  // 진행 중 테두리와 초점이 겹치면 테두리 위에 그리지 않고 바깥으로 띄운다
  `${on(S.stepCurrent, ':focus-visible')}{outline-offset:var(--gestalt-space-half)}`;

/**
 * 작업 행. 제목과 배지, 상대 시간을 한 줄에 놓고 상대 시간은 오른쪽 끝에 붙인다.
 * 진행 중인 행은 data-state="active"로 고르고 info-subtle 바탕과 info-fill 테두리를 같이 쓴다.
 * aria-busy는 안을 갱신 중이니 읽기를 미루라는 뜻이라 보조기기가 행을 건너뛸 수 있어서 스타일 훅으로 쓰지 않는다
 */
export const TASK_ROW_CSS =
  `${on(S.taskRow)}{display:flex;align-items:center;gap:var(--gestalt-gap-inline);padding:var(--gestalt-space-1) var(--gestalt-space-2);border:var(--gestalt-stroke-thin) solid transparent;border-radius:var(--gestalt-radius-control);color:${v('text')}}` +
  `${on(S.taskRowActive)}{border-color:${v('info-fill')};background:${v('info-subtle')}}` +
  `${on(S.taskRowActive, ':focus-visible')}{outline-offset:var(--gestalt-space-half)}` +
  `${on(S.taskRowAgo)}{margin-left:auto}`;

/**
 * 상대 시간. time[datetime]에 쓰고 글자는 AGO_JS가 갱신한다.
 * 셋째 단계 글자라 색 토큰을 새로 두지 않고 mono 글꼴과 가장 작은 글자 단계로 나누며 색은 text-muted를 쓴다
 */
export const AGO_CSS = `${on(S.ago)}{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-font-size-11);font-variant-numeric:tabular-nums;color:${v('text-muted')};white-space:nowrap}`;

export const UI_CSS = `${FOCUS_CSS}${SR_ONLY_CSS}${BUTTON_CSS}${TOGGLE_GROUP_CSS}${FIELD_CSS}${DISCLOSURE_CSS}${POPOVER_CSS}${DIALOG_CSS}${EMPTY_CSS}${STEPS_CSS}${TASK_ROW_CSS}${AGO_CSS}`;
