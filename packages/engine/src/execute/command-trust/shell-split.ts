/**
 * 단순한 셸 명령만 이어 붙인 조각으로 나누고 조각마다 따옴표를 푼 토큰열을 만든다.
 *
 * 셸을 흉내 내 해석하지 않는다. 해석이 한 군데라도 셸과 어긋나면 그 틈으로 모르는 명령을 믿는 명령처럼
 * 꾸밀 수 있어서다. 받는 건 단어와 평범한 따옴표, 구분자 넷(`&&`, `||`, `;`, `|`)뿐이다. 나머지 문법이
 * 보이면 이유만 돌려주고 부르는 쪽은 그런 명령을 사람 승인으로 넘긴다.
 */

export type CommandSeparator = '&&' | '||' | ';' | '|';

export type UnsplittableReason =
  | 'command-substitution'
  | 'backtick'
  | 'process-substitution'
  | 'subshell'
  | 'unterminated-quote'
  | 'expansion'
  | 'escape'
  | 'redirect'
  | 'heredoc'
  | 'brace'
  | 'glob'
  | 'tilde'
  | 'comment'
  | 'background'
  | 'newline'
  | 'control-character';

export interface CommandFragment {
  /** 원문에서 잘라낸 조각. 앞뒤 공백은 뺀다 */
  text: string;
  /** 따옴표를 푼 단어들 */
  tokens: string[];
  /** 이 조각 바로 뒤의 구분자. 명령이 끝났으면 null */
  separator: CommandSeparator | null;
}

export interface SplitResult {
  fragments: CommandFragment[];
  /** 있으면 단순한 명령이 아니다. fragments에는 막힌 자리 앞에서 끝난 조각만 있다 */
  unsplittable?: UnsplittableReason;
}

/**
 * 줄바꿈과 탭을 뺀 제어 문자, 눈에 안 보이는 서식 문자.
 * 셸마다 공백으로 볼지가 다르고 승인 화면에서 명령이 다르게 보이게 할 수 있다
 */
const CONTROL_CHARACTER = /(?![\t\n])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** 앞뒤 공백을 뺀다. String.trim은 셸이 공백으로 안 보는 문자(CR, NBSP 등)까지 지워서 쓰지 않는다 */
export function trimCommand(command: string): string {
  let start = 0;
  let end = command.length;
  while (start < end && ' \t\n'.includes(command[start]!)) start += 1;
  while (end > start && ' \t\n'.includes(command[end - 1]!)) end -= 1;
  return command.slice(start, end);
}

/** 따옴표 안이라도 받지 않는 문자. 따옴표 종류마다 뜻이 달라 구분하지 않고 막는다 */
function blockedAnywhere(c: string, next: string | undefined): UnsplittableReason | null {
  if (c === '$') return next === '(' ? 'command-substitution' : 'expansion';
  if (c === '`') return 'backtick';
  if (c === '\\') return 'escape';
  if (c === '\n') return 'newline';
  return null;
}

const BLOCKED_UNQUOTED: Readonly<Record<string, UnsplittableReason>> = {
  '(': 'subshell',
  ')': 'subshell',
  '{': 'brace',
  '}': 'brace',
  '*': 'glob',
  '?': 'glob',
  '[': 'glob',
  ']': 'glob',
  '~': 'tilde',
  '#': 'comment',
};

function blockedUnquoted(c: string, next: string | undefined): UnsplittableReason | null {
  if (c === '<' || c === '>') {
    if (next === '(') return 'process-substitution';
    return c === '<' && next === '<' ? 'heredoc' : 'redirect';
  }
  if (c === '&' && next !== '&') return 'background';
  return BLOCKED_UNQUOTED[c] ?? null;
}

function separatorAt(c: string, next: string | undefined): CommandSeparator | null {
  if (c === ';') return ';';
  if (c === '|') return next === '|' ? '||' : '|';
  return c === '&' && next === '&' ? '&&' : null;
}

export function splitCommand(command: string): SplitResult {
  const fragments: CommandFragment[] = [];
  if (CONTROL_CHARACTER.test(command)) return { fragments, unsplittable: 'control-character' };

  let tokens: string[] = [];
  // null이면 단어를 아직 시작하지 않았다. 빈 따옴표('')도 단어라 빈 문자열과 구분한다
  let word: string | null = null;
  let fragmentStart = 0;
  let quote: string | null = null;

  const endWord = (): void => {
    if (word !== null) tokens.push(word);
    word = null;
  };
  const endFragment = (end: number, separator: CommandSeparator | null): void => {
    endWord();
    if (tokens.length > 0) {
      fragments.push({ text: trimCommand(command.slice(fragmentStart, end)), tokens, separator });
    }
    tokens = [];
    fragmentStart = end + (separator?.length ?? 0);
  };

  for (let i = 0; i < command.length; i += 1) {
    const c = command[i]!;
    const next = command[i + 1];

    const blocked = blockedAnywhere(c, next) ?? (quote === null ? blockedUnquoted(c, next) : null);
    if (blocked) return { fragments, unsplittable: blocked };

    if (quote !== null) {
      if (c === quote) quote = null;
      else word = (word ?? '') + c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      word ??= '';
      continue;
    }
    if (c === ' ' || c === '\t') {
      endWord();
      continue;
    }
    const separator = separatorAt(c, next);
    if (separator) {
      endFragment(i, separator);
      i += separator.length - 1;
      continue;
    }
    word = (word ?? '') + c;
  }

  if (quote !== null) return { fragments, unsplittable: 'unterminated-quote' };
  endFragment(command.length, null);
  return { fragments };
}

/**
 * 앞 조각이 실패해도 종료 코드가 0일 수 있는가. `&&`로만 이은 명령은 하나라도 실패하면 0이 아니다.
 * 단순한 명령이 아니면 알 수 없어서 false다
 */
export function canHideFailure(command: string): boolean {
  const { fragments, unsplittable } = splitCommand(command);
  if (unsplittable) return false;
  return fragments.slice(0, -1).some((f) => f.separator !== '&&');
}

/** 토큰열 a가 b로 시작하는가 */
export function startsWithTokens(a: readonly string[], b: readonly string[]): boolean {
  if (b.length === 0 || b.length > a.length) return false;
  return b.every((t, i) => a[i] === t);
}
