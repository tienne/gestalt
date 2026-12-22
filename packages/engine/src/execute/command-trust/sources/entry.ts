import { basename } from 'node:path';
import { splitCommand, startsWithTokens } from '../shell-split.js';

export type TrustSource =
  | 'local-approval'
  | 'gestalt-json'
  | 'package-scripts'
  | 'ci-workflow'
  | 'repo-code';

/** repo-code 출처의 세부 자리 */
export type RepoCodeLocation = 'docs' | 'shell-script' | 'build-file' | 'exec-sync';

export interface TrustedEntry {
  /** 판정할 명령의 앞부분과 맞춰 볼 토큰열 */
  tokens: string[];
  source: TrustSource;
  location?: RepoCodeLocation;
  /** 그 명령을 주운 파일(레포 상대 경로) */
  file?: string;
  /** 레포가 정한 타깃, 레시피, 스크립트, 셸 파일인가. 이름이 `run`이어도 뒤 단어를 인자로 본다 */
  isRepoTarget?: boolean;
}

/** 목록 항목의 첫 토큰으로 오면 버리는 단어. 셸 문법이거나 뒤에 아무 명령이나 붙일 수 있다 */
export const NEVER_FIRST = new Set([
  'if',
  'then',
  'else',
  'elif',
  'fi',
  'for',
  'while',
  'until',
  'do',
  'done',
  'case',
  'esac',
  'function',
  'select',
  'in',
  '{',
  '}',
  '[',
  '[[',
  '!',
  'eval',
  'exec',
  'source',
  '.',
  'command',
  'builtin',
  'sudo',
  'doas',
  'env',
  'xargs',
  'nohup',
  'time',
  'export',
  'local',
  'readonly',
  'declare',
  'typeset',
  'set',
  'unset',
  'shift',
  'trap',
  'return',
  'exit',
  'break',
  'continue',
]);

const SHELL_VALUE_OPTIONS = new Set(['--rcfile', '--init-file']);
const INTERPRETER_VALUE_OPTIONS = new Set([
  '-r',
  '--require',
  '--import',
  '--loader',
  '--experimental-loader',
  '--env-file',
  '-C',
  '--conditions',
  '-I',
  '-X',
  '-W',
  '--tsconfig',
]);
const RUNNER_VALUE_OPTIONS = new Set([
  '--filter',
  '-F',
  '-C',
  '--dir',
  '--cwd',
  '--prefix',
  '--workspace',
  '--package',
  '-p',
  '-f',
  '--file',
  '--context',
]);
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree']);

/** 뒤에 오는 명령이나 스크립트를 돌리는 하위 명령. 이 말만으로는 무엇을 돌릴지 안 정해진다 */
const RUNS_WHAT_FOLLOWS = new Set([
  'exec',
  'dlx',
  'x',
  'run',
  'run-script',
  'compose',
  'workspaces',
  'foreach',
]);

/** 무엇을 돌릴지 뒤에 오는 인자가 정하는 명령 */
interface Launcher {
  /** 다음 단어를 값으로 받는 옵션 */
  valueOptions: ReadonlySet<string>;
  /** 값을 안 받는 게 확실한 옵션 */
  flags?: ReadonlySet<string>;
  /** 뒤에 돌릴 명령이 오는 하위 명령 */
  runWords?: ReadonlySet<string>;
  /** 하위 명령을 안 거친 첫 단어도 돌릴 명령이나 스크립트로 보는가 */
  runsFirstWord?: boolean;
  /** 돌릴 파일이 없으면 표준 입력을 코드로 읽는 셸이나 해석기 */
  readsStdin?: 'shell' | 'interpreter';
}

const runner = (runWords: readonly string[] = [], flags: readonly string[] = []): Launcher => ({
  valueOptions: RUNNER_VALUE_OPTIONS,
  flags: new Set(flags),
  runWords: new Set([...RUNS_WHAT_FOLLOWS, ...runWords]),
  runsFirstWord: true,
});
const subcommandRunner = (...runWords: string[]): Launcher => ({
  valueOptions: RUNNER_VALUE_OPTIONS,
  runWords: new Set(runWords),
});

