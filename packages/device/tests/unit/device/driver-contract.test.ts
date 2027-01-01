import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { selectDriver } from '#device/device/driver-select.js';
import { DeviceService, type RunActionOptions } from '#device/device/service.js';
import {
  DeviceError,
  type Action,
  type Device,
  type FailCode,
  type ScreenTree,
} from '#device/device/types.js';
import { FakeDriver, type FakeDriverOptions } from './fake-driver.js';

const DEVICE: Device = {
  // 방해 금지 기록 파일이 다른 테스트와 겹치지 않게 한다
  id: `contract-${randomUUID()}`,
  platform: 'android',
  kind: 'emulator',
  osVersion: '15',
  name: 'Test Phone',
  state: 'ready',
};
const SCREEN: ScreenTree = {
  elements: [
    {
      label: '다음',
      value: null,
      role: 'button',
      frame: { x: 0, y: 0, width: 100, height: 100 },
      enabled: true,
    },
  ],
  screenSize: { width: 1080, height: 2400 },
  orientation: 'portrait',
  foregroundApp: 'com.example.app',
  source: 'adb',
};

function fake(options: FakeDriverOptions = {}): FakeDriver {
  return new FakeDriver({ devices: [DEVICE], screen: SCREEN, ...options });
}

function run(driver: FakeDriver, action: Action, options?: RunActionOptions) {
  return new DeviceService({ createDrivers: () => [driver], settleMs: 0 }).run(action, options);
}

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('공통 실행기', () => {
  it('가짜 드라이버로 아홉 가지 동작을 실행한다', async () => {
    const driver = fake();
    const base = { status: 'done', warnings: [], device: DEVICE, driverUsed: 'fake' };

    expect(await run(driver, { type: 'list_devices' })).toEqual({
      action: 'list_devices',
      status: 'done',
      devices: [DEVICE],
      warnings: [],
    });
    expect(await run(driver, { type: 'read_screen' })).toEqual({
      ...base,
      action: 'read_screen',
      screen: SCREEN,
    });
    expect(await run(driver, { type: 'tap', targetLabel: '다음' })).toEqual({
      ...base,
      action: 'tap',
      pressedTarget: { label: '다음', coordinates: { x: 50, y: 50 } },
      warnings: [expect.stringContaining('화면이 그대로예요')],
      screenAfter: SCREEN,
    });

    const sends = [
      [{ type: 'input_text', text: '안녕' }, 'inputText', ['안녕']],
      [
        { type: 'swipe', from: { x: 1, y: 2 }, to: { x: 3, y: 4 }, durationMs: 100 },
        'swipe',
        [{ x: 1, y: 2 }, { x: 3, y: 4 }, 100],
      ],
      [{ type: 'back' }, 'back', []],
      [{ type: 'launch_app', appId: 'com.example.app' }, 'launchApp', ['com.example.app']],
    ] as const;
    for (const [action, method, args] of sends) {
      expect(await run(driver, action)).toEqual({
        ...base,
        action: action.type,
        screenAfter: SCREEN,
      });
      const call = driver.calls.find((c) => c.method === method);
      expect(call?.args).toEqual([DEVICE.id, ...args]);
    }

    const captured = await run(driver, { type: 'capture', purpose: 'default' });
    expect(captured).toMatchObject({ ...base, action: 'capture' });
    temps.push(dirname(captured.capturePath!));

    expect(await run(driver, { type: 'dnd', mode: 'on' })).toMatchObject({
      status: 'done',
      dnd: { on: true },
    });
    // 켜는 호출이 끝났다고 되돌리면 켜 둔 채로 조작할 수 없다
    expect(driver.dnd.on).toBe(true);
    expect(await run(driver, { type: 'dnd', mode: 'status' })).toMatchObject({ dnd: { on: true } });
    expect(await run(driver, { type: 'dnd', mode: 'off' })).toMatchObject({ dnd: { on: false } });
    expect(driver.dnd.on).toBe(false);
  });

  it('방해 금지를 못 바꾸는 드라이버면 직접 켜 달라고 안내한다', async () => {
    const result = await run(fake({ dndUnsupportedReason: '못 바꿔요' }), {
      type: 'dnd',
      mode: 'on',
    });
    expect(result).toMatchObject({
      status: 'not_sent',
      warnings: [],
      failReason: { code: 'unsupported' },
    });
    expect(result.failReason?.message).toContain('직접 켜 주세요');
  });

  it('기기가 여럿이면 아무 데나 보내지 않고 고르라고 한다', async () => {
    const driver = fake({ devices: [DEVICE, { ...DEVICE, id: 'other' }] });
    const result = await run(driver, { type: 'back' });
    expect(result).toMatchObject({ status: 'not_sent', failReason: { code: 'invalid_input' } });
    expect(driver.callCount('back')).toBe(0);

    await run(driver, { type: 'back' }, { target: { deviceId: 'other' } });
    expect(driver.calls.find(({ method }) => method === 'back')?.args).toEqual(['other']);
  });

  it('가리는 구현이 없으면 research 캡처는 이유만 돌려준다', async () => {
    const result = await run(fake(), {
      type: 'capture',
      purpose: 'research',
      slug: 'sample',
      captureId: 'home',
    });
    expect(result.status).toBe('not_sent');
    expect(result.capturePath).toBeUndefined();
    expect(result.failReason?.code).toBe('unsupported');
  });

  it('보내는 도중에 중단하면 unknown이고 누른 자리를 남긴다', async () => {
    const stop = new AbortController();
    const driver = fake();
    driver.tap = () => {
      stop.abort();
      return new Promise(() => {});
    };
    const result = await run(driver, { type: 'tap', targetLabel: '다음' }, { signal: stop.signal });
    expect(result).toMatchObject({ status: 'unknown', pressedTarget: { label: '다음' } });
  });

  it('보낸 뒤 드라이버가 던지면 unknown이고 원래 이유를 싣는다', async () => {
    const driver = fake();
    driver.tap = async () => {
      throw new Error('소켓이 끊겼어요');
    };
    const result = await run(driver, { type: 'tap', coordinates: { x: 1, y: 2 } });
    expect(result).toMatchObject({
      status: 'unknown',
      failReason: { code: 'failed', message: '소켓이 끊겼어요' },
    });
  });

  it('지정한 기기만 보고 그 기기가 없으면 다른 기기로 보내지 않는다', async () => {
    const driver = fake();
    const target = { deviceId: 'other' };
    const result = await run(driver, { type: 'back' }, { target });
    expect(result).toMatchObject({ status: 'not_sent', failReason: { code: 'device_not_found' } });
    expect(driver.calls).toEqual([{ method: 'listDevices', args: [{ deviceId: 'other' }] }]);
  });

  it('방해 금지를 켜는 도중에 중단하면 끝나기를 기다리고 끄는 방법을 알린다', async () => {
    const stop = new AbortController();
    const driver = fake();
    driver.beforeSetDnd = async () => stop.abort();
    const result = await run(driver, { type: 'dnd', mode: 'on' }, { signal: stop.signal });
    expect(result.status).toBe('done');
    expect(result.warnings.join()).toContain('dnd off');
    await run(driver, { type: 'dnd', mode: 'off' });
    expect(driver.dnd.on).toBe(false);
  });
});

