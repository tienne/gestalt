import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CleanupScope } from '#device/device/cleanup.js';
import type { CommandRunner } from '#device/device/command.js';
import { buildIosRunner, type RunnerTarget } from '#device/device/ios/runner-build.js';
import { RunnerClient } from '#device/device/ios/runner-client.js';
import { IosRunnerDriver } from '#device/device/ios/runner-driver.js';
import type { RunnerLaunch } from '#device/device/ios/runner-session.js';
import { isRunnerTree, treeFromRunner, type RunnerNode } from '#device/device/ios/runner-tree.js';
import { deviceSettingsPath } from '#device/device/ios/signing-config.js';
import type { Xcode } from '#device/device/ios/xcode.js';
import type { Redactor } from '#device/device/redactor.js';
import { DeviceService } from '#device/device/service.js';
import { createSessionToken } from '#device/device/session-token.js';
import { centerOf } from '#device/device/tree.js';
import {
  ABORTED,
  DeviceError,
  type Action,
  type Device,
  type ScreenTree,
} from '#device/device/types.js';
import { FakeCompanion, type CompanionHandler } from './fake-companion.js';
import { FakeDriver } from './fake-driver.js';
import {
  ACCESSIBILITY_IOS27,
  KEYBOARD_LANDSCAPE_IOS26,
  KEYBOARD_LANDSCAPE_IOS27,
} from './ios-fixtures.js';

const SIMULATOR = '00000000-0000-0000-0000-000000000027';
const OFF_SIMULATOR = '00000000-0000-0000-0000-000000000026';
const PHONE = '00000000-0000000000000001';
const XCODE: Xcode = { developerDir: '/X.app/Contents/Developer', version: '27.1', build: '27A1' };
const PNG = Buffer.from('89504e470d0a1a0a00', 'hex');

function screenOf(...children: RunnerNode[]): ScreenTree {
  const root: RunnerNode = { type: 'application', frame: [0, 0, 400, 800], label: '앱', children };
  return treeFromRunner({ bundleId: 'com.example.shop', width: 400, height: 800, root });
}

function summary({ elements }: ScreenTree) {
  return elements.map(({ label, value, role }) => [label, value, role]);
}

function find({ elements }: ScreenTree, label: string) {
  return elements.find((element) => element.label === label)!;
}

