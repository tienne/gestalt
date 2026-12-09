/**
 * 제품 화면(영상 요약과 렌즈, 로컬 PR, 컨덕터, 실행 흐름 뷰어)이 같이 싣는 일반 UI 규칙.
 * 요소는 docs/design-system.md의 data-scope와 data-part로 고르고 상태는 뜻이 맞는 ARIA 속성이 있으면 그걸로, 없으면 data-state와 data-tone으로 고른다.
 * 숫자를 직접 적지 않고 역할 이름 토큰과 component 토큰만 읽는다.
 */
const v = (role: string) => `var(--gestalt-color-${role})`;

// 포커스 링은 컴포넌트가 아니라 기반 규칙이라 맨 앞에 둔다. 이 문자열만 실어도 키보드 초점이 보인다
const FOCUS_CSS = `:focus-visible{outline:var(--gestalt-focus-ring);outline-offset:var(--gestalt-space-half)}`;

// 화면에서는 숨기고 스크린 리더에는 읽힌다. 1px과 clip은 모양 값이 아니라 숨김 기법이다
const SR_ONLY_CSS = `.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}`;

/**
 * 조각 요소 선택자. scope는 :where()에 넣어 기본 규칙의 우선순위를 속성 하나 몫(클래스 하나와 같다)으로 맞춘다.
 * 그래서 기능 그룹이 자기 클래스 하나로 위치나 크기를 고치는 규칙이 전처럼 이긴다.
 * :hover나 aria-pressed 같은 상태 조건은 :where() 밖에 붙어 클래스 하나보다 높다. 기능 그룹이 상태 모양을 바꾸려면 자기 클래스에 같은 상태를 붙인다
 */
const part = (scope: string, p: string) => `:where([data-scope="${scope}"])[data-part="${p}"]`;

/** 조각 요소마다 고르는 선택자. 버튼 모양은 다른 scope의 item, close, trigger도 같이 받는다 */
const S = {
  button: [
    part('button', 'root'),
    part('toggle-group', 'item'),
    part('dialog', 'close'),
    `:where([data-scope="popover"][data-part="trigger"])[data-variant="button"]`,
  ],
  quietButton: [`${part('button', 'root')}[data-variant="quiet"]`],
  toggleGroup: [part('toggle-group', 'root')],
  toggleItem: [`${part('toggle-group', 'root')}>${part('toggle-group', 'item')}`],
  field: [part('field', 'root')],
  disclosure: [part('disclosure', 'root')],
  quietDisclosure: [`${part('disclosure', 'root')}[data-variant="quiet"]`],
  popover: [part('popover', 'root')],
  popoverPanel: [part('popover', 'content')],
  dialog: [part('dialog', 'content')],
  empty: [part('empty', 'root')],
  steps: [part('steps', 'root')],
  step: [part('steps', 'item')],
  stepDone: [`${part('steps', 'item')}[data-state="done"]`],
  stepCurrent: [`${part('steps', 'item')}[data-state="current"]`],
  stepWarning: [`${part('steps', 'item')}[data-tone="warning"]`],
  stepDanger: [`${part('steps', 'item')}[data-tone="danger"]`],
  taskRow: [part('task-row', 'root')],
  taskRowActive: [`${part('task-row', 'root')}[data-state="active"]`],
  taskRowAgo: [`${part('task-row', 'root')}>${part('ago', 'root')}`],
  ago: [part('ago', 'root')],
} as const;

/** 선택자 목록마다 같은 꼬리(:hover 같은 것)를 붙여 쉼표로 잇는다 */
const on = (sels: readonly string[], tail = '') => sels.map((x) => x + tail).join(',');

