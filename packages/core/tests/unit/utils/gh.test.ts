import { beforeEach, describe, expect, it, vi } from 'vitest';

const execFileSync = vi.fn((..._args: unknown[]) => 'out');
vi.mock('node:child_process', () => ({
  execFileSync: (...args: unknown[]) => execFileSync(...args),
}));

const { runGh } = await import('#core/utils/gh.js');

function lastCall(): { file: unknown; args: unknown; options: Record<string, unknown> } {
  const call = execFileSync.mock.calls.at(-1)!;
  return { file: call[0], args: call[1], options: call[2] as Record<string, unknown> };
}

describe('runGh', () => {
  beforeEach(() => execFileSync.mockClear());

  it('옵션이 없으면 encoding만 넘기고 나머지는 execFileSync 기본값에 맡긴다', () => {
    expect(runGh(['pr', 'view'])).toBe('out');
    const { file, args, options } = lastCall();
    expect(file).toBe('gh');
    expect(args).toEqual(['pr', 'view']);
    expect(options).toEqual({ encoding: 'utf-8' });
  });

  it('cwd, timeout, maxBuffer, stdio를 그대로 넘긴다', () => {
    runGh(['repo', 'view'], {
      cwd: '/repo',
      timeoutMs: 5000,
      maxBuffer: 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    expect(lastCall().options).toEqual({
      encoding: 'utf-8',
      cwd: '/repo',
      timeout: 5000,
      maxBuffer: 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  });

  it('promptDisabled면 부모 env에 GH_PROMPT_DISABLED=1을 얹는다', () => {
    runGh(['api', 'user'], { promptDisabled: true });
    const env = lastCall().options.env as NodeJS.ProcessEnv;
    expect(env.GH_PROMPT_DISABLED).toBe('1');
    expect(env.PATH).toBe(process.env.PATH);
  });

  it('promptDisabled와 env를 같이 주면 받은 env 위에 얹는다', () => {
    runGh(['api', 'user'], { env: { GH_TOKEN: 't' }, promptDisabled: true });
    expect(lastCall().options.env).toEqual({ GH_TOKEN: 't', GH_PROMPT_DISABLED: '1' });
  });

  it('env만 주면 GH_PROMPT_DISABLED를 붙이지 않는다', () => {
    runGh(['api', 'user'], { env: { GH_TOKEN: 't' } });
    expect(lastCall().options.env).toEqual({ GH_TOKEN: 't' });
  });

  it('실패하면 예외를 그대로 던진다', () => {
    execFileSync.mockImplementationOnce(() => {
      throw new Error('gh 없음');
    });
    expect(() => runGh(['pr', 'view'])).toThrow('gh 없음');
  });
});