describe('러너 트리 맞추기', () => {
  it('러너 응답을 공통 트리 형식으로 맞춘다', () => {
    expect(isRunnerTree(ACCESSIBILITY_IOS27)).toBe(true);
    const screen = treeFromRunner(ACCESSIBILITY_IOS27);
    expect(screen).toMatchObject({
      source: 'ios-runner',
      foregroundApp: 'com.apple.Preferences',
      screenSize: { width: 402, height: 874 },
      orientation: 'portrait',
    });
    expect(summary(screen)).toEqual([
      ['손쉬운 사용', null, 'text'],
      ['손쉬운 사용', null, 'text'],
      [expect.stringContaining('시각, 동작, 청각'), null, 'text'],
      ['더\u00a0알아보기…', null, 'button'],
      ['시각 지원', null, 'other'],
      ['VoiceOver, 끔', null, 'button'],
      ['VoiceOver', null, 'text'],
      ['끔', null, 'text'],
      ['chevron', null, 'button'],
      ['디스플레이 및 텍스트 크기', null, 'button'],
      ['chevron', null, 'button'],
      ['청각 지원', null, 'other'],
      ['도구 막대', null, 'other'],
      ['검색', '', 'text_field'],
      ['받아쓰기', null, 'button'],
    ]);
    expect(find(screen, 'VoiceOver, 끔')).toMatchObject({
      frame: { x: 34, y: 424.33, width: 309.67, height: 28 },
      enabled: true,
    });
    expect(find(screen, 'chevron').enabled).toBe(false);
    // 화면 아래로 이어지는 줄은 보이는 만큼만 남는다
    const { frame } = find(screen, '청각 지원');
    expect(frame.y + frame.height).toBeCloseTo(874);
  });

  it('가로 화면에서 iOS 26이 세운 기준으로 보낸 키보드 좌표를 눕힌 화면에 맞춘다', () => {
    const ios26 = treeFromRunner(KEYBOARD_LANDSCAPE_IOS26);
    const ios27 = treeFromRunner(KEYBOARD_LANDSCAPE_IOS27);
    for (const screen of [ios26, ios27]) expect(screen.orientation).toBe('landscape');
    // 시뮬레이터에서 이 자리를 눌러 ㅂ이 들어가는 것을 확인했다
    expect(centerOf(find(ios26, 'ㅂ').frame)).toEqual({ x: 113, y: 260 });
    expect(centerOf(find(ios27, 'ㅂ').frame)).toEqual({ x: 113, y: 247 });
    // 앱 창은 두 버전 모두 눕힌 기준이다
    expect(find(ios26, '눌러 보기').frame).toEqual(find(ios27, '눌러 보기').frame);
  });

  it.each([
    ['iOS 26', KEYBOARD_LANDSCAPE_IOS26],
    ['iOS 27', KEYBOARD_LANDSCAPE_IOS27],
  ])('%s에서 키보드에 덮인 버튼은 빼고 안 덮인 것은 남긴다', (_, tree) => {
    expect(JSON.stringify(tree)).toContain('다음 화면');
    const screen = treeFromRunner(tree);
    const labels = screen.elements.map(({ label }) => label);
    expect(labels).not.toContain('다음 화면');
    expect(labels).toEqual(expect.arrayContaining(['눌러 보기', '하루', 'ㅂ', 'Return 키']));
  });

  it('떠다니는 작은 키보드 옆의 버튼은 빼지 않는다', () => {
    const screen = screenOf(
      {
        type: 'window',
        frame: [0, 0, 400, 800],
        children: [{ type: 'button', frame: [10, 700, 100, 40], label: '저장' }],
      },
      {
        type: 'window',
        frame: [0, 0, 400, 800],
        children: [{ type: 'keyboard', frame: [220, 600, 180, 200] }],
      },
    );
    expect(find(screen, '저장').frame.y).toBe(700);
  });

  it('세운 기준으로 온 키보드 창의 자리를 눕힌 화면의 자리로 바꾼다', () => {
    const [x, y, width, height] = [300, 80, 50, 70];
    const key: RunnerNode = { type: 'key', frame: [x, y, width, height], label: 'ㅂ' };
    const keyboard: RunnerNode = {
      type: 'keyboard',
      frame: [238, 75, 162, 724],
      children: [key],
    };
    const root: RunnerNode = {
      type: 'application',
      frame: [0, 0, 874, 402],
      children: [{ type: 'window', frame: [0, 0, 402, 874], children: [keyboard] }],
    };
    const screen = treeFromRunner({ bundleId: 'com.example.shop', width: 874, height: 402, root });
    expect(find(screen, 'ㅂ').frame).toEqual({ x: 724, y: 300, width: 70, height: 50 });
  });

  it('켜고 끄는 요소의 상태를 on과 off로 맞춘다', () => {
    const at = (y: number): RunnerNode['frame'] => [0, y, 400, 40];
    const screen = screenOf(
      { type: 'switch', frame: at(0), label: '알림', value: '1' },
      { type: 'toggle', frame: at(50), label: '소리', value: '0' },
      { type: 'radio_button', frame: at(100), label: '하루', selected: true },
      { type: 'button', frame: at(150), label: '한 주', selected: true },
      { type: 'slider', frame: at(200), label: '밝기', value: '50%' },
      { type: 'secure_text_field', frame: at(250), placeholder: '비밀번호', value: '••••' },
      { type: 'text_field', frame: at(300), placeholder: '이름', value: '이름' },
    );
    expect(summary(screen)).toEqual([
      ['알림', 'on', 'switch'],
      ['소리', 'off', 'switch'],
      ['하루', 'on', 'radio'],
      ['한 주', 'on', 'button'],
      ['밝기', '50%', 'slider'],
      ['비밀번호', '••••', 'text_field'],
      ['이름', '', 'text_field'],
    ]);
  });

  it('줄 전체가 스위치로 나와도 실제로 눌리는 스위치 자리를 준다', () => {
    const screen = screenOf({
      type: 'switch',
      frame: [0, 100, 400, 60],
      label: '알림',
      value: '1',
      children: [{ type: 'switch', frame: [330, 110, 60, 30], value: '1' }],
    });
    expect(screen.elements).toEqual([
      {
        label: '알림',
        value: 'on',
        role: 'switch',
        frame: { x: 330, y: 110, width: 60, height: 30 },
        enabled: true,
      },
    ]);
  });

  it('라벨 없는 버튼은 안에 든 글 하나를 라벨로 쓰고 자리는 버튼 전체로 둔다', () => {
    const screen = screenOf({
      type: 'button',
      frame: [0, 100, 400, 60],
      children: [{ type: 'static_text', frame: [20, 110, 80, 20], label: '주문하기' }],
    });
    expect(summary(screen)).toEqual([['주문하기', null, 'button']]);
    expect(screen.elements[0]!.frame.width).toBe(400);
  });

  it('러너의 트리가 아닌 응답을 가려낸다', () => {
    const root = { type: 'application', frame: [0, 0, 400, 800] };
    const tree = { bundleId: 'a', width: 400, height: 800, root };
    expect(isRunnerTree(tree)).toBe(true);
    for (const wrong of [
      null,
      { ...tree, width: 0 },
      { ...tree, root: { ...root, frame: [0, 0, 400] } },
      { ...tree, root: { ...root, children: [{ type: 'button' }] } },
      { ...tree, root: { ...root, label: 3 } },
    ]) {
      expect(isRunnerTree(wrong)).toBe(false);
    }
  });
});

