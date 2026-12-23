import { posix } from 'node:path';
import { splitCommand } from './shell-split.js';
import {
  ASSIGNMENT,
  EXACT_WHEN_ALONE,
  LAUNCHERS,
  NEVER_FIRST,
  targetAfter,
} from './sources/entry.js';

/**
 * 거절이 어디까지 덮는지 정한다. 거절한 명령에 든 단어를 전부 이름으로 보고 그 이름이 판정할 명령 어디에든
 * 있으면 덮는다. `pnpm ship`을 거절하면 `npm run ship -w web`도 `make e2e ship`도 막는다.
 *
 * 도구별로 옵션을 해석해 진짜 대상을 고르지 않는다. 그렇게 고르면 모르는 도구나 옵션이 나올 때마다 대상을
 * 놓친다. 평범한 단어는 자리를 안 보고 이름에 넣는다. 자리를 보는 건 도구 이름이나 `run` 같은 말을 이름에
 * 넣을지, 그 도구나 모든 명령을 막을지 정할 때뿐이다. 상관없는 명령까지 막으면 사람이 그 명령을 승인하면
 * 되지만 덜 막으면 거절한 명령이 그대로 돈다.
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

/**
 * 바로 뒤에 돌릴 명령이 오는 말. 도구 뒤의 `exec`, `dlx`, `x`는 placeAfterSkipped가 따로 본다. 그 밖의 말 뒤에
 * 온 도구 이름은 스크립트나 파일일 수 있어 이름으로 둔다
 */
const COMMAND_FOLLOWS = new Set([
  ...NEVER_FIRST,
  ...['npx', 'pnpx', 'bunx', 'uvx', 'corepack', 'cross-env', 'timeout', 'nice'],
]);
/** 뒤에 온 단어가 전부 타깃일 수 있어 `run`도 이름으로 보는 도구 */
const TARGET_RUNNERS = new Set(['make', 'gmake', 'just', 'task', 'gradle', 'mvn']);
/** 타깃을 안 적어도 정해 둔 일을 하는 도구. `make -C web`은 기본 타깃을 돌리는데 그게 거절한 타깃일 수 있다 */
const RUNS_DEFAULT = new Set([...TARGET_RUNNERS, 'cargo']);
/** 자리를 옮기거나 출력만 하는 명령. 이 말만 빼고 뒤에 온 단어는 이름으로 본다. `test`는 흔한 스크립트 이름이라 안 뺀다 */
const QUIET = new Set(
  'cd pushd popd pwd echo printf true false : [ [[ sleep wait read trap'.split(' '),
);
/** 도구 뒤에서 하위 명령으로 쓰여 이름에서 뺄 수 있는 말 */
const RUN_WORDS = new Set(['run', 'run-script', 'exec', 'dlx', 'x', 'compose', 'workspace']);

function isTool(name: string): boolean {
  return LAUNCHERS.has(name) || TARGET_RUNNERS.has(name) || EXACT_WHEN_ALONE.has(name);
}

/** 자리에 따라 이름이 아닐 수 있는 말인가. 여기 안 걸리는 단어는 어디에 있든 이름이다 */
function mayBeSkipped(name: string): boolean {
  return isTool(name) || COMMAND_FOLLOWS.has(name) || QUIET.has(name) || RUN_WORDS.has(name);
}

function isShell(name: string): boolean {
  return name === 'ash' || LAUNCHERS.get(name)?.readsStdin === 'shell';
}

/** 뒤에 온 글이나 파일을 셸로 돌리는 말 */
const RUNS_TEXT = new Set(['eval', 'source', 'su']);

/** 바로 뒤의 말을 코드로 돌리는 옵션인가. `-Ic`처럼 묶어 쓴 옵션도 보고 `-mship`과 `-rtime`은 모듈 이름이라 뺀다 */
function takesCode(tool: string, word: string): boolean {
  const runsCode = LAUNCHERS.get(tool)?.readsStdin === 'interpreter' || /^(?:bun|deno)$/.test(tool);
  return runsCode && /^(?:-(?!-)[^mMr]*[cepE]|--eval|--print|eval$)/.test(word);
}

/** `./scripts/x.sh`는 `x.sh`로, `ship-it@latest`는 `ship-it`으로 줄인다. `cd scripts && ./x.sh`처럼 자리를 옮겨도 알아본다 */
function shortName(word: string): string {
  return posix.basename(posix.normalize(word)).replace(/(?<=.)@[^@]*$/, '');
}

