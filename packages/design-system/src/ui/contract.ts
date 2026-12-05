/**
 * ui 조각의 구조와 동작 층, 모양 층이 같이 읽는 약속 값.
 * docs/design-system.md의 표와 같아야 하고 tests/unit/ui/contract.test.ts가 둘을 대조한다
 */

export const UI_SCOPES = [
  'dialog',
  'popover',
  'disclosure',
  'toggle-group',
  'steps',
  'task-row',
  'field',
  'button',
  'empty',
  'ago',
] as const;
export type UiScope = (typeof UI_SCOPES)[number];

export const UI_PARTS = [
  'root',
  'trigger',
  'content',
  'item',
  'close',
  'indicator',
  'label',
] as const;
export type UiPart = (typeof UI_PARTS)[number];

export const UI_STATES = [
  'open',
  'closed',
  'on',
  'off',
  'active',
  'inactive',
  'done',
  'current',
  'pending',
] as const;
export type UiState = (typeof UI_STATES)[number];

export interface UiScopeRule {
  parts: readonly UiPart[];
  states: readonly UiState[];
}

export const UI_SCOPE_RULES: Readonly<Record<UiScope, UiScopeRule>> = {
  dialog: { parts: ['trigger', 'content', 'close', 'label'], states: ['open', 'closed'] },
  popover: { parts: ['root', 'trigger', 'content'], states: ['open', 'closed'] },
  disclosure: { parts: ['root', 'trigger', 'content'], states: ['open', 'closed'] },
  'toggle-group': { parts: ['root', 'item'], states: ['on', 'off'] },
  steps: { parts: ['root', 'item', 'indicator', 'label'], states: ['done', 'current', 'pending'] },
  'task-row': { parts: ['root', 'indicator', 'label'], states: ['active', 'inactive'] },
  field: { parts: ['root'], states: [] },
  button: { parts: ['root'], states: ['on', 'off'] },
  empty: { parts: ['root'], states: [] },
  ago: { parts: ['root'], states: [] },
};

export const UI_ORIENTATIONS = ['horizontal', 'vertical'] as const;
export type UiOrientation = (typeof UI_ORIENTATIONS)[number];

/** 단계 색. 상태 셋(done, current, pending)만으로는 사람 판단 대기와 실패를 못 가른다 */
export const UI_TONES = ['warning', 'danger'] as const;
export type UiTone = (typeof UI_TONES)[number];

export const UI_VARIANTS = ['quiet', 'button'] as const;
export type UiVariant = (typeof UI_VARIANTS)[number];

/** 보조 속성마다 쓸 수 있는 scope */
export const UI_TONE_SCOPES: readonly UiScope[] = ['steps'];
export const UI_VARIANT_SCOPES: readonly UiScope[] = ['button', 'disclosure', 'popover'];
export const UI_ORIENTATION_SCOPES: readonly UiScope[] = ['toggle-group', 'steps'];

/**
 * 조각 요소에 찍을 data 속성 문자열. 값이 없는 조건부 속성(disabled, orientation, tone, variant)은 찍지 않는다.
 * 앞에 공백 하나를 붙여 돌려주므로 태그 이름 뒤에 그대로 이어 쓴다
 */
export function uiAttrs(
  scope: UiScope,
  part: UiPart,
  opts: {
    state?: UiState;
    disabled?: boolean;
    orientation?: UiOrientation;
    tone?: UiTone;
    variant?: UiVariant;
  } = {},
): string {
  let out = ` data-scope="${scope}" data-part="${part}"`;
  if (opts.state) out += ` data-state="${opts.state}"`;
  if (opts.disabled) out += ' data-disabled=""';
  if (opts.orientation) out += ` data-orientation="${opts.orientation}"`;
  if (opts.tone) out += ` data-tone="${opts.tone}"`;
  if (opts.variant) out += ` data-variant="${opts.variant}"`;
  return out;
}