let dir: string;
let companion: FakeCompanion | undefined;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), `gestalt-ios-driver-${randomUUID()}-`));
  vi.stubEnv('GESTALT_HOME', join(dir, 'home'));
});
afterEach(async () => {
  await companion?.stop();
  companion = undefined;
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function write(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '');
}

async function placeRunner(target: RunnerTarget): Promise<string> {
  const { xctestrun } = await buildIosRunner(XCODE, target, {
    run: async (_file, args) => {
      const products = join(args[args.indexOf('-derivedDataPath') + 1]!, 'Build', 'Products');
      write(join(products, 'GestaltDeviceRunner.xctestrun'));
      write(join(products, 'Release', 'GestaltDeviceRunner.app', 'GestaltDeviceRunner'));
      const app = join(products, 'Release', 'GestaltDeviceRunnerUITests-Runner.app');
      write(join(app, 'GestaltDeviceRunnerUITests-Runner'));
      return { stdout: Buffer.alloc(0), stderr: '', code: 0 };
    },
  });
  return xctestrun;
}

const SIMULATORS = {
  devices: {
    'com.apple.CoreSimulator.SimRuntime.iOS-27-0': [
      { udid: SIMULATOR, name: 'iPhone', state: 'Booted', isAvailable: true },
      { udid: OFF_SIMULATOR, name: 'iPhone', state: 'Shutdown', isAvailable: true },
    ],
  },
};
const PHONES = {
  result: {
    devices: [
      {
        hardwareProperties: { udid: PHONE, platform: 'iOS' },
        deviceProperties: { name: 'Phone', osVersionNumber: '26.1' },
        connectionProperties: { pairingState: 'paired', tunnelState: 'connected' },
      },
    ],
  },
};

interface World {
  /** 실기기에 깔린 앱 */
  apps?: string[];
  phones?: object | null;
  simulators?: object;
}

/** simctl과 devicectl을 흉내 낸다 */
function tools({ apps = [], phones = PHONES, simulators = SIMULATORS }: World = {}) {
  const calls: string[] = [];
  const run: CommandRunner = async (_file, args) => {
    calls.push(args.join(' '));
    const reply = (stdout: string, code = 0) => ({
      stdout: Buffer.from(stdout),
      stderr: code === 0 ? '' : '못 읽었어요',
      code,
    });
    if (args.includes('simctl')) return reply(JSON.stringify(simulators));
    if (phones === null) return reply('', 1);
    const output = args.includes('apps')
      ? { result: { apps: apps.map((bundleIdentifier) => ({ bundleIdentifier })) } }
      : phones;
    writeFileSync(args[args.indexOf('--json-output') + 1]!, JSON.stringify(output));
    return reply('');
  };
  return { run, calls };
}

const answer: CompanionHandler = (method) => {
  if (method === 'read_tree') return { ok: true, result: ACCESSIBILITY_IOS27 };
  if (method === 'capture') return { ok: true, result: { png: PNG.toString('base64') } };
  return { ok: true, result: {} };
};
const refuse =
  (code: string): CompanionHandler =>
  () => ({ ok: false, error: { code, message: '러너의 이유' } });

async function connected(
  handler: CompanionHandler = answer,
  world: World = {},
  { signal, onConnect }: { signal?: AbortSignal; onConnect?: () => void } = {},
) {
  const token = createSessionToken();
  companion = await FakeCompanion.start(token, handler);
  const { endpoint, handled } = companion;
  const launches: RunnerLaunch[] = [];
  const connector = {
    connect: async (launch: RunnerLaunch) => {
      launches.push(launch);
      onConnect?.();
      return new RunnerClient(endpoint, token);
    },
  };
  const { run, calls } = tools(world);
  const driver = new IosRunnerDriver({
    cleanup: new CleanupScope(),
    run,
    findXcode: async () => XCODE,
    connector,
    signal,
  });
  return { driver, handled, launches, calls };
}

describe('iOS 기기 목록', () => {
  it('꺼진 시뮬레이터는 id로 물을 때만 알려준다', async () => {
    const { driver } = await connected();
    expect((await driver.listDevices()).map(({ id }) => id)).toEqual([SIMULATOR, PHONE]);
    expect(await driver.listDevices({ deviceId: OFF_SIMULATOR })).toMatchObject([
      { state: 'unavailable' },
    ]);
  });

  it('id의 모양으로 필요한 도구만 부르고 iOS 기기가 아니면 Xcode도 찾지 않는다', async () => {
    const { driver, calls } = await connected();
    await driver.listDevices({ deviceId: SIMULATOR });
    expect(calls).toEqual([expect.stringContaining('simctl')]);
    await driver.listDevices({ deviceId: PHONE });
    expect(calls).toEqual([expect.anything(), expect.stringContaining('devicectl')]);

    const findXcode = vi.fn();
    const android = new IosRunnerDriver({ cleanup: new CleanupScope(), findXcode });
    expect(await android.listDevices({ deviceId: 'emulator-5554' })).toEqual([]);
    expect(findXcode).not.toHaveBeenCalled();
  });

  it('종류를 주면 그 종류의 도구만 부르고 Android 종류면 Xcode도 찾지 않는다', async () => {
    const { driver, calls } = await connected();
    expect(await driver.listDevices({ kind: 'real' })).toMatchObject([{ id: PHONE }]);
    expect(calls).toEqual([expect.stringContaining('devicectl')]);
    calls.length = 0;
    expect(await driver.listDevices({ kind: 'simulator' })).toMatchObject([{ id: SIMULATOR }]);
    expect(calls).toEqual([expect.stringContaining('simctl')]);

    const findXcode = vi.fn();
    const android = new IosRunnerDriver({ cleanup: new CleanupScope(), findXcode });
    expect(await android.listDevices({ kind: 'emulator' })).toEqual([]);
    expect(findXcode).not.toHaveBeenCalled();
  });

  it('Wi-Fi로만 이어진 iPhone이 있어도 붙어 있는 Android 기기를 쓴다', async () => {
    const [phone] = PHONES.result.devices;
    const wireless = { ...phone!.connectionProperties, transportType: 'localNetwork' };
    const phones = { result: { devices: [{ ...phone!, connectionProperties: wireless }] } };
    const { driver } = await connected(answer, { phones, simulators: { devices: {} } });
    const device: Device = {
      id: 'SERIAL1',
      platform: 'android',
      kind: 'real',
      osVersion: '15',
      name: 'Phone',
      state: 'ready',
    };
    const drivers = [new FakeDriver({ devices: [device] }), driver];
    const service = new DeviceService({ createDrivers: () => drivers, settleMs: 0 });
    expect(await service.run({ type: 'back' })).toMatchObject({ status: 'done', device });
  });

  it('devicectl에 시뮬레이터가 섞여 나와도 켜진 시뮬레이터 하나를 시뮬레이터로 쓴다', async () => {
    const xctestrun = await placeRunner({ kind: 'simulator' });
    const [phone] = PHONES.result.devices;
    const devices = [SIMULATOR, OFF_SIMULATOR].map((udid) => ({
      ...phone!,
      hardwareProperties: { udid, platform: 'iOS', reality: 'simulated' },
    }));
    const { driver, launches } = await connected(answer, { phones: { result: { devices } } });
    const service = new DeviceService({ createDrivers: () => [driver], settleMs: 0 });
    expect(await service.run({ type: 'back' })).toMatchObject({
      status: 'done',
      device: { id: SIMULATOR, kind: 'simulator' },
    });
    expect(launches).toEqual([{ xcode: XCODE, kind: 'simulator', deviceId: SIMULATOR, xctestrun }]);
  });

  it('실기기를 못 읽어도 시뮬레이터는 알려준다', async () => {
    const { driver } = await connected(answer, { phones: null });
    expect((await driver.listDevices()).map(({ id }) => id)).toEqual([SIMULATOR]);
    await expect(driver.listDevices({ deviceId: PHONE })).rejects.toThrow();
  });
});

describe('iOS 조작', () => {
  it('조작을 러너 요청으로 바꾸고 한 작업에서는 러너에 한 번만 잇는다', async () => {
    const xctestrun = await placeRunner({ kind: 'simulator' });
    const { driver, handled, launches } = await connected();
    const done = { status: 'done' };
    expect(await driver.tap(SIMULATOR, { x: 10, y: 20 })).toEqual(done);
    expect(await driver.inputText(SIMULATOR, '안녕')).toEqual(done);
    expect(await driver.swipe(SIMULATOR, { x: 1, y: 2 }, { x: 3, y: 4 }, 500)).toEqual(done);
    expect(await driver.back(SIMULATOR)).toEqual(done);
    expect(await driver.launchApp(SIMULATOR, 'com.example.shop')).toEqual(done);
    expect(handled).toEqual([
      { method: 'tap', params: { x: 10, y: 20 } },
      { method: 'input_text', params: { text: '안녕' } },
      { method: 'swipe', params: { fromX: 1, fromY: 2, toX: 3, toY: 4, durationMs: 500 } },
      { method: 'back', params: {} },
      { method: 'launch_app', params: { bundleId: 'com.example.shop' } },
    ]);
    expect(launches).toEqual([{ xcode: XCODE, kind: 'simulator', deviceId: SIMULATOR, xctestrun }]);
  });

  it('러너가 거절하면 not_sent, 어디까지 했는지 모르면 unknown이고 다시 보내지 않는다', async () => {
    await placeRunner({ kind: 'simulator' });
    for (const [handler, expected] of [
      [refuse('rejected'), { status: 'not_sent', failReason: { code: 'rejected' } }],
      [refuse('internal'), { status: 'unknown', failReason: { code: 'failed' } }],
      [() => undefined, { status: 'unknown', failReason: { code: 'connection_failed' } }],
    ] satisfies [CompanionHandler, object][]) {
      const { driver, handled } = await connected(handler);
      expect(await driver.tap(SIMULATOR, { x: 1, y: 1 })).toMatchObject(expected);
      expect(handled).toHaveLength(1);
      await companion!.stop();
    }
  });

  it('제때 답이 없으면 unknown이다', async () => {
    await placeRunner({ kind: 'simulator' });
    const { driver, handled } = await connected(() => {
      // 이 뒤로 답을 못 하는 사이에 제한 시간이 지난다
      vi.advanceTimersByTime(60_000);
      return undefined;
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const result = await driver.tap(SIMULATOR, { x: 1, y: 1 });
      expect(result).toMatchObject({ status: 'unknown', failReason: { code: 'timeout' } });
      expect(handled).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('화면 읽기에 지정한 시간 상한을 러너 요청까지 전달한다', async () => {
    await placeRunner({ kind: 'simulator' });
    const { driver, handled } = await connected(() => {
      vi.advanceTimersByTime(100);
      return undefined;
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await expect(driver.readScreen(SIMULATOR, 100)).rejects.toMatchObject({ code: 'timeout' });
      expect(handled.map(({ method }) => method)).toEqual(['read_tree']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('뒤로 가기 전에 러너 연결이 실패하면 한 번만 시도한다', async () => {
    await placeRunner({ kind: 'simulator' });
    const { driver, launches, handled } = await connected(
      answer,
      {},
      {
        onConnect: () => {
          throw new DeviceError('timeout', '러너가 제때 안 떴어요');
        },
      },
    );
    const service = new DeviceService({ createDrivers: () => [driver], settleMs: 0 });
    const result = await service.run({ type: 'back' }, { target: { deviceId: SIMULATOR } });

    expect(result).toMatchObject({
      status: 'not_sent',
      device: { id: SIMULATOR },
      driverUsed: 'ios-runner',
      failReason: { code: 'timeout' },
    });
    expect(launches).toHaveLength(1);
    expect(handled).toEqual([]);
  });

  it('러너에 잇는 사이에 중단하면 조작을 보내지 않는다', async () => {
    await placeRunner({ kind: 'simulator' });
    const stop = new AbortController();
    const hooks = { signal: stop.signal, onConnect: () => stop.abort() };
    const { driver, handled, launches } = await connected(answer, {}, hooks);
    const result = await driver.tap(SIMULATOR, { x: 1, y: 1 });
    expect(result).toEqual({ status: 'not_sent', failReason: ABORTED });
    expect(launches).toHaveLength(1);
    expect(handled).toEqual([]);
  });

  it('잘못된 값은 러너에 잇지 않고 알린다', async () => {
    const { driver, launches } = await connected();
    const invalid = { status: 'not_sent', failReason: { code: 'invalid_input' } };
    expect(await driver.tap(SIMULATOR, { x: -1, y: 0 })).toMatchObject(invalid);
    expect(await driver.inputText(SIMULATOR, '')).toMatchObject(invalid);
    expect(await driver.swipe(SIMULATOR, { x: 1, y: 1 }, { x: 2, y: 2 }, 0)).toMatchObject(invalid);
    expect(await driver.launchApp(SIMULATOR, '설정')).toMatchObject(invalid);
    expect(launches).toEqual([]);
  });

  it('러너를 안 만들었으면 셋업을 안내하고 스스로 빌드하지 않는다', async () => {
    const { driver, launches } = await connected();
    const failReason = {
      code: 'helper_required',
      message: expect.stringContaining('device setup'),
    };
    expect(await driver.tap(SIMULATOR, { x: 1, y: 1 })).toMatchObject({
      status: 'not_sent',
      failReason,
    });
    await expect(driver.readScreen(SIMULATOR)).rejects.toMatchObject(failReason);
    await expect(driver.readScreen(PHONE)).rejects.toMatchObject(failReason);
    expect(launches).toEqual([]);
  });

  it('실기기는 그 기기용으로 서명한 러너를 쓰고 없는 앱은 띄우기 전에 알린다', async () => {
    const signing = { teamId: 'TEAM000000', appId: 'io.example.runner', provisioningProfile: null };
    const settings = deviceSettingsPath();
    mkdirSync(dirname(settings), { recursive: true });
    writeFileSync(settings, JSON.stringify({ ios: signing }));
    const xctestrun = await placeRunner({ kind: 'real', deviceId: PHONE, signing });
    const { driver, handled, launches } = await connected(answer, { apps: ['com.example.shop'] });

    expect(await driver.launchApp(PHONE, 'com.example.none')).toMatchObject({
      status: 'not_sent',
      failReason: { code: 'app_not_found' },
    });
    expect(handled).toEqual([]);
    expect(await driver.launchApp(PHONE, 'com.example.shop')).toEqual({ status: 'done' });
    expect(launches).toEqual([{ xcode: XCODE, kind: 'real', deviceId: PHONE, xctestrun }]);
  });

  it('시뮬레이터에 없는 앱은 러너의 거절을 앱이 없다고 옮긴다', async () => {
    await placeRunner({ kind: 'simulator' });
    const { driver } = await connected(refuse('rejected'));
    expect(await driver.launchApp(SIMULATOR, 'com.example.none')).toMatchObject({
      status: 'not_sent',
      failReason: { code: 'app_not_found' },
    });
  });

  it('캡처는 사용자만 읽는 파일로 쓰고 PNG가 아니면 쓰지 않는다', async () => {
    await placeRunner({ kind: 'simulator' });
    const { driver } = await connected();
    const path = join(dir, 'screen.png');
    await driver.capture(SIMULATOR, path);
    expect(readFileSync(path).equals(PNG)).toBe(true);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    await companion!.stop();

    const broken = await connected(() => ({ ok: true, result: { png: 'AAAA' } }));
    const other = join(dir, 'broken.png');
    await expect(broken.driver.capture(SIMULATOR, other)).rejects.toThrow('캡처');
    expect(existsSync(other)).toBe(false);
  });
});

describe('공통 실행기에서 쓰는 iOS', () => {
  const RESEARCH: Action = {
    type: 'capture',
    purpose: 'research',
    slug: 'demo',
    captureId: 'home',
  };
  async function service(redactor?: Redactor) {
    await placeRunner({ kind: 'simulator' });
    const { driver, handled } = await connected();
    const devices = new DeviceService({ createDrivers: () => [driver], redactor, settleMs: 0 });
    const run = (action: Action) => devices.run(action, { target: { deviceId: SIMULATOR } });
    return { run, handled };
  }

  it('읽은 라벨로 러너가 준 화면의 좌표를 누른다', async () => {
    const { run, handled } = await service();
    const { screen } = await run({ type: 'read_screen' });
    expect(find(screen!, 'VoiceOver, 끔').role).toBe('button');
    const result = await run({ type: 'tap', targetLabel: 'VoiceOver, 끔' });
    expect(result).toMatchObject({ status: 'done', driverUsed: 'ios-runner' });
    expect(handled.find(({ method }) => method === 'tap')?.params).toEqual({ x: 188, y: 438 });
  });

  it('research 캡처는 가린 사본의 경로만 주고 원본을 지운다', async () => {
    let original = '';
    const copy = join(dir, 'copy.png');
    const { run } = await service(async ({ inputPath }) => {
      original = inputPath;
      expect(readFileSync(inputPath).equals(PNG)).toBe(true);
      return { path: copy, pii: 'replaced', warnings: [] };
    });
    const result = await run(RESEARCH);
    expect(result).toMatchObject({ status: 'done', capturePath: copy, pii: 'replaced' });
    // 안 가린 글이 든 화면 트리도 같이 주지 않는다
    expect(result.screen ?? result.screenAfter).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain(dirname(original));
    expect(existsSync(original)).toBe(false);
  });

  it('가리기가 실패하면 iOS 캡처도 이미지를 주지 않는다', async () => {
    let original = '';
    const { run } = await service(async ({ inputPath }) => {
      original = inputPath;
      throw new Error(`${inputPath}를 못 읽었어요`);
    });
    const result = await run(RESEARCH);
    expect(result.status).not.toBe('done');
    expect(result.capturePath).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain(dirname(original));
    expect(existsSync(original)).toBe(false);
  });

  it('방해 금지는 바꾼 척하지 않고 직접 켜 달라고 안내한다', async () => {
    const { run, handled } = await service();
    const result = await run({ type: 'dnd', mode: 'on' });
    expect(result).toMatchObject({ status: 'not_sent', failReason: { code: 'unsupported' } });
    expect(result.failReason?.message).toContain('직접 켜 주세요');
    expect(result.dnd).toBeUndefined();
    expect(handled).toEqual([]);
  });
});