/** 문서에 `pnpm`이나 `node`만 적힌 줄이 있다고 `node -e '...'`까지 믿지 않게 한다 */
export const LAUNCHERS = new Map<string, Launcher>([
  ...['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'].map(
    (c) => [c, { valueOptions: SHELL_VALUE_OPTIONS, readsStdin: 'shell' }] as const,
  ),
  ...['node', 'python', 'python3', 'ruby', 'perl', 'tsx', 'ts-node'].map(
    (c) => [c, { valueOptions: INTERPRETER_VALUE_OPTIONS, readsStdin: 'interpreter' }] as const,
  ),
  ['npx', runner([], ['-y', '--yes', '-s', '--silent', '--no-install'])],
  ['pnpx', runner()],
  ['uvx', runner()],
  ['bunx', runner([], ['--bun', '--silent'])],
  ['bun', runner([], ['--bun', '--silent'])],
  ['deno', runner()],
  ['yarn', runner([], ['-s', '--silent'])],
  [
    'npm',
    {
      ...runner([], ['-y', '--yes', '-s', '--silent']),
      valueOptions: new Set([...RUNNER_VALUE_OPTIONS, '-w']),
    },
  ],
  [
    'pnpm',
    runner(
      ['recursive', 'multi', 'm'],
      ['-w', '--workspace-root', '-r', '--recursive', '-s', '--silent'],
    ),
  ],
  ['docker', runner(['container'])],
  ['docker-compose', subcommandRunner('run', 'exec')],
  ['podman', subcommandRunner('run', 'exec', 'compose', 'container')],
  ['kubectl', subcommandRunner('run', 'exec')],
  ['uv', subcommandRunner('run')],
  ['poetry', subcommandRunner('run')],
  ['go', subcommandRunner('run')],
  ['bundle', subcommandRunner('exec')],
  ['git', { valueOptions: GIT_VALUE_OPTIONS }],
]);

/** 바로 뒤에 올 코드나 모듈을 돌리는 옵션. `bash -lc`, `node -p`, `python3 -m`이 그렇다 */
const RUNS_CODE_OPTION = /^(?:-[a-zA-Z]*[cepm]|--eval|--print)$/;

/**
 * 토큰 하나짜리 항목이면 그 한 단어로 부를 때만 맞는 명령. 하위 명령이나 타깃에 따라 하는 일이 통째로 달라진다.
 * 문서에 `make`만 적힌 줄이 있다고 `make deploy`까지 믿지 않게 한다. 거절 판정은 이 목록의 말을 이름에서 빼므로
 * 여기에 더하면 거절이 덜 막는다. 믿는 쪽에만 필요한 도구는 NEEDS_SUBCOMMAND에 더한다
 */
export const EXACT_WHEN_ALONE = new Set([
  'make',
  'just',
  'task',
  'go',
  'cargo',
  'uv',
  'poetry',
  'pipx',
  'mise',
  'gradle',
  'mvn',
  'terraform',
  'helm',
  'kubectl',
  'gh',
  'aws',
  'gcloud',
  'nx',
  'turbo',
  'cd',
  'rm',
  'find',
  'awk',
  'sed',
]);

/** 하위 명령이나 타깃까지 적혀야 하는 일이 정해지는 도구 */
const NEEDS_SUBCOMMAND = new Set([
  ...EXACT_WHEN_ALONE,
  ...[
    'gmake',
    'gradlew',
    'gradlew.bat',
    'mvnw',
    'mvnw.cmd',
    'rake',
    'ant',
    'sbt',
    'bazel',
    'ninja',
  ],
  ...[
    'gulp',
    'grunt',
    'lerna',
    'rush',
    'moon',
    'mage',
    'dagger',
    'earthly',
    'invoke',
    'inv',
    'fab',
  ],
  ...['vercel', 'netlify', 'serverless', 'sls', 'firebase', 'fly', 'flyctl', 'wrangler', 'heroku'],
  ...['railway', 'supabase', 'pulumi', 'cdk', 'sam', 'skaffold', 'az', 'fastlane', 'changeset'],
  ...['prisma', 'dotnet', 'gem', 'rails', 'composer', 'mix', 'php', 'watch', 'redis-cli'],
]);

export const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/**
 * 도구 바로 뒤에 적힌 하위 명령이나 타깃. `make V=1 lint`의 대입은 건너뛴다. 옵션이 먼저 오면 뒤 단어가 옵션 값인지
 * 타깃인지 안 가리고 안 적은 것으로 본다
 */
export function targetAfter(tokens: readonly string[], tool: number): string | undefined {
  const next = tokens.slice(tool + 1).find((t) => !ASSIGNMENT.test(t));
  return next === undefined || /^[-+]/.test(next) ? undefined : next;
}

