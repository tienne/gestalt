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
 * union이 어느 칸이 틀렸는지 없이 `Invalid input`만 낸다
 */
export function integerNumber() {
  return z.number().refine(Number.isInteger, 'Expected integer, received float');
}
