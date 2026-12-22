import { describe, expect, it } from 'vitest';
import { splitCommand, startsWithTokens } from '#engine/execute/command-trust/shell-split.js';

const tokensOf = (command: string) => splitCommand(command).fragments.map((f) => f.tokens);

describe('splitCommand', () => {
  it('구분자 다섯과 줄바꿈으로 조각을 나눈다', () => {
    expect(tokensOf('a && b || c ; d | e & f\ng')).toEqual([
      ['a'],
      ['b'],
      ['c'],
      ['d'],
      ['e'],
      ['f'],
      ['g'],
    ]);
  });

  it('따옴표 안의 구분자는 나누지 않고 따옴표를 푼 토큰을 만든다', () => {
    expect(tokensOf(`echo "a && b" 'c | d' e\\ f`)).toEqual([['echo', 'a && b', 'c | d', 'e f']]);
  });

  it('리다이렉트의 &는 구분자가 아니다', () => {
    expect(tokensOf('pnpm test 2>&1 &> out.log')).toEqual([
      ['pnpm', 'test', '2>&1', '&>', 'out.log'],
    ]);
  });

  it('단어 첫 글자의 #부터는 주석이다', () => {
    const r = splitCommand('pnpm gate   # 커밋 전 게이트');
    expect(r.fragments).toEqual([{ text: 'pnpm gate', tokens: ['pnpm', 'gate'] }]);
    expect(tokensOf('echo a#b')).toEqual([['echo', 'a#b']]);
  });

  it('줄 끝 역슬래시로 잇는다', () => {
    expect(tokensOf('pnpm test \\\n  --run foo')).toEqual([['pnpm', 'test', '--run', 'foo']]);
  });

  it.each([
    ['pnpm test $(x)', 'command-substitution'],
    ['pnpm test "$(x)"', 'command-substitution'],
    ['pnpm test `x`', 'backtick'],
    ['diff <(a) <(b)', 'process-substitution'],
    ['(cd x && make)', 'subshell'],
    ["echo 'unterminated", 'unterminated-quote'],
  ])('%s는 조각으로 못 나눈다', (command, reason) => {
    expect(splitCommand(command).unsplittable).toBe(reason);
  });

  it('작은따옴표 안의 $( )는 글자 그대로다', () => {
    const r = splitCommand("echo '$(x)'");
    expect(r.unsplittable).toBeUndefined();
    expect(r.fragments[0]?.tokens).toEqual(['echo', '$(x)']);
  });

  it('빈 조각은 버린다', () => {
    expect(tokensOf('; a && && b ;')).toEqual([['a'], ['b']]);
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
