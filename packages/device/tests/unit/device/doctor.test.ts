import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { androidDoctorSteps, runDoctor } from '#device/device/doctor.js';
import { pickDevice, runSteps, type DeviceStep } from '#device/device/steps.js';
import { DeviceError, type Device } from '#device/device/types.js';
import { FakeAdb, HELPER_QUERY, installedApk } from './fake-adb.js';

const PHONE: Device = {
  id: 'PHONE1',
  platform: 'android',
  kind: 'real',
  osVersion: '15',
  name: 'Phone X',
  state: 'ready',
};
const EMULATOR: Device = { ...PHONE, id: 'emulator-5554', kind: 'emulator', name: 'Pixel' };

const BUILT = '이 컴퓨터에서 빌드한 보조 앱';
let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'gestalt-doctor-'));
  writeFileSync(join(dir, 'helper.apk'), BUILT);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function connectedAdb(installed: string | null): FakeAdb {
  return new FakeAdb([
    [/^version$/, { stdout: 'Android Debug Bridge version 1.0.41\nVersion 36.0.0\n' }],
    [/^devices -l$/, { stdout: 'List of devices attached\nPHONE1 device model:Phone_X\n' }],
    [/shell getprop/, { stdout: '15\nPhone X\n\n\n\n\n' }],
    [HELPER_QUERY, installedApk(installed)],
  ]);
}

function doctor(adb: FakeAdb, apk = 'helper.apk') {
  return runDoctor(
    { platform: 'android' },
    { android: () => androidDoctorSteps({ adb, apk: () => join(dir, apk) }) },
  );
}

describe('점검', () => {
  it('다 갖춰졌으면 0으로 끝난다', async () => {
    const report = await doctor(connectedAdb(BUILT));
    expect(report.steps.map(({ id, status }) => [id, status])).toEqual([
      ['adb', 'ok'],
      ['device', 'ok'],
      ['helper', 'ok'],
    ]);
    expect(report.exitCode).toBe(0);
    expect(report.device?.id).toBe('PHONE1');
  });

  it.each([
    ['안 깔려 있으면', null, 'helper.apk', '안 깔려 있어요'],
    ['다른 앱이면', '다른 앱', 'helper.apk', '빌드한 것과 달라요'],
    ['이 컴퓨터에서 빌드한 적이 없으면', BUILT, 'none.apk', '빌드한 것과 달라요'],
  ])('보조 앱이 %s 알리기만 하고 깔지 않는다', async (_when, installed, apk, detail) => {
    const adb = connectedAdb(installed);
    const report = await doctor(adb, apk);
    expect(report.exitCode).toBe(1);
    expect(report.steps.at(-1)).toMatchObject({ status: 'failed', code: 'helper_required' });
    expect(report.steps.at(-1)!.detail).toContain(detail);
    expect(adb.matching(/install|push|settings put/)).toEqual([]);
  });

  it('기기를 지정하면 다른 기기에는 명령을 보내지 않는다', async () => {
    const stdout = 'List of devices attached\nPHONE1 device\nPHONE2 device\n';
    const adb = new FakeAdb([
      [/^version$/, { stdout: 'adb' }],
      [/^devices -l$/, { stdout }],
      [/shell getprop/, { stdout: '15\nPhone X\n\n\n\n\n' }],
      [HELPER_QUERY, installedApk(BUILT)],
    ]);
    const report = await runDoctor(
      { platform: 'android', deviceId: 'PHONE1' },
      { android: () => androidDoctorSteps({ adb, apk: () => join(dir, 'helper.apk') }) },
    );
    expect(report.exitCode).toBe(0);
    expect(adb.matching(/PHONE2/)).toEqual([]);
  });

  it('adb가 없으면 이유를 알리고 나머지는 건너뛴다', async () => {
    const adb = new FakeAdb([[/.*/, new DeviceError('tool_missing', 'adb를 못 찾았어요')]]);
    const report = await doctor(adb);
    expect(report.steps.map(({ status, code }) => [status, code])).toEqual([
      ['failed', 'tool_missing'],
      ['skipped', undefined],
      ['skipped', undefined],
    ]);
    expect(report.exitCode).toBe(1);
  });

  it('지원하지 않는 플랫폼은 그렇다고 알리고 0이 아닌 값으로 끝난다', async () => {
    const report = await runDoctor({ platform: 'ios' }, {});
    expect(report).toMatchObject({ exitCode: 1, steps: [{ code: 'unsupported' }] });
  });
});

describe('단계 실행', () => {
  it('목록에 한 칸을 더하면 새 플랫폼도 같은 틀로 돈다', async () => {
    const run = vi.fn<DeviceStep['run']>(async () => '됐어요');
    const target = { platform: 'ios', kind: 'simulator' } as const;
    const report = await runSteps(target, {
      ios: ({ kind }) => [{ id: 'xcode', title: `Xcode ${kind}`, run }],
    });
    expect(report.steps).toEqual([
      { id: 'xcode', title: 'Xcode simulator', status: 'ok', detail: '됐어요' },
    ]);
    expect(run).toHaveBeenCalledOnce();
  });
});

describe('기기 고르기', () => {
  const target = { platform: 'android' } as const;

  it('여럿이면 고르지 않고 목록을 알린다', () => {
    expect(() => pickDevice([PHONE, EMULATOR], target)).toThrow(/골라 주세요: PHONE1.*emulator/);
  });

  it('종류나 id로 하나가 정해지면 그 기기를 쓴다', () => {
    expect(pickDevice([PHONE, EMULATOR], { ...target, kind: 'emulator' })).toBe(EMULATOR);
    expect(pickDevice([PHONE, EMULATOR], { ...target, deviceId: 'PHONE1' })).toBe(PHONE);
  });

  it('쓸 수 없는 기기와 없는 기기를 나눠 알린다', () => {
    const locked: Device = { ...PHONE, state: 'unavailable', stateDetail: 'USB 디버깅 허용' };
    expect(() => pickDevice([locked], target)).toThrow('USB 디버깅 허용');
    expect(() => pickDevice([], target)).toThrow('붙어 있는 기기가 없어요');
    expect(() => pickDevice([PHONE], { ...target, deviceId: 'nope' })).toThrow('nope');
  });
});