describe('켜 둔 세션 끄기', () => {
  const stop = (drivers: FakeDriver[], target: RunActionOptions['target']) =>
    new DeviceService({ createDrivers: () => drivers }).run({ type: 'stop' }, { target });

  it('기기 목록을 안 보고 세션을 남기는 드라이버에만 끄라고 한다', async () => {
    const closeSessions = vi.fn().mockResolvedValue(['SIM-1']);
    const keeps = Object.assign(fake(), { closeSessions });
    const drivers = [fake(), keeps];
    expect(await stop(drivers, { deviceId: 'SIM-1', kind: 'simulator' })).toEqual({
      action: 'stop',
      status: 'done',
      stopped: ['SIM-1'],
      warnings: [],
    });
    expect(closeSessions).toHaveBeenCalledWith({ deviceId: 'SIM-1', kind: 'simulator' });
    expect(drivers.flatMap(({ calls }) => calls)).toEqual([]);
  });

  it('다른 플랫폼의 세션은 두고 끌 것이 없으면 빈 목록을 준다', async () => {
    const closeSessions = vi.fn();
    const keeps = Object.assign(fake(), { closeSessions });
    expect(await stop([keeps], { platform: 'ios' })).toMatchObject({ status: 'done', stopped: [] });
    expect(closeSessions).not.toHaveBeenCalled();
  });
});

