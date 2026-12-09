import { describe, expect, it } from 'vitest';
import { filterPaths, matchesAny } from '#code-graph/structure/path-match.js';

describe('path-match', () => {
  it('**/ 는 디렉토리가 없는 경우까지 맞춘다', () => {
    expect(matchesAny('package.json', ['**/package.json'])).toBe(true);
    expect(matchesAny('a/b/package.json', ['**/package.json'])).toBe(true);
    expect(matchesAny('a/package.json.bak', ['**/package.json'])).toBe(false);
  });

  it('* 는 슬래시를 넘지 않는다', () => {
    expect(matchesAny('.github/workflows/ci.yml', ['.github/workflows/*.yml'])).toBe(true);
    expect(matchesAny('.github/workflows/sub/ci.yml', ['.github/workflows/*.yml'])).toBe(false);
  });

  it('중괄호 선택지와 끝의 ** 를 안다', () => {
    expect(matchesAny('src/a.tsx', ['src/**/*.{ts,tsx}'])).toBe(true);
    expect(matchesAny('node_modules/x/y.js', ['node_modules/**'])).toBe(true);
    expect(matchesAny('src/a.js', ['src/**/*.{ts,tsx}'])).toBe(false);
  });

  it('include와 exclude를 같이 건다', () => {
    expect(filterPaths(['a/x.ts', 'a/tests/x.ts', 'b/x.ts'], ['**/*.ts'], ['**/tests/**'])).toEqual(
      ['a/x.ts', 'b/x.ts'],
    );
  });
});
