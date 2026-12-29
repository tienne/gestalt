import { describe, expect, it } from 'vitest';
import { findRepoPath } from '#core/utils/repo-paths.js';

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
