import { describe, expect, it } from 'vitest';
import { bracketDepth, splitTopLevel } from '#code-graph/structure/families/parsers.js';

describe('splitTopLevel', () => {
  it('기본은 꺾쇠를 괄호로 안 센다', () => {
    expect(splitTopLevel('Map<A, B> m, int n')).toEqual(['Map<A', 'B> m', 'int n']);
  });

  it('angle 옵션이면 꺾쇠 안 쉼표로 안 나누고 `=>`, `->`의 `>`는 안 센다', () => {
    expect(
      splitTopLevel('Map<A, B> m, Func<int, int> f = x => x, g: (a) -> b, n', ',', {
        angle: true,
      }),
    ).toEqual(['Map<A, B> m', 'Func<int, int> f = x => x', 'g: (a) -> b', 'n']);
  });
});

describe('bracketDepth', () => {
  it('따옴표 밖의 연 괄호 수에서 닫은 괄호 수를 뺀다', () => {
    expect(bracketDepth('foo(a, [b')).toBe(2);
    expect(bracketDepth('a) }')).toBe(-2);
    expect(bracketDepth('x("(", `[`)')).toBe(0);
  });

  it('quotes로 따옴표 종류를 좁히거나 끈다', () => {
    expect(bracketDepth('x \'(\' "("', { quotes: '"' })).toBe(1);
    expect(bracketDepth('a "{" {', { quotes: '' })).toBe(2);
    expect(bracketDepth('a `(` (', { quotes: '"\'' })).toBe(2);
  });

  it('따옴표 안의 백슬래시 다음 글자는 건너뛴다', () => {
    expect(bracketDepth('x("a\\"(" ')).toBe(1);
  });

  it('open으로 세는 괄호를 고른다', () => {
    expect(bracketDepth('type T struct { f(x) [y', { open: '{' })).toBe(1);
    expect(bracketDepth('List<Map<K, V>', { open: '<' })).toBe(1);
  });

  it('open에 `<`가 있으면 `=>`와 `->`의 `>`는 안 센다', () => {
    expect(bracketDepth('x => y(a<b', { open: '<' })).toBe(1);
    expect(bracketDepth('f = x => x', { open: '<' })).toBe(0);
    expect(bracketDepth('g: (a) -> b', { open: '<' })).toBe(0);
  });
});
