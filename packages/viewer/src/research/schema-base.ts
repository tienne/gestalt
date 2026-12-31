import { z } from 'zod';
import { urlString } from '#core/utils/zod-formats.js';

export const idSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/, 'id는 영문, 숫자, -, _만 쓴다');
export const textSchema = z.string().min(1);

export const httpsUrlSchema = urlString().refine(
  (u) => u.startsWith('https://'),
  'https 주소만 쓴다',
);
