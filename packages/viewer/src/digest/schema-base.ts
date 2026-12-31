import { z } from 'zod';
import { integerNumber } from '#core/utils/zod-formats.js';

// packages/viewer/src/research/schema-base.ts를 복제했다. research는 읽기만 하기로 해서 import하지 않는다
export const idSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/, 'id는 영문, 숫자, -, _만 쓴다');
export const textSchema = z.string().min(1);

export { SLUG_PATTERN } from '../shared/slug.js';

export const sentenceIndex = integerNumber().nonnegative();

export const SLIDE_SOURCE_PATTERN = /^slides-[a-f0-9]{24}$/;

export const citeSchema = z
  .object({
    source: z.string().regex(SLIDE_SOURCE_PATTERN).optional(),
    key: sentenceIndex,
    from: sentenceIndex,
    to: sentenceIndex,
  })
  .refine((c) => c.from <= c.to, 'from이 to보다 크다');

export type Cite = z.infer<typeof citeSchema>;

/** HTML lang 속성과 리포트 키, 파일 이름에 실려서 언어 태그 꼴만 받는다 */
export const LANG_TAG_PATTERN = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
