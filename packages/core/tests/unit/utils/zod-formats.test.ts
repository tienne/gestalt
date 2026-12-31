import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import {
  integerNumber,
  maxUnits,
  minUnits,
  offsetDateTimeString,
  urlString,
} from '../../../src/utils/zod-formats.js';
import { installLegacyZodMessages } from '../../../src/utils/zod-messages.js';

installLegacyZodMessages();

describe('urlString', () => {
  it.each(['https://example.com', 'http://localhost:3000/a?b=c', 'file:///tmp/a'])(
    '%s을 받는다',
    (value) => {
      expect(urlString().parse(value)).toBe(value);
    },
  );

  it('앞뒤 공백이 있는 주소를 고치지 않고 그대로 돌려준다', () => {
    expect(urlString().parse(' https://example.com ')).toBe(' https://example.com ');
  });

  it.each(['', 'example.com', '/a/b'])('%j은 거절한다', (value) => {
    expect(urlString().safeParse(value).error?.issues[0]?.message).toBe('Invalid url');
  });
});

describe('offsetDateTimeString', () => {
  it.each([
    '2026-12-31T10:00:00Z',
    '2026-12-31T10:00:00.123Z',
    '2026-12-31T10:00Z',
    '2026-12-31T10:00:00+09:00',
    '2026-12-31T10:00:00+0900',
    '2028-02-29T00:00:00Z',
  ])('%s을 받는다', (value) => {
    expect(offsetDateTimeString().parse(value)).toBe(value);
  });

  it.each([
    '2026-12-31',
    '2026-12-31T10:00:00',
    '2026-13-01T10:00:00Z',
    '2026-02-29T10:00:00Z',
    '2026-12-31T24:00:00Z',
    '2026-12-31 10:00:00Z',
    '',
  ])('%j은 거절한다', (value) => {
    expect(offsetDateTimeString().safeParse(value).error?.issues[0]?.message).toBe(
      'Invalid datetime',
    );
  });
});

describe('integerNumber', () => {
  it('union 안에서도 틀린 칸의 경로와 문구를 낸다', () => {
    const cell = z.union([z.object({ row: integerNumber().nonnegative() }), z.string()]);
    expect(cell.safeParse({ row: 3 }).success).toBe(true);
    expect(cell.safeParse({ row: 1.5 }).error?.issues).toMatchObject([
      { path: ['row'], message: 'Expected integer, received float' },
    ]);
  });
});

/** 이모지 하나는 코드 포인트로 1이고 UTF-16 길이로 2다 */
describe('문자열 길이', () => {
  const rocket = '\u{1F680}';
  const upTo40 = z.string().check(...maxUnits(40));

  it.each([rocket.repeat(20), '가'.repeat(40), ''])('상한과 같거나 짧은 값을 받는다', (value) => {
    expect(upTo40.parse(value)).toBe(value);
  });

  it.each([
    ['UTF-16 길이만 넘는 값', rocket.repeat(21)],
    ['코드 포인트로도 넘는 값', '가'.repeat(41)],
  ])('%s은 문구 하나로 거절한다', (_name, value) => {
    expect(upTo40.safeParse(value).error?.issues.map((i) => i.message)).toEqual([
      'String must contain at most 40 character(s)',
    ]);
  });

  it('상한에 적어 둔 문구를 두 경우 모두에 쓴다', () => {
    const schema = z.string().check(...maxUnits(2, '두 글자까지예요'));
    for (const value of [rocket.repeat(2), 'abc']) {
      expect(schema.safeParse(value).error?.issues.map((i) => i.message)).toEqual([
        '두 글자까지예요',
      ]);
    }
  });

  it('상한이 JSON 스키마에 남는다', () => {
    expect(z.toJSONSchema(upTo40)).toMatchObject({ type: 'string', maxLength: 40 });
  });

  it('이모지가 든 값의 하한도 UTF-16 길이로 센다', () => {
    const schema = z.string().trim().check(minUnits(8));
    expect(schema.parse(`네 좋아요 ${rocket}`)).toBe(`네 좋아요 ${rocket}`);
    expect(schema.safeParse(' 네 좋아요  ').error?.issues.map((i) => i.message)).toEqual([
      'String must contain at least 8 character(s)',
    ]);
  });

  it('union 안에서도 길이 문구를 그대로 낸다', () => {
    const inUnion = z.union([z.string().check(minUnits(2), ...maxUnits(3)), z.number()]);
    const message = (value: string) => inUnion.safeParse(value).error?.issues.map((i) => i.message);
    expect(message(rocket.repeat(2))).toEqual(['String must contain at most 3 character(s)']);
    expect(message('a')).toEqual(['String must contain at least 2 character(s)']);
  });

  it('타입이 틀린 값에는 길이를 재지 않는다', () => {
    expect(upTo40.safeParse(1).error?.issues.map((i) => i.code)).toEqual(['invalid_type']);
    expect(z.string().check(minUnits(2)).safeParse(null).error?.issues).toHaveLength(1);
  });
});
