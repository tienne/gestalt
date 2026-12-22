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
  /**
   * 레포가 정한 타깃, 레시피, 스크립트, 셸 파일인가. 참이면 이름이 `run`이어도 뒤 단어를 인자로 보고 믿는다.
   * 거짓이면 뒤 단어가 다른 명령이 될 수 있는 `package.json` 스크립트라 똑같은 명령만 믿는다. 없으면 토큰열로 가른다
   */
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
const RUNS_CODE_OPTION = /^(?:-[a-zA-Z]*[cepm]|--eval|--print|--command|--call|--exec|--execute)$/;

/**
 * 토큰 하나짜리 항목이면 그 한 단어로 부를 때만 맞는 명령. 하위 명령이나 타깃에 따라 하는 일이 통째로 달라진다.
 * 문서에 `make`만 적힌 줄이 있다고 `make deploy`까지 믿지 않게 한다. 거절 판정은 이 목록의 말을 이름에서 빼므로
 * 여기에 더하면 거절이 덜 막는다. 다른 단어 뒤에 적힌 도구를 믿는 쪽에서만 더 찾으려면 NEEDS_SUBCOMMAND에 더한다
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

/**
 * 하위 명령이나 타깃까지 적어야 무슨 일을 할지 정해지는 도구. 맨 앞에 적힌 도구는 이 목록에 없어도 leavesWorkOpen이 막는다.
 * 이 목록은 `mytool make`나 `uv pip`처럼 다른 단어 뒤에 적힌 도구를 찾는 데 쓴다
 */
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
  ...['tofu', 'terragrunt', 'ansible', 'ansible-playbook', 'cap', 'nix', 'vagrant', 'argocd'],
  ...['oc', 'cf', 'gsutil', 'eas', 'eas-cli', 'aws-cdk', 'firebase-tools', 'netlify-cli'],
  ...['pip', 'pip3', 'pipenv', 'pdm', 'hatch', 'conda', 'mamba', 'twine', 'brew', 'pod', 'mvnd'],
  ...['tox', 'nox', 'cmake', 'meson', 'scons', 'flutter', 'dart', 'swift', 'artisan', 'manage.py'],
  ...['django-admin', 'alembic', 'flyway', 'liquibase', 'knex', 'typeorm', 'sequelize'],
  ...['drizzle-kit', 'psql', 'mysql'],
]);

/**
 * 뒤에 붙는 단어가 검사할 파일이나 이름 필터뿐인 도구. 여기 있는 도구만 이름만 적힌 항목으로 뒤 단어까지 믿는다.
 * `cspell`이나 `vitest`처럼 하위 명령이 하나라도 있는 도구는 넣지 않는다
 */
const TAKES_ONLY_INPUTS = new Set([
  ...['jest', 'eslint', 'prettier', 'stylelint', 'oxlint', 'tsc'],
  ...['pytest', 'mypy', 'pyright', 'black', 'flake8', 'isort', 'pylint', 'rspec', 'rubocop'],
  ...['phpunit', 'shellcheck', 'hadolint', 'actionlint', 'yamllint', 'bats'],
]);

/** 파일을 받지만 `vitest init`처럼 하위 명령도 있는 테스트 도구. `test` 스크립트의 본문일 때만 뒤 단어를 믿는다 */
const TEST_RUNNERS = new Set(['vitest', 'mocha', 'ava']);

/**
 * 뒤 단어가 돌릴 명령이거나 또 하나의 타깃인 도구. `mvn test` 뒤에 `deploy`를 붙이면 배포까지 하니 하위 명령을 적었어도
 * 항목과 똑같을 때만 믿는다. `make`와 `just`도 타깃을 여럿 받지만 레포 타깃 뒤 단어를 믿기로 정해서 뺐다
 */
