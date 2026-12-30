import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AndroidDriver,
  type AndroidHelper,
  type AndroidHelperPort,
} from '#device/device/android/android-driver.js';
import { CleanupScope } from '#device/device/cleanup.js';
import { LocalTransportError } from '#device/device/local-transport.js';
import { DeviceError } from '#device/device/types.js';
import { ADDRESS_FORM_DUMP, ADDRESS_FORM_HELPER } from './android-fixtures.js';
import { FakeAdb } from './fake-adb.js';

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
    const driver = new AndroidDriver({ adb, helper: NO_HELPER });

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
    const driver = new AndroidDriver({ adb, helper: portOf(helper) });

    expect((await driver.readScreen(ID)).source).toBe('adb');
    expect(helper.closed).toBe(1);
  });

  it('끊긴 보조 앱 세션에는 입력을 보내지 않고 다시 연결한 세션에 보낸다', async () => {
    const [old, fresh] = [new FakeHelper(), new FakeHelper()];
    const driver = new AndroidDriver({ adb: new FakeAdb(), helper: portOf(old, fresh) });
    await driver.readScreen(ID);
    old.alive = false;

    expect(await driver.inputText(ID, '서울시')).toEqual({ status: 'done' });
    expect(old.typed).toEqual([]);
    expect(fresh.typed).toEqual(['서울시']);
  });

  it('보조 앱이 입력했는지 모르면 unknown이고 adb로 다시 보내지 않는다', async () => {
    const adb = new FakeAdb();
    const helper = new FakeHelper();
    const driver = new AndroidDriver({ adb, helper: portOf(helper) });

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
    expect(adb.commands).toEqual([
      `-s ${ID} shell 'input' 'text' 'it'\\''s%s$(reboot)%s5%' && 'input' 'text' 's'`,
    ]);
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
      expect((await driver.setDnd(ID, { on: true })).status).toBe('not_sent');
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