describe('기기 목록', () => {
  const list = (drivers: FakeDriver[], options?: RunActionOptions) =>
    new DeviceService({ createDrivers: () => drivers }).run({ type: 'list_devices' }, options);
  const broken = (message: string, code: FailCode = 'tool_missing', options?: FakeDriverOptions) =>
    Object.assign(fake(options), {
      listDevices: async () => {
        throw new DeviceError(code, message);
      },
    });

  it('종류를 주면 그 종류만 돌려준다', async () => {
    const real: Device = { ...DEVICE, id: 'PHONE1', kind: 'real' };
    const driver = fake({ devices: [DEVICE, real] });
    expect((await list([driver], { target: { kind: 'real' } })).devices).toEqual([real]);
    expect((await list([driver])).devices).toEqual([DEVICE, real]);
  });

  it('맡을 드라이버가 없는 플랫폼은 지원하지 않는다고 알린다', async () => {
    const result = await list([fake()], { target: { platform: 'ios' } });
    expect(result).toMatchObject({ status: 'not_sent', failReason: { code: 'unsupported' } });
  });

  it('드라이버가 다 실패하면 이유를 알리고 하나만 실패하면 경고로 남긴다', async () => {
    expect(await list([broken('adb를 못 찾았어요')])).toMatchObject({
      status: 'not_sent',
      failReason: { code: 'tool_missing', message: 'adb를 못 찾았어요' },
    });
    const partial = await list([broken('adb를 못 찾았어요'), fake()]);
    expect(partial).toMatchObject({ status: 'done', devices: [DEVICE] });
    expect(partial.warnings).toEqual([
      expect.stringMatching(/^Android 기기는 확인하지 못했어요.*adb를 못 찾았어요/),
    ]);
  });

  it('붙은 기기가 없으면 그 이유를 먼저 말하고 못 읽은 플랫폼을 덧붙인다', async () => {
    const ios = broken('Xcode를 못 찾았어요', 'tool_missing', { platform: 'ios' });
    const service = new DeviceService({ createDrivers: () => [fake({ devices: [] }), ios] });
    const { failReason } = await service.run({ type: 'back' });
    expect(failReason!.code).toBe('device_not_found');
    expect(failReason!.message).toMatch(/^붙어 있는 기기가 없어요/);
    expect(failReason!.message).toContain('iOS 기기는 확인하지 못했어요');
  });

  it('드라이버에 id와 종류를 넘겨 필요한 도구만 부르게 한다', async () => {
    const driver = fake();
    const target = { deviceId: DEVICE.id, kind: DEVICE.kind };
    await list([driver], { target });
    expect(driver.calls).toEqual([{ method: 'listDevices', args: [target] }]);
  });

  it('이 컴퓨터에서 원래 안 되는 플랫폼은 경고하지 않는다', async () => {
    const unsupported = broken('macOS에서만 돼요', 'unsupported');
    expect(await list([unsupported, fake()])).toMatchObject({ devices: [DEVICE], warnings: [] });
  });

  it('찾는 기기가 없으면 못 읽은 드라이버의 이유도 함께 알린다', async () => {
    const drivers = [broken('Xcode를 못 찾았어요'), fake()];
    const service = new DeviceService({ createDrivers: () => drivers });
    const result = await service.run({ type: 'back' }, { target: { deviceId: 'gone' } });
    expect(result).toMatchObject({
      status: 'not_sent',
      failReason: {
        code: 'device_not_found',
        message: expect.stringContaining('Xcode를 못 찾았어요'),
      },
    });
  });

  it.each([
    ['종류가 시뮬레이터', 'ios', { kind: 'simulator' }],
    ['시뮬레이터 id', 'ios', { deviceId: '11111111-2222-3333-4444-555555555555' }],
    ['실기기 UDID', 'ios', { deviceId: '00000000-0000000000000001' }],
    ['옛 형식의 실기기 UDID', 'ios', { deviceId: 'a'.repeat(40) }],
    ['종류가 에뮬레이터', 'android', { kind: 'emulator' }],
    ['adb 기기 id', 'android', { deviceId: 'emulator-5554' }],
  ] as const)(
    '%s면 그 플랫폼을 못 읽은 이유를 다른 플랫폼과 섞지 않는다',
    async (_, platform, target) => {
      const other = fake({ platform: platform === 'ios' ? 'android' : 'ios', devices: [] });
      const drivers = [broken('도구를 못 찾았어요', 'tool_missing', { platform }), other];
      const service = new DeviceService({ createDrivers: () => drivers });
      const { failReason } = await service.run({ type: 'back' }, { target });
      expect(failReason).toEqual({ code: 'tool_missing', message: '도구를 못 찾았어요' });
      expect(other.calls).toEqual([]);
    },
  );

  it('시뮬레이터를 못 쓰는 컴퓨터면 기기가 없다고 하지 않고 그 이유를 알린다', async () => {
    const ios = broken('macOS에서만 돼요', 'unsupported', { platform: 'ios' });
    const result = await list([fake(), ios], { target: { kind: 'simulator' } });
    expect(result.failReason).toEqual({ code: 'unsupported', message: 'macOS에서만 돼요' });
  });

  it('플랫폼과 종류가 어긋나면 플랫폼을 따르고 빈 목록을 준다', async () => {
    const drivers = [fake(), fake({ platform: 'ios', devices: [] })];
    const result = await list(drivers, { target: { platform: 'ios', kind: 'emulator' } });
    expect(result).toMatchObject({ status: 'done', devices: [] });
  });

  it('같은 기기를 두 드라이버가 알리면 쓸 수 있다는 쪽을 싣는다', async () => {
    const offline = fake({ devices: [{ ...DEVICE, state: 'unavailable' }] });
    expect((await list([offline, fake()])).devices).toEqual([DEVICE]);
    expect((await list([fake(), offline])).devices).toEqual([DEVICE]);
  });
});

