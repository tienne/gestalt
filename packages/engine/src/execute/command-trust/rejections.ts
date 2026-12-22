import { posix } from 'node:path';
import { splitCommand, startsWithTokens } from './shell-split.js';
import {
  commandLines,
  matchesEntry,
  readsStdinAsCode,
  type TrustedEntry,
} from './sources/entry.js';

/**
 * 거절한 명령을 표기만 바꿔 다시 믿게 만들지 못하게, 거절이 어디까지 덮는지 정한다.
 *
 * 승인이 앞부분 일치로 넓게 통하니 거절도 같은 규칙으로 넓힌다. `pnpm ship`을 거절하면 `pnpm 'ship'`,
 * `pnpm run ship`, `npm run ship`, `pnpm ship --prod`, `pnpm ship && pnpm test`를 함께 막는다.
 * 판단이 애매하면 덮는 쪽으로 정한다. 넓게 덮으면 사람이 다시 승인하면 되지만 좁게 덮으면 거절한 명령이 그대로 돈다.
 *
 * 변수나 `$'\x73hip'`처럼 셸이 풀어야 아는 단어는 못 알아본다. 그런 명령은 단순하지 않아서 사람이 같은 문자열을
 * 승인했을 때만 믿는다.
 */

function notationKey(command: string): string | null {
  const { fragments, unsplittable } = splitCommand(command);
  if (unsplittable || fragments.length === 0) return null;
  const last = fragments.length - 1;
  return JSON.stringify(fragments.map((f, i) => [f.tokens, i === last ? null : f.separator]));
}

/** 따옴표와 공백만 다른 같은 명령인가. 단순하지 않은 명령은 문자열이 같을 때만 같다 */
export function isSameCommand(a: string, b: string): boolean {
  if (a === b) return true;
  const key = notationKey(a);
  return key !== null && key === notationKey(b);
}

interface CommandCall {
  /** 부르는 꼴이 달라도 하는 일이 같으면 같은 값 */
  target: string;
  /** 부르는 꼴을 뺀 나머지 인자 */
  args: string[];
}

const PACKAGE_MANAGERS = new Set(['pnpm', 'npm', 'yarn', 'bun']);
const RUN_WORDS = new Set(['run', 'run-script']);
/** 어느 패키지에서 돌릴지 정하는 옵션. 값이 다르면 다른 스크립트다 */
const SCOPE_OPTION = /^(?:--filter|-F|-C|--dir|--cwd|--prefix|--workspace)$/;
const SCOPE_OPTION_WITH_VALUE = /^(?:--filter|--dir|--cwd|--prefix|--workspace)=(.*)$/;

/** 패키지 매니저 호출에서 옵션과 `run`을 걷고 스크립트 이름을 찾는다 */
function packageScriptCall(tokens: readonly string[]): CommandCall | null {
  const pm = posix.basename(tokens[0] ?? '');
  if (!PACKAGE_MANAGERS.has(pm)) return null;
  const scope: string[] = [];
  let i = 1;
  for (; i < tokens.length; i += 1) {
    const word = tokens[i]!;
    const inline = SCOPE_OPTION_WITH_VALUE.exec(word);
    // npm의 -w는 값을 받고 pnpm의 -w는 루트를 고르는 스위치다
    if (
      SCOPE_OPTION.test(word) ||
      (pm === 'npm' && word === '-w') ||
      (pm === 'yarn' && word === 'workspace')
    ) {
      i += 1;
      scope.push(tokens[i] ?? '');
    } else if (inline) {
      scope.push(inline[1]!);
    } else if (!word.startsWith('-') && !RUN_WORDS.has(word)) {
      break;
    }
  }
  const name = tokens[i];
  if (name === undefined) return null;
  const where = scope.filter((s) => s !== '.' && s !== './').join(' ');
  // `npm run ship -- --prod`와 `pnpm ship --prod`를 같게 보려고 이름 바로 뒤의 `--`는 뺀다
  const args = tokens.slice(tokens[i + 1] === '--' ? i + 2 : i + 1);
  return { target: `script:${where}#${name}`, args };
}

/** `bash -e ./scripts/x.sh`와 `scripts/x.sh`를 같은 파일로 본다 */
function scriptFileCall(tokens: readonly string[]): CommandCall | null {
  let i = 0;
  if (/^(?:ba|z|da|k)?sh$/.test(tokens[0] ?? '')) {
    i = 1;
    while (tokens[i]?.startsWith('-')) i += 1;
  }
  const path = tokens[i];
  // 셸에 넘긴 파일은 `sh x.sh`처럼 /가 없어도 경로다
  if (path === undefined || (i === 0 && !path.includes('/'))) return null;
  return { target: `file:${posix.normalize(path)}`, args: tokens.slice(i + 1) };
}