/** 버튼. 눌림 상태가 있는 버튼(aria-pressed)과 토글 묶음 item, 대화상자 close, 버튼 모양 팝오버 trigger도 같은 모양을 쓴다 */
export const BUTTON_CSS =
  `${on(S.button)}{display:inline-flex;align-items:center;justify-content:center;gap:var(--gestalt-space-1);min-height:var(--gestalt-control-height);padding:0 var(--gestalt-space-3);border:var(--gestalt-stroke-thin) solid ${v('line-subtle')};border-radius:var(--gestalt-radius-input);background:${v('surface-1')};color:${v('text-primary')};font:inherit;font-family:var(--gestalt-font-rounded);font-weight:var(--gestalt-weight-semibold);line-height:1.2;cursor:pointer}` +
  `${on(S.button, ':hover')}{border-color:${v('line-strong')};background:${v('surface-3')}}` +
  `${on(S.button, '[aria-pressed="true"]')}{background:var(--gestalt-control-pressed-bg);border-color:var(--gestalt-control-pressed-bg);color:${v('on-accent')}}` +
  `${on(S.button, '[aria-disabled="true"]')},${on(S.button, ':disabled')}{color:${v('text-disabled')};border-color:${v('line-subtle')};background:${v('surface-1')};cursor:not-allowed}` +
  // 조용한 버튼도 눌리면 눌림 바탕을 그대로 보여야 해서 눌리지 않은 때만 바탕을 걷는다
  `${on(S.quietButton, ':not([aria-pressed="true"])')}{border-color:transparent;background:none}` +
  `${on(S.quietButton, ':not([aria-pressed="true"]):hover')}{background:${v('surface-3')}}`;

/** 토글 묶음. 안의 item은 버튼 모양이고 묶음 안에서는 알약 모양으로 붙는다 */
export const TOGGLE_GROUP_CSS =
  `${on(S.toggleGroup)}{display:inline-flex;flex-wrap:wrap;align-items:center;gap:var(--gestalt-space-1)}` +
  `${on(S.toggleItem)}{border-radius:var(--gestalt-radius-pill)}`;

/** 입력칸과 선택. 테두리는 글자색 8% 반투명이라 배경 밝기를 따라가고 마우스를 올리면 line-strong으로 진해진다 */
export const FIELD_CSS =
  `${on(S.field)}{min-height:var(--gestalt-control-height);padding:0 var(--gestalt-space-2);border:var(--gestalt-stroke-thin) solid var(--gestalt-tint-input-line);border-radius:var(--gestalt-radius-input);background:${v('surface-0')};color:${v('text-primary')};font:inherit}` +
  `${on(S.field, ':hover')}{border-color:${v('line-strong')}}` +
  `${on(S.field, '::placeholder')}{color:${v('text-tertiary')}}`;

/** 접기. 네이티브 details의 열림 표시를 그대로 쓰고 summary 모양만 맞춘다. quiet는 본문 곁에 붙는 작은 접기다 */
export const DISCLOSURE_CSS =
  `${on(S.disclosure, '>summary')}{cursor:pointer}` +
  `${on(S.quietDisclosure, '>summary')}{margin-top:var(--gestalt-gap-inline);color:${v('text-secondary')};font-size:var(--gestalt-type-caption-size)}`;

/**
 * 팝오버. root(details) 안에 content를 띄운다. 닫기 동작은 POPOVER_JS가 맡는다.
 * 강제 색 모드는 box-shadow를 지워 윤곽이 사라지므로 border를 되살린다
 */
export const POPOVER_CSS =
  `${on(S.popover)}{position:relative}` +
  `${on(S.popover, '>summary')}{list-style:none;cursor:pointer}` +
  `${on(S.popover, '>summary::-webkit-details-marker')}{display:none}` +
  `${on(S.popoverPanel)}{position:absolute;z-index:var(--gestalt-layer-popover);padding:var(--gestalt-space-3);border-radius:var(--gestalt-radius-panel);background:${v('surface-2')};color:${v('text-primary')};box-shadow:var(--gestalt-ring),var(--gestalt-shadow-raised)}` +
  `@media (forced-colors:active){${on(S.popoverPanel)}{border:var(--gestalt-stroke-thin) solid}}`;

/**
 * 대화상자. showModal()이 맨 위 층에 올리므로 layer-dialog는 모달이 아닌 자리를 위해 둔다.
 * 바깥 그림자는 팝오버와 대화상자에만 둔다. 카드와 패널은 표면 단계와 --gestalt-ring으로 나눈다.
 * shadow-panel이 자기 하이라이트 링을 갖고 있어 테두리와 --gestalt-ring을 겹치지 않는다.
 * 강제 색 모드는 box-shadow를 지워 윤곽이 사라지므로 border를 되살린다
 */
