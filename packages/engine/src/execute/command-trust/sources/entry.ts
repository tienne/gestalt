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
  /** 앞부분 일치에 쓰는 토큰열 */
  tokens: string[];
  source: TrustSource;
  location?: RepoCodeLocation;
  /** 그 명령을 주운 파일(레포 상대 경로) */
  file?: string;
  /**
   * 부르는 꼴만 다른 항목끼리 같은 값. `pnpm ship`과 `pnpm run ship`이 그렇다.
   * 한 꼴을 거절했을 때 다른 꼴로 피해 가지 못하게 묶는 데 쓴다
   */
  target?: string;
}

/** 목록 항목의 첫 토큰으로 오면 버리는 단어. 셸 문법이거나 뒤에 아무 명령이나 붙일 수 있다 */
const NEVER_FIRST = new Set([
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

const SHELL_VALUE_OPTIONS = new Set(['-o', '-O', '--rcfile', '--init-file']);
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

/** 하위 명령이나 스크립트 이름을 받아 다른 명령을 돌리는 도구 */
const RUNNERS = new Set(['npx', 'pnpx', 'bunx', 'npm', 'pnpm', 'yarn', 'bun', 'deno', 'docker']);

/**
 * 무엇을 돌릴지 뒤에 오는 인자가 정하는 명령과 그 명령에서 값을 따로 받는 옵션.
 * 문서에 `pnpm`이나 `node`만 적힌 줄이 있다고 `node -e '...'`까지 믿지 않게 한다
 */
const NEEDS_TARGET = new Map<string, ReadonlySet<string>>([
  ...['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'].map((c) => [c, SHELL_VALUE_OPTIONS] as const),
  ...['node', 'python', 'python3', 'ruby', 'perl', 'tsx', 'ts-node'].map(
    (c) => [c, INTERPRETER_VALUE_OPTIONS] as const,
  ),
  ...[...RUNNERS].map((c) => [c, RUNNER_VALUE_OPTIONS] as const),
  // pnpm의 -w는 값을 안 받는다
  ['npm', new Set([...RUNNER_VALUE_OPTIONS, '-w'])],
  ['git', GIT_VALUE_OPTIONS],
]);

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

/** 바로 뒤에 올 코드나 모듈을 돌리는 옵션. `bash -lc`, `node -p`, `python3 -m`이 그렇다 */
const RUNS_CODE_OPTION = /^(?:-[a-zA-Z]*[cepm]|--eval|--print)$/;

/**
 * 토큰 하나짜리 항목이면 그 한 단어로 부를 때만 맞는 명령. 하위 명령이나 타깃에 따라 하는 일이 통째로 달라진다.
 * 문서에 `make`만 적힌 줄이 있다고 `make deploy`까지 믿지 않게 한다
 */
const EXACT_WHEN_ALONE = new Set([
  'make',
  'just',
  'task',
  'go',
  'cargo',
  'uv',
  'poetry',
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

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** 옵션과 옵션 값, 하위 명령을 건너뛰고 실제로 돌릴 것이 적힌 자리. 없으면 -1 */
function targetIndex(
  args: readonly string[],
  isRunner: boolean,
  takesValue: (option: string) => boolean,
): number {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg.startsWith('-')) {
      const next = args[i + 1];
      if (takesValue(arg) && next !== undefined && !next.startsWith('-')) i += 1;
    } else if (isRunner && arg === 'workspace') {
      i += 1;
    } else if (!isRunner || !RUNS_WHAT_FOLLOWS.has(arg)) {
      return i;
    }
  }
  return -1;
}

/** 목록에 올릴 만한 토큰열인가 */
export function isUsableEntry(tokens: readonly string[]): boolean {
  const first = tokens[0];
  if (first === undefined || first === '') return false;
  if (NEVER_FIRST.has(first) || ASSIGNMENT.test(first) || first.includes('$')) return false;
  const name = basename(first);
  const valueOptions = NEEDS_TARGET.get(name);
  if (!valueOptions) return true;

  const args = tokens.slice(1);
  const isRunner = RUNNERS.has(name);
  const last = args.filter((arg) => arg !== '--').at(-1) ?? '';
  // 무엇이든 받는 말로 끝나면 모르는 옵션 뒤의 단어도 옵션 값으로 본다
  const isOpenEnded = RUNS_CODE_OPTION.test(last) || (isRunner && RUNS_WHAT_FOLLOWS.has(last));
  const at = targetIndex(args, isRunner, (option) => isOpenEnded || valueOptions.has(option));
  // `node --test`는 대상을 안 적어도 레포의 테스트 파일만 돌린다
  if (at === -1) return args.includes('--test');
  // `pnpm exec node`처럼 돌리는 명령이 다시 아무 코드나 받을 수 있다
  return !isRunner || isUsableEntry(args.slice(at));
}

/** 토큰열이 이 항목으로 시작하는가 */
export function matchesEntry(tokens: readonly string[], entry: TrustedEntry): boolean {
  if (!startsWithTokens(tokens, entry.tokens)) return false;
  if (entry.tokens.length > 1) return true;
  return tokens.length === 1 || !EXACT_WHEN_ALONE.has(basename(entry.tokens[0]!));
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
}

// 따옴표 안의 `<<`는 글자다. 명령 치환이 든 큰따옴표는 그 안에서 heredoc을 열 수 있어 건너뛰지 않는다.
// here-string(`<<<`)도 heredoc이 아니다
const HEREDOC =
  /(?<!<)<<(?!<)(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([^\s;&|<>()'"\\$`]+))|'[^']*'|"(?:\\.|\$(?!\()|[^"\\$`])*"|\\./g;

/** 산술식의 `1 << 2`는 heredoc이 아니다 */
function withoutArithmetic(line: string): string {
  // 닫는 자리보다 뒤에 있는 `((`는 짝이 없다. 거기서 끝까지 찾으면 긴 줄에서 시간이 제곱으로 는다
  const end = line.lastIndexOf('))') + 2;
  if (end === 1) return line;
  return line.slice(0, end).replace(/\(\([^]*?\)\)/g, '') + line.slice(end);
}

function heredocsIn(line: string): Heredoc[] {
  if (!line.includes('<<')) return [];
  return [...withoutArithmetic(stripComment(line)).matchAll(HEREDOC)].flatMap((m) => {
    const end = m[2] ?? m[3] ?? m[4];
    return end === undefined ? [] : [{ end, stripTabs: m[1] === '-' }];
  });
}

/**
 * 텍스트를 명령 줄로 나눈다. 줄 끝 역슬래시로 이어 쓴 줄은 하나로 합치고 heredoc 본문은 뺀다.
 * heredoc 본문은 도는 명령이 아니라 파일 내용이나 안내 문구다
 *
 * @param endsRecipe 레시피 밖으로 나온 줄인가. 빌드 파일에서 열린 heredoc은 레시피가 끝나면 같이 끝난다
 */
export function commandLines(
  text: string,
  endsRecipe: (line: string) => boolean = () => false,
): string[] {
  const out: string[] = [];
  const heredocs: Heredoc[] = [];
  let acc = '';
  const push = (line: string): void => {
    out.push(line);
    heredocs.push(...heredocsIn(line));
    acc = '';
  };
  for (const line of text.split(/\r?\n/)) {
    if (heredocs.length > 0 && endsRecipe(line)) heredocs.length = 0;
    const open = heredocs[0];
    if (open) {
      if ((open.stripTabs ? line.replace(/^\t+/, '') : line) === open.end) heredocs.shift();
      continue;
    }
    if (/\\\s*$/.test(line)) acc += `${line.replace(/\\\s*$/, '')} `;
    else push(acc + line);
  }
  if (acc !== '') push(acc);
  return out;
}
