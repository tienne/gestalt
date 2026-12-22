import { posix } from 'node:path';
import { splitCommand } from './shell-split.js';
import {
  ASSIGNMENT,
  commandLines,
  EXACT_WHEN_ALONE,
  LAUNCHERS,
  NEVER_FIRST,
  RUNS_WHAT_FOLLOWS,
  type Launcher,
} from './sources/entry.js';

/**
 * 거절이 어디까지 덮는지 정한다. 거절한 명령에서 대상 이름(스크립트, 타깃, 파일, 하위 명령)을 뽑고 그 이름이
 * 판정할 명령 어디에든 있으면 덮는다. `pnpm ship`을 거절하면 `npm run ship -w web`도 `make e2e ship`도 막는다.
 *
 * 도구나 순서, 옵션, 패키지는 안 따진다. 하나라도 따지면 그 표기를 바꿔 거절을 피할 수 있다. 상관없는 명령까지
 * 막으면 사람이 그 명령을 승인하면 되지만 덜 막으면 거절한 명령이 그대로 돈다.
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

/** 뒤에 온 단어가 전부 타깃일 수 있는 도구 */
const TARGET_RUNNERS = new Set(['make', 'gmake', 'just']);
const PACKAGE_MANAGERS = new Set(['pnpm', 'npm', 'yarn', 'bun']);
/** 거절한 명령에 섞여 있어도 이름을 안 뽑는 명령. 이것만 있는 명령이면 뽑는다 */
const QUIET = new Set([
  'cd',
  'pushd',
  'popd',
  'pwd',
  'echo',
  'printf',
  'true',
  'false',
  ':',
  'set',
  'unset',
  'export',
  'local',
  'readonly',
  'declare',
  'typeset',
  'test',
  '[',
  '[[',
  'sleep',
  'wait',
  'read',
  'shift',
  'return',
  'exit',
  'break',
  'continue',
]);

/** 값을 받는 게 확실한 짧은 옵션. 확실하지 않은 옵션은 안 적는다. 잘못 적으면 진짜 이름을 값으로 보고 놓친다 */
const SHORT_VALUE_OPTIONS = new Map<string, ReadonlySet<string>>([
  ['pnpm', new Set(['-C', '-F'])],
  ['npm', new Set(['-C', '-w'])],
  ['git', new Set(['-C', '-c'])],
  ['make', new Set(['-C', '-f'])],
  ['gmake', new Set(['-C', '-f'])],
  ['just', new Set(['-d', '-f'])],
]);
/** `sudo`, `env`, `doas`처럼 앞에 붙는 말의 옵션 */
const PREFIX_VALUE_OPTIONS = new Set(['-u', '--user', '-g', '--group', '--unset', '--chdir']);

type OptionKind = 'flag' | 'value' | 'unsure' | 'module' | 'shell-code' | 'code';

function optionKind(option: string, tool: string | undefined, launcher?: Launcher): OptionKind {
  if (option === '--') return 'flag';
  if (tool === undefined) return PREFIX_VALUE_OPTIONS.has(option) ? 'value' : 'unsure';
  if (launcher?.readsStdin === 'shell') {
    if (/^-[a-zA-Z]*c$/.test(option)) return 'shell-code';
    const takesValue = /^[-+][a-zA-Z]*[oO]$/.test(option) || launcher.valueOptions.has(option);
    return takesValue ? 'value' : 'flag';
  }
  if (launcher?.readsStdin === 'interpreter') {
    if (/^-[a-zA-Z]*m$/.test(option)) return 'module';
    if (/^(?:-[a-zA-Z]*[cep]|--eval|--print)$/.test(option)) return 'code';
  }
  if (option.includes('=') || launcher?.flags?.has(option)) return 'flag';
  if (SHORT_VALUE_OPTIONS.get(tool)?.has(option)) return 'value';
  return option.startsWith('--') && launcher?.valueOptions.has(option) ? 'value' : 'unsure';
}

/** `./scripts/x.sh`는 `x.sh`로, `ship-it@latest`는 `ship-it`으로 줄인다. `cd scripts && ./x.sh`처럼 자리를 옮겨도 알아본다 */
function shortName(word: string): string {
  return posix.basename(posix.normalize(word)).replace(/(?<=.)@[^@]*$/, '');
}

/** 도구가 하위 명령으로 쓰는 이름과 겹쳐서(`docker rm`) 뒤에 오면 도구로 안 본다 */
const SYSTEM_COMMANDS = new Set(['cd', 'rm', 'find', 'awk', 'sed']);

function runsCommands(word: string): boolean {
  const name = posix.basename(word);
  return LAUNCHERS.has(name) || TARGET_RUNNERS.has(name);
}

function isTool(word: string): boolean {
  const name = posix.basename(word);
  return runsCommands(name) || (EXACT_WHEN_ALONE.has(name) && !SYSTEM_COMMANDS.has(name));
}

