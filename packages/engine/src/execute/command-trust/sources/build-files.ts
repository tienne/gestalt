import { posix } from 'node:path';
import { commandLines, entriesFromLine, isUsableEntry, type TrustedEntry } from './entry.js';

const MAKE_TARGET =
  /^([A-Za-z0-9_][A-Za-z0-9_.\-/]*(?:\s+[A-Za-z0-9_][A-Za-z0-9_.\-/]*)*)\s*:(?!=)/;

/** 레시피 중간에 와도 레시피를 끝내지 않는 줄 */
const BLANK_OR_COMMENT = /^\s*(?:#|$)/;

/** make는 셸과 달리 주석 끝의 역슬래시도 다음 줄로 잇는다 */
const MAKE_COMMENT = /^#(?:.*\\\r?\n)*.*/gm;

/** Makefile의 타깃(`make <타깃>`)과 레시피 줄 */
export function entriesFromMakefile(text: string, file: string): TrustedEntry[] {
  const base = { source: 'repo-code' as const, location: 'build-file' as const, file };
  const dir = posix.dirname(file);
  const out: TrustedEntry[] = [];
  let inRecipe = false;
  const endsRecipe = (line: string): boolean =>
    !line.startsWith('\t') && !BLANK_OR_COMMENT.test(line);
  for (const line of commandLines(text.replace(MAKE_COMMENT, '#'), { endsRecipe })) {
    if (line.startsWith('\t')) {
      if (inRecipe) entriesFromLine(line.trim().replace(/^[@+-]+/, ''), base, out);
      continue;
    }
    if (BLANK_OR_COMMENT.test(line)) continue;
    const m = MAKE_TARGET.exec(line);
    inRecipe = m !== null;
    if (!m) continue;
    for (const target of m[1]!.split(/\s+/)) {
      const named = { ...base, target: `${file}#${target}` };
      out.push({ ...named, tokens: ['make', target] });
      if (dir !== '.') out.push({ ...named, tokens: ['make', '-C', dir, target] });
    }
  }
  return out;
}

const JUST_RECIPE = /^@?([A-Za-z_][A-Za-z0-9_-]*)(?:\s[^:]*)?:(?!=)/;
const JUST_SETTINGS = /^(?:set|alias|export|import|mod)\s/;

/** justfile의 레시피(`just <레시피>`)와 레시피 본문. shebang 레시피 본문은 셸이 아니라 건너뛴다 */
export function entriesFromJustfile(text: string, file: string): TrustedEntry[] {
  const base = { source: 'repo-code' as const, location: 'build-file' as const, file };
  const out: TrustedEntry[] = [];
  let inRecipe = false;
  let shebang = false;
  let firstBodyLine = false;
  for (const line of commandLines(text, { endsRecipe: (l) => /^[^\s#]/.test(l) })) {
    if (/^\s*$/.test(line)) continue;
    if (/^[ \t]/.test(line)) {
      if (!inRecipe) continue;
      const body = line.trim();
      if (firstBodyLine) {
        shebang = body.startsWith('#!');
        firstBodyLine = false;
      }
      if (shebang || body.startsWith('#')) continue;
      entriesFromLine(body.replace(/^[@-]+/, ''), base, out);
      continue;
    }
    if (line.startsWith('#')) continue;
    inRecipe = false;
    if (JUST_SETTINGS.test(line)) continue;
    const m = JUST_RECIPE.exec(line);
    if (!m) continue;
    inRecipe = true;
    firstBodyLine = true;
    shebang = false;
    out.push({ ...base, target: `${file}#${m[1]!}`, tokens: ['just', m[1]!] });
  }
  return out;
}

/** Dockerfile의 RUN 명령. JSON 꼴이면 토큰을 그대로 쓰고 `sh -c` 꼴이면 그 문자열을 다시 나눈다 */
export function entriesFromDockerfile(text: string, file: string): TrustedEntry[] {
  const base = { source: 'repo-code' as const, location: 'build-file' as const, file };
  const out: TrustedEntry[] = [];
  for (const line of commandLines(text)) {
    const m = /^\s*RUN\s+(.*)$/i.exec(line);
    if (!m) continue;
    const rest = m[1]!.replace(/^(?:--[a-z-]+=\S+\s+)+/i, '').trim();
    if (rest.startsWith('<<')) continue;
    if (!rest.startsWith('[')) {
      entriesFromLine(rest, base, out);
      continue;
    }
    let argv: unknown;
    try {
      argv = JSON.parse(rest);
    } catch {
      // JSON 꼴이 깨진 RUN은 건너뛴다
      continue;
    }
    if (!Array.isArray(argv) || !argv.every((a): a is string => typeof a === 'string')) continue;
    const [cmd, flag, script] = argv;
    if (
      cmd !== undefined &&
      /(?:^|\/)(?:ba)?sh$/.test(cmd) &&
      flag === '-c' &&
      script !== undefined
    ) {
      entriesFromLine(script, base, out);
    } else if (isUsableEntry(argv)) {
      out.push({ ...base, tokens: argv });
    }
  }
  return out;
}