export const DIALOG_CSS =
  `${on(S.dialog)}{z-index:var(--gestalt-layer-dialog);padding:var(--gestalt-space-3);border:0;border-radius:var(--gestalt-radius-dialog);background:${v('surface-2')};color:${v('text-primary')};box-shadow:var(--gestalt-shadow-panel)}` +
  `${on(S.dialog, '::backdrop')}{background:var(--gestalt-dialog-backdrop)}` +
  `@media (forced-colors:active){${on(S.dialog)}{border:var(--gestalt-stroke-thin) solid}}`;

/** 비어 있음 상태. 목록이나 본문 자리에 내용이 없다는 걸 가운데 흐린 글자로 알린다 */
export const EMPTY_CSS = `${on(S.empty)}{padding:var(--gestalt-space-8) 0;text-align:center;color:${v('text-tertiary')}}`;

/**
 * 단계 띠. root(ol) 안에 item(li)을 둔다.
 * 끝남, 지금, 아직은 data-state(done, current, pending)로 고르고 사람 판단 대기와 실패는 data-tone(warning, danger)으로 덮는다.
 * 지금 단계에는 aria-current="step"을 같이 단다. 진행 중은 바탕만이 아니라 info-fill 테두리로도 보인다
 */
export const STEPS_CSS =
  `${on(S.steps)}{display:flex;flex-wrap:wrap;align-items:center;gap:var(--gestalt-space-1);margin:0;padding:0;list-style:none}` +
  `${on(S.step)}{display:inline-flex;align-items:center;gap:var(--gestalt-space-1);padding:var(--gestalt-space-half) var(--gestalt-space-2);border:var(--gestalt-stroke-thin) solid ${v('line-subtle')};border-radius:var(--gestalt-radius-pill);background:var(--gestalt-tint-badge);color:${v('text-secondary')};font-family:var(--gestalt-font-rounded);font-size:var(--gestalt-type-caption-size);white-space:nowrap}` +
  `${on(S.stepDone)}{border-color:transparent;background:${v('success-subtle')};color:${v('success-text')}}` +
  `${on(S.stepCurrent)}{border-color:${v('info-fill')};background:${v('info-subtle')};color:${v('info-text')}}` +
  `${on(S.stepWarning)}{border-color:transparent;background:${v('warning-subtle')};color:${v('warning-text')}}` +
  `${on(S.stepDanger)}{border-color:transparent;background:${v('danger-subtle')};color:${v('danger-text')}}`;

/**
 * 작업 행. 제목과 배지, 상대 시간을 한 줄에 놓고 상대 시간은 오른쪽 끝에 붙인다.
 * 진행 중인 행은 data-state="active"로 고르고 info-subtle 바탕과 info-fill 테두리를 같이 쓴다.
 * aria-busy는 안을 갱신 중이니 읽기를 미루라는 뜻이라 보조기기가 행을 건너뛸 수 있어서 스타일 훅으로 쓰지 않는다
 */
export const TASK_ROW_CSS =
  `${on(S.taskRow)}{display:flex;align-items:center;gap:var(--gestalt-gap-inline);padding:var(--gestalt-space-1) var(--gestalt-space-2);border:var(--gestalt-stroke-thin) solid transparent;border-radius:var(--gestalt-radius-panel);color:${v('text-primary')}}` +
  `${on(S.taskRowActive)}{border-color:${v('info-fill')};background:${v('info-subtle')}}` +
  `${on(S.taskRowAgo)}{margin-left:auto}`;

/**
 * 상대 시간. time[datetime]에 쓰고 글자는 AGO_JS가 갱신한다.
 * 기술 메타데이터라 mono 글꼴과 가장 작은 글자 단계로 나누고 색은 셋째 단계 text-tertiary를 쓴다
 */
export const AGO_CSS = `${on(S.ago)}{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);font-variant-numeric:tabular-nums;color:${v('text-tertiary')};white-space:nowrap}`;

export const UI_CSS = `${FOCUS_CSS}${SR_ONLY_CSS}${BUTTON_CSS}${TOGGLE_GROUP_CSS}${FIELD_CSS}${DISCLOSURE_CSS}${POPOVER_CSS}${DIALOG_CSS}${EMPTY_CSS}${STEPS_CSS}${TASK_ROW_CSS}${AGO_CSS}`;
