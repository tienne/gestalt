import { homedir } from 'node:os';
import { basename, resolve } from 'node:path';
import { isInside } from '../../agent-sync/paths.js';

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

/** 대소문자를 안 가리는 파일시스템에서는 `/users/me`도 홈이라 소문자로 맞춰 본다 */
function isUnderHome(path: string): boolean {
  return isInside(homedir().toLowerCase(), path.toLowerCase());
}

function isHomePath(word: string, repoRoot: string): boolean {
  // `--target=~/x`, `of=~/x`, `-t/home/me`처럼 경로가 옵션에 붙어 오기도 한다
  const candidates = [word, word.slice(word.indexOf('=') + 1), word.replace(/^-[A-Za-z]/, '')];
  return candidates.some((candidate) => {
    if (/^~/.test(candidate) || /^\$\{?HOME\b/.test(candidate)) return true;
    const target = resolve(repoRoot, candidate);
    return isUnderHome(target) && !isInside(resolve(repoRoot), target);
  });
}

/** 셸이 펼친 뒤에야 어디를 가리키는지 아는 문자 */
const EXPANDS_TO_UNKNOWN_PATH = /[$*?[\]{}]|^~/;

/** rm 대상이 레포 밖이거나 레포 루트 자체인가. 펼쳐 봐야 아는 경로는 밖으로 본다 */
function isOutsideRepo(arg: string, repoRoot: string): boolean {
  if (EXPANDS_TO_UNKNOWN_PATH.test(arg)) return true;
  const root = resolve(repoRoot);
  const target = resolve(root, arg);
  return target === root || !isInside(root, target);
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

/** 파일로 보내는 리다이렉트의 대상이 홈 아래인가. `2>&1`처럼 번호로 잇는 건 파일이 아니다 */
function checkHomeRedirect(command: string, repoRoot: string, out: DangerMatch[]): void {
  const re = />>?[&|]?\s*((?:"[^"]*"|'[^']*'|[^\s;&|()<>"'])+)/g;
  for (const m of command.matchAll(re)) {
    const target = clean(m[1]!);
    if (/^(?:\d+-?|-)$/.test(target)) continue;
    if (isHomePath(target, repoRoot)) out.push({ pattern: 'home-write', detail: target });
  }
}

/** `|` 뒤 첫 명령이 셸인가. `||`는 파이프가 아니다 */
function checkPipeToShell(command: string, out: DangerMatch[]): void {
  const re = /(?<!\|)\|(?!\|)&?/g;
  for (const m of command.matchAll(re)) {
    const rest = command.slice(m.index + m[0].length).replace(/^[\s({]+/, '');
    const after = rest.split(/[;&|\n)`]/)[0] ?? '';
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
 * 위험 패턴을 찾을 때 보는 문자열들. 하나로 합치지 않고 전부 본다.
 * 어느 꼴로 읽어야 셸과 같은지 따지지 않고 한 꼴에서라도 걸리면 승인으로 돌리려는 것이다
 */
function viewsOf(command: string): string[] {
  const raw = [command, command.replace(/\\\r?\n/g, '')];
  const views = raw.flatMap((text) => {
    // `rm -rf dist 2>&1 /x`의 &는 조각 경계가 아니다
    const withoutFdDup = text.replace(/\d*[<>]&[\d-]+/g, ' ');
    // `rm -rf dist ';' /x`의 ;도 경계가 아니라 인자다
    const quotedAsPlain = withoutFdDup.replace(/"[^"]*"|'[^']*'/g, (q) =>
      q.replace(/[;&|\n()`]/g, ''),
    );
    return [text, withoutFdDup, quotedAsPlain];
  });
  return [...new Set(views)];
}

/**
 * 명령 문자열에 든 위험 패턴을 모두 찾는다. 같은 패턴과 detail은 한 번만 싣는다.
 *
 * @param repoRoot rm 대상이 레포 밖인지 가르는 기준. 상대 경로는 이 자리에서 푼다
 */
export function detectDangers(command: string, repoRoot: string): DangerMatch[] {
  const found: DangerMatch[] = [];
  for (const view of viewsOf(command)) {
    for (const words of pieces(view)) {
      for (const w of words) {
        const name = commandName(w);
        if (NETWORK_COMMANDS.has(name)) found.push({ pattern: 'network', detail: name });
        if (PRIVILEGE_COMMANDS.has(name)) found.push({ pattern: 'sudo', detail: name });
      }
      checkRm(words, repoRoot, found);
      checkGitPush(words, found);
      checkHomeWriteArgs(words, repoRoot, found);
    }
    checkPipeToShell(view, found);
    checkHomeRedirect(view, repoRoot, found);
  }

  const seen = new Set<string>();
  return found.filter((d) => {
    const key = `${d.pattern}\0${d.detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
