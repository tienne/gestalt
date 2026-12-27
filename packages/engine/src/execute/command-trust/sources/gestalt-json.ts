import { postDeployChecksSchema, trustedCommandsSchema } from '#core/core/config.js';
import { isPlainObject } from '#core/core/json-file.js';
import { entriesFromLine, type TrustedEntry } from './entry.js';
import { parseJsonObject } from './parse-json.js';

/**
 * `trustedCommands`와 화면 리뷰가 돌리는 `visualReview.local.install`, `visualReview.local.dev`,
 * 컨덕터가 배포 뒤에 돌리는 `postDeployChecks.environments.*.command`.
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

  if ('postDeployChecks' in parsed) {
    const checks = postDeployChecksSchema.safeParse(parsed['postDeployChecks']);
    if (checks.success)
      commands.push(...Object.values(checks.data.environments).map((e) => e.command));
    else errors.push(`${file}: postDeployChecks가 형식에 안 맞아 이 칸을 믿지 않아요`);
  }

  const out: TrustedEntry[] = [];
  for (const c of commands) entriesFromLine(c, { source: 'gestalt-json', file }, out);
  return out;
}
