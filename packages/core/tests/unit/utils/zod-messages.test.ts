import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { installLegacyZodMessages, typeMismatch } from '../../../src/utils/zod-messages.js';

installLegacyZodMessages();

function messages(schema: z.ZodType, input: unknown): string[] {
  return schema.safeParse(input).error?.issues.map((i) => i.message) ?? [];
}

/** 기대값은 같은 스키마와 입력을 zod 3.25.76에 넣어 받은 문구다 */
describe('zod 3 기본 문구', () => {
  const union = z.discriminatedUnion('k', [
    z.object({ k: z.literal('a') }),
    z.object({ k: z.literal('b') }),
  ]);

  it.each<[string, z.ZodType, unknown, string]>([
    ['빠진 값', z.object({ a: z.string() }), {}, 'Required'],
    ['빠진 enum', z.enum(['a', 'b']), undefined, 'Required'],
    ['타입 불일치', z.string(), 1, 'Expected string, received number'],
    ['null', z.object({}), null, 'Expected object, received null'],
    ['NaN', z.number(), NaN, 'Expected number, received nan'],
    ['레코드', z.record(z.string(), z.string()), [], 'Expected object, received array'],
    ['정수', z.number().int(), 1.5, 'Expected integer, received float'],
    ['문자열 자리의 무한대', z.string(), Infinity, 'Expected string, received number'],
    ['literal', z.literal('x'), 'y', 'Invalid literal value, expected "x"'],
    ['enum', z.enum(['a', 'b']), 'c', "Invalid enum value. Expected 'a' | 'b', received 'c'"],
    ['enum 자리의 숫자', z.enum(['a', 'b']), 1, "Expected 'a' | 'b', received number"],
    ['union', z.union([z.string(), z.number()]), true, 'Invalid input'],
    ['판별 union', union, { k: 'c' }, "Invalid discriminator value. Expected 'a' | 'b'"],
    ['모르는 키', z.strictObject({}), { a: 1, b: 2 }, "Unrecognized key(s) in object: 'a', 'b'"],
    ['문자열 길이', z.string().min(2), 'a', 'String must contain at least 2 character(s)'],
    ['문자열 정확한 길이', z.string().length(2), 'a', 'String must contain exactly 2 character(s)'],
    [
      '배열 길이',
      z.array(z.string()).max(1),
      ['a', 'b'],
      'Array must contain at most 1 element(s)',
    ],
    [
      'required를 붙인 배열',
      z.object({ a: z.array(z.string()).optional() }).required(),
      {},
      'Required',
    ],
    [
      'enum 키 레코드의 모르는 키',
      z.partialRecord(z.enum(['a', 'b']), z.string()),
      { c: 'x' },
      "Invalid enum value. Expected 'a' | 'b', received 'c'",
    ],
    ['숫자 하한', z.number().min(2), 1, 'Number must be greater than or equal to 2'],
    ['숫자 상한', z.number().lt(2), 2, 'Number must be less than 2'],
    ['배수', z.number().multipleOf(3), 4, 'Number must be a multiple of 3'],
    ['정규식', z.string().regex(/^a/), 'b', 'Invalid'],
    ['앞머리', z.string().startsWith('/'), 'b', 'Invalid input: must start with "/"'],
    ['uuid', z.guid(), 'b', 'Invalid uuid'],
    [
      '짧은 레코드 키',
      z.record(z.string().min(2), z.number()),
      { a: 1 },
      'String must contain at least 2 character(s)',
    ],
  ])('%s', (_name, schema, input, expected) => {
    expect(messages(schema, input)).toEqual([expected]);
  });

  it('required를 붙인 칸이 빠지면 안쪽 타입을 기대한 타입으로 돌려준다', () => {
    const seen: unknown[] = [];
    const schema = z.object({ a: z.array(z.string()).optional() }).required();
    const result = schema.safeParse(
      {},
      {
        error: (issue) => void seen.push(typeMismatch(issue)),
      },
    );
    // zod는 error를 읽을 때 문구를 만든다
    expect(result.error?.issues).toHaveLength(1);
    expect(seen).toEqual([{ expected: 'array', received: 'undefined' }]);
  });

  it('스키마에 적은 문구가 있으면 그 문구를 쓴다', () => {
    expect(messages(z.string().min(1, '비어 있어요'), '')).toEqual(['비어 있어요']);
    expect(messages(z.string({ error: '글자가 필요해요' }), 1)).toEqual(['글자가 필요해요']);
  });
});