interface FragmentNames {
  names: string[];
  /** 이름도 도구도 못 알아냈다. `$CMD`가 그렇다 */
  isUnknown: boolean;
  /** 변수나 글롭이라 이름을 알 수 없는 대상이 있었다 */
  isUnresolved: boolean;
  /** 돌릴 파일 없이 불러서 표준 입력을 돌리는 셸 */
  stdinShell?: string;
  /** 읽기를 멈춘 자리 */
  end: number;
}

/**
 * 조각의 from번째 단어부터 읽어 돌리는 대상 이름을 뽑는다. 옵션 바로 뒤의 단어가 옵션 값인지 대상인지 모르면
 * 그 단어와 다음 단어를 다 이름으로 본다. 이름이 없으면 도구 이름을 쓴다. `node -e '…'`를 거절하면 node가 든
 * 명령을 다 막는다
 */
function namesFrom(words: readonly string[], from: number, depth: number): FragmentNames {
  const names: string[] = [];
  let tool: string | undefined;
  let launcher: Launcher | undefined;
  let mayBeValue = false;
  let sawRun = false;
  let isUnknown = false;
  let isUnresolved = false;

  const add = (word: string): void => {
    if (/[ \t\n]/.test(word)) {
      const inner = namesIn(word, depth + 1);
      names.push(...inner.names);
      isUnknown ||= inner.isUnknown;
      return;
    }
    for (const name of looseWords(word).flatMap((w) => w.split(/[=,]/).map(shortName))) {
      if (/[$*?[\]]/.test(name)) isUnresolved = true;
      else if (!/^(?:\.{0,2}|\d+)$/.test(name)) names.push(name);
    }
  };
  const enter = (word: string): void => {
    tool = posix.basename(word);
    launcher = LAUNCHERS.get(tool);
    mayBeValue = false;
    sawRun = false;
  };
  const stopAt = (end: number): FragmentNames => {
    // `sudo`처럼 앞에 붙는 말만 있으면 그 말을 이름으로 쓴다
    if (names.length === 0 || isUnresolved) add(tool ?? words[from] ?? '');
    return { names, isUnknown: isUnknown || names.length === 0, isUnresolved, end };
  };

  for (let i = from; i < words.length; i += 1) {
    const word = words[i]!;
    if (ASSIGNMENT.test(word) || (tool === undefined && NEVER_FIRST.has(word))) continue;
    if (/^[-+]/.test(word)) {
      const kind = optionKind(word, tool, launcher);
      if (kind === 'code') return stopAt(words.length);
      if (kind === 'shell-code') {
        // 뒤에 공백을 붙여 한 단어짜리 코드도 명령으로 읽게 한다
        add(`${words.slice(i + 1).join(' ')} `);
        return stopAt(words.length);
      }
      if (kind === 'module') {
        add(words[i + 1] ?? '');
        return stopAt(i + 2);
      }
      // 값 뒤에 다른 단어가 없으면 그 값이 대상일 수 있다
      if (kind === 'value' && words.slice(i + 2).some((w) => !/^[-+]/.test(w))) i += 1;
      mayBeValue = kind === 'unsure';
    } else if (tool === undefined) {
      if (isTool(word) || !(mayBeValue || /[/ \t\n]/.test(word))) enter(word);
      else {
        add(word);
        if (!mayBeValue) return stopAt(i + 1);
        mayBeValue = false;
      }
    } else if (TARGET_RUNNERS.has(tool)) {
      add(word);
    } else if (tool === 'yarn' && word === 'workspace') {
      i += 1;
    } else if (!sawRun && (launcher?.runWords ?? RUNS_WHAT_FOLLOWS).has(word)) {
      sawRun = word === 'run' || word === 'run-script';
      mayBeValue = false;
    } else if (isTool(word) && !(sawRun && PACKAGE_MANAGERS.has(tool))) {
      enter(word);
    } else if (!/^\d+$/.test(word)) {
      add(word);
      if (!mayBeValue) return stopAt(i + 1);
      mayBeValue = false;
    }
  }
  if (tool !== undefined && names.length === 0 && launcher?.readsStdin === 'shell')
    return { names, isUnknown: false, isUnresolved, stdinShell: tool, end: words.length };
  return stopAt(words.length);
}

