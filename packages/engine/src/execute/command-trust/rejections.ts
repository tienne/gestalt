import { posix } from 'node:path';
import { splitCommand, startsWithTokens } from './shell-split.js';
import { commandLines, readsStdinAsCode, type TrustedEntry } from './sources/entry.js';

/**
 * 거절한 명령을 표기만 바꿔 다시 믿게 만들지 못하게, 거절이 어디까지 덮는지 정한다.
 *
 * 승인이 앞부분 일치로 넓게 통하니 거절도 같은 규칙으로 넓힌다. `pnpm ship`을 거절하면 `pnpm 'ship'`,
 * `pnpm run ship`, `npm run ship`, `pnpm ship --prod`, `pnpm ship && pnpm test`를 함께 막는다.
 * `pnpm --reporter silent ship`처럼 옵션을 끼운 꼴은 옵션 뒤에 거절한 이름이 있는지만 본다. 옵션마다 값을 받는지
 * 적어 두면 빠진 옵션 하나로 피해 갈 수 있다.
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

/** 명령이 무엇을 돌리는지 읽은 것. 옵션 뒤의 단어는 옵션 값일 수도 있어 한 명령에서 여럿이 나온다 */
interface Reading {
  /** 같은 이름이라도 스크립트와 파일, 타깃을 가른다. 이름을 못 가리는 도구는 도구 이름으로 가른다 */
  kind: string;
  tool: string;
  /** 스크립트나 타깃, 파일, 하위 명령의 이름 */
  name: string;
  /** 어느 패키지나 디렉토리에서 돌리는지 */
  scope: string[];
  /** 이름 뒤에 온 인자 */
  args: readonly string[];
}

const PACKAGE_MANAGERS = new Set(['pnpm', 'npm', 'yarn', 'bun']);
const TARGET_RUNNERS = new Set(['make', 'gmake', 'just']);
const FILE_RUNNER = /^(?:(?:ba|z|da|k|fi)?sh|node|tsx|ts-node|python3?|ruby|perl)$/;
const RUN_WORDS = new Set(['run', 'run-script']);
/** 어느 패키지에서 돌릴지 정하는 옵션. 값이 다르면 다른 스크립트다 */
const SCOPE_OPTION = /^(?:--filter|-F|-C|--dir|--directory|--cwd|--prefix|--workspace)$/;
const SCOPE_OPTION_WITH_VALUE = /^(?:--filter|--dir|--directory|--cwd|--prefix|--workspace)=(.*)$/;
const OPTION = /^[-+]/;
const ASSIGNMENT = /^[A-Za-z_]\w*=/;

/** `./scripts/x.sh`와 `scripts/x.sh`, `apps/web/`와 `apps/web`을 같게 본다 */
function normalizeName(word: string): string {
  return posix.normalize(word).replace(/(?<=.)\/$/, '');
}

function kindOf(tool: string): string {
  if (PACKAGE_MANAGERS.has(tool)) return 'script';
  if (FILE_RUNNER.test(tool)) return 'file';
  return TARGET_RUNNERS.has(tool) ? 'target' : `tool:${tool}`;
}

/**
 * 명령이 돌리는 것을 읽는다. 옵션이 값을 받는지는 안 따진다. 옵션 바로 뒤의 단어는 돌릴 것일 수도 있고
 * 옵션 값일 수도 있으니 둘 다 남기고, 앞이 옵션이 아닌 단어가 나오면 거기서 멈춘다.
 * `bash -eo pipefail x.sh`는 `pipefail`에 `x.sh`를 넘긴 것과 `x.sh`를 돌린 것 둘로 읽는다
 */
function readingsOf(tokens: readonly string[]): Reading[] {
  const first = tokens[0];
  if (first === undefined) return [];
  const tool = posix.basename(first);
  const kind = kindOf(tool);
  const out: Reading[] = [];
  if (first.includes('/')) {
    const file = { kind: 'file', tool, name: normalizeName(first), scope: [] };
    out.push({ ...file, args: tokens.slice(1) });
  }
  const isScoped = kind === 'script' || kind === 'target';
  const scope: string[] = [];
  let sawRun = false;
  let afterOption = false;
  for (let i = 1; i < tokens.length; i += 1) {
    const word = tokens[i]!;
    const inline = isScoped ? SCOPE_OPTION_WITH_VALUE.exec(word) : null;
    // npm의 -w는 값을 받고 pnpm의 -w는 루트를 고르는 스위치다
    const takesScope =
      (isScoped && SCOPE_OPTION.test(word)) ||
      (tool === 'npm' && word === '-w') ||
      (tool === 'yarn' && word === 'workspace');
    if (takesScope) {
      i += 1;
      scope.push(normalizeName(tokens[i] ?? ''));
      afterOption = false;
    } else if (inline) {
      scope.push(normalizeName(inline[1]!));
      afterOption = false;
    } else if (OPTION.test(word)) {
      afterOption = true;
    } else if (kind === 'script' && !sawRun && RUN_WORDS.has(word)) {
      sawRun = true;
      afterOption = false;
    } else if (!ASSIGNMENT.test(word)) {
      const where = scope.filter((s) => s !== '.');
      out.push({
        kind,
        tool,
        name: normalizeName(word),
        scope: where,
        args: tokens.slice(i + 1),
      });
      if (!afterOption) break;
      afterOption = false;
    }
  }
  return out;
}