/** `--`를 뺀 마지막 단어 */
function lastWord(tokens: readonly string[]): string {
  return tokens.filter((t) => t !== '--').at(-1) ?? '';
}

/** 뒤에 아무 명령이나 코드가 올 수 있는 말인가 */
function isOpenEnded(word: string): boolean {
  return (
    RUNS_CODE_OPTION.test(word) || RUNS_WHAT_FOLLOWS.has(word) || LAUNCHERS.has(basename(word))
  );
}

interface LaunchTarget {
  index: number;
  /** 그 자리의 단어가 다시 명령이라 그 뒤도 봐야 하는가 */
  isCommand: boolean;
}

/** 옵션과 옵션 값, 하위 명령을 건너뛰고 실제로 돌릴 것이 적힌 자리 */
function findTarget(
  tokens: readonly string[],
  from: number,
  launcher: Launcher,
  endsOpen: boolean,
): LaunchTarget | null {
  const takesValue = (option: string, next: string): boolean => {
    if (option === '--') return false;
    if (launcher.valueOptions.has(option)) return true;
    // `bash -eo pipefail`처럼 묶어 쓴 옵션
    if (launcher.readsStdin === 'shell' && /^-[a-zA-Z]*[oO]$/.test(option)) return true;
    // 무엇이든 받는 말로 끝나는 항목이면 모르는 옵션 뒤의 단어도 옵션 값으로 본다. 다만 하위 명령은 값으로 안 본다(`uv -q run python`의 run)
    return endsOpen && !launcher.flags?.has(option) && !launcher.runWords?.has(next);
  };
  let isCommand = launcher.runsFirstWord ?? false;
  for (let i = from; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.startsWith('-')) {
      const next = tokens[i + 1];
      if (next !== undefined && !next.startsWith('-') && takesValue(token, next)) i += 1;
    } else if (launcher.runsFirstWord && token === 'workspace') {
      i += 1;
    } else if (launcher.runWords?.has(token)) {
      isCommand = true;
    } else {
      return { index: i, isCommand };
    }
  }
  return null;
}

interface LaunchChain {
  /** 따라가다 멈춘 자리. 맨 안쪽 도구이거나, 도구가 아닌 명령이나 스크립트 이름이다 */
  at: number;
  launcher: Launcher | undefined;
  target: LaunchTarget | null;
}

/** `pnpm exec node x.mjs`처럼 도구가 도구를 돌리는 동안 따라가 멈춘 자리를 찾는다. 도구가 아닌 단어에서 멈추면 launcher가 없다 */
function innermostLaunch(tokens: readonly string[]): LaunchChain {
  const endsOpen = isOpenEnded(lastWord(tokens));
  let at = 0;
  for (;;) {
    const launcher = LAUNCHERS.get(basename(tokens[at] ?? ''));
    if (!launcher) return { at, launcher, target: null };
    const target = findTarget(tokens, at + 1, launcher, endsOpen);
    if (!target?.isCommand) return { at, launcher, target };
    at = target.index;
  }
}

function canStartEntry(word: string): boolean {
  return word !== '' && !NEVER_FIRST.has(word) && !ASSIGNMENT.test(word) && !word.includes('$');
}

/** 목록에 올릴 만한 토큰열인가 */
export function isUsableEntry(tokens: readonly string[]): boolean {
  if (!canStartEntry(tokens[0] ?? '')) return false;
  const { at, launcher, target } = innermostLaunch(tokens);
  const word = tokens[at]!;
  // `go run .`의 점은 source가 아니라 경로다
  if (at > 0 && word !== '.' && !canStartEntry(word)) return false;
  if (!launcher || target) return true;
  if (tokens.length === 1) return EXACT_WHEN_ALONE.has(basename(word));
  // `node --test`는 대상을 안 적어도 레포의 테스트 파일만 돌린다
  return ['node', 'tsx'].includes(basename(word)) && tokens.includes('--test', at);
}

/** `make -C web`, `uv run make`, `npx turbo@2`처럼 도구만 부르고 하위 명령을 안 적은 항목인가 */
function lacksSubcommand(tokens: readonly string[]): boolean {
  return tokens.some(
    (token, i) =>
      NEEDS_SUBCOMMAND.has(basename(token).replace(/@.*$/, '')) &&
      targetAfter(tokens, i) === undefined,
  );
}

