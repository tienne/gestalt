import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { liveAskSchema } from '#viewer/architecture/live-ask.js';
import { storedCommentSchema } from '#viewer/digest/comments.js';
import { diagramSchema } from '#viewer/digest/diagram-schema.js';
import { knowledgeLinkSchema } from '#viewer/digest/lens-schema.js';
import { stepSchema } from '#viewer/digest/lens-steps.js';
import { analogyMapSchema } from '#viewer/digest/lens-widget-schema.js';
import { ocrFileSchema } from '#viewer/digest/ocr.js';
import { followupSchema, reportOptionsSchema } from '#viewer/digest/schema.js';
import { sessionRequestSchema } from '#viewer/digest/session-request.js';
import { parseTemplate } from '#viewer/digest/templates.js';
import { translationInputSchema } from '#viewer/digest/translate.js';
import { factChipSchema, VISUAL_DATA_SCHEMAS } from '#viewer/onboarding/schema.js';

const rocket = '\u{1F680}';
/** UTF-16 길이는 상한을 넘고 코드 포인트 수는 안 넘는 값. zod 4의 `.max()`는 이 값을 받는다 */
const over = (max: number) => rocket.repeat(Math.floor(max / 2) + 1);
const tooLong = (max: number) => `String must contain at most ${max} character(s)`;
const messages = (schema: z.ZodType, input: unknown) =>
  schema.safeParse(input).error?.issues.map((issue) => issue.message) ?? [];

describe('이모지가 든 글의 길이 상한', () => {
  const cases: [string, number, z.ZodType, (value: string) => unknown][] = [
    ['댓글 본문', 2000, storedCommentSchema.shape.text, (v) => v],
    ['트리맵 단위', 12, diagramSchema, (v) => ({ kind: 'treemap', unit: v })],
    ['표 칸 라벨', 20, diagramSchema, (v) => ({ kind: 'grid', marks: [{ label: v }] })],
    ['노트 인용', 400, knowledgeLinkSchema.shape.quote, (v) => v],
    ['단계 이름', 60, stepSchema.shape.label, (v) => v],
    ['비유가 안 맞는 지점', 200, analogyMapSchema.shape.breaks, (v) => [v]],
    ['화면 글자', 2000, ocrFileSchema.shape.items, (v) => [{ sec: 0, i: 0, text: v }]],
    ['리포트 요청문', 2000, reportOptionsSchema.shape.prompt, (v) => v],
    ['후속 질문 인용', 600, followupSchema.shape.quote, (v) => v],
    ['세션 요청 slug', 64, sessionRequestSchema, (v) => ({ action: 'report', slug: v })],
    ['번역문', 2000, translationInputSchema.shape.items, (v) => [{ i: 0, translation: v }]],
    ['뷰어 질문', 500, liveAskSchema.shape.question, (v) => v],
    ['온보딩 개념 칩', 60, factChipSchema.shape.text, (v) => v],
    ['시퀀스 설명 줄', 32, VISUAL_DATA_SCHEMAS.sequence, (v) => ({ messages: [{ note: v }] })],
  ];

  it.each(cases)('%s: UTF-16 %i자까지 받는다', (_name, max, schema, input) => {
    expect(messages(schema, input(over(max)))).toContain(tooLong(max));
    expect(messages(schema, input(rocket.repeat(max / 2)))).not.toContain(tooLong(max));
  });

  it('템플릿 제목은 UTF-16 40자까지 받는다', () => {
    const template = (title: string) =>
      parseTemplate(
        `---\nid: memo\ntitle: ${title}\ndescription: 설명\nblocks: [text]\n---\n지시`,
        'user',
        'memo.md',
      );
    expect(() => template(over(40))).toThrow(`title: ${tooLong(40)}`);
  });
});

it('노트 인용은 이모지 두 개도 네 자로 센다', () => {
  const { quote } = knowledgeLinkSchema.shape;
  expect(quote.parse(rocket.repeat(2))).toBe(rocket.repeat(2));
  expect(messages(quote, '세글자')).toEqual(['String must contain at least 4 character(s)']);
});
