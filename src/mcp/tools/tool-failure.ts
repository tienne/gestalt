// MCP 도구의 실패 응답 꼴. 스킬이 code와 message, error 문자열을 파싱하므로 출력 바이트가 바뀌면 안 된다.

export interface ToolError {
  code: string;
  message: string;
  /** 입력 JSON에서 틀린 칸의 경로 */
  path?: string;
}

/** E는 architecture처럼 칸을 더 싣는 도구가 넓혀 쓴다 */
export interface ToolFailure<E extends ToolError = ToolError> {
  ok: false;
  errors: E[];
}

/** blick 투영만 errors 배열 없이 code와 message를 바로 싣는다 */
export interface FlatToolFailure {
  ok: false;
  code: string;
  message: string;
}

/** 멤버마다 따로 본다. 유니언째 keyof를 걸면 모든 멤버에 공통인 키만 남아 멤버 하나에 숨은 키를 놓친다 */
type UnsafeMember<E, K extends PropertyKey> = E extends unknown
  ? string extends keyof E
    ? E
    : Extract<keyof E, K> extends never
      ? never
      : E
  : never;

/** extra가 앞 칸을 덮어쓰지 못하게 K와 겹치는 키나 문자열 인덱스 시그니처가 있는 멤버가 하나라도 있으면 never로 막는다 */
type WithoutKeys<E, K extends PropertyKey> = [UnsafeMember<E, K>] extends [never] ? E : never;

/**
 * 실패 하나를 errors 배열에 담는다. extra는 errors 뒤에 넣은 순서대로 붙는다.
 */
export function fail(code: string, message: string): ToolFailure;
export function fail<E extends Record<string, unknown>>(
  code: string,
  message: string,
  extra: WithoutKeys<E, 'ok' | 'errors'>,
): ToolFailure & E;
export function fail(code: string, message: string, extra?: Record<string, unknown>): ToolFailure {
  const errors = [{ code, message }];
  const out = { ok: false as const, errors, ...extra };
  // 타입 검사를 피해 들어온 extra가 ok나 errors를 덮어도 되돌린다. 키 순서는 그대로다
  out.ok = false;
  out.errors = errors;
  return out;
}

/** 스키마 검사처럼 같은 code로 메시지가 여러 개 나온 실패 */
export function failEach(code: string, messages: readonly string[]): ToolFailure {
  return { ok: false, errors: messages.map((message) => ({ code, message })) };
}

export function flatFail(code: string, message: string): FlatToolFailure {
  return { ok: false, code, message };
}

export interface FormatErrorOptions<E extends Record<string, unknown> = Record<string, never>> {
  /** 들여쓰기 없이 한 줄로 낸다 */
  compact?: boolean;
  /** error 뒤에 넣은 순서대로 붙는다. 값이 undefined인 칸은 JSON에서 빠진다 */
  extra?: WithoutKeys<E, 'error'>;
}

/**
 * `{ error }` 응답 문자열. 기본은 두 칸 들여쓰기다.
 */
export function formatError<E extends Record<string, unknown> = Record<string, never>>(
  message: string,
  opts: FormatErrorOptions<E> = {},
): string {
  const body = { error: message, ...opts.extra };
  body.error = message;
  return opts.compact ? JSON.stringify(body) : JSON.stringify(body, null, 2);
}
