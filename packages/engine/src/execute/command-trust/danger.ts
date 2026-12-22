import { homedir } from 'node:os';
import { basename, isAbsolute, relative, resolve } from 'node:path';

/**
 * 출처와 상관없이 사람 승인으로 돌리는 위험 패턴.
 *
 * 조각 경계를 셸처럼 정확히 따지지 않고 넓게 본다. 명령 치환이나 따옴표 안에 든 것도 걸리게
 * 하려는 것이다. 그래서 `grep curl README.md`처럼 무해한 명령도 걸릴 수 있다. 걸리면 사람이
 * 한 번 보면 되고 놓치면 호스트에서 그대로 돈다.
 */
export type DangerPatternName =
  | 'network'
  | 'pipe-to-shell'
  | 'sudo'
  | 'rm-outside-repo'
  | 'git-push'
  | 'home-write';

export interface DangerMatch {
  pattern: DangerPatternName;
  /** 걸린 단어나 경로 */
  detail: string;
}

const NETWORK_COMMANDS = new Set(['curl', 'wget', 'ssh', 'scp', 'sftp', 'nc', 'ncat', 'telnet']);
const PRIVILEGE_COMMANDS = new Set(['sudo', 'doas']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
/** 파이프 뒤 셸 앞에 붙어도 셸로 넘기는 건 같은 단어 */
const SHELL_WRAPPERS = new Set(['sudo', 'doas', 'env', 'exec', 'command']);
/** 인자로 받은 경로에 쓰거나 지우는 명령 */
const WRITE_COMMANDS = new Set([
  'cp',
  'mv',
  'tee',
  'touch',
  'mkdir',
  'ln',
  'install',
  'rsync',
  'dd',
  'truncate',
  'chmod',
  'chown',
  'rm',
  'rmdir',
]);

/** 따옴표와 역슬래시를 걷어낸 단어 */
function clean(word: string): string {
  return word.replace(/["'\\]/g, '');
}

/** 명령 치환과 서브셸 안까지 들여다보려고 구분자와 괄호를 전부 경계로 본다 */
function pieces(command: string): string[][] {
  return command
    .split(/\$\(|[;&|\n()`]/)
    .map((p) =>
      p
        .trim()
        .split(/\s+/)
        .map(clean)
        .filter((w) => w !== ''),
    )
    .filter((words) => words.length > 0);
}

function commandName(word: string): string {
  return basename(word);
}

function isHomePath(word: string, repoRoot: string): boolean {
  const value = word.includes('=') ? word.slice(word.indexOf('=') + 1) : word;
  for (const candidate of [word, value]) {
    if (/^~/.test(candidate)) return true;
    if (/^\$\{?HOME\}?(?:\/|$)/.test(candidate)) return true;
    if (isAbsolute(candidate) && isInside(homedir(), candidate) && !isInside(repoRoot, candidate)) {
      return true;
    }
  }
  return false;
}

function isInside(root: string, target: string): boolean {
  const rel = relative(resolve(root), resolve(target));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** rm 대상이 레포 밖이거나 레포 루트 자체인가. 변수가 든 경로는 어디를 가리킬지 몰라 밖으로 본다 */
function isOutsideRepo(arg: string, repoRoot: string): boolean {
  if (arg.startsWith('~') || arg.includes('$')) return true;
  const target = resolve(repoRoot, arg);
  const rel = relative(resolve(repoRoot), target);
  return rel === '' || rel.startsWith('..') || isAbsolute(rel);
}

function isRecursiveFlag(word: string): boolean {
  return word === '--recursive' || /^-[a-zA-Z]*[rR]/.test(word);
}

function checkRm(words: string[], repoRoot: string, out: DangerMatch[]): void {
  const at = words.findIndex((w) => commandName(w) === 'rm');
  if (at === -1) return;
  const rest = words.slice(at + 1);
  if (!rest.some(isRecursiveFlag)) return;
  for (const arg of rest) {
    if (arg.startsWith('-')) continue;
    if (isOutsideRepo(arg, repoRoot)) out.push({ pattern: 'rm-outside-repo', detail: arg });
  }
}

function checkGitPush(words: string[], out: DangerMatch[]): void {
  const at = words.findIndex((w) => commandName(w) === 'git');
  if (at !== -1 && words.slice(at + 1).includes('push')) {
    out.push({ pattern: 'git-push', detail: 'git push' });
  }
}

function checkHomeWriteArgs(words: string[], repoRoot: string, out: DangerMatch[]): void {
  const at = words.findIndex((w) => {
    const name = commandName(w);
    return WRITE_COMMANDS.has(name) || (name === 'sed' && words.some((x) => x.startsWith('-i')));
  });
  if (at === -1) return;
  for (const arg of words.slice(at + 1)) {
    if (isHomePath(arg, repoRoot)) out.push({ pattern: 'home-write', detail: arg });
  }
}

/** `>`, `>>`, `&>`, `2>` 리다이렉트 대상이 홈 아래인가 */
function checkHomeRedirect(command: string, repoRoot: string, out: DangerMatch[]): void {
  const re = /(?:\d|&)?>>?\|?\s*("[^"]*"|'[^']*'|[^\s;&|()<>]+)/g;
  for (const m of command.matchAll(re)) {
    const target = clean(m[1]!);
    if (target.startsWith('&')) continue;
    if (isHomePath(target, repoRoot)) out.push({ pattern: 'home-write', detail: target });
  }
}

/** `|` 뒤 첫 명령이 셸인가. `||`는 파이프가 아니다 */
function checkPipeToShell(command: string, out: DangerMatch[]): void {
  const re = /(?<!\|)\|(?!\|)&?/g;
  for (const m of command.matchAll(re)) {
    const after = command.slice(m.index + m[0].length).split(/[;&|\n)`]/)[0] ?? '';
    const words = after.trim().split(/\s+/).map(clean);
    let k = 0;
    while (
      k < words.length &&
      (SHELL_WRAPPERS.has(commandName(words[k]!)) ||
        /^-/.test(words[k]!) ||
        /^[A-Za-z_]\w*=/.test(words[k]!))
    ) {
      k += 1;
    }
    const first = words[k];
    if (first !== undefined && SHELLS.has(commandName(first))) {
      out.push({ pattern: 'pipe-to-shell', detail: `| ${commandName(first)}` });
    }
  }
}

/**
 * 명령 문자열에 든 위험 패턴을 모두 찾는다. 같은 패턴과 detail은 한 번만 싣는다.
 *
 * @param repoRoot rm 대상이 레포 밖인지 가르는 기준. 상대 경로는 이 자리에서 푼다
 */
export function detectDangers(command: string, repoRoot: string): DangerMatch[] {
  const found: DangerMatch[] = [];
  for (const words of pieces(command)) {
    for (const w of words) {
      const name = commandName(w);
      if (NETWORK_COMMANDS.has(name)) found.push({ pattern: 'network', detail: name });
      if (PRIVILEGE_COMMANDS.has(name)) found.push({ pattern: 'sudo', detail: name });
    }
    checkRm(words, repoRoot, found);
    checkGitPush(words, found);
    checkHomeWriteArgs(words, repoRoot, found);
  }
  checkPipeToShell(command, found);
  checkHomeRedirect(command, repoRoot, found);

  const seen = new Set<string>();
  return found.filter((d) => {
    const key = `${d.pattern}\0${d.detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
