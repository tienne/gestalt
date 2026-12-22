import { posix } from 'node:path';
import {
  commandLines,
  ENDS_WITH_BACKSLASH,
  entriesFromLine,
  isUsableEntry,
  type TrustedEntry,
} from './entry.js';

const MAKE_TARGET =
  /^([A-Za-z0-9_][A-Za-z0-9_.\-/]*(?:\s+[A-Za-z0-9_][A-Za-z0-9_.\-/]*)*)\s*:(?!=)/;

/** 레시피 중간에 와도 레시피를 끝내지 않는 줄 */
const BLANK_OR_COMMENT = /^\s*(?:#|$)/;

/** 레시피 밖의 줄과 그 줄에서 시작해 다음 줄로 이어지는 주석. make는 셸과 달리 주석 끝의 역슬래시도 다음 줄로 잇는다 */
const MAKE_CONTINUED_COMMENT = /^(?!\t)((?:[^#\n\\]+|\\(?:\r?\n|.))*)(#(?:.*\\\r?\n)+.*)?/gm;

const MAKE_DEFINE = /^[ \t]*(?:(?:override|export|private)\s+)*define\s+[^\s:=+?!]/;
/** define 안에서 짝을 셀 때 make가 보는 꼴. 탭으로 시작하거나 앞에 override나 export가 붙은 줄은 안 센다 */
const MAKE_NESTED_DEFINE = /^(?!\t)[ \t]*define(?:\s|$)/;
const MAKE_ENDEF = /^(?!\t)[ \t]*endef(?:\s|$)/;

/**
 * define 블록을 `define` 한 줄로 줄인다. 본문은 변수 값인데 `Usage:` 다음에 탭으로 들여 쓴 줄이 있으면 레시피처럼 보인다.
 * 탭으로 들여 쓴 define은 조건문 안의 블록인지 레시피 줄인지 확실하지 않아서 늘 블록으로 보고 뒤를 버린다
 */
function withoutDefineBodies(text: string): string {
  const lines = text.split(/\r?\n/);
  const kept: string[] = [];
  let depth = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const start = i;
    while (i + 1 < lines.length && ENDS_WITH_BACKSLASH.test(lines[i]!)) i += 1;
    const physical = lines.slice(start, i + 1);
    const logical = physical.map((line) => line.replace(/\\$/, ' ')).join('');
    if (depth > 0) {
      if (MAKE_NESTED_DEFINE.test(logical)) depth += 1;
      else if (MAKE_ENDEF.test(logical)) depth -= 1;
    } else if (MAKE_DEFINE.test(logical)) {
      depth = 1;
      // 이 줄이 없으면 endef 뒤의 탭 줄이 블록 앞 레시피에 이어진 것처럼 읽힌다
      kept.push('define');
    } else {
      kept.push(...physical);
    }
  }
  return kept.join('\n');
}

/** Makefile의 타깃(`make <타깃>`)과 레시피 줄 */
export function entriesFromMakefile(text: string, file: string): TrustedEntry[] {
  const base = { source: 'repo-code' as const, location: 'build-file' as const, file };
  const dir = posix.dirname(file);
  const out: TrustedEntry[] = [];
  let inRecipe = false;
  const endsRecipe = (line: string): boolean =>
    !line.startsWith('\t') && !BLANK_OR_COMMENT.test(line);
  const source = withoutDefineBodies(
    text.replace(MAKE_CONTINUED_COMMENT, (_, before: string, comment?: string) =>
      comment === undefined ? before : `${before}#`,
    ),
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
