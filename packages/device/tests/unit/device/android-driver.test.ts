import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AndroidDriver,
  type AndroidHelper,
  type AndroidHelperPort,
} from '#device/device/android/android-driver.js';
import { CleanupScope, runWithCleanup } from '#device/device/cleanup.js';
import { LocalTransportError } from '#device/device/local-transport.js';
import { DeviceService } from '#device/device/service.js';
import { DeviceError, type Action } from '#device/device/types.js';
import { ADDRESS_FORM_DUMP, ADDRESS_FORM_HELPER } from './android-fixtures.js';
import { FakeAdb, type FakeAdbReply } from './fake-adb.js';

const ID = 'emulator-5554';
const DUMP_OUTPUT = `Physical size: 1080x2400\n${ADDRESS_FORM_DUMP}`;

class FakeHelper implements AndroidHelper {
  readonly typed: string[] = [];
  closed = 0;
  readFailure: Error | null = null;
  inputFailure: Error | null = null;
  alive = true;

  async ping(): Promise<void> {
    if (!this.alive) throw new LocalTransportError('connection_failed', '끊겼어요', true);
  }
  async readTree() {
    if (this.readFailure) throw this.readFailure;
    return ADDRESS_FORM_HELPER;
  }
  async inputText(text: string): Promise<void> {
    if (this.inputFailure) throw this.inputFailure;
    this.typed.push(text);
  }
  async close(): Promise<void> {
    this.closed += 1;
  }
}

function portOf(...helpers: FakeHelper[]): AndroidHelperPort & { connects: number } {
  return {
    connects: 0,
    async connect() {
      const helper = helpers[Math.min(this.connects, helpers.length - 1)]!;
      this.connects += 1;
      return { connected: true, helper };
    },
  };
}

const NO_HELPER: AndroidHelperPort = {
  connect: async () => ({ connected: false, reason: 'setup을 먼저 해 주세요' }),
};

