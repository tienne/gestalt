/**
 * 셸 명령 문자열을 이어 붙인 조각으로 나누고 조각마다 따옴표를 푼 토큰열을 만든다.
 *
 * 셸 문법을 다 해석하지 않는다. 조각 경계와 토큰만 알면 된다. 조각으로 못 나누는 꼴(명령 치환,
 * 서브셸, 프로세스 치환, 닫히지 않은 따옴표)은 이유만 돌려준다. 부르는 쪽은 그런 명령을 모르는 명령으로 본다.
 */

export type CommandSeparator = '&&' | '||' | ';' | '|' | '&' | '\n';

export type UnsplittableReason =
  | 'command-substitution'
  | 'backtick'
  | 'process-substitution'
  | 'subshell'
  | 'unterminated-quote';

export interface CommandFragment {
  /** 원문에서 잘라낸 조각. 앞뒤 공백은 뺀다 */
  text: string;
  /** 따옴표와 역슬래시를 푼 단어들 */
  tokens: string[];
}

export interface SplitResult {
  fragments: CommandFragment[];
  /** 있으면 조각 경계를 믿을 수 없다. fragments는 그 자리 앞까지만 담긴다 */
  unsplittable?: UnsplittableReason;
}

interface ScanState {
  fragments: CommandFragment[];
  tokens: string[];
  word: string;
  wordStarted: boolean;
  fragmentStart: number;
}

function endWord(s: ScanState): void {
  if (s.wordStarted) s.tokens.push(s.word);
  s.word = '';
  s.wordStarted = false;
}

function endFragment(s: ScanState, source: string, end: number, next: number): void {
  endWord(s);
  const text = source.slice(s.fragmentStart, end).trim();
  if (s.tokens.length > 0) s.fragments.push({ text, tokens: s.tokens });
  s.tokens = [];
  s.fragmentStart = next;
}

/** i 자리에서 시작하는 구분자. 리다이렉트의 `&`(`2>&1`, `&>`)는 구분자가 아니다 */
function separatorAt(source: string, i: number): CommandSeparator | null {
  const c = source[i];
  const next = source[i + 1];
  if (c === '\n' || c === ';') return c;
  if (c === '|') return next === '|' ? '||' : '|';
  if (c === '&') {
    if (next === '&') return '&&';
    if (next === '>' || source[i - 1] === '>' || source[i - 1] === '|') return null;
    return '&';
  }
  return null;
}

/** 따옴표 밖에서 i 자리가 조각으로 못 나누는 꼴의 시작이면 그 이유 */
function unsplittableAt(source: string, i: number): UnsplittableReason | null {
  const c = source[i];
  const next = source[i + 1];
  if (c === '`') return 'backtick';
  if (c === '$' && next === '(') return 'command-substitution';
  if ((c === '<' || c === '>') && next === '(') return 'process-substitution';
  if (c === '(' || c === ')') return 'subshell';
  return null;
}

export function splitCommand(command: string): SplitResult {
  const s: ScanState = {
    fragments: [],
    tokens: [],
    word: '',
    wordStarted: false,
    fragmentStart: 0,
  };
  let quote: "'" | '"' | null = null;
  let i = 0;

  while (i < command.length) {
    const c = command[i]!;

    if (quote === "'") {
      if (c === "'") quote = null;
      else s.word += c;
      i += 1;
      continue;
    }

    if (c === '\\') {
      const next = command[i + 1];
      // 줄 끝 역슬래시는 다음 줄로 잇는다
      if (next !== '\n' && next !== undefined) {
        s.word += next;
        s.wordStarted = true;
      }
      i += 2;
      continue;
    }

    if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === '`' || (c === '$' && command[i + 1] === '(')) {
        endFragment(s, command, i, i);
        return {
          fragments: s.fragments,
          unsplittable: c === '`' ? 'backtick' : 'command-substitution',
        };
      } else s.word += c;
      i += 1;
      continue;
    }

    const blocked = unsplittableAt(command, i);
    if (blocked) {
      s.tokens = [];
      s.word = '';
      s.wordStarted = false;
      return { fragments: s.fragments, unsplittable: blocked };
    }

    const sep = separatorAt(command, i);
    if (sep) {
      const width = sep.length;
      endFragment(s, command, i, i + width);
      i += width;
      continue;
    }

    if (c === "'" || c === '"') {
      quote = c;
      s.wordStarted = true;
      i += 1;
      continue;
    }

    if (c === ' ' || c === '\t' || c === '\r') {
      endWord(s);
      i += 1;
      continue;
    }

    // 단어 첫 글자의 #부터 줄 끝까지는 주석이다
    if (c === '#' && !s.wordStarted) {
      const nl = command.indexOf('\n', i);
      const stop = nl === -1 ? command.length : nl;
      endFragment(s, command, i, stop);
      i = stop;
      continue;
    }

    s.word += c;
    s.wordStarted = true;
    i += 1;
  }

  if (quote !== null) {
    return { fragments: s.fragments, unsplittable: 'unterminated-quote' };
  }
  endFragment(s, command, command.length, command.length);
  return { fragments: s.fragments };
}

/** 토큰열 a가 b로 시작하는가 */
export function startsWithTokens(a: readonly string[], b: readonly string[]): boolean {
  if (b.length === 0 || b.length > a.length) return false;
  return b.every((t, i) => a[i] === t);
}