const RUNS_MORE_WORDS = new Set([
  ...['cross-env', 'cross-env-shell', 'dotenv', 'env-cmd', 'nyc', 'c8', 'nodemon', 'watchexec'],
  ...['concurrently', 'npm-run-all', 'run-s', 'run-p', 'timeout', 'gtimeout', 'nice', 'stdbuf'],
  ...['xvfb-run', 'flock', 'taskset', 'setsid', 'ionice', 'chrt', 'strace', 'hyperfine', 'entr'],
  ...['parallel', 'caffeinate', 'unbuffer', 'busybox', 'ssh', 'chroot', 'su', 'runuser', 'script'],
  ...['unshare', 'faketime', 'gosu', 'su-exec', 'tini', 'dumb-init', 'tmux', 'screen', 'wsl'],
  ...['corepack', 'pm2', 'forever', 'start-server-and-test'],
  ...['php', 'lua', 'Rscript', 'pwsh', 'babel-node', 'jiti', 'direnv', 'conda', 'mamba', 'nix'],
  ...['turbo', 'gulp', 'grunt', 'gradle', 'gradlew', 'gradlew.bat', 'mvn', 'mvnw', 'mvnw.cmd'],
  ...['mvnd', 'rake', 'ant', 'sbt', 'ninja', 'bazel', 'task', 'mage', 'invoke', 'inv', 'fab'],
]);

/** 컨테이너 안에서 명령을 돌리는 도구. 이미지나 서비스 이름 뒤에 아무 명령이나 온다 */
const CONTAINER_TOOLS = new Set(['docker', 'docker-compose', 'podman', 'kubectl']);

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

/** 다음 단어를 값으로 받는지 아는 옵션인가 */
function isKnownOption(option: string, launcher: Launcher): boolean {
  return (
    option === '--' ||
    option.includes('=') ||
    RUNS_CODE_OPTION.test(option) ||
    launcher.valueOptions.has(option) ||
    (launcher.flags?.has(option) ?? false)
  );
}

interface LaunchTarget {
  index: number;
  /** 그 자리의 단어가 다시 명령이라 그 뒤도 봐야 하는가 */
  isCommand: boolean;
  /** 값을 받는지 모르는 옵션을 건너뛰었는가. `uv run --with x tool`의 x처럼 옵션 값을 짚었을 수 있다 */
  isUnsure: boolean;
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
  let isUnsure = false;
  for (let i = from; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.startsWith('-')) {
      const next = tokens[i + 1];
      isUnsure ||= !isKnownOption(token, launcher);
      if (next !== undefined && !next.startsWith('-') && takesValue(token, next)) i += 1;
    } else if (launcher.runsFirstWord && token === 'workspace') {
      i += 1;
    } else if (launcher.runWords?.has(token)) {
      isCommand = true;
    } else {
      return { index: i, isCommand, isUnsure };
    }
  }
  return null;
}

interface LaunchChain {
  /** 따라가다 멈춘 자리. 맨 안쪽 도구이거나, 도구가 아닌 명령이나 스크립트 이름이다 */
  at: number;
  launcher: Launcher | undefined;
  target: LaunchTarget | null;
  /** 따라오는 동안 값을 받는지 모르는 옵션을 지났는가 */
  isUnsure: boolean;
}

