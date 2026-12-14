import { describe, expect, it } from 'vitest';
import { matchPathPattern, pickPathPattern } from '#code-graph/code-graph/ts-path-pattern.js';
import { pathAliasCandidates } from '#code-graph/structure/extractors/ts-support.js';

describe('matchPathPattern', () => {
  it('`*` 없는 키는 정확히 같을 때만 빈 문자열로 맞는다', () => {
    expect(matchPathPattern('@app', '@app')).toBe('');
    expect(matchPathPattern('@app', '@app/x')).toBeUndefined();
  });

  it('`*` 자리에 들어간 부분을 돌려준다', () => {
    expect(matchPathPattern('@app/*', '@app/a/b')).toBe('a/b');
    expect(matchPathPattern('#x/*.js', '#x/y.js')).toBe('y');
    expect(matchPathPattern('@app/*', '@lib/a')).toBeUndefined();
  });

  it('접두와 접미가 겹치면 안 맞는다', () => {
    expect(matchPathPattern('ab*ba', 'aba')).toBeUndefined();
    expect(matchPathPattern('ab*ba', 'abba')).toBe('');
  });
});

describe('pickPathPattern', () => {
  it('정확히 맞는 키가 `*` 키보다 앞선다', () => {
    expect(pickPathPattern(['@app/*', '@app/core'], '@app/core')).toEqual({
      key: '@app/core',
      matched: '',
    });
  });

  it('`*` 앞 접두가 가장 긴 키를 고른다', () => {
    expect(pickPathPattern(['@app/*', '@app/ui/*', '*'], '@app/ui/button')).toEqual({
      key: '@app/ui/*',
      matched: 'button',
    });
  });

  it('접두 길이가 같으면 먼저 나온 키를 쓴다', () => {
    expect(pickPathPattern(['@a/*.js', '@a/*'], '@a/x.js')?.key).toBe('@a/*.js');
    expect(pickPathPattern(['@a/*', '@a/*.js'], '@a/x.js')?.key).toBe('@a/*');
  });

  it('맞는 키가 없으면 undefined', () => {
    expect(pickPathPattern(['@app/*'], 'react')).toBeUndefined();
    expect(pickPathPattern([], '@app')).toBeUndefined();
  });

  it('Map의 keys()도 받는다', () => {
    const map = new Map([['~/*', ['src/*']]]);
    expect(pickPathPattern(map.keys(), '~/a')).toEqual({ key: '~/*', matched: 'a' });
  });
});

describe('pathAliasCandidates', () => {
  const paths = {
    baseDir: 'apps/web',
    aliases: new Map([
      ['@app/*', ['src/*', 'gen/*']],
      ['@app/ui/*', ['ui/*']],
      ['@env', ['src/env.ts']],
    ]),
  };

  it('가장 긴 접두 키의 대상을 baseDir 기준으로 돌려준다', () => {
    expect(pathAliasCandidates(paths, '@app/ui/button')).toEqual(['apps/web/ui/button']);
    expect(pathAliasCandidates(paths, '@app/lib/x')).toEqual([
      'apps/web/src/lib/x',
      'apps/web/gen/lib/x',
    ]);
  });

  it('정확히 맞는 별칭은 대상을 그대로 쓴다', () => {
    expect(pathAliasCandidates(paths, '@env')).toEqual(['apps/web/src/env.ts']);
  });

  it('정확히 맞는 별칭은 키를 훑지 않고 바로 찾는다', () => {
    // 별칭이 수천 개인 워크스페이스에서 정확 일치마다 키를 다 훑으면 추출이 키 수의 제곱으로 느려진다
    class NoScanMap<K, V> extends Map<K, V> {
      override keys(): MapIterator<K> {
        throw new Error('keys()를 훑었다');
      }
    }
    const exactOnly = { baseDir: paths.baseDir, aliases: new NoScanMap(paths.aliases) };
    expect(pathAliasCandidates(exactOnly, '@env')).toEqual(['apps/web/src/env.ts']);
  });

  it('맞는 별칭이 없으면 빈 배열', () => {
    expect(pathAliasCandidates(paths, 'react')).toEqual([]);
  });
});
