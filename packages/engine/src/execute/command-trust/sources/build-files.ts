import { posix } from 'node:path';
import { commandLines, entriesFromLine, isUsableEntry, type TrustedEntry } from './entry.js';

const MAKE_TARGET =
  /^([A-Za-z0-9_][A-Za-z0-9_.\-/]*(?:\s+[A-Za-z0-9_][A-Za-z0-9_.\-/]*)*)\s*:(?!=)/;

/** 레시피 중간에 와도 레시피를 끝내지 않는 줄 */
const BLANK_OR_COMMENT = /^\s*(?:#|$)/;

/** 레시피 밖의 줄과 그 줄에서 시작해 다음 줄로 이어지는 주석. make는 셸과 달리 주석 끝의 역슬래시도 다음 줄로 잇는다 */
const MAKE_CONTINUED_COMMENT = /^(?!\t)((?:[^#\n\\]+|\\(?:\r?\n|.))*)(#(?:.*\\\r?\n)+.*)?/gm;

const MAKE_DEFINE = /^\s*(?:(?:override|export|unexport|private)\s+)*define(?:\s|\\|$)/;

/**
 * define으로 볼 수 있는 줄부터 파일 끝까지 버린다. 본문은 변수 값인데 `Usage:` 다음에 탭으로 들여 쓴 줄이 있으면
 * 레시피처럼 보인다. 어디서 끝나는지는 make 버전과 들여쓰기에 따라 달라서 endef를 찾지 않는다.
 * 앞줄에서 이어진 줄이면 잘린 명령이 남지 않게 이어지기 시작한 줄부터 버린다
 */
function beforeFirstDefine(text: string): string {
  const lines = text.split(/\r?\n/);
  let start = 0;
  for (const [i, line] of lines.entries()) {
    if (MAKE_DEFINE.test(line)) return lines.slice(0, start).join('\n');
    if (!/\\\s*$/.test(line)) start = i + 1;
  }
  return text;
}

/** Makefile의 타깃(`make <타깃>`)과 레시피 줄 */
export function entriesFromMakefile(text: string, file: string): TrustedEntry[] {
  const base = { source: 'repo-code' as const, location: 'build-file' as const, file };
  const dir = posix.dirname(file);
  const out: TrustedEntry[] = [];
  let inRecipe = false;
  const endsRecipe = (line: string): boolean =>
    !line.startsWith('\t') && !BLANK_OR_COMMENT.test(line);
  const source = beforeFirstDefine(text).replace(
    MAKE_CONTINUED_COMMENT,
    (_, before: string, comment?: string) => (comment === undefined ? before : `${before}#`),
  );
  for (const line of commandLines(source, { endsRecipe })) {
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
  const endsRecipe = (line: string): boolean => /^[^\s#]/.test(line);
  const startsRecipe = (line: string): boolean =>
    !JUST_SETTINGS.test(line) && JUST_RECIPE.test(line);
  for (const line of commandLines(text, { endsRecipe, startsRecipe })) {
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
