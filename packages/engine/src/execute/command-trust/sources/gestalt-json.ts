import { trustedCommandsSchema } from '#core/core/config.js';
import { isPlainObject } from '#core/core/json-file.js';
import { entriesFromLine, type TrustedEntry } from './entry.js';
import { parseJsonObject } from './parse-json.js';

/**
 * `trustedCommands`와 화면 리뷰가 돌리는 `visualReview.local.install`, `visualReview.local.dev`.
 * 못 읽은 칸은 믿지 않고 이유를 errors에 남긴다
 */
export function entriesFromGestaltJson(
  text: string,
  file: string,
  errors: string[] = [],
): TrustedEntry[] {
  const parsed = parseJsonObject(text, file, errors);
  if (!parsed) return [];

  const commands: string[] = [];
  const trusted = trustedCommandsSchema.safeParse(parsed['trustedCommands']);
  if (trusted.success) commands.push(...trusted.data);
  else errors.push(`${file}: trustedCommands가 형식에 안 맞아 이 칸을 믿지 않아요`);

  const visual = parsed['visualReview'];
  const local = isPlainObject(visual) ? visual['local'] : undefined;
  if (isPlainObject(local)) {
    for (const key of ['install', 'dev']) {
      const v = local[key];
      if (typeof v === 'string') commands.push(v);
    }
  }
  const out: TrustedEntry[] = [];
  for (const c of commands) entriesFromLine(c, { source: 'gestalt-json', file }, out);
  return out;
}