interface PassThrough {
  /** 다음 단어를 값으로 받는 옵션. `-Eu deploy`처럼 묶어 쓴 꼴도 맞는다 */
  takesValue?: RegExp;
  /** 뒤에 온 명령을 안 돌리거나 문자열로 받는 옵션. 이게 있으면 걷지 않는다 */
  runsNothing?: RegExp;
}

/** 뒤에 오는 명령을 그대로 돌리는 말 */
const PASS_THROUGH = new Map<string, PassThrough>([
  ['command', { runsNothing: /^-p*[vV]/ }],
  ['exec', { takesValue: /^-[cl]*a$/ }],
  [
    'env',
    {
      takesValue: /^(?:-[0iv]*[uCPa]|--unset|--chdir|--argv0)$/,
      runsNothing: /^(?:-[0iv]*S|--split-string)/,
    },
  ],
  ['corepack', {}],
  ['nohup', {}],
  ['time', { takesValue: /^(?:-[ahlpqvV]*[fo]|--format|--output)$/ }],
  [
    'sudo',
    {
      takesValue:
        /^(?:-[ABbEHiKkNnPSs]*[ugCchpDRTrtU]|--(?:user|group|close-from|host|prompt|chdir|chroot|command-timeout|role|type|other-user|login-class))$/,
      runsNothing: /^(?:-[ABbEHiKkNnPSs]*[lev]|--(?:list|edit|validate)$)/,
    },
  ],
  ['doas', { takesValue: /^-[Lns]*[uaC]$/ }],
]);

/** `X=1 sudo -u deploy pnpm ship`에서 `pnpm ship`만 남긴다 */
function withoutPassThrough(tokens: readonly string[]): readonly string[] {
  let wordAt = 0;
  let word: PassThrough | undefined;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (/^[A-Za-z_]\w*=/.test(token)) continue;
    if (word && token.startsWith('-')) {
      if (word.runsNothing?.test(token)) return tokens.slice(wordAt);
      if (word.takesValue?.test(token)) i += 1;
      continue;
    }
    word = PASS_THROUGH.get(token);
    if (!word) return tokens.slice(i);
    wordAt = i;
  }
  return tokens;
}

function callsOf(tokens: readonly string[], entries: readonly TrustedEntry[]): CommandCall[] {
  const listed = entries.flatMap((e) =>
    e.target !== undefined && matchesEntry(tokens, e)
      ? [{ target: e.target, args: tokens.slice(e.tokens.length) }]
      : [],
  );
  const parsed = [packageScriptCall(tokens), scriptFileCall(tokens)].filter((c) => c !== null);
  return [...listed, ...parsed];
}

function coversFragment(
  rejectedTokens: readonly string[],
  commandTokens: readonly string[],
  entries: readonly TrustedEntry[],
): boolean {
  if (startsWithTokens(commandTokens, rejectedTokens)) return true;
  const rejected = withoutPassThrough(rejectedTokens);
  const tokens = withoutPassThrough(commandTokens);
  if (startsWithTokens(tokens, rejected)) return true;
  const calls = callsOf(tokens, entries);
  if (calls.length === 0) return false;
  return callsOf(rejected, entries).some((r) =>
    calls.some(
      (c) => c.target === r.target && (r.args.length === 0 || startsWithTokens(c.args, r.args)),
    ),
  );
}

/** 줄 끝 역슬래시로 이은 줄을 붙인다. 셸은 이 줄바꿈을 단어 경계로 안 본다 */
function joinContinuedLines(command: string): string {
  return command.replace(/\\\r?\n/g, '');
}

/**
 * 명령을 가장 잘게 나눈 단어들. 따옴표와 역슬래시를 지운 뒤 공백과 셸 구분 문자를 전부 경계로 본다.
 * `sh''ip`는 `ship`이 되고 `"a b"`는 두 단어가 된다
 */
