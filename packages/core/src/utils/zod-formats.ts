import { z } from 'zod';

/**
 * zod 4에서 받는 범위가 달라진 값을 zod 3과 같은 범위로 받는다.
 * 이미 저장된 파일과 사람이 적은 설정이 버전을 올렸다고 거절되거나 값이 바뀌면 안 된다
 */

/** zod 4의 `z.url()`은 앞뒤 공백을 떼고 통과시켜서 저장되는 값이 달라진다 */
export function urlString() {
  return z.string().refine((value) => URL.canParse(value), 'Invalid url');
}

const OFFSET_TIME = /T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

/** zod 4의 `z.iso.datetime()`은 초를 뺀 시각과 콜론 없는 시간대(`+0900`)를 거절한다 */
export function offsetDateTimeString() {
  return z
    .string()
    .refine(
      (value) =>
        OFFSET_TIME.test(value) && z.iso.date().safeParse(value.replace(OFFSET_TIME, '')).success,
      'Invalid datetime',
    );
}

/**
 * union 안에 넣는 정수. zod 4의 `.int()`는 어긋나는 순간 그 스키마의 검사를 멈춰서
 * union이 어느 칸이 틀렸는지 알려주지 않고 `Invalid input`만 낸다
 */
export function integerNumber() {
  return z.number().refine(Number.isInteger, 'Expected integer, received float');
}

/**
 * 문자열 길이의 상한. zod 4의 `.max()`는 코드 포인트로 세서 이모지가 든 값을 zod 3보다 길게 받는다.
 * `maxLength`가 JSON 스키마에 남도록 zod의 검사를 두고 UTF-16 길이가 넘는 경우만 더 거른다
 */
export function maxUnits(maximum: number, message?: string) {
  return [
    z.maxLength(maximum, message),
    (ctx: z.core.ParsePayload<string>) => {
      const { value } = ctx;
      // 코드 포인트로도 넘으면 zod의 검사가 이미 같은 문구를 냈다
      if (value.length <= maximum || [...value].length > maximum) return;
      ctx.issues.push({
        code: 'too_big',
        origin: 'string',
        maximum,
        inclusive: true,
        input: value,
        // 빠지면 검사가 여기서 멈춘 것으로 쳐서 union이 이 문구를 버린다
        continue: true,
        ...(message !== undefined && { message }),
      });
    },
  ] as const;
}

/** 문자열 길이의 2 이상 하한. zod 4의 `.min()`은 코드 포인트로 세서 이모지가 든 짧은 값을 거절한다 */
export function minUnits(minimum: number) {
  return (ctx: z.core.ParsePayload<string>) => {
    if (ctx.value.length >= minimum) return;
    ctx.issues.push({
      code: 'too_small',
      origin: 'string',
      minimum,
      inclusive: true,
      input: ctx.value,
      continue: true,
    });
  };
}
