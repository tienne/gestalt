import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gestaltPath } from '#core/core/home.js';
import { AndroidDriver } from '#device/device/android/android-driver.js';
import { CleanupScope, RELEASE_TIMEOUT_MS, runWithCleanup } from '#device/device/cleanup.js';
import { COMMAND_TIMEOUT_MS } from '#device/device/command.js';
import {
  readDndStatus,
  TURN_STALE_MS,
  TURN_WAIT_MS,
  turnOffDnd,
  turnOnDnd,
  type DndResult,
} from '#device/device/dnd.js';
import type { SendResult } from '#device/device/driver.js';
import { FakeAdb } from './fake-adb.js';
import { FakeDriver } from './fake-driver.js';

const newId = (): string => `test-${randomUUID()}`;
const deadPid = (): number => spawnSync(process.execPath, ['-e', '']).pid;
const recordPathOf = (id: string): string =>
  gestaltPath('cache', 'device', 'dnd', `${encodeURIComponent(`android:${id}`)}.json`);
const NOT_SENT: SendResult = {
  status: 'not_sent',
  failReason: { code: 'device_unavailable', message: '기기가 끊겼어요.' },
};

/** 다른 프로세스가 이 기기의 차례를 쥐고 있는 상태로 만든다. 차례를 놓게 하는 함수를 돌려준다 */
function holdTurn(id: string, { pid = process.pid, startedAt = Date.now() } = {}): () => void {
  const path = `${recordPathOf(id)}.turn`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ id: 'other', pid, startedAt }));
  return () => rmSync(path);
}

/** 차례를 기다리기 시작한 호출이 기다리는 시간을 다 쓴 것으로 만든다 */
async function runOutOfTurnWait<T>(waiting: Promise<T>): Promise<T> {
  await new Promise((resolve) => setTimeout(resolve, 20));
  vi.setSystemTime(Date.now() + TURN_WAIT_MS + 1_000);
  return waiting;
}

/** 드라이버가 명령을 처리하는 사이에 다른 호출을 시작한다. 그 호출의 결과를 기다리는 함수를 돌려준다 */
function during(
  driver: FakeDriver,
  moment: 'beforeSetDnd' | 'afterReadDnd',
  call: () => Promise<DndResult>,
): () => Promise<DndResult> {
  let started: Promise<DndResult> | undefined;
  driver[moment] = async () => {
    driver[moment] = undefined;
    started = call();
    await new Promise((resolve) => setTimeout(resolve, 20));
  };
  return () => {
    if (!started) throw new Error('끼어들 호출이 시작되지 않았다');
    return started;
  };
}

