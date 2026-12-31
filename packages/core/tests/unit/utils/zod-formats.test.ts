import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { integerNumber, offsetDateTimeString, urlString } from '../../../src/utils/zod-formats.js';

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