function looseWords(text: string): string[] {
  return text
    .replace(/\$?["']|\\/g, '')
    .split(/[\s;&|()<>{}`]+/)
    .filter((w) => w !== '');
}

const QUOTED = /\$'(?:\\[^]|[^'\\])*'|"(?:\\[^]|[^"\\])*"|'[^']*'|\\[^]/.source;
/** 파일 이름 자리에 온 명령 치환과 프로세스 치환. 한 번 겹친 것까지 본다 */
const SUBSTITUTION = /[$<>]\((?:[^()]|\([^()]*\))*\)|`[^`]*`/.source;
const REDIRECT = `(?:(?<=^|[\\s;&|()])\\d+)?(?:&>>?|<<<|<<-?|<>|>>|[<>][&|]?)[ \\t]*(?:${QUOTED}|${SUBSTITUTION}|[^\\s;&|()<>"'\\\\\`])*`;
const COMMENT = /(?<=^|\s)#[^\n]*/.source;
/** 따옴표 구간을 먼저 찾아야 그 안의 `>`와 `#`를 리다이렉트나 주석으로 잘못 읽지 않는다 */
const QUOTED_OR_NOISE = new RegExp(`(${QUOTED})|${COMMENT}|${REDIRECT}`, 'g');

const INPUT_REDIRECT = /^\d*(?:<<<|<(?![<>&]))/;

/** 무엇을 돌리는지와 상관없는 리다이렉트와 주석을 걷는다 */
function withoutRedirects(command: string, options: { keepsInput?: boolean } = {}): string {
  return command.replace(QUOTED_OR_NOISE, (noise: string, quoted?: string) => {
    if (quoted !== undefined) return quoted;
    return options.keepsInput && INPUT_REDIRECT.test(noise) ? ` ${noise} ` : ' ';
  });
}

const FRAGMENT_BOUNDARY = /&&|\|\||[;&|\n()`]|\$(?=\()|(?<!\S)[{}](?!\S)/;

function looseFragments(command: string): string[][] {
  return command
    .split(FRAGMENT_BOUNDARY)
    .map(looseWords)
    .filter((words) => words.length > 0);
}

/** 거절한 명령의 조각들. 단순하지 않은 명령은 따옴표를 안 보고 구분 문자마다 나눈다 */
function rejectedFragments(command: string): string[][] {
  const { fragments, unsplittable } = splitCommand(command);
  if (!unsplittable) {
    return fragments.map((f) => looseWords(f.tokens.join(' '))).filter((words) => words.length > 0);
  }
  const lines = commandLines(command, { readsPastUnclear: true }).join('\n');
  const pieces = looseFragments(withoutRedirects(lines));
  // `bash <<EOF`는 본문이 곧 돌리는 명령이다. 본문을 빼면 `bash`만 남아 모든 bash 명령을 막는다
  if (!pieces.some((piece) => readsStdinAsCode(withoutPassThrough(piece)))) return pieces;
  const withBodies = commandLines(command, { readsPastUnclear: true, keepsBodies: true });
  return looseFragments(withoutRedirects(withBodies.join('\n'), { keepsInput: true }));
}

/**
 * 어느 한쪽이 단순하지 않은 명령일 때의 비교. 조각 경계를 믿을 수 없으니 거절한 조각이 순서와 상관없이
 * 명령의 단어열 어디엔가 다 있으면 덮는다
 */
function coversLoosely(
  rejected: string,
  command: string,
  entries: readonly TrustedEntry[],
): boolean {
  const pieces = rejectedFragments(rejected);
  if (pieces.length === 0) return false;
  return [command, withoutRedirects(command), withoutRedirects(command, { keepsInput: true })]
    .map(looseWords)
    .some((words) =>
      pieces.every((piece) =>
        words.some((_, start) => coversFragment(piece, words.slice(start), entries)),
      ),
    );
}

/**
 * 거절한 명령이 이 명령까지 덮는가. 둘 다 단순한 명령이면 조각들이 같은 순서로 붙어 있을 때만 덮는다.
 * `pnpm test && git push`를 거절했다고 `pnpm test`까지 막지 않는다.
 *
 * 둘 가운데 하나라도 단순하지 않으면 단어로 비교한다. 이때는 조각의 순서와 붙어 있는지를 안 본다. 거절한 쪽은
 * 리다이렉트와 주석, heredoc 본문을 걷어서 `pnpm ship 2>&1`을 거절하면 `pnpm ship`도 막는다. 거절한 명령에
 * 대상 없는 셸이나 해석기가 있으면 본문과 입력 리다이렉트가 곧 돌리는 코드라 남긴다. 판정할 명령은 원문과
 * 리다이렉트를 걷은 꼴을 다 보고 본문도 비교에 넣는다.
 *
 * @param entries 같은 스크립트를 부르는 다른 꼴을 알아보는 데 쓴다. 비우면 명령 모양만 보고 가린다
 */
export function rejectionCovers(
  rejected: string,
  command: string,
  entries: readonly TrustedEntry[],
): boolean {
  if (isSameCommand(rejected, command)) return true;
  const r = splitCommand(rejected);
  const c = splitCommand(command);
  if (r.unsplittable || c.unsplittable)
    return coversLoosely(joinContinuedLines(rejected), joinContinuedLines(command), entries);
  if (r.fragments.length === 0) return false;
  return c.fragments.some(
    (_, start) =>
      start + r.fragments.length <= c.fragments.length &&
      r.fragments.every((f, i) =>
        coversFragment(f.tokens, c.fragments[start + i]!.tokens, entries),
      ),
  );
}
