import { describe, expect, it, vi } from 'vitest';
import { HELLO_TIMEOUT_MS, START_TIMEOUT_MS } from '#device/device/android/helper-client.js';
import {
  CleanupScope,
  OPENING_TIMEOUT_MS,
  runWithCleanup,
  type CleanupRegistrar,
} from '#device/device/cleanup.js';

/** 띄운 세션과 남긴 임시 파일을 흉내 낸다. 치우면 목록에서 빠진다 */
function world() {
  const alive = new Set(['사용자가 띄운 세션']);
  const open = (scope: CleanupRegistrar, name: string): void => {
    alive.add(name);
    scope.track(name, async () => {
      alive.delete(name);
    });
  };
  return { alive, open };
}

describe('작업이 끝날 때 정리', () => {
  it('성공과 중단과 실패에서 세션과 임시 파일을 정리한다', async () => {
    const success = world();
    const done = await runWithCleanup(async (scope) => {
      success.open(scope, '보조 앱 세션');
      success.open(scope, '기기 임시 파일');
      expect(success.alive.size).toBe(3);
      return 'ok';
    });
    expect(done).toEqual({ status: 'success', value: 'ok', leftovers: [] });
    expect([...success.alive]).toEqual(['사용자가 띄운 세션']);

    const failure = world();
    const error = new Error('기기가 끊겼다');
    const failed = await runWithCleanup(async (scope) => {
      failure.open(scope, '보조 앱 세션');
      failure.open(scope, '기기 임시 파일');
      throw error;
    });
    expect(failed).toEqual({ status: 'failed', error, leftovers: [] });
    expect([...failure.alive]).toEqual(['사용자가 띄운 세션']);

    const abort = world();
    const controller = new AbortController();
    const aborted = await runWithCleanup(
      async (scope) => {
        abort.open(scope, '보조 앱 세션');
        abort.open(scope, '기기 임시 파일');
        controller.abort();
        await new Promise(() => {});
      },
      { signal: controller.signal },
    );
    expect(aborted).toEqual({ status: 'aborted', leftovers: [] });
    expect([...abort.alive]).toEqual(['사용자가 띄운 세션']);
  });

  it('하나를 못 치워도 나머지를 치우고 남은 것을 알려준다', async () => {
    const { alive, open } = world();
    const outcome = await runWithCleanup(async (scope) => {
      open(scope, '먼저 만든 파일');
      scope.track('끊긴 세션', async () => {
        throw new Error('기기가 없다');
      });
      open(scope, '나중에 만든 파일');
    });
    expect(outcome.leftovers).toEqual([{ label: '끊긴 세션', reason: '기기가 없다' }]);
    expect([...alive]).toEqual(['사용자가 띄운 세션']);
  });

  it('정리가 안 끝나면 기다리다 남은 것으로 알린다', async () => {
    const scope = new CleanupScope({ releaseTimeoutMs: 10 });
    scope.track('응답 없는 세션', () => new Promise(() => {}));
    const leftovers = await scope.close();
    expect(leftovers).toHaveLength(1);
    expect(leftovers[0]!.label).toBe('응답 없는 세션');
  });

  it('나중에 만든 것부터 치운다', async () => {
    const order: string[] = [];
    const scope = new CleanupScope();
    for (const name of ['포트', '세션']) {
      scope.track(name, async () => {
        order.push(name);
      });
    }
    await scope.close();
    expect(order).toEqual(['세션', '포트']);
  });

  it('직접 치운 것은 다시 치우지 않고 실패했으면 끝날 때 한 번 더 한다', async () => {
    const scope = new CleanupScope();
    const once = vi.fn(async () => {});
    await scope.track('파일', once).release();
    const flaky = vi.fn(async () => {}).mockRejectedValueOnce(new Error('잠깐 끊김'));
    await expect(scope.track('세션', flaky).release()).rejects.toThrow('잠깐 끊김');

    expect(await scope.close()).toEqual([]);
    expect(once).toHaveBeenCalledTimes(1);
    expect(flaky).toHaveBeenCalledTimes(2);
  });

  it('중단한 뒤에 늦게 만들어진 것도 바로 치운다', async () => {
    const controller = new AbortController();
    const release = vi.fn(async () => {});
    let openLate = (): void => {};
    const outcome = await runWithCleanup(
      (scope) =>
        new Promise<void>((resolve) => {
          openLate = () => {
            scope.track('늦은 세션', release);
            resolve();
          };
          controller.abort();
        }),
      { signal: controller.signal },
    );
    expect(outcome.status).toBe('aborted');
    openLate();
    await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
  });

  it('만드는 중에 중단하면 다 만들어지기를 기다렸다가 치운다', async () => {
    const release = vi.fn(async () => {});
    const controller = new AbortController();
    const outcome = await runWithCleanup(
      (scope) =>
        scope.open('보조 앱 연결', async () => {
          controller.abort();
          await new Promise((resolve) => setTimeout(resolve, 20));
          scope.track('보조 앱 세션', release);
        }),
      { signal: controller.signal },
    );
    expect(outcome).toEqual({ status: 'aborted', leftovers: [] });
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('보조 앱이 뜨고 첫 확인에 답할 시간보다 오래 기다린다', () => {
    expect(OPENING_TIMEOUT_MS).toBeGreaterThan(START_TIMEOUT_MS + HELLO_TIMEOUT_MS);
  });

  it('만드는 일이 끝나지 않으면 남은 것으로 알리고 새로 시작하지 않는다', async () => {
    const scope = new CleanupScope({ openingTimeoutMs: 10 });
    void scope.open('보조 앱 연결', () => new Promise(() => {}));
    const leftovers = await scope.close();
    expect(leftovers.map(({ label }) => label)).toEqual(['보조 앱 연결']);

    const start = vi.fn(async () => {});
    await expect(scope.open('늦은 연결', start)).rejects.toThrow('이미 끝난 작업');
    expect(start).not.toHaveBeenCalled();
  });

  it('시작 전에 중단됐으면 작업을 부르지 않는다', async () => {
    const work = vi.fn(async () => {});
    const outcome = await runWithCleanup(work, { signal: AbortSignal.abort() });
    expect(outcome).toEqual({ status: 'aborted', leftovers: [] });
    expect(work).not.toHaveBeenCalled();
  });
});