describe('Android 드라이버', () => {
  it('보조 앱이 없으면 adb로 돌고 한글 입력 불가를 알린다', async () => {
    const adb = new FakeAdb([[/uiautomator dump/, { stdout: DUMP_OUTPUT }]]);
    const driver = new AndroidDriver({ adb, helper: NO_HELPER, cleanup: new CleanupScope() });

    const screen = await driver.readScreen(ID);
    expect(screen.source).toBe('adb');
    expect(screen.elements.some((e) => e.label === '주소 찾기')).toBe(true);
    expect(await driver.tap(ID, { x: 540, y: 869.6 })).toEqual({ status: 'done' });
    expect(adb.commands.at(-1)).toBe(`-s ${ID} shell 'input' 'tap' '540' '870'`);
    expect(await driver.inputText(ID, 'hello')).toEqual({ status: 'done' });

    const sentBefore = adb.commands.length;
    const korean = await driver.inputText(ID, '서울시');
    expect(korean.status).toBe('not_sent');
    expect(korean.failReason?.code).toBe('helper_required');
    expect(korean.failReason?.message).toContain('setup을 먼저 해 주세요');
    expect(adb.commands).toHaveLength(sentBefore);
  });

  it('보조 앱이 있으면 화면 읽기와 한글 입력을 보조 앱으로 한다', async () => {
    const adb = new FakeAdb();
    const helper = new FakeHelper();
    const port = portOf(helper);
    const scope = new CleanupScope();
    const driver = new AndroidDriver({ adb, helper: port, cleanup: scope });

    expect((await driver.readScreen(ID)).source).toBe('android-helper');
    expect(await driver.inputText(ID, '서울시')).toEqual({ status: 'done' });
    expect(helper.typed).toEqual(['서울시']);
    expect(port.connects).toBe(1);
    expect(adb.commands).toEqual([]);

    expect(await scope.close()).toEqual([]);
    expect(helper.closed).toBe(1);
  });

  it('보조 앱으로 못 읽으면 세션을 닫고 adb로 읽는다', async () => {
    const adb = new FakeAdb([[/uiautomator dump/, { stdout: DUMP_OUTPUT }]]);
    const helper = new FakeHelper();
    helper.readFailure = new LocalTransportError('internal', '못 읽었어요', true);
    const cleanup = new CleanupScope();
    const port = portOf(helper);
    const driver = new AndroidDriver({ adb, helper: port, cleanup });

    expect((await driver.readScreen(ID)).source).toBe('adb');
    expect(helper.closed).toBe(1);
    await driver.readScreen(ID);
    expect(port.connects).toBe(1);
  });

  it('보조 앱 연결이 실패하면 adb로 읽고 다음 읽기에서 다시 연결하지 않는다', async () => {
    const adb = new FakeAdb([[/uiautomator dump/, { stdout: DUMP_OUTPUT }]]);
    const connect = vi.fn().mockRejectedValue(new Error('안 떠요'));
    const driver = new AndroidDriver({ adb, helper: { connect }, cleanup: new CleanupScope() });
    await driver.readScreen(ID);
    expect((await driver.readScreen(ID)).source).toBe('adb');
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('한 번 못 쓴 보조 앱은 화면을 읽을 때마다 다시 연결하지 않는다', async () => {
    const adb = new FakeAdb([[/uiautomator dump/, { stdout: DUMP_OUTPUT }]]);
    const connect = vi.fn(NO_HELPER.connect);
    const driver = new AndroidDriver({ adb, helper: { connect }, cleanup: new CleanupScope() });
    await driver.readScreen(ID);
    expect((await driver.readScreen(ID)).source).toBe('adb');
    expect(connect).toHaveBeenCalledTimes(1);

    // 입력은 보조 앱이 있어야 되는 글이 있어서 다시 연결해 본다. 붙으면 읽기도 다시 보조 앱으로 한다
    connect.mockResolvedValue({ connected: true, helper: new FakeHelper() });
    expect(await driver.inputText(ID, '서울시')).toEqual({ status: 'done' });
    expect((await driver.readScreen(ID)).source).toBe('android-helper');
  });

  describe('보낼 준비를 하는 사이에 중단하면', () => {
    const pause = () => new Promise((resolve) => setTimeout(resolve, 20));
    const list = { stdout: `List of devices attached\n${ID} device\n` };
    const info = { stdout: '15\nPixel\n\n\n\n\n' };

    async function runAborted(
      action: Action,
      adb: FakeAdb,
      stop: AbortController,
      connection: Awaited<ReturnType<AndroidHelperPort['connect']>>,
    ) {
      const helper: AndroidHelperPort = {
        connect: async () => {
          stop.abort();
          await pause();
          return connection;
        },
      };
      const service = new DeviceService({
        createDrivers: ({ cleanup, signal }) => [
          new AndroidDriver({ adb, helper, cleanup, signal }),
        ],
        settleMs: 0,
      });
      return service.run(action, { target: { deviceId: ID }, signal: stop.signal });
    }

    const NOT_SENT = { status: 'not_sent', failReason: { message: '도중에 중단했어요' } };

    it('보조 앱이 붙어도 글을 입력하지 않는다', async () => {
      const helper = new FakeHelper();
      const adb = new FakeAdb([
        [/^devices -l$/, list],
        [/getprop/, info],
      ]);
      const connection = { connected: true, helper } as const;
      const action: Action = { type: 'input_text', text: '서울시' };
      const result = await runAborted(action, adb, new AbortController(), connection);
      expect(result).toMatchObject(NOT_SENT);
      expect(helper.typed).toEqual([]);
      expect(helper.closed).toBe(1);
    });

    it('보조 앱 없이 adb로 갈 때도 글을 입력하지 않는다', async () => {
      const adb = new FakeAdb([
        [/^devices -l$/, list],
        [/getprop/, info],
      ]);
      const connection = { connected: false, reason: '안 깔려 있어요' } as const;
      const action: Action = { type: 'input_text', text: 'hello' };
      const result = await runAborted(action, adb, new AbortController(), connection);
      expect(result).toMatchObject(NOT_SENT);
      await pause();
      expect(adb.stdins.filter((stdin) => stdin !== undefined)).toEqual([]);
    });

    it('앱을 찾았어도 열지 않는다', async () => {
      const stop = new AbortController();
      const adb = new FakeAdb([
        [/^devices -l$/, list],
        [/getprop/, info],
        [/query-activities/, { stdout: 'com.example.shop/.Main\n' }],
      ]);
      // 답이 중단보다 늦게 와야 준비 중인지 이미 보냈는지를 가르는지 볼 수 있다
      const reply = adb.run.bind(adb);
      adb.run = async (...args) => {
        const result = await reply(...args);
        if (args[0].join(' ').includes('query-activities')) {
          stop.abort();
          await pause();
        }
        return result;
      };
      const action: Action = { type: 'launch_app', appId: 'com.example.shop' };
      const connection = { connected: false, reason: '' } as const;
      expect(await runAborted(action, adb, stop, connection)).toMatchObject(NOT_SENT);
      await pause();
      expect(adb.matching(/'am' 'start'/)).toEqual([]);
    });
  });

  it('끊긴 보조 앱 세션에는 입력을 보내지 않고 다시 연결한 세션에 보낸다', async () => {
    const [old, fresh] = [new FakeHelper(), new FakeHelper()];
    const driver = new AndroidDriver({
      adb: new FakeAdb(),
      helper: portOf(old, fresh),
      cleanup: new CleanupScope(),
    });
    await driver.readScreen(ID);
    old.alive = false;

    expect(await driver.inputText(ID, '서울시')).toEqual({ status: 'done' });
    expect(old.typed).toEqual([]);
    expect(fresh.typed).toEqual(['서울시']);
  });

  it('보조 앱이 입력했는지 모르면 unknown이고 adb로 다시 보내지 않는다', async () => {
    const adb = new FakeAdb();
    const helper = new FakeHelper();
    const cleanup = new CleanupScope();
    const driver = new AndroidDriver({ adb, helper: portOf(helper), cleanup });

    helper.inputFailure = new LocalTransportError('timeout', '응답이 없어요', true);
    expect((await driver.inputText(ID, 'hello')).status).toBe('unknown');
    helper.inputFailure = new LocalTransportError('rejected', '입력 칸이 없어요', false);
    expect((await driver.inputText(ID, 'hello')).status).toBe('not_sent');
    expect(adb.commands).toEqual([]);
  });

  it('셸이 해석할 글자와 공백 자리 표시를 적은 그대로 보낸다', async () => {
    const adb = new FakeAdb();
    const driver = new AndroidDriver({ adb });
    await driver.inputText(ID, `it's $(reboot) 5%s`);
    // 비밀번호일 수 있어서 명령줄에는 글이 안 보여야 한다
    expect(adb.commands).toEqual([`-s ${ID} shell sh`]);
    expect(adb.stdins).toEqual([
      `'input' 'text' 'it'\\''s%s$(reboot)%s5%' </dev/null && 'input' 'text' 's' </dev/null\n`,
    ]);
  });

  it('보조 앱에 연결하는 도중에 중단해도 세션을 남기지 않는다', async () => {
    const helper = new FakeHelper();
    const controller = new AbortController();
    const port: AndroidHelperPort = {
      connect: async () => {
        controller.abort();
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { connected: true, helper };
      },
    };
    const outcome = await runWithCleanup(
      (cleanup) => new AndroidDriver({ adb: new FakeAdb(), helper: port, cleanup }).readScreen(ID),
      { signal: controller.signal },
    );
    expect(outcome).toEqual({ status: 'aborted', leftovers: [] });
    expect(helper.closed).toBe(1);
  });

  it('화면을 덤프하는 도중에 중단하면 덤프가 끝난 뒤에 지우고 끝난다', async () => {
    const adb = new FakeAdb();
    const controller = new AbortController();
    const steps: string[] = [];
    adb.run = async (args) => {
      const command = args.join(' ');
      if (command.includes('uiautomator dump')) {
        controller.abort();
        await new Promise((resolve) => setTimeout(resolve, 20));
        steps.push('덤프');
        return { stdout: Buffer.from(''), stderr: '끊겼어요', code: 1 };
      }
      steps.push(command.includes('shell rm -f') ? '지우기' : command);
      return { stdout: Buffer.from(''), stderr: '', code: 0 };
    };
    const outcome = await runWithCleanup(
      (cleanup) => new AndroidDriver({ adb, cleanup }).readScreen(ID),
      { signal: controller.signal },
    );
    expect(outcome).toEqual({ status: 'aborted', leftovers: [] });
    expect(steps).toEqual(['덤프', '지우기']);
  });

  it('작업이 끝난 뒤에는 보조 앱을 새로 띄우지 않고 입력을 거절한다', async () => {
    const port = portOf(new FakeHelper());
    const cleanup = new CleanupScope();
    const driver = new AndroidDriver({ adb: new FakeAdb(), helper: port, cleanup });
    await cleanup.close();
    expect((await driver.inputText(ID, 'hello')).status).toBe('not_sent');
    expect(port.connects).toBe(0);
  });

  it('스와이프와 뒤로 가기를 좌표와 키 그대로 보낸다', async () => {
    const adb = new FakeAdb();
    const driver = new AndroidDriver({ adb });
    await driver.swipe(ID, { x: 1.4, y: 2 }, { x: 3, y: 4.6 });
    await driver.back(ID);
    expect(adb.commands).toEqual([
      `-s ${ID} shell 'input' 'swipe' '1' '2' '3' '5' '300'`,
      `-s ${ID} shell 'input' 'keyevent' '4'`,
    ]);
  });

  it('잘못된 좌표나 시간은 기기에 보내지 않는다', async () => {
    const adb = new FakeAdb();
    const driver = new AndroidDriver({ adb });
    const ok = { x: 1, y: 1 };
    for (const result of [
      await driver.tap(ID, { x: -1, y: 1 }),
      await driver.tap(ID, { x: 1, y: NaN }),
      await driver.swipe(ID, ok, { x: 1, y: Infinity }),
      await driver.swipe(ID, ok, ok, 0),
    ]) {
      expect(result).toMatchObject({ status: 'not_sent', failReason: { code: 'invalid_input' } });
    }
    expect(adb.commands).toEqual([]);
  });

  it('해상도를 바꾼 기기는 바꾼 크기를 쓴다', async () => {
    const stdout = `Physical size: 1440x3200\nOverride size: 1080x2400\n${ADDRESS_FORM_DUMP}`;
    const adb = new FakeAdb([[/uiautomator dump/, { stdout }]]);
    const { screenSize } = await new AndroidDriver({ adb }).readScreen(ID);
    expect(screenSize).toEqual({ width: 1080, height: 2400 });
  });

  it('줄바꿈은 adb로 보내지 않는다', async () => {
    const adb = new FakeAdb();
    const result = await new AndroidDriver({ adb }).inputText(ID, 'hello\n');
    expect(result.status).toBe('not_sent');
    expect(adb.commands).toEqual([]);
  });

  it.each([
    ['시간이 지났으면', new DeviceError('timeout', '늦어요'), 'unknown'],
    ['adb가 없으면', new DeviceError('tool_missing', '없어요'), 'not_sent'],
    ['연결이 도중에 끊기면', { code: 255 }, 'unknown'],
    ['기기가 없으면', { code: 1, stderr: `adb: device '${ID}' not found` }, 'not_sent'],
    ['기기가 입력을 막으면', { stderr: 'java.lang.SecurityException: INJECT_EVENTS' }, 'not_sent'],
  ])('%s 탭 결과가 %s에서 갈린다', async (_when, reply, status) => {
    const adb = new FakeAdb([[/'tap'/, reply]]);
    const result = await new AndroidDriver({ adb }).tap(ID, { x: 1, y: 1 });
    expect(result.status).toBe(status);
    expect(result.failReason).toBeDefined();
    expect(adb.commands).toHaveLength(1);
  });

  it('화면을 읽다 실패하면 기기에 만든 덤프 파일을 지운다', async () => {
    const adb = new FakeAdb([[/uiautomator dump/, new DeviceError('timeout', '늦어요')]]);
    await expect(new AndroidDriver({ adb }).readScreen(ID)).rejects.toThrow('늦어요');
    const path = /\/data\/local\/tmp\/gestalt-[\w-]+\.xml/.exec(adb.commands[0]!)![0];
    expect(adb.commands[1]).toBe(`-s ${ID} shell rm -f ${path}`);
  });

  it('앱의 첫 화면을 찾아 열고 없는 앱은 열기를 시도하지 않는다', async () => {
    const adb = new FakeAdb([
      [
        /query-activities.*'com\.example\.shop'/,
        { stdout: '  priority=0\n  com.example.shop/.Main\n' },
      ],
      [/query-activities/, { stdout: 'No activities found\n' }],
    ]);
    const driver = new AndroidDriver({ adb });
    expect(await driver.launchApp(ID, 'com.example.shop')).toEqual({ status: 'done' });
    expect(adb.commands.at(-1)).toContain(`'am' 'start' '-W' '-n' 'com.example.shop/.Main'`);

    const missing = await driver.launchApp(ID, 'com.example.none');
    expect(missing).toMatchObject({ status: 'not_sent', failReason: { code: 'app_not_found' } });
    expect(adb.matching(/'am' 'start'/)).toHaveLength(1);
  });

  describe('앱 열기가 실패할 때', () => {
    const FOUND = { stdout: 'com.example.shop/.Main\n' };
    const launch = async (query: FakeAdbReply | Error, start: FakeAdbReply | Error) => {
      const adb = new FakeAdb([
        [/query-activities/, query],
        [/'am' 'start'/, start],
      ]);
      const result = await new AndroidDriver({ adb }).launchApp(ID, 'com.example.shop');
      return { result, starts: adb.matching(/'am' 'start'/).length };
    };

    it('0으로 끝나도 에러 문장이 있으면 거절로 본다', async () => {
      const { result } = await launch(FOUND, {
        stdout: 'Error: Activity class does not exist.\n',
      });
      expect(result).toMatchObject({ status: 'not_sent', failReason: { code: 'rejected' } });
    });

    it('찾다가 늦으면 안 보낸 것이고 열다가 늦으면 모르는 것이다', async () => {
      const late = new DeviceError('timeout', '늦어요');
      expect(await launch(late, {})).toMatchObject({ result: { status: 'not_sent' }, starts: 0 });
      expect(await launch(FOUND, late)).toMatchObject({ result: { status: 'unknown' } });
    });

    it('앱이 늦게 뜨면 경고를 붙인다', async () => {
      const { result } = await launch(FOUND, { stdout: 'Status: timeout\n' });
      expect(result.status).toBe('done');
      expect(result.warnings).toHaveLength(1);
    });
  });

  it('연결된 기기와 못 쓰는 기기를 이유와 함께 목록에 싣는다', async () => {
    const list = [
      'List of devices attached',
      `${ID} device product:sdk model:sdk_gphone64 transport_id:1`,
      'SERIAL1 unauthorized usb:1-1 transport_id:2',
      'SERIAL2 device usb:1-2 model:Phone_X transport_id:3',
    ].join('\n');
    const adb = new FakeAdb([
      [/^devices -l$/, { stdout: list }],
      [new RegExp(`${ID} shell getprop`), { stdout: '16\nsdk_gphone64\nPixel_Test\n\n1\n1\n' }],
      [/SERIAL2 shell getprop/, { stdout: '13\nPhone X\n\n\n\n\n' }],
    ]);
    const devices = await new AndroidDriver({ adb }).listDevices();
    expect(devices).toEqual([
      expect.objectContaining({
        kind: 'emulator',
        osVersion: '16',
        name: 'Pixel_Test',
        state: 'ready',
      }),
      expect.objectContaining({ id: 'SERIAL1', kind: 'real', state: 'unavailable' }),
      expect.objectContaining({ kind: 'real', osVersion: '13', name: 'Phone X', state: 'ready' }),
    ]);
    expect(devices[1]!.stateDetail).toContain('USB 디버깅');
    expect(adb.matching(/SERIAL1/)).toEqual([]);
  });

  it('기기를 지정하면 다른 기기에는 명령을 보내지 않는다', async () => {
    const list = `List of devices attached\n${ID} device\nSERIAL2 device usb:1-2\n`;
    const adb = new FakeAdb([[/^devices -l$/, { stdout: list }]]);
    const devices = await new AndroidDriver({ adb }).listDevices({ deviceId: ID });
    expect(devices.map(({ id }) => id)).toEqual([ID]);
    expect(adb.matching(/SERIAL2/)).toEqual([]);
  });

  it('시뮬레이터를 찾을 때는 adb를 부르지 않는다', async () => {
    const adb = new FakeAdb([]);
    expect(await new AndroidDriver({ adb }).listDevices({ kind: 'simulator' })).toEqual([]);
    expect(adb.matching(/./)).toEqual([]);
  });

  describe('캡처', () => {
    const output = join(tmpdir(), `gestalt-capture-${randomUUID()}.png`);
    afterEach(() => rmSync(output, { force: true }));

    it('이미지 앞에 붙은 경고를 떼고 나만 읽을 수 있게 저장한다', async () => {
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
      const stdout = Buffer.concat([Buffer.from('[Warning] Multiple displays\n'), png]);
      const adb = new FakeAdb([[/screencap/, { stdout }]]);
      await new AndroidDriver({ adb }).capture(ID, output);
      expect(readFileSync(output)).toEqual(png);
      expect(statSync(output).mode & 0o777).toBe(0o600);

      const missing = join(tmpdir(), randomUUID(), 'capture.png');
      await expect(new AndroidDriver({ adb }).capture(ID, missing)).rejects.toMatchObject({
        name: 'DeviceError',
        code: 'failed',
      });
    });
  });

  describe('방해 금지', () => {
    it('set_dnd가 없는 버전이면 지원하지 못한다고 알린다', async () => {
      const adb = new FakeAdb([[/notification help/, { stdout: 'allow_listener COMPONENT\n' }]]);
      expect(await new AndroidDriver({ adb }).readDnd(ID)).toMatchObject({ supported: false });
    });

    it('기기가 설정을 안 바꿨으면 명령이 0으로 끝나도 done이라 하지 않는다', async () => {
      let zen = '0';
      const adb = new FakeAdb([[/zen_mode/, () => ({ stdout: `${zen}\n` })]]);
      const driver = new AndroidDriver({ adb });
      expect((await driver.setDnd(ID, { on: true })).status).toBe('unknown');
      zen = '1';
      expect(await driver.setDnd(ID, { on: true })).toEqual({ status: 'done' });
      expect(adb.matching(/set_dnd/).at(-1)).toContain(`'priority'`);
    });

    it('켜기 전 모드를 읽고 그 모드로 되돌린다', async () => {
      const adb = new FakeAdb([
        [/notification help/, { stdout: 'set_dnd [on|none]\n' }],
        [/zen_mode/, { stdout: '3\n' }],
      ]);
      const driver = new AndroidDriver({ adb });
      const reading = await driver.readDnd(ID);
      expect(reading).toEqual({ supported: true, state: { on: true, mode: 'alarms' } });
      expect(await driver.setDnd(ID, { on: true, mode: 'alarms' })).toEqual({ status: 'done' });
      expect(adb.matching(/set_dnd/)[0]).toContain(`'alarms'`);
    });
  });
});