/**
 * 이 항목으로 믿을 토큰열인가. 항목과 똑같거나 항목 뒤에 옵션이 아닌 단어만 붙었을 때 믿는다.
 * `--prefix /tmp/other`처럼 옵션 하나로 도는 코드가 통째로 바뀔 수 있어 덧붙은 옵션은 뜻을 안 가리고 막는다
 */
export function matchesEntry(tokens: readonly string[], entry: TrustedEntry): boolean {
  if (!startsWithTokens(tokens, entry.tokens)) return false;
  if (tokens.length === entry.tokens.length) return true;
  if (tokens.slice(entry.tokens.length).some((t) => t.startsWith('-'))) return false;
  if (entry.tokens.length === 1) return !lacksSubcommand(entry.tokens);
  // 레포가 정한 타깃, 레시피, 스크립트, 셸 파일이면 이름이 `run`이나 `compose` 같은 말이어도 뒤 단어를 인자로 보고 믿는다.
  // make와 just에서는 뒤 단어가 다른 타깃일 수 있지만(`make run deploy`) 알려진 한계로 둔다
  if (entry.isRepoTarget) return true;
  if (lacksSubcommand(entry.tokens)) return false;
  // `mise exec`처럼 표에 없는 도구도 이런 말로 끝나면 뒤에 아무 명령이나 온다. `vitest run`은 옵션과 테스트 파일만 받는다
  const words = entry.tokens.filter((t) => t !== '--');
  if (!RUNS_WHAT_FOLLOWS.has(words.at(-1) ?? '')) return true;
  const isTargetName = words.length === 2 && ['make', 'just'].includes(basename(words[0]!));
  return isTargetName || basename(words.at(-2) ?? '') === 'vitest';
}