describe('실행 결과', () => {
  it('research 캡처 결과에 가린 상태를 싣는다', async () => {
    const service = new DeviceService({
      createDrivers: () => [fake()],
      redactor: async () => ({ path: '/captures/home.png', pii: 'replaced', warnings: [] }),
    });
    const ids = { slug: 'demo', captureId: 'home' };
    const result = await service.run({ type: 'capture', purpose: 'research', ...ids });
    expect(result).toMatchObject({
      status: 'done',
      capturePath: '/captures/home.png',
      pii: 'replaced',
    });
  });

  it('정리하지 못한 것을 경고로 알린다', async () => {
    const service = new DeviceService({
      createDrivers: ({ cleanup }) => {
        cleanup.track('끊긴 세션', async () => {
          throw new Error('기기가 없다');
        });
        return [fake()];
      },
      settleMs: 0,
    });
    const result = await service.run({ type: 'back' });
    expect(result.status).toBe('done');
    expect(result.warnings).toEqual(['정리하지 못한 것이 있어요: 끊긴 세션 (기기가 없다)']);
  });
});

describe('드라이버 고르기', () => {
  it('맡을 수 있는 드라이버 중에 우선순위가 높은 쪽을 고른다', () => {
    const low = fake();
    const high = Object.assign(fake(), { priority: 10 });
    const refusing = Object.assign(fake(), { priority: 20, supports: () => false });
    expect(selectDriver([low, refusing, high], DEVICE, 'tap')).toBe(high);
  });

  it('높은 쪽이 못 하는 동작이면 할 수 있는 쪽을 고른다', () => {
    const low = fake();
    const high = Object.assign(fake(), { priority: 10, capabilities: new Set(['tap'] as const) });
    expect(selectDriver([low, high], DEVICE, 'capture')).toBe(low);
    expect(() => selectDriver([high], DEVICE, 'capture')).toThrow('할 수 없어요');
  });
});