/** `npx cross-env X=1 pnpm ship`과 `find . -exec ./ship.sh`처럼 모르는 도구가 돌리는 명령의 이름까지 넣는다 */
function namesInFragment(words: readonly string[], depth: number): FragmentNames {
  const found = namesFrom(words, 0, depth);
  const names = [...found.names];
  let { isUnknown } = found;
  for (let i = found.end; i < words.length; i += 1) {
    const word = words[i]!;
    if (/^\.{1,2}\/[^\s*?[\]$]+$/.test(word)) names.push(shortName(word));
    if (!runsCommands(word.trim().split(/\s/)[0]!)) continue;
    if (/[ \t\n]/.test(word)) {
      const inner = namesIn(word, depth + 1);
      names.push(...inner.names);
      isUnknown ||= inner.isUnknown;
    } else {
      const inner = namesFrom(words, i, depth);
      // 이름 없이 도구만 나온 자리는 `pnpm add yarn`처럼 인자일 수 있어 뺀다
      names.push(...inner.names.filter((n) => inner.isUnresolved || n !== posix.basename(word)));
      isUnknown ||= inner.isUnknown;
      i = Math.max(i, inner.end - 1);
    }
  }
  return { ...found, names, isUnknown };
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

const ANSI_QUOTED = /\$'(?:\\[^]|[^'\\])*'/g;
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
function rejectedFragments(command: string, depth: number): string[][] {
  const { fragments, unsplittable } = splitCommand(command);
  if (!unsplittable) return fragments.map((f) => f.tokens);
  // `$'\\x73hip'`는 셸이 풀어야 아는 단어라 변수처럼 이름을 모르는 것으로 둔다
  const text = joinContinuedLines(command).replace(ANSI_QUOTED, (q) =>
    q.includes('\\') ? '$' : q,
  );
  const lines = commandLines(text, { readsPastUnclear: true }).join('\n');
  const pieces = looseFragments(withoutRedirects(lines));
  // `bash <<EOF`는 본문이 곧 돌리는 명령이라 본문에서 이름을 뽑는다
  if (!pieces.some((piece) => namesFrom(piece, 0, depth).stdinShell !== undefined)) return pieces;
  const withBodies = commandLines(text, { readsPastUnclear: true, keepsBodies: true });
  return looseFragments(withoutRedirects(withBodies.join('\n'), { keepsInput: true }));
}

/** `bash -c`처럼 명령 안에 든 명령을 읽는 깊이. 더 깊으면 모르는 명령으로 본다 */
const MAX_DEPTH = 5;

/** 거절한 명령에 든 대상 이름 전부. 이어 붙인 명령이면 조각마다 뽑는다 */
function namesIn(command: string, depth = 0): { names: string[]; isUnknown: boolean } {
  if (depth > MAX_DEPTH) return { names: [], isUnknown: true };
  const pieces = rejectedFragments(command, depth);
  const firstWord = (words: readonly string[]): string =>
    words.find((w) => !ASSIGNMENT.test(w)) ?? '';
  const loud = pieces.filter((words) => !QUIET.has(firstWord(words)));
  const found = (loud.length > 0 ? loud : pieces).map((words) => namesInFragment(words, depth));
  const names = found.flatMap((f) => f.names);
  let isUnknown = found.some((f) => f.isUnknown);
  const shells = found.flatMap((f) => f.stdinShell ?? []);
  if (shells.length > 0) {
    // `echo "pnpm ship" | sh`에서는 출력하는 글이 곧 돌리는 명령이다
    const printed = pieces
      .filter((words) => ['echo', 'printf'].includes(firstWord(words)))
      .map((words) => words.slice(1).join(' '))
      .filter((text) => text.trim() !== '');
    const inner = printed.map((text) => namesIn(text, depth + 1));
    names.push(...inner.flatMap((n) => n.names));
    isUnknown ||= inner.some((n) => n.isUnknown);
    if (names.length === 0) names.push(...shells);
  }
  return { names, isUnknown: isUnknown || names.length === 0 };
}

/** 이 이름이 명령 어디에든 있는가. `--x=ship`과 `-mship`처럼 옵션에 붙은 값도 본다 */
function mentions(command: string, names: readonly string[]): boolean {
  const words = looseWords(joinContinuedLines(command))
    .flatMap((w) => w.split(/[=,]/))
    .map(shortName);
  const whole = new Set(words);
  // `-Bmship`처럼 묶어 쓰면 값이 어디서 시작하는지 모르니 끝만 맞춰 본다
  const shortOptions = words.filter((w) => /^-[a-zA-Z]/.test(w));
  return names.some(
    (name) =>
      whole.has(name) || shortOptions.some((o) => o.length >= name.length + 2 && o.endsWith(name)),
  );
}

/**
 * 거절한 명령이 이 명령까지 덮는가. 이어 붙인 명령을 거절했으면 조각 하나의 이름만 있어도 덮는다.
 * `$CMD`처럼 이름도 도구도 못 알아낸 거절은 무엇을 막으려 했는지 모르니 모든 명령을 덮는다
 */
export function rejectionCovers(rejected: string, command: string): boolean {
  if (isSameCommand(rejected, command)) return true;
  const { names, isUnknown } = namesIn(rejected);
  return isUnknown || mentions(command, names);
}
