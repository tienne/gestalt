import { describe, expect, it } from 'vitest';
import {
  canHideFailure,
  splitCommand,
  startsWithTokens,
  trimCommand,
} from '#engine/execute/command-trust/shell-split.js';

const tokensOf = (command: string) => splitCommand(command).fragments.map((f) => f.tokens);

const NBSP = '\u00a0';
const ZERO_WIDTH_SPACE = '\u200b';

describe('splitCommand', () => {
  it('구분자 넷으로 조각을 나누고 뒤의 구분자를 남긴다', () => {
    expect(splitCommand('a && b || c ; d | e').fragments).toEqual([
      { text: 'a', tokens: ['a'], separator: '&&' },
      { text: 'b', tokens: ['b'], separator: '||' },
      { text: 'c', tokens: ['c'], separator: ';' },
      { text: 'd', tokens: ['d'], separator: '|' },
      { text: 'e', tokens: ['e'], separator: null },
    ]);
  });

  it('평범한 따옴표 인자는 받는다. 안의 구분자와 괄호, 글롭은 글자 그대로다', () => {
    expect(tokensOf(`echo "a && b" 'c | d' "f (g) *.ts" a"b"'c' ''`)).toEqual([
      ['echo', 'a && b', 'c | d', 'f (g) *.ts', 'abc', ''],
    ]);
  });

  it.each([
    ['pnpm test $(x)', 'command-substitution'],
    ['pnpm test "$(x)"', 'command-substitution'],
    ['pnpm test $X', 'expansion'],
    ["pnpm test '$X'", 'expansion'],
    ['pnpm test `x`', 'backtick'],
    ['diff <(a) <(b)', 'process-substitution'],
    ['(cd x && make)', 'subshell'],
    ["echo 'unterminated", 'unterminated-quote'],
    ['echo a\\ b', 'escape'],
    ["echo 'a\\b'", 'escape'],
    ['pnpm test 2>&1', 'redirect'],
    ['pnpm test > out.log', 'redirect'],
    ['pnpm test < in', 'redirect'],
    ['pnpm test <<EOF', 'heredoc'],
    ['pnpm test {a,b}', 'brace'],
    ['pnpm test src/*.ts', 'glob'],
    ['pnpm test a?', 'glob'],
    ['pnpm test [ab]', 'glob'],
    ['pnpm test ~/x', 'tilde'],
    ['pnpm test # 설명', 'comment'],
    ['pnpm test & x', 'background'],
    ['pnpm test |& x', 'background'],
    ['pnpm test &> x', 'background'],
    ['pnpm test\nx', 'newline'],
    ['pnpm test "a\nb"', 'newline'],
    ['pnpm test\rx', 'control-character'],
    ['pnpm test\u0000x', 'control-character'],
    [`pnpm test${ZERO_WIDTH_SPACE}`, 'control-character'],
  ])('%j는 단순한 명령이 아니다 (%s)', (command, reason) => {
    expect(splitCommand(command).unsplittable).toBe(reason);
  });

  it('막히면 그 앞에서 끝난 조각만 남기고 자르던 조각은 버린다', () => {
    for (const rest of ['$(x)', '"$(x)"', '"`x`"', '> out']) {
      const r = splitCommand(`a b && pnpm test ${rest}`);
      expect(
        r.fragments.map((f) => f.text),
        rest,
      ).toEqual(['a b']);
    }
  });

  it('빈 조각은 버린다', () => {
    expect(tokensOf('; a && && b ;')).toEqual([['a'], ['b']]);
  });

  it('셸이 공백으로 안 보는 문자는 단어에 남긴다', () => {
    expect(tokensOf(`a${NBSP}b\tc`)).toEqual([[`a${NBSP}b`, 'c']]);
  });
});

describe('canHideFailure', () => {
  it.each([
    ['pnpm test', false],
    ['pnpm a && pnpm b', false],
    ['pnpm test || true', true],
    ['pnpm test | cat', true],
    ['pnpm test; true', true],
    ['pnpm a || true && pnpm b', true],
    // 끝에 붙은 구분자는 뒤 명령이 없어서 종료 코드를 안 바꾼다
    ['pnpm test;', false],
    // 단순한 명령이 아니면 글자까지 같은 승인으로만 믿는다
    ['echo $(pnpm test)', false],
    ['pnpm test\ntrue', false],
  ])('%j → %s', (command, expected) => {
    expect(canHideFailure(command)).toBe(expected);
  });
});

describe('trimCommand', () => {
  it('스페이스와 탭, 줄바꿈만 걷는다', () => {
    expect(trimCommand(' \t\npnpm test\n ')).toBe('pnpm test');
    expect(trimCommand(`${NBSP}pnpm test\r`)).toBe(`${NBSP}pnpm test\r`);
    expect(trimCommand(' \n')).toBe('');
  });
});

describe('startsWithTokens', () => {
  it('항목 토큰열로 시작해야 맞는다', () => {
    expect(startsWithTokens(['pnpm', 'test', '--run'], ['pnpm', 'test'])).toBe(true);
    expect(startsWithTokens(['pnpm', 'testing'], ['pnpm', 'test'])).toBe(false);
    expect(startsWithTokens(['pnpm'], ['pnpm', 'test'])).toBe(false);
    expect(startsWithTokens(['pnpm'], [])).toBe(false);
  });
});