/**
 * 끝에서부터 이만큼의 조각만으로 이름을 만든다. 구분 문자만 이어진 긴 단어에서 비교할 이름이 불어나지 않게 한다.
 * 조각이 이보다 많은 타깃은 앞에 패키지가 붙은 꼴을 못 알아본다
 */
const MAX_TARGET_PARTS = 9;

/** `:app:deploy`나 `web#deploy`처럼 패키지를 앞에 붙인 타깃에서 앞을 뗀 이름들 */
function targetNames(name: string): string[] {
  const parts = name.split(/[:#]/).slice(-MAX_TARGET_PARTS);
  return parts.map((_, i) => parts.slice(i).join(':')).filter((t) => t !== name && isName(t));
}

/** 숫자나 기호뿐인 단어는 이름이 아니다 */
function isName(word: string): boolean {
  return /[^\d\p{P}\p{S}]|_/u.test(word);
}

/** 줄 끝 역슬래시로 이은 줄을 붙인다. 셸은 이 줄바꿈을 단어 경계로 안 본다 */
function joinContinuedLines(command: string): string {
  return command.replace(/\\\r?\n/g, '');
}

const stripQuotes = (text: string): string => text.replace(/\$?["']|\\/g, '');

/** 명령에 든 단어들. 따옴표 안과 `=` 뒤 값까지 나눠 어디에 있든 찾는다 */
function tokenizeLoosely(command: string): string[] {
  const text = joinContinuedLines(command);
  // `printf 'pnpm ship\n' | sh`의 `\n`은 줄바꿈일 수도, 역슬래시로 감싼 n일 수도 있어 둘 다 본다
  return [text, text.replace(/\\[nrt]/g, ' ')]
    .flatMap((t) => stripQuotes(t).split(/[\s;&|()<>{}`=,]+/))
    .filter((w) => w !== '')
    .map(shortName);
}

/** 변수, 글롭, 명령 치환이 든 단어. `[ -f x ]`의 괄호는 글롭이 아니다 */
const HAS_VARIABLE = /[$*?]|(?<=[^[\]])[[\]]|[[\]](?=[^[\]])/;

const SHORT_OPTION = /^-[a-zA-Z]./;
const QUOTED = /\\[^]|"(?:\\[^]|[^"\\])*"|\$'(?:\\[^]|[^'\\])*'|'[^']*'/g;
/** 리다이렉트, 명령을 나누는 문자, 단어. 중괄호는 묶음인지 확장인지 안 가리고 경계로만 쓴다 */
const TOKEN = /&>>?|[<>]+[&|]?|[;&|()\n`]|[^\s;&|()<>{}`]+/g;

/** 거절한 명령을 단어와 구분 문자로 나눈다. 공백이 든 따옴표는 명령일 수 있어 괄호처럼 다룬다 */
function tokenize(command: string): string[] {
  const text = joinContinuedLines(command).replace(QUOTED, (quoted) => {
    // `$'\x73hip'`는 셸이 풀어야 아는 단어라 변수처럼 이름을 모르는 것으로 둔다
    if (quoted.startsWith('$') && quoted.includes('\\')) return '$';
    return /^\$?["'][^]*\s/.test(quoted) ? `(${quoted.replace(/^\$?["']|["']$/g, '')})` : quoted;
  });
  return (
    stripQuotes(text)
      .replace(/`([^`]*)`/g, '$($1)')
      .match(TOKEN) ?? []
  );
}

interface Fragment {
  words: string[];
  /** 첫 단어가 돌릴 명령일 수 있는가. 닫는 괄호와 리다이렉트 뒤는 아니다 */
  startsCommand: boolean;
  /** 공백이 든 따옴표나 괄호에서 끝났다. 그 안에 돌릴 파일이나 코드가 있다 */
  endsAtGroup: boolean;
}

function toFragments(tokens: readonly string[]): Fragment[] {
  const fragments: Fragment[] = [];
  const open = (startsCommand: boolean): Fragment => {
    const fragment = { words: [], startsCommand, endsAtGroup: false };
    fragments.push(fragment);
    return fragment;
  };
  let now = open(true);
  for (const token of tokens) {
    if (token === '(') now.endsAtGroup = true;
    if (/^(?:&>|[<>)])/.test(token)) now = open(false);
    else if (/^[;&|(\n`]$/.test(token)) now = open(true);
    else now.words.push(token);
  }
  return fragments;
}

/** 단어가 놓인 자리. 돌릴 명령이 올 자리인지, 도구 바로 뒤의 하위 명령 자리인지, 그 뒤의 인자인지 */
type Place = 'command' | 'subcommand' | 'argument';

/** 도구가 뒤에 온 것을 돌리는 하위 명령인가. 다른 도구에서는 같은 말이 스크립트나 파일 이름이다 */
function isRunWord(word: string, tool: string): boolean {
  if (word === 'x') return tool === 'npm' || tool === 'bun';
  if (word === 'compose') return tool === 'docker' || tool === 'podman';
  if (word === 'workspace') return tool === 'yarn';
  return RUN_WORDS.has(word);
}

/** 이름에서 빼도 되는 말이면 다음 단어의 자리를, 이름으로 둘 말이면 null을 돌려준다 */
function placeAfterSkipped(name: string, place: Place, tool: string | undefined): Place | null {
  if (place === 'argument') return null;
  if (place === 'subcommand') {
    if (!isRunWord(name, tool ?? '')) return null;
    if (name === 'compose' || name === 'workspace') return 'subcommand';
    return ['exec', 'dlx', 'x'].includes(name) ? 'command' : 'argument';
  }
  // `source test`의 test는 명령이 아니라 파일이다
  if (name === 'source' || name === '.') return 'argument';
  if (tool === undefined && QUIET.has(name)) return 'argument';
  if (COMMAND_FOLLOWS.has(name)) return 'command';
  if (!isTool(name)) return null;
  const takesOnlyNames = TARGET_RUNNERS.has(name) || LAUNCHERS.get(name)?.readsStdin !== undefined;
  return takesOnlyNames ? 'argument' : 'subcommand';
}

/** 거절한 명령에서 찾은 이름을 모은다 */
class NameCollector {
  readonly names = new Set<string>();
  /** `-Bmship`처럼 값이 어디서 시작하는지 모르는 옵션 */
  readonly shortOptions = new Set<string>();

  constructor(private readonly hasHeredoc: boolean) {}

  /** 이름으로 넣었으면 true */
  add(word: string): boolean {
    const name = shortName(word);
    // heredoc을 닫는 말로 가장 흔해서 이름으로 두면 상관없는 heredoc을 다 막는다
    if (name === 'EOF' && this.hasHeredoc) return false;
    if (SHORT_OPTION.test(name)) this.shortOptions.add(name);
    if (!isName(name) || name.startsWith('-')) return false;
    this.names.add(name);
    return true;
  }

  addAll(words: Iterable<string>): boolean {
    return Array.from(words, (w) => this.add(w)).includes(true);
  }
}

interface FragmentReading {
  /** 명령 자리에서 이름으로 안 넣고 뺀 말 */
  skipped: string[];
  /** 맨 안쪽 도구 */
  tool: string | undefined;
  /** 맨 안쪽 도구 뒤에서 이름을 찾았는가 */
  hasName: boolean;
  /** 도구가 돌릴 파일이나 하위 명령이 적혀 있는가 */
  hasOperand: boolean;
  /** `$CMD`처럼 돌리는 명령이 변수에 들어 있는가 */
  runsVariable: boolean;
}

function readFragment(fragment: Fragment, found: NameCollector): FragmentReading {
  const reading: FragmentReading = {
    skipped: [],
    tool: undefined,
    hasName: false,
    hasOperand: fragment.endsAtGroup,
    runsVariable: false,
  };
  let place: Place = fragment.startsCommand ? 'command' : 'argument';
  /** 바로 앞이 옵션이라 이 단어가 그 값일 수 있는가 */
  let mayBeValue = false;
  for (const word of fragment.words) {
    const { tool } = reading;
    const [first = '', ...values] = word.split(/[=,]/);
    if (ASSIGNMENT.test(word)) {
      // `make MODE=release`는 타깃을 안 적은 것이라 hasName은 그대로 둔다
      found.addAll(place === 'command' ? values : [first, ...values]);
      continue;
    }
    if (tool !== undefined && takesCode(tool, first)) found.add(tool);
    if (/^[-+]/.test(first)) {
      // 셸은 대개 `-lc`처럼 값 없는 옵션만 묶는다. 이 옵션을 이름에 넣으면 다른 `bash -lc`까지 전부 막는다.
      // `fish -c'ship'`처럼 붙여 쓴 값은 놓친다(docs/configuration.md의 한계)
      if (isShell(tool ?? '') && SHORT_OPTION.test(first)) {
        // `bash -eu 2>&1`의 2를 돌릴 파일로 읽지 않게 다음 단어는 옵션 값일 수 있다고 본다
        mayBeValue = true;
        continue;
      }
      reading.hasName = found.addAll([first, ...values]) || reading.hasName;
      mayBeValue = first !== '--' && values.length === 0;
      continue;
    }
    const name = shortName(first);
    const next: Place | null = values.length > 0 ? null : placeAfterSkipped(name, place, tool);
    if (next !== null) {
      if (place === 'command') {
        reading.skipped.push(name);
        // `timeout 10m make`의 10m은 make가 돌릴 이름이 아니다
        reading.hasName = false;
      }
      // `./scripts/test`는 도구 이름과 같아도 레포의 파일이다
      if (first.includes('/')) found.add(first);
      if (isTool(name)) reading.tool = name;
      place = next;
      // `yarn workspace web run ship`의 web 뒤에는 아직 하위 명령이 온다
      mayBeValue = name === 'workspace';
      continue;
    }
    if (place === 'command' && HAS_VARIABLE.test(word)) reading.runsVariable = true;
    if (found.addAll([first, ...values])) reading.hasName = true;
    // 옵션 값일 수 있는 단어나 `timeout 10m pnpm ship`의 10m 뒤에는 아직 돌릴 명령이 온다
    const keepsPlace = mayBeValue || (place === 'command' && /^\d/.test(name));
    mayBeValue = false;
    if (keepsPlace) continue;
    if (!first.startsWith('/dev/')) reading.hasOperand = true;
    place = name === 'vitest' && place !== 'argument' ? 'subcommand' : 'argument';
  }
  return reading;
}

interface CommandReading {
  found: NameCollector;
  /** 명령 자리에서 이름으로 안 넣고 뺀 말 */
  skipped: ReadonlySet<string>;
  /** `make && pnpm ship`의 make처럼 무엇을 돌릴지 안 적고 부른 도구와 그 앞의 말 */
  bare: ReadonlySet<string>;
  /** 돌리는 명령이 변수에 들어 있는가 */
  runsVariable: boolean;
}

function readCommand(command: string): CommandReading {
  const tokens = tokenize(command);
  const readsInput = tokens.some((t) => /^(?:\||<.*|-|\/dev\/.+)$/.test(t));
  const found = new NameCollector(command.includes('<<'));
  const skipped = new Set<string>();
  const bare = new Set<string>();
  let runsVariable = false;

  for (const fragment of toFragments(tokens)) {
    const reading = readFragment(fragment, found);
    const { tool = '' } = reading;
    const readsCode = readsInput && !reading.hasOperand;
    if (readsCode && LAUNCHERS.get(tool)?.readsStdin === 'interpreter') found.add(tool);
    runsVariable ||= reading.runsVariable;
    // 셸은 입력이나 따옴표 안을 돌린다. 그 안의 단어가 이미 이름이다
    const runsElsewhere = fragment.endsAtGroup || (readsCode && isShell(tool));
    for (const word of reading.skipped) {
      skipped.add(word);
      if (!reading.hasName && !runsElsewhere && !QUIET.has(word)) bare.add(word);
    }
  }
  return { found, skipped, bare, runsVariable };
}

/**
 * 자리를 안 따지고 이름으로 볼 단어들. readCommand가 명령을 잘못 읽어도 평범한 단어는 여기서 다 들어온다.
 * 변수나 글롭이 든 단어는 여기서 안 더하지만 readFragment가 읽은 단어는 변수나 글롭이 들어도 이름으로 남아서
 * `nx run $APP:deploy`를 거절하면 `pnpm deploy`도 막힌다
 */
function plainNames(command: string): string[] {
  const withoutVariables = command.replace(/(?<![\w./-])[A-Za-z_]\w*=/g, ' ');
  return tokenizeLoosely(withoutVariables).filter(
    (w) => !w.startsWith('-') && !mayBeSkipped(w) && !HAS_VARIABLE.test(w),
  );
}

/**
 * 타깃 없이 불러 기본 타깃을 돌리는 도구들. 판정할 명령에서만 본다. `uv run make`처럼 다른 도구가 돌려도 찾으려고
 * 도구가 어느 자리에 있는지는 안 본다. `cargo run` 뒤의 단어는 돌린 프로그램이 받는 인자라 타깃이 아니다
 */
function toolsRunningDefault(command: string): string[] {
  const tokens = tokenize(command);
  return tokens.map(shortName).filter((tool, i) => {
    if (!RUNS_DEFAULT.has(tool)) return false;
    const target = targetAfter(tokens, i) ?? '';
    return !isName(target) || (tool === 'cargo' && /^r(?:un)?$/.test(target));
  });
}

interface RejectedNames {
  names: ReadonlySet<string>;
  shortOptions: ReadonlySet<string>;
  /** 명령 어디에든 든 도구 이름 */
  tools: ReadonlySet<string>;
  /** 무엇을 막으려 했는지 몰라 모든 명령을 덮는다 */
  coversAll: boolean;
}

function readRejected(command: string): RejectedNames {
  const words = new Set(tokenizeLoosely(command));
  const { found, skipped, bare, runsVariable } = readCommand(command);
  // 셸이 섞인 명령에서는 변수가 곧 돌리는 명령일 수 있다. 어느 변수인지 고르면 표기마다 놓쳐서 자리를 안 따진다
  const hasShell = skipped.has('.') || [...words].some((w) => RUNS_TEXT.has(w) || isShell(w));
  const runsUnknown = runsVariable || (hasShell && /[$`]/.test(command));
  // `make sh{ip,}`처럼 셸이 풀어야 아는 이름도 변수와 같다
  const isUnresolved =
    tokenize(command).some((t) => HAS_VARIABLE.test(t)) ||
    joinContinuedLines(command)
      .split(/\s/)
      .some((w) => w.includes('{') && /,|\.\./.test(w));

  found.addAll(bare);
  // `echo "go build" | xargs pnpm`에서는 앞에서 뺀 도구 이름이 스크립트 이름일 수 있다
  if (isUnresolved || skipped.has('xargs') || found.names.size === 0) found.addAll(skipped);
  const coversAll = runsUnknown || found.names.size === 0;
  found.addAll(plainNames(command));
  const { names, shortOptions } = found;
  return { names, shortOptions, tools: new Set([...words].filter(isTool)), coversAll };
}

/** 이 명령을 거절하면 모든 명령을 덮는가 */
export function rejectionCoversAll(rejected: string): boolean {
  return readRejected(rejected).coversAll;
}

/**
 * 거절한 명령이 이 명령까지 덮는가. 이어 붙인 명령을 거절했으면 거기 든 이름 하나만 있어도 덮는다.
 * `make`나 `make -C web`처럼 타깃 없이 도구만 부른 명령은 거절한 명령에 같은 도구가 있으면 덮는다.
 * 무엇을 막으려 했는지 모르는 거절은 모든 명령을 덮는다. 돌릴 명령 자리에 변수나 글롭이 있는 `$CMD`,
 * 셸(eval, source, su 포함)과 `$`나 백틱이 같이 있는 명령, 이름도 도구도 없는 `./1`이 그렇다
 */
export function rejectionCovers(rejected: string, command: string): boolean {
  if (isSameCommand(rejected, command)) return true;
  const { names, shortOptions, tools, coversAll } = readRejected(rejected);
  if (coversAll) return true;
  const words = [...new Set(tokenizeLoosely(command))];
  const { bare } = readCommand(command);
  // 묶어 쓴 짧은 옵션은 값이 어디서 시작하는지 모르니 끝만 맞춰 본다
  const endsWithAny = (options: readonly string[], targets: Iterable<string>): boolean =>
    options.length > 0 &&
    [...targets].some((t) => options.some((o) => o.length >= t.length + 2 && o.endsWith(t)));
  const attached = [...shortOptions].map((o) => o.slice(2)).filter(isName);
  const options = words.filter((w) => SHORT_OPTION.test(w));
  const targets = new Set([...names].flatMap(targetNames));
  return (
    // 둘 다 앞을 떼면 `ship:check` 거절이 `lint:check`까지 막는다
    words.some((w) => names.has(w) || targets.has(w) || targetNames(w).some((t) => names.has(t))) ||
    endsWithAny(options, [...names, ...attached]) ||
    endsWithAny([...shortOptions], new Set(words.filter((w) => !w.startsWith('-') && isName(w)))) ||
    [...bare, ...toolsRunningDefault(command)].some((w) => tools.has(w))
  );
}