/** `--env=prod`는 `--env`와 `prod`로, `-j4`는 `-j`와 `4`로 나눈다 */
function optionParts(token: string): string[] {
  const at = token.startsWith('--') ? token.indexOf('=') : 2;
  if (!OPTION.test(token) || at < 0 || at >= token.length) return [normalizeName(token)];
  return [token.slice(0, at), normalizeName(token.slice(at).replace(/^=/, ''))];
}

/** 단어들과 옵션에 붙은 값 */
function wordsIn(tokens: readonly string[]): ReadonlySet<string> {
  return new Set(tokens.flatMap((t) => [normalizeName(t), ...optionParts(t)]));
}

/** 거절한 인자가 명령에 다 들어 있는가. 순서를 바꾸거나 다른 인자를 끼워 피하지 못하게 자리는 안 본다 */
function hasArgs(rejected: Reading, words: ReadonlySet<string>): boolean {
  return rejected.args.every(
    (arg) =>
      arg === '--' || words.has(normalizeName(arg)) || optionParts(arg).every((p) => words.has(p)),
  );
}

function runsSameThing(a: Reading, b: Reading): boolean {
  return a.kind === b.kind && a.name === b.name && a.scope.join(' ') === b.scope.join(' ');
}

/** 같은 스크립트를 부르는 다른 꼴까지 넣는다. `pnpm --filter @x/web test`를 거절하면 `pnpm -C apps/web test`가 붙는다 */
function withOtherForms(readings: readonly Reading[], entries: readonly TrustedEntry[]): Reading[] {
  const listed = entries.flatMap((e) =>
    e.target === undefined ? [] : readingsOf(e.tokens).map((r) => ({ target: e.target, form: r })),
  );
  const others = readings.flatMap((r) => {
    const targets = new Set(listed.filter((l) => runsSameThing(l.form, r)).map((l) => l.target));
    return listed
      .filter((l) => targets.has(l.target) && !runsSameThing(l.form, r))
      .map((l) => ({ ...l.form, args: r.args }));
  });
  return [...readings, ...others];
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
    if (ASSIGNMENT.test(token)) continue;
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

interface RejectedPiece {
  tokens: readonly string[];
  /** 앞에 붙은 말을 걷은 단어들 */
  bare: readonly string[];
  readings: Reading[];
}

function rejectedPiece(tokens: readonly string[], entries: readonly TrustedEntry[]): RejectedPiece {
  const bare = withoutPassThrough(tokens);
  return { tokens, bare, readings: withOtherForms(readingsOf(bare), entries) };
}

/**
 * 거절한 이름이 옵션 뒤에 나오는가. 옵션마다 값을 받는지 알 수 없으니 옵션 뒤의 단어를 전부 돌릴 것으로 본다.
 * 그래서 `git log --grep ship`처럼 이름이 인자로만 든 명령도 막는다. make와 just는 뒤에 온 단어가 전부 타깃일
 * 수 있어 옵션이 없어도 본다
 */
function namesAfterOption(
  rejected: Reading,
  tokens: readonly string[],
  words: ReadonlySet<string>,
): boolean {
  if (!words.has(rejected.name) || !hasArgs(rejected, words)) return false;
  if (!rejected.scope.every((s) => words.has(s))) return false;
  let sawOption = false;
  let sawTool = false;
  for (const token of tokens) {
    sawOption ||= OPTION.test(token);
    const mayRun = sawOption || (sawTool && rejected.kind === 'target');
    const isSameKind = sawTool || !rejected.kind.startsWith('tool:');
    if (mayRun && isSameKind && optionParts(token).includes(rejected.name)) return true;
    sawTool ||= posix.basename(token) === rejected.tool;
  }
  return false;
}

/** 단어열이 거절한 조각으로 시작하거나 거절한 것과 같은 것을 돌리는가 */
function startsWithRejected(
  rejected: RejectedPiece,
  commandTokens: readonly string[],
  words: ReadonlySet<string>,
): boolean {
  if (startsWithTokens(commandTokens, rejected.tokens)) return true;
  const tokens = withoutPassThrough(commandTokens);
  if (startsWithTokens(tokens, rejected.bare)) return true;
  const readings = readingsOf(tokens);
  return rejected.readings.some(
    (r) => readings.some((c) => runsSameThing(c, r)) && hasArgs(r, words),
  );
}

/** 거절한 조각이 이 단어열에 있는가. `startsAnywhere`면 단어열 중간에서 시작하는 것까지 본다 */
function coversWords(
  rejected: RejectedPiece,
  tokens: readonly string[],
  options: { startsAnywhere?: boolean } = {},
): boolean {
  const words = wordsIn(tokens);
  if (rejected.readings.some((r) => namesAfterOption(r, tokens, words))) return true;
  const starts = options.startsAnywhere ? tokens.keys() : [0];
  return [...starts].some((at) => startsWithRejected(rejected, tokens.slice(at), words));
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
  const pieces = rejectedFragments(rejected).map((words) => rejectedPiece(words, entries));
  if (pieces.length === 0) return false;
  return [command, withoutRedirects(command), withoutRedirects(command, { keepsInput: true })]
    .map(looseWords)
    .some((words) => pieces.every((p) => coversWords(p, words, { startsAnywhere: true })));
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
  const pieces = r.fragments.map((f) => rejectedPiece(f.tokens, entries));
  return c.fragments.some(
    (_, start) =>
      start + pieces.length <= c.fragments.length &&
      pieces.every((piece, i) => coversWords(piece, c.fragments[start + i]!.tokens)),
  );
}
