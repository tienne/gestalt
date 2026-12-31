import { describe, expect, it } from 'vitest';
import { cardSourceSchema, evidenceSchema } from '#viewer/digest/lens-schema.js';
import { followupSchema } from '#viewer/digest/schema.js';

describe('evidenceSchema', () => {
  it.each([
    [{ table: 't1', row: 1.5, col: 0 }, ['row']],
    [{ cite: { key: 1.5, from: 0, to: 0 } }, ['cite', 'key']],
  ])('정수가 아닌 자리를 경로로 짚는다', (input, path) => {
    expect(evidenceSchema.safeParse(input).error?.issues).toMatchObject([
      { path, message: 'Expected integer, received float' },
    ]);
  });
});

it('카드 출처 주소 끝의 공백을 고치지 않고 받는다', () => {
  const source = { id: 's1', url: 'https://a.com ', title: '글' };
  expect(cardSourceSchema.parse(source).url).toBe(source.url);
});

it('이모지로 여덟 자를 채운 짧은 인용을 받는다', () => {
  const cite = { key: 0, from: 0, to: 0 };
  const quote = '네 좋아요 \u{1F600}';
  const base = { kind: 'correction', anchor: cite, cite, note: '메모' };
  expect(followupSchema.parse({ ...base, quote }).quote).toBe(quote);
  expect(followupSchema.safeParse({ ...base, quote: '네 좋아요' }).success).toBe(false);
});
