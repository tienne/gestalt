import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.doUnmock('open');
  vi.resetModules();
});

async function load(open: (url: string) => Promise<unknown>) {
  vi.resetModules();
  vi.doMock('open', () => ({ default: open }));
  return import('#core/utils/open-browser.js');
}

describe('openInBrowser', () => {
  it('url을 open에 넘기고 실패가 없으면 onError를 부르지 않는다', async () => {
    const open = vi.fn().mockResolvedValue(undefined);
    const { openInBrowser } = await load(open);
    const onError = vi.fn();
    await openInBrowser('http://127.0.0.1:7891/', onError);
    expect(open).toHaveBeenCalledWith('http://127.0.0.1:7891/');
    expect(onError).not.toHaveBeenCalled();
  });

  it('open이 실패하면 던지지 않고 그 에러를 onError에 넘긴다', async () => {
    const boom = new Error('no browser');
    const { openInBrowser } = await load(() => Promise.reject(boom));
    const onError = vi.fn();
    await expect(openInBrowser('http://x', onError)).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledWith(boom);
  });

  it('onError가 없으면 던지지 않고 log로 남긴다', async () => {
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
    const boom = new Error('no browser');
    const { openInBrowser } = await load(() => Promise.reject(boom));
    await expect(openInBrowser('http://x')).resolves.toBeUndefined();
    expect(stderr).toHaveBeenCalledWith('[gestalt]', expect.any(String), boom);
    stderr.mockRestore();
  });
});
