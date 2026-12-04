import { describe, it, expect } from 'vitest';
import { readSessionOrigin, resolveSessionOrigin } from '#core/utils/session-origin.js';

describe('resolveSessionOrigin', () => {
  it('공용 git 디렉토리의 부모를 repoRoot로 잡는다', () => {
    const origin = resolveSessionOrigin('/work/app-feature', () =>
      ['/work/app-feature', '/work/app/.git', 'feature/trail', ''].join('\n'),
    );
    expect(origin).toEqual({
      repoRoot: '/work/app',
      worktreePath: '/work/app-feature',
      branch: 'feature/trail',
    });
  });

  it('detached HEAD면 branch를 남기지 않는다', () => {
    const origin = resolveSessionOrigin('/work/app', () => '/work/app\n/work/app/.git\nHEAD\n');
    expect(origin).toEqual({ repoRoot: '/work/app', worktreePath: '/work/app' });
  });

  it('git이 실패하면 빈 객체다', () => {
    const origin = resolveSessionOrigin('/nowhere', () => {
      throw new Error('not a git repository');
    });
    expect(origin).toEqual({});
  });
});

describe('readSessionOrigin', () => {
  it('문자열 필드만 읽고 옛 payload는 빈 객체다', () => {
    expect(readSessionOrigin({ topic: 'x', projectType: 'greenfield' })).toEqual({});
    expect(readSessionOrigin({ repoRoot: '/r', worktreePath: '', branch: 3 })).toEqual({
      repoRoot: '/r',
    });
    expect(readSessionOrigin(null)).toEqual({});
  });
});
