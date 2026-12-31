import { describe, it, expect, vi } from 'vitest';
import {
  createOriginResolver,
  hasOrigin,
  originField,
  readSessionOrigin,
  type OriginExec,
} from '#core/utils/session-origin.js';

const once = (exec: OriginExec) => createOriginResolver({ exec, ttl: 0 });

function gitError(fields: Record<string, unknown>): Error {
  return Object.assign(new Error('git failed'), fields);
}

describe('createOriginResolver', () => {
  it('공용 git 디렉토리의 부모를 repoRoot로 잡는다', () => {
    const origin = once(() =>
      ['/work/app-feature', '/work/app/.git', 'feature/trail', ''].join('\n'),
    )('/work/app-feature');
    expect(origin).toEqual({
      repoRoot: '/work/app',
      worktreePath: '/work/app-feature',
      branch: 'feature/trail',
    });
  });

  it('detached HEAD면 branch를 남기지 않는다', () => {
    const origin = once(() => '/work/app\n/work/app/.git\nHEAD\n')('/work/app');
    expect(origin).toEqual({ repoRoot: '/work/app', worktreePath: '/work/app' });
  });

  it('git이 실패하면 빈 객체다', () => {
    const origin = once(() => {
      throw new Error('not a git repository');
    })('/nowhere');
    expect(origin).toEqual({});
  });

  it('ttl 안에서는 같은 cwd에 git을 다시 부르지 않는다', () => {
    const exec = vi.fn<OriginExec>(() => '/work/app\n/work/app/.git\nmain\n');
    const resolveOrigin = createOriginResolver({ exec, ttl: 60_000 });
    resolveOrigin('/work/app');
    resolveOrigin('/work/app');
    expect(exec).toHaveBeenCalledTimes(1);
  });

  it('마감 시각을 git에 넘기고 캐시에 있으면 마감이 지났어도 돌려준다', () => {
    const exec = vi.fn<OriginExec>(() => '/work/app\n/work/app/.git\nmain\n');
    const resolveOrigin = createOriginResolver({ exec, ttl: 60_000 });
    resolveOrigin('/work/app', { deadline: 1 });
    expect(exec).toHaveBeenCalledWith('/work/app', { deadline: 1 });
    expect(resolveOrigin('/work/app', { deadline: 1 }).branch).toBe('main');
    expect(exec).toHaveBeenCalledTimes(1);
  });

  it('마감을 준 호출이 시간 초과로 끊기면 마감이 남았어도 던진다', () => {
    const timeout = gitError({ code: 'ETIMEDOUT', signal: 'SIGKILL', status: null });
    const resolveOrigin = once(() => {
      throw timeout;
    });
    expect(() => resolveOrigin('/slow', { deadline: Infinity })).toThrow(timeout);
    expect(resolveOrigin('/slow')).toEqual({});
  });

  it('마감을 줬어도 시간 초과가 아닌 실패는 빈 객체다', () => {
    const resolveOrigin = once(() => {
      throw gitError({ status: 128, signal: null });
    });
    expect(resolveOrigin('/nowhere', { deadline: 1 })).toEqual({});
  });

  it('레포가 아니라는 확정 실패(128)는 캐시하고 타임아웃은 캐시하지 않는다', () => {
    const notRepo = vi.fn<OriginExec>(() => {
      throw gitError({ status: 128, signal: null });
    });
    const resolveNotRepo = createOriginResolver({ exec: notRepo, ttl: 5_000 });
    resolveNotRepo('/nowhere');
    resolveNotRepo('/nowhere');
    expect(notRepo).toHaveBeenCalledTimes(1);

    const timedOut = vi.fn<OriginExec>(() => {
      throw gitError({ code: 'ETIMEDOUT', signal: 'SIGTERM', status: null });
    });
    const resolveTimedOut = createOriginResolver({ exec: timedOut, ttl: 5_000 });
    resolveTimedOut('/slow');
    resolveTimedOut('/slow');
    expect(timedOut).toHaveBeenCalledTimes(2);
  });
});

describe('originField', () => {
  it('빈 origin이면 필드를 만들지 않는다', () => {
    expect(originField({})).toEqual({});
    expect(originField({ repoRoot: '/r' })).toEqual({ origin: { repoRoot: '/r' } });
    expect(hasOrigin(undefined)).toBe(false);
    expect(hasOrigin({})).toBe(false);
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