/** 줄 뒤에 붙은 주석을 걷는다. 따옴표 안의 #는 주석이 아니다 */
function stripComment(line: string): string {
  const m = /^((?:[^'"\\]|'[^']*'|"[^"\\]*")*?)(?:^|\s)#/.exec(line);
  return m ? m[1]! : line;
}

/** 명령 한 줄을 조각으로 나눠 쓸 만한 조각만 항목으로 만든다. 단순한 명령이 아니면 그 줄은 버린다 */
export function entriesFromLine(
  line: string,
  base: Omit<TrustedEntry, 'tokens'>,
  out: TrustedEntry[],
): void {
  const split = splitCommand(stripComment(line));
  if (split.unsplittable) return;
  for (const f of split.fragments) {
    if (isUsableEntry(f.tokens)) out.push({ ...base, tokens: f.tokens });
  }
}

interface Heredoc {
  end: string;
  /** `<<-`면 끝을 알리는 줄 앞의 탭을 무시한다 */
  stripTabs: boolean;
  /** 종료어에 따옴표가 없으면 본문에서도 줄 끝 역슬래시가 다음 줄을 잇는다 */
  joinsLines: boolean;
}

const HEREDOC = /(?<!<)<<(?!<)(-?)[ \t]*((?:[^\s;&|<>()'"\\`]|\\.|'[^']*'|"[^"\\`]*")+)/.source;
/** 큰따옴표 안에서 따옴표 없이 그 자리에서 닫힌 치환 */
const CLOSED_EXPANSION =
  /\$\((?:[^()'"`\\]|\([^()'"`\\]*\))*\)|\$\{(?:[^{}'"`\\]|\{[^{}"`\\]*\})*\}|`[^`'"\\]*`/.source;
const CLOSED_QUOTE = `'[^']*'|"(?:${CLOSED_EXPANSION}|${/\\.|\$(?![({])|[^"\\$`]/.source})*"|${/`[^`'"\\]*`/.source}`;
/** `$'...'`는 역슬래시를 달리 읽어 어디서 닫히는지 안 따진다 */
const HEREDOC_OR_QUOTED = new RegExp(`(\\$')|${HEREDOC}|${CLOSED_QUOTE}|\\\\.`, 'g');

/** 괄호나 `${`가 이 줄에서 안 닫혔는가 */
function leavesBracketOpen(line: string): boolean {
  let parens = 0;
  let braces = 0;
  for (const [token] of line.matchAll(/\$\{|[()}]/g)) {
    if (token === '(') parens += 1;
    else if (token === '${') braces += 1;
    else if (token === ')') parens = Math.max(0, parens - 1);
    else braces = Math.max(0, braces - 1);
  }
  return parens > 0 || braces > 0;
}

/** 줄에서 연 heredoc. 다음 줄이 새 명령인지 확실하지 않으면 `isClear`가 거짓이다 */
function readLine(line: string): { heredocs: Heredoc[]; isClear: boolean } {
  const heredocs: Heredoc[] = [];
  const rest = stripComment(line).replace(
    HEREDOC_OR_QUOTED,
    (_, ansiQuote?: string, dash?: string, word?: string) => {
      if (ansiQuote !== undefined) return "'";
      if (word === undefined) return ' ';
      heredocs.push({
        end: word.replace(/['"\\]/g, ''),
        stripTabs: dash === '-',
        joinsLines: !/['"\\]/.test(word),
      });
      return /\$['"]/.test(word) ? "'" : ' ';
    },
  );
  // `$((1 << 2))`의 `<<`는 heredoc이 아니고 못 걷은 주석 안의 `<<`도 그렇다
  const mayNotBeHeredoc = heredocs.length > 0 && /\(\(|#/.test(rest);
  const isClear = !/['"`]|(?<!<)<<(?!<)/.test(rest) && !mayNotBeHeredoc && !leavesBracketOpen(rest);
  return { heredocs, isClear };
}

/** justfile의 여러 줄 문자열. 셸 따옴표로 세면 `'''it's`처럼 짝이 맞아 보이는 줄이 있어 따로 본다 */
const TRIPLE_QUOTE = /'''|"""|```/;

const ENDS_WITH_BACKSLASH = /(?:^|[^\\])(?:\\\\)*\\$/;

interface CommandLinesOptions {
  /** 레시피 밖으로 나온 줄인가. 레시피에서 연 heredoc과 따옴표는 레시피가 끝나면 같이 끝난다 */
  endsRecipe?: (line: string) => boolean;
  /**
   * 레시피를 여는 줄인가. 주면 레시피 본문 밖에서 따옴표나 괄호가 안 닫힌 줄이 나올 때 그 뒤를 파일 끝까지 버린다.
   * 본문 밖에서 따옴표 셋이 나온 줄도 닫혔는지와 상관없이 그 뒤를 버린다.
   * justfile 변수 값은 여러 줄이 될 수 있어서 그 안의 `Usage:` 같은 줄이 새 레시피처럼 보인다
   */
  startsRecipe?: (line: string) => boolean;
}

/**
 * 텍스트를 명령 줄로 나눈다. 줄 끝 역슬래시로 이어 쓴 줄은 하나로 합치고 heredoc 본문은 뺀다.
 * heredoc 본문은 도는 명령이 아니라 파일 내용이나 안내 문구다.
 *
 * 셸을 흉내 내 여러 줄짜리 문자열을 따라가지 않는다. 따옴표나 괄호가 안 닫힌 줄이 나오면 그 뒤는 명령인지
 * 문자열인지 모르니 다 버린다
 */
export function commandLines(text: string, options: CommandLinesOptions = {}): string[] {
  const out: string[] = [];
  let heredocs: Heredoc[] = [];
  let gaveUp = false;
  let gaveUpForGood = false;
  let inRecipeBody = false;
  let acc = '';
  let previous = '';
  const push = (line: string): void => {
    out.push(line);
    const read = readLine(line);
    heredocs = read.heredocs;
    gaveUp = !read.isClear;
    if (options.startsRecipe) {
      const isTopLevel = options.endsRecipe?.(line) ?? false;
      const opensString = gaveUp || TRIPLE_QUOTE.test(stripComment(line));
      gaveUpForGood = opensString && (isTopLevel || !inRecipeBody);
      if (isTopLevel) inRecipeBody = options.startsRecipe(line);
    }
    acc = '';
  };
  for (const line of text.split(/\r?\n/)) {
    if (gaveUpForGood) break;
    if (options.endsRecipe?.(line)) {
      heredocs = [];
      gaveUp = false;
    }
    if (gaveUp) continue;
    const open = heredocs[0];
    if (open) {
      const isJoined = open.joinsLines && ENDS_WITH_BACKSLASH.test(previous);
      previous = line;
      if (!isJoined && (open.stripTabs ? line.replace(/^\t+/, '') : line) === open.end) {
        heredocs.shift();
        previous = '';
      }
      continue;
    }
    // 주석 끝의 역슬래시는 다음 줄을 안 잇는다
    if (/\\\s*$/.test(line) && stripComment(line) === line) acc += `${line.replace(/\\\s*$/, '')} `;
    else push(acc + line);
  }
  if (acc !== '') push(acc);
  return out;
}
