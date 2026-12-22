import { homedir } from 'node:os';
import { basename, isAbsolute, resolve } from 'node:path';
import { isInside } from '../../agent-sync/paths.js';
import { splitCommand } from './shell-split.js';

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

/** 명령이 돌 수 있는 자리들. null은 어디인지 모른다는 뜻이다 */
type WorkingDirs = ReadonlyArray<string | null>;

/** 후보 자리가 이 수를 넘으면 새 자리를 하나씩 따지지 않고 모르는 자리(null)를 더한다 */
const MAX_WORKING_DIRS = 16;

const CD_COMMANDS = new Set(['cd', 'pushd', 'popd', 'chdir']);

/**
 * 조각 하나가 돌고 난 뒤 서 있을 수 있는 자리들. cd가 실패하거나 서브셸 안에서 돌면 자리가 안 바뀌니
 * 옮기기 전 자리도 남겨 둔다
 */
function dirsAfter(words: readonly string[], dirs: WorkingDirs): WorkingDirs {
  const at = words.findIndex((w) => CD_COMMANDS.has(commandName(w)));
  if (at === -1) return dirs;
  const target = words.slice(at + 1).find((w) => w === '-' || !w.startsWith('-'));
  const known =
    commandName(words[at]!) !== 'popd' &&
    target !== undefined &&
    target !== '-' &&
    !EXPANDS_TO_UNKNOWN_PATH.test(target);
  const moved = known ? dirs.map((d) => (d === null ? null : resolve(d, target))) : [null];
  const all = [...new Set([...dirs, ...moved])];
  return all.length > MAX_WORKING_DIRS ? [...new Set([...dirs, null])] : all;
}

function isHomePath(word: string, repoRoot: string, dirs: WorkingDirs): boolean {
  // `--target=~/x`, `of=~/x`, `-t/home/me`처럼 경로가 옵션에 붙어 오기도 한다
  const candidates = [word, word.slice(word.indexOf('=') + 1), word.replace(/^-[A-Za-z]/, '')];
  return candidates.some((candidate) => {
    if (/^~/.test(candidate) || /^\$\{?HOME\b/.test(candidate)) return true;
    return dirs.some((dir) => {
      if (dir === null && !isAbsolute(candidate)) return !/^(?:-|$)/.test(candidate);
      const target = resolve(dir ?? repoRoot, candidate);
      return isUnderHome(target) && !isInside(resolve(repoRoot), target);
    });
  });
}

/** 셸이 펼친 뒤에야 어디를 가리키는지 아는 문자 */
const EXPANDS_TO_UNKNOWN_PATH = /[$*?[\]{}]|^~/;

/** rm 대상이 레포 밖이거나 레포 루트 자체인가. 펼쳐 봐야 아는 경로는 밖으로 본다 */
function isOutsideRepo(arg: string, repoRoot: string, dirs: WorkingDirs): boolean {
  if (EXPANDS_TO_UNKNOWN_PATH.test(arg)) return true;
  const root = resolve(repoRoot);
  return dirs.some((dir) => {
    if (dir === null && !isAbsolute(arg)) return true;
    const target = resolve(dir ?? root, arg);
    return target === root || !isInside(root, target);
  });
}

function isRecursiveFlag(word: string): boolean {
  return word === '--recursive' || /^-[a-zA-Z]*[rR]/.test(word);
}

function checkRm(
  words: readonly string[],
  repoRoot: string,
  dirs: WorkingDirs,
  out: DangerMatch[],
): void {
  const at = words.findIndex((w) => commandName(w) === 'rm');
  if (at === -1) return;
  const rest = words.slice(at + 1);
  if (!rest.some(isRecursiveFlag)) return;
  const endOfOptions = rest.indexOf('--');
  for (const [i, arg] of rest.entries()) {
    const isOption = arg.startsWith('-') && (endOfOptions === -1 || i <= endOfOptions);
    // `rm -rf dist 'x -/../../y'`는 따옴표를 걷고 나누면 경로 조각이 -로 시작한다
    if (isOption && !/\/|\.\./.test(arg)) continue;
    if (isOutsideRepo(arg, repoRoot, dirs)) out.push({ pattern: 'rm-outside-repo', detail: arg });
  }
}

function checkGitPush(words: readonly string[], out: DangerMatch[]): void {
  const at = words.findIndex((w) => commandName(w) === 'git');
  if (at !== -1 && words.slice(at + 1).includes('push')) {
    out.push({ pattern: 'git-push', detail: 'git push' });
  }
}

function checkHomeWriteArgs(
  words: readonly string[],
  repoRoot: string,
  dirs: WorkingDirs,
  out: DangerMatch[],
): void {
  const at = words.findIndex((w) => {
    const name = commandName(w);
    return WRITE_COMMANDS.has(name) || (name === 'sed' && words.some((x) => x.startsWith('-i')));
  });
  if (at === -1) return;
  for (const arg of words.slice(at + 1)) {
    if (isHomePath(arg, repoRoot, dirs)) out.push({ pattern: 'home-write', detail: arg });
  }
}

/** 파일로 보내는 리다이렉트의 대상이 홈 아래인가. `2>&1`처럼 번호로 잇는 건 파일이 아니다 */
function checkHomeRedirect(
  command: string,
  repoRoot: string,
  dirs: WorkingDirs,
  out: DangerMatch[],
): void {
  const re = />>?[&|]?\s*((?:"[^"]*"|'[^']*'|[^\s;&|()<>"'])+)/g;
  for (const m of command.matchAll(re)) {
    const target = clean(m[1]!);
    if (/^(?:\d+-?|-)$/.test(target)) continue;
    if (isHomePath(target, repoRoot, dirs)) out.push({ pattern: 'home-write', detail: target });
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
 * @param repoRoot rm 대상이 레포 밖인지 가르는 기준이자 명령이 시작하는 자리. 상대 경로는 여기와 cd로 옮겼을 수 있는
 *   자리에서 푼다
 */
export function detectDangers(command: string, repoRoot: string): DangerMatch[] {
  const found: DangerMatch[] = [];
  /** 조각들을 앞에서부터 보고 마지막에 서 있을 수 있는 자리들을 돌려준다 */
  const checkPieces = (list: ReadonlyArray<readonly string[]>): WorkingDirs => {
    let dirs: WorkingDirs = [resolve(repoRoot)];
    for (const words of list) {
      for (const w of words) {
        const name = commandName(w);
        if (NETWORK_COMMANDS.has(name)) found.push({ pattern: 'network', detail: name });
        if (PRIVILEGE_COMMANDS.has(name)) found.push({ pattern: 'sudo', detail: name });
      }
      checkRm(words, repoRoot, dirs, found);
      checkGitPush(words, found);
      checkHomeWriteArgs(words, repoRoot, dirs, found);
      dirs = dirsAfter(words, dirs);
    }
    return dirs;
  };

  for (const view of viewsOf(command)) {
    const dirs = checkPieces(pieces(view));
    checkPipeToShell(view, found);
    checkHomeRedirect(view, repoRoot, dirs, found);
  }
  // 위에서는 따옴표 안의 공백도 단어 경계로 본다. 조각으로 나눌 수 있으면 셸이 넘길 단어 그대로도 본다
  checkPieces(splitCommand(command).fragments.map((f) => f.tokens));

  const seen = new Set<string>();
  return found.filter((d) => {
    const key = `${d.pattern}\0${d.detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
