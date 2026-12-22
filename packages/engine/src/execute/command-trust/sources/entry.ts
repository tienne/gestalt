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

/**
 * 토큰 하나짜리 항목으로 두면 뒤에 아무 인자나 붙어 통과하는 명령.
 * 문서에 `pnpm`이나 `node`만 적힌 줄이 있다고 `node -e '...'`까지 믿지 않게 한다
 */
const TOO_BROAD_ALONE = new Set([
  'sh',
  'bash',
  'zsh',
  'dash',
  'ksh',
  'fish',
  'node',
  'python',
  'python3',
  'ruby',
  'perl',
  'deno',
  'bun',
  'tsx',
  'ts-node',
  'npx',
  'pnpx',
  'bunx',
  'npm',
  'pnpm',
  'yarn',
  'git',
  'docker',
]);

/** 위 명령 바로 뒤에 혼자 오면 여전히 뒤에 아무 명령이나 붙는 하위 명령과 옵션. `pnpm exec`나 `bash -c`가 그렇다 */
const TAKES_ANY_COMMAND = new Set(['exec', 'dlx', 'x', 'run', 'run-script', '-c', '-e']);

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

/** 목록에 올릴 만한 토큰열인가 */
export function isUsableEntry(tokens: readonly string[]): boolean {
  const first = tokens[0];
  if (first === undefined || first === '') return false;
  if (NEVER_FIRST.has(first) || ASSIGNMENT.test(first) || first.includes('$')) return false;
  if (!TOO_BROAD_ALONE.has(basename(first))) return true;
  return tokens.length > 2 || (tokens.length === 2 && !TAKES_ANY_COMMAND.has(tokens[1]!));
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

// 산술식의 `1 << 2`와 here-string(`<<<`)은 heredoc이 아니다
const HEREDOC = /(?<!<)<<(?!<)(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([^\s;&|<>()'"\\$`]+))/g;

function heredocsIn(line: string): Heredoc[] {
  const code = stripComment(line).replace(/\(\(.*?\)\)/g, '');
  return [...code.matchAll(HEREDOC)].map((m) => ({
    end: (m[2] ?? m[3] ?? m[4])!,
    stripTabs: m[1] === '-',
  }));
}

/**
 * 텍스트를 명령 줄로 나눈다. 줄 끝 역슬래시로 이어 쓴 줄은 하나로 합치고 heredoc 본문은 뺀다.
 * heredoc 본문은 도는 명령이 아니라 파일 내용이나 안내 문구다
 */
export function commandLines(text: string): string[] {
  const out: string[] = [];
  const heredocs: Heredoc[] = [];
  let acc = '';
  const push = (line: string): void => {
    out.push(line);
    heredocs.push(...heredocsIn(line));
    acc = '';
  };
  for (const line of text.split(/\r?\n/)) {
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