describe('방해 금지', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('방해 금지를 켜기 전 상태로 되돌린다', async () => {
    const id = newId();
    const wasOff = new FakeDriver({ dnd: { on: false } });
    expect(await turnOnDnd(wasOff, id)).toMatchObject({ status: 'done', state: { on: true } });
    // 두 번 켜도 처음 상태를 덮어쓰지 않는다
    await turnOnDnd(wasOff, id);
    expect(await turnOffDnd(wasOff, id)).toMatchObject({ status: 'done', state: { on: false } });
    expect(wasOff.dnd).toEqual({ on: false });

    const wasOn = new FakeDriver({ dnd: { on: true, mode: 'alarms' } });
    const onId = newId();
    await turnOnDnd(wasOn, onId);
    const off = await turnOffDnd(wasOn, onId);
    expect(off).toMatchObject({ status: 'done', state: { on: true, mode: 'alarms' } });
    expect(off.warnings).toHaveLength(1);
    expect(wasOn.callCount('setDnd')).toBe(0);

    for (const ending of ['success', 'aborted', 'failed'] as const) {
      for (const before of [{ on: false }, { on: true, mode: 'alarms' }]) {
        const driver = new FakeDriver({ dnd: before });
        const controller = new AbortController();
        const outcome = await runWithCleanup(
          async (cleanup) => {
            await turnOnDnd(driver, newId(), { cleanup });
            expect(driver.dnd.on).toBe(true);
            if (ending === 'failed') throw new Error('작업 실패');
            if (ending === 'aborted') {
              controller.abort();
              await new Promise(() => {});
            }
          },
          { signal: controller.signal },
        );
        expect(outcome).toMatchObject({ status: ending, leftovers: [] });
        expect(driver.dnd).toEqual(before);
      }
    }
  });

  it('지원하지 못하면 부탁한 동작을 직접 하도록 안내한다', async () => {
    const driver = new FakeDriver({ dndUnsupportedReason: '이 버전은 못 바꿔요.' });
    const guides = [
      [turnOnDnd, '기기 설정에서 방해 금지를 직접 켜 주세요'],
      [turnOffDnd, '기기 설정에서 방해 금지를 직접 꺼 주세요'],
      [readDndStatus, '방해 금지 상태는 기기 설정에서 확인해 주세요'],
    ] as const;
    for (const [run, guide] of guides) {
      const result = await run(driver, newId());
      expect(result.status).toBe('not_sent');
      expect(result.failReason?.code).toBe('unsupported');
      expect(result.failReason?.message).toMatch(new RegExp(`[^.]\\. ${guide}$`));
    }
    expect(driver.callCount('setDnd')).toBe(0);

    // 읽기는 되는데 바꾸는 명령만 없는 기기
    const readOnly = new FakeDriver({
      sendResult: {
        status: 'not_sent',
        failReason: { code: 'unsupported', message: '명령이 없어요.' },
      },
    });
    const result = await turnOnDnd(readOnly, newId());
    expect(result.status).toBe('not_sent');
    expect(result.failReason?.message).toContain('직접 켜 주세요');
  });

  it('다른 작업이 켜 둔 방해 금지는 먼저 끝난 작업이 끄지 않는다', async () => {
    const driver = new FakeDriver();
    const id = newId();
    await turnOnDnd(driver, id);
    await runWithCleanup((cleanup) => turnOnDnd(driver, id, { cleanup }));
    expect(driver.dnd.on).toBe(true);
    await turnOffDnd(driver, id);
    expect(driver.dnd.on).toBe(false);
  });

  it('켠 기록이 없으면 사용자가 켠 것으로 보고 그대로 둔다', async () => {
    const driver = new FakeDriver({ dnd: { on: true } });
    const result = await turnOffDnd(driver, newId());
    expect(result.status).toBe('not_sent');
    expect(driver.callCount('setDnd')).toBe(0);
  });

  it('켜 둔 뒤에 사람이 껐으면 꺼진 상태를 새 기준으로 삼는다', async () => {
    const driver = new FakeDriver({ dnd: { on: true, mode: 'alarms' } });
    const id = newId();
    await turnOnDnd(driver, id);
    driver.dnd = { on: false };
    await turnOnDnd(driver, id);
    await turnOffDnd(driver, id);
    expect(driver.dnd).toEqual({ on: false });
  });

  it('되돌리기에 실패하면 기록을 남겨 다음에 다시 되돌린다', async () => {
    const driver = new FakeDriver();
    const id = newId();
    await turnOnDnd(driver, id);
    driver.sendResult = NOT_SENT;
    expect((await turnOffDnd(driver, id)).status).toBe('not_sent');
    driver.sendResult = { status: 'done' };
    expect((await turnOffDnd(driver, id)).status).toBe('done');
    expect(driver.dnd.on).toBe(false);
  });

  it('작업을 끝낼 때 못 되돌리면 남은 것으로 알린다', async () => {
    const driver = new FakeDriver();
    const outcome = await runWithCleanup(async (cleanup) => {
      await turnOnDnd(driver, newId(), { cleanup });
      driver.sendResult = { status: 'unknown' };
    });
    expect(outcome.leftovers.map((l) => l.label)).toEqual(['방해 금지 상태']);
  });

  it('켜졌는지 모를 때도 작업이 끝나면 되돌린다', async () => {
    const appliedWithoutAnswer = async (driver: FakeDriver, turnOn: () => Promise<unknown>) => {
      driver.sendResult = { status: 'unknown' };
      expect(await turnOn()).toMatchObject({ status: 'unknown' });
      driver.dnd = { on: true };
      driver.sendResult = { status: 'done' };
    };
    const driver = new FakeDriver();
    const outcome = await runWithCleanup((cleanup) =>
      appliedWithoutAnswer(driver, () => turnOnDnd(driver, newId(), { cleanup })),
    );
    expect(outcome).toMatchObject({ status: 'success', leftovers: [] });
    expect(driver.dnd).toEqual({ on: false });

    const pinned = new FakeDriver();
    const id = newId();
    await appliedWithoutAnswer(pinned, () => turnOnDnd(pinned, id));
    expect((await turnOffDnd(pinned, id)).status).toBe('done');
    expect(pinned.dnd).toEqual({ on: false });
  });

  it('켜는 도중에 중단해도 되돌린 뒤에 끝난다', async () => {
    const driver = new FakeDriver();
    const controller = new AbortController();
    driver.beforeSetDnd = async () => {
      controller.abort();
      await new Promise((resolve) => setTimeout(resolve, 20));
    };
    const outcome = await runWithCleanup((cleanup) => turnOnDnd(driver, newId(), { cleanup }), {
      signal: controller.signal,
    });
    expect(outcome).toEqual({ status: 'aborted', leftovers: [] });
    expect(driver.dnd).toEqual({ on: false });
    expect(driver.callCount('setDnd')).toBe(2);
  });

  describe('같은 기기에서 작업이 겹칠 때', () => {
    it('기록을 만든 작업이 먼저 끝나도 마지막 작업이 끝날 때 되돌린다', async () => {
      const driver = new FakeDriver();
      const id = newId();
      const [a, b] = [new CleanupScope(), new CleanupScope()];
      await turnOnDnd(driver, id, { cleanup: a });
      await turnOnDnd(driver, id, { cleanup: b });
      expect(await a.close()).toEqual([]);
      expect(driver.dnd.on).toBe(true);
      expect(await b.close()).toEqual([]);
      expect(driver.dnd.on).toBe(false);
    });

    it('정리하지 못하고 죽은 프로세스의 작업은 기다리지 않는다', async () => {
      const driver = new FakeDriver();
      const id = newId();
      await turnOnDnd(driver, id, { cleanup: new CleanupScope() });
      const path = recordPathOf(id);
      const record = JSON.parse(readFileSync(path, 'utf8')) as { owners: { pid: number }[] };
      expect(record.owners).toHaveLength(1);
      record.owners[0]!.pid = deadPid();
      writeFileSync(path, JSON.stringify(record));

      await runWithCleanup((cleanup) => turnOnDnd(driver, id, { cleanup }));
      expect(driver.dnd.on).toBe(false);
    });

    it('바꾸다 죽은 프로세스의 차례는 기다리지 않는다', async () => {
      const id = newId();
      holdTurn(id, { pid: deadPid() });
      expect((await turnOnDnd(new FakeDriver(), id)).status).toBe('done');
    });

    it('너무 오래된 차례는 pid가 살아 있어도 이어받는다', async () => {
      const id = newId();
      holdTurn(id, { startedAt: Date.now() - TURN_STALE_MS - 1 });
      expect((await turnOnDnd(new FakeDriver(), id)).status).toBe('done');
    });

    it('차례가 안 오면 아무것도 보내지 않고 알린다', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const driver = new FakeDriver();
      const id = newId();
      holdTurn(id);
      expect(await runOutOfTurnWait(turnOnDnd(driver, id))).toMatchObject({
        status: 'not_sent',
        failReason: { code: 'failed' },
      });
      expect(driver.calls).toEqual([]);
    });

    it('차례를 못 얻고 끝난 작업의 몫도 다음에 끝나는 작업이 되돌린다', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const driver = new FakeDriver();
      const id = newId();
      const [a, b] = [new CleanupScope(), new CleanupScope()];
      await turnOnDnd(driver, id, { cleanup: a });
      const release = holdTurn(id);
      expect(await runOutOfTurnWait(a.close())).toHaveLength(1);
      expect(driver.dnd.on).toBe(true);

      release();
      await turnOnDnd(driver, id, { cleanup: b });
      expect(await b.close()).toEqual([]);
      expect(driver.dnd.on).toBe(false);
    });

    it('차례를 기다리는 시간은 정리에 주어진 시간보다 짧다', () => {
      expect(TURN_WAIT_MS).toBeLessThan(RELEASE_TIMEOUT_MS);
    });

    it('한 차례의 adb 명령이 모두 시간을 다 써도 차례를 빼앗기지 않는다', async () => {
      let zen = '0';
      const setZen = (value: string) => () => {
        zen = value;
        return {};
      };
      const adb = new FakeAdb([
        [/notification help/, { stdout: 'set_dnd\n' }],
        [/zen_mode/, () => ({ stdout: `${zen}\n` })],
        [/'priority'/, setZen('1')],
        [/'off'/, setZen('0')],
      ]);
      const driver = new AndroidDriver({ adb });
      const id = newId();
      for (const change of [turnOnDnd, turnOffDnd]) {
        adb.commands.length = 0;
        expect((await change(driver, id)).status).toBe('done');
        expect(adb.commands.length).toBeGreaterThan(0);
        expect(TURN_STALE_MS).toBeGreaterThan(adb.commands.length * COMMAND_TIMEOUT_MS);
      }
    });

    it('켜는 사이에 들어온 다른 작업은 앞 작업이 실패해도 켜고 되돌린다', async () => {
      const driver = new FakeDriver({ sendResult: NOT_SENT });
      const id = newId();
      const [a, b] = [new CleanupScope(), new CleanupScope()];
      const second = during(driver, 'beforeSetDnd', () => turnOnDnd(driver, id, { cleanup: b }));
      const first = await turnOnDnd(driver, id, { cleanup: a });
      driver.sendResult = { status: 'done' };
      expect(first.status).toBe('not_sent');
      expect((await second()).status).toBe('done');
      expect(await a.close()).toEqual([]);
      expect(driver.dnd.on).toBe(true);
      expect(await b.close()).toEqual([]);
      expect(driver.dnd.on).toBe(false);
    });

    it('뒤에 온 작업이 켜지 못해도 앞 작업이 켠 것을 되돌린다', async () => {
      const driver = new FakeDriver();
      const id = newId();
      const [a, b] = [new CleanupScope(), new CleanupScope()];
      await turnOnDnd(driver, id, { cleanup: a });
      driver.dnd = { on: false };
      driver.sendResult = NOT_SENT;
      expect((await turnOnDnd(driver, id, { cleanup: b })).status).toBe('not_sent');
      driver.sendResult = { status: 'done' };
      driver.dnd = { on: true };
      expect(await b.close()).toEqual([]);
      expect(driver.dnd.on).toBe(true);
      expect(await a.close()).toEqual([]);
      expect(driver.dnd.on).toBe(false);
    });

    it.each(['afterReadDnd', 'beforeSetDnd'] as const)(
      '앞 작업이 되돌리는 사이(%s)에 켠 작업은 끝날 때까지 켜져 있다',
      async (moment) => {
        const driver = new FakeDriver();
        const id = newId();
        const [a, b] = [new CleanupScope(), new CleanupScope()];
        await turnOnDnd(driver, id, { cleanup: a });
        const second = during(driver, moment, () => turnOnDnd(driver, id, { cleanup: b }));
        expect(await a.close()).toEqual([]);
        expect(await second()).toMatchObject({ status: 'done', state: { on: true } });
        expect(driver.dnd.on).toBe(true);
        expect(await b.close()).toEqual([]);
        expect(driver.dnd.on).toBe(false);
      },
    );

    it('계속 켜 두라고 켜는 사이에 들어온 작업이 끝나도 켜 둔다', async () => {
      const driver = new FakeDriver();
      const id = newId();
      const b = new CleanupScope();
      const second = during(driver, 'beforeSetDnd', () => turnOnDnd(driver, id, { cleanup: b }));
      await turnOnDnd(driver, id);
      expect((await second()).status).toBe('done');
      expect(await b.close()).toEqual([]);
      expect(driver.dnd.on).toBe(true);
      await turnOffDnd(driver, id);
      expect(driver.dnd.on).toBe(false);
    });
  });

  it('켜지 못했으면 기록을 남기지 않아 나중에 사람이 켠 것을 끄지 않는다', async () => {
    const driver = new FakeDriver({ sendResult: NOT_SENT });
    const id = newId();
    await turnOnDnd(driver, id);
    driver.dnd = { on: true };
    driver.sendResult = { status: 'done' };
    expect((await turnOffDnd(driver, id)).status).toBe('not_sent');
    expect(driver.dnd.on).toBe(true);
  });
});
