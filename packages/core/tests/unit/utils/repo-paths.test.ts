import { describe, expect, it } from 'vitest';
import { findRepoPath, matchByRepo } from '#core/utils/repo-paths.js';

describe('findRepoPath', () => {
  it('철자가 같은 키를 먼저 쓴다', () => {
    const repoPaths = { 'Acme/app': '/tmp/upper', 'acme/app': '/tmp/lower' };
    expect(findRepoPath(repoPaths, 'acme/app')).toBe('/tmp/lower');
    expect(findRepoPath(repoPaths, 'Acme/app')).toBe('/tmp/upper');
  });

  it('철자가 같은 키가 없으면 대소문자를 무시하고 찾는다', () => {
    expect(findRepoPath({ 'Acme/App': '/tmp/app' }, 'acme/app')).toBe('/tmp/app');
    expect(findRepoPath({ 'acme/app': '/tmp/app' }, 'ACME/app')).toBe('/tmp/app');
    expect(findRepoPath({ 'Acme/app-web': '/tmp/web' }, 'acme/app')).toBeUndefined();
  });

  it('대소문자만 다른 키들이 다른 경로를 가리키면 고르지 않고 같은 경로면 쓴다', () => {
    expect(
      findRepoPath({ 'Acme/app': '/tmp/one', 'ACME/app': '/tmp/two' }, 'acme/app'),
    ).toBeUndefined();
    expect(findRepoPath({ 'Acme/app': '/tmp/one', 'ACME/app': '/tmp/one' }, 'acme/app')).toBe(
      '/tmp/one',
    );
  });

  it('프로토타입 값과 빈 경로는 경로로 잡지 않는다', () => {
    expect(findRepoPath({}, 'constructor')).toBeUndefined();
    expect(findRepoPath({}, 'toString')).toBeUndefined();
    expect(findRepoPath(Object.create({ 'a/b': '/tmp/proto' }), 'a/b')).toBeUndefined();
    expect(findRepoPath({ 'acme/app': '' }, 'acme/app')).toBeUndefined();
    expect(findRepoPath({ 'Acme/app': '' }, 'acme/app')).toBeUndefined();
    expect(findRepoPath(undefined, 'acme/app')).toBeUndefined();
  });
});

describe('matchByRepo', () => {
  it('대소문자만 다른 키들의 값이 다르면 겹친 키를 알려 준다', () => {
    const byRepo = { 'Acme/app': 'a', 'acme/web': 'x', 'ACME/app': 'b' };
    expect(matchByRepo(byRepo, 'acme/app')).toEqual({
      kind: 'ambiguous',
      keys: ['Acme/app', 'ACME/app'],
    });
    // 철자가 같은 키가 있으면 갈리지 않는다
    expect(matchByRepo(byRepo, 'ACME/app')).toEqual({ kind: 'found', value: 'b' });
  });

  it('없는 레포와 빈 값은 적지 않은 것으로 본다', () => {
    expect(matchByRepo({ 'acme/web': 'x' }, 'acme/app')).toEqual({ kind: 'none' });
    expect(matchByRepo({ 'acme/app': '' }, 'acme/app')).toEqual({ kind: 'none' });
    expect(matchByRepo({}, 'constructor')).toEqual({ kind: 'none' });
    expect(matchByRepo(undefined, 'acme/app')).toEqual({ kind: 'none' });
  });

  it('빈 값을 적은 키는 건너뛰고 대소문자만 다른 키의 값을 쓴다', () => {
    const found = { kind: 'found', value: 'work' };
    expect(matchByRepo({ 'acme/app': '', 'Acme/App': 'work' }, 'acme/app')).toEqual(found);
    expect(matchByRepo({ 'Acme/App': '', 'ACME/app': 'work' }, 'acme/app')).toEqual(found);
  });
});