/** `pnpm exec node x.mjs`처럼 도구가 도구를 돌리는 동안 따라가 멈춘 자리를 찾는다. 도구가 아닌 단어에서 멈추면 launcher가 없다 */
function innermostLaunch(tokens: readonly string[]): LaunchChain {
  const endsOpen = isOpenEnded(lastWord(tokens));
  let at = 0;
  let isUnsure = false;
  for (;;) {
    const launcher = LAUNCHERS.get(basename(tokens[at] ?? ''));
    if (!launcher) return { at, launcher, target: null, isUnsure };
    const target = findTarget(tokens, at + 1, launcher, endsOpen);
    isUnsure ||= target?.isUnsure ?? false;
    if (!target?.isCommand) return { at, launcher, target, isUnsure };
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
  return runsRepoTests(tokens, at);
}

/** `node --test`는 대상을 안 적어도 레포의 테스트 파일만 돌린다 */
function runsRepoTests(tokens: readonly string[], at: number): boolean {
  return ['node', 'tsx'].includes(basename(tokens[at]!)) && tokens.includes('--test', at);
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
 * 무슨 일을 할지가 뒤에 붙는 단어로 정해지는 항목인가. `tofu`, `python manage.py`, `pnpm install`처럼 도구나
 * 스크립트 이름에서 끝나는 항목이 그렇다. 모르는 도구는 그렇다고 본다
 */
function leavesWorkOpen(tokens: readonly string[]): boolean {
  const last = lastWord(tokens);
  if (last === '' || RUNS_CODE_OPTION.test(last)) return true;
  const { at, launcher, target, isUnsure } = innermostLaunch(tokens);
  if (isUnsure || tokens.slice(0, at).some((t) => CONTAINER_TOOLS.has(basename(t)))) return true;
  if (launcher && !target) return !runsRepoTests(tokens, at);
  const program = launcher?.readsStdin ? target!.index : at;
  const tool = tokens[program]!.replace(/@.*$/, '');
  if (TAKES_ONLY_INPUTS.has(tool)) return false;
  if (tool === 'vitest' && targetAfter(tokens, program) === 'run') return false;
  // 패키지 매니저의 테스트 스크립트
  if (tool === 'test') return lacksSubcommand(tokens) || isOpenEnded(last);
  if (RUNS_MORE_WORDS.has(basename(tool))) return true;
  const namesWork = launcher && !launcher.readsStdin;
  if (!namesWork && targetAfter(tokens, program) === undefined) return true;
  if (lacksSubcommand(tokens)) return true;
  const isTargetName = tokens.length === 2 && ['make', 'just'].includes(basename(tokens[0]!));
  if (isTargetName) return false;
  if (isOpenEnded(last)) return true;
  // `dotenvx run -- alembic`처럼 표에 없는 도구가 돌리는 명령도 같은 기준으로 본다
  const starts = tokens.map((t, i) => (t === '--' || RUNS_WHAT_FOLLOWS.has(t) ? i + 1 : 0));
  const wrapped = Math.max(...starts);
  return wrapped > program && leavesWorkOpen(tokens.slice(wrapped));
}

/**
 * 이 항목으로 믿을 토큰열인가. 항목과 똑같거나 항목 뒤에 옵션이 아닌 단어만 붙었을 때 믿는다.
 * `--prefix /tmp/other`처럼 옵션 하나로 도는 코드가 통째로 바뀔 수 있어 덧붙은 옵션은 뜻을 안 가리고 막는다
 */
export function matchesEntry(tokens: readonly string[], entry: TrustedEntry): boolean {
  if (!startsWithTokens(tokens, entry.tokens)) return false;
  if (tokens.length === entry.tokens.length) return true;
  if (tokens.slice(entry.tokens.length).some((t) => t.startsWith('-'))) return false;
  // make와 just에서는 뒤 단어가 다른 타깃일 수 있지만(`make run deploy`) 알려진 한계로 둔다
  return entry.isRepoTarget ?? !leavesWorkOpen(entry.tokens);
}

/** 앞에 붙어도 뒤 명령이 하는 일을 안 바꾸는 말. `cross-env NODE_ENV=test jest`는 `jest`와 같은 기준으로 본다 */
const KEEPS_COMMAND = new Set(['cross-env', 'c8', 'nyc']);

/**
 * `package.json` 스크립트 항목의 isRepoTarget. 덧붙은 단어는 본문 마지막 명령 뒤에 이어지므로 그 명령으로 정한다.
 * `"tsx": "tsx"`가 있다고 `pnpm tsx /tmp/x.ts`까지 믿지 않게 한다. 스크립트 파일이나 하위 명령이 있는 테스트
 * 도구를 부르는 본문은 스크립트 이름에 맡긴다. 그래서 `test`는 뒤 단어까지 믿는다
 */
export function scriptTakesWords(body: string): boolean | undefined {
  const { fragments, unsplittable } = splitCommand(body);
  const last = fragments.at(-1)?.tokens ?? [];
  const start = last.findIndex((t) => !ASSIGNMENT.test(t) && !KEEPS_COMMAND.has(t));
  const tokens = last.slice(Math.max(start, 0));
  if (unsplittable || tokens[0]?.startsWith('-') || !isUsableEntry(tokens)) return false;
  if (!leavesWorkOpen(tokens)) return true;
  if (TEST_RUNNERS.has(tokens[0]!)) return undefined;
  const isFile = /^(?:\.{1,2}\/|[^-].*\.(?:[cm]?[jt]s|sh|py|rb)$)/.test(tokens.at(-1)!);
  const isOnlyFile = tokens.length === 1 || LAUNCHERS.get(tokens[0]!)?.readsStdin !== undefined;
  return isFile && isOnlyFile ? undefined : false;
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
