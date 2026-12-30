import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { runWithCleanup } from '#device/device/cleanup.js';
import { readDndStatus, turnOffDnd, turnOnDnd } from '#device/device/dnd.js';
import { FakeDriver } from './fake-driver.js';

const newId = (): string => `test-${randomUUID()}`;

describe('방해 금지', () => {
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

  it('지원하지 못하면 직접 켜 달라고 안내한다', async () => {
    const driver = new FakeDriver({ dndUnsupportedReason: '이 버전은 못 바꿔요.' });
    for (const run of [turnOnDnd, turnOffDnd, readDndStatus]) {
      const result = await run(driver, newId());
      expect(result.status).toBe('not_sent');
      expect(result.failReason?.code).toBe('unsupported');
      expect(result.failReason?.message).toContain('직접 켜 주세요');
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
    driver.sendResult = {
      status: 'not_sent',
      failReason: { code: 'device_unavailable', message: '기기가 끊겼어요.' },
    };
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
});
