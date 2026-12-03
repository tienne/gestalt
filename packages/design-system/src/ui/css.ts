/**
 * 세 화면(영상 요약과 렌즈, 로컬 PR, 컨덕터)이 같이 싣는 일반 UI 규칙.
 * 네이티브 요소(button, select, input)에 .ui- 클래스를 달아 쓰고 상태는 클래스 대신 ARIA 속성으로 고른다.
 * 숫자를 직접 적지 않고 semantic 토큰과 component 토큰만 읽는다.
 */
const v = (role: string) => `var(--gestalt-color-${role})`;

// 포커스 링은 컴포넌트가 아니라 기반 규칙이라 맨 앞에 둔다. 이 문자열만 실어도 키보드 초점이 보인다
const FOCUS_CSS = `:focus-visible{outline:var(--gestalt-focus-ring);outline-offset:var(--gestalt-space-half)}`;

// 화면에서는 숨기고 스크린 리더에는 읽힌다. 1px과 clip은 모양 값이 아니라 숨김 기법이다
const SR_ONLY_CSS = `.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}`;

/** 버튼. 눌림 상태가 있는 버튼(aria-pressed)도 같은 클래스를 쓴다 */
export const BUTTON_CSS =
  `.ui-button{display:inline-flex;align-items:center;justify-content:center;gap:var(--gestalt-space-1);min-height:var(--gestalt-control-height);padding:0 var(--gestalt-space-3);border:var(--gestalt-stroke-thin) solid ${v('border')};border-radius:var(--gestalt-radius-control);background:${v('surface')};color:${v('text')};font:inherit;line-height:1.2;cursor:pointer}` +
  `.ui-button:hover{border-color:${v('border-strong')}}` +
  `.ui-button[aria-pressed="true"]{background:var(--gestalt-control-pressed-bg);border-color:var(--gestalt-control-pressed-bg);color:${v('on-accent')}}` +
  `.ui-button[aria-disabled="true"],.ui-button:disabled{color:${v('text-muted')};border-color:${v('border')};cursor:not-allowed}` +
  // 조용한 버튼도 눌리면 눌림 바탕을 그대로 보여야 해서 눌리지 않은 때만 바탕을 걷는다
  `.ui-button.is-quiet:not([aria-pressed="true"]){border-color:transparent;background:none}` +
  `.ui-button.is-quiet:not([aria-pressed="true"]):hover{border-color:${v('border')}}`;

/** 토글 묶음. 안의 버튼은 .ui-button이고 묶음 안에서는 알약 모양으로 붙는다 */
export const TOGGLE_GROUP_CSS =
  `.ui-toggle-group{display:inline-flex;flex-wrap:wrap;align-items:center;gap:var(--gestalt-space-1)}` +
  `.ui-toggle-group>.ui-button{border-radius:var(--gestalt-radius-pill)}`;

/** 입력칸과 선택 */
export const FIELD_CSS =
  `.ui-input,.ui-select{min-height:var(--gestalt-control-height);padding:0 var(--gestalt-space-2);border:var(--gestalt-stroke-thin) solid ${v('border')};border-radius:var(--gestalt-radius-control);background:${v('background')};color:${v('text')};font:inherit}` +
  `.ui-input:hover,.ui-select:hover{border-color:${v('border-strong')}}` +
  `.ui-input::placeholder{color:${v('text-muted')}}`;

export const UI_CSS = `${FOCUS_CSS}${SR_ONLY_CSS}${BUTTON_CSS}${TOGGLE_GROUP_CSS}${FIELD_CSS}`;
