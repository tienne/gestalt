import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { androidSetupSteps, runSetup } from '#device/device/setup.js';
import { DeviceError } from '#device/device/types.js';
import { FakeAdb, HELPER_QUERY, installedApk } from './fake-adb.js';

const BUILT = '이 컴퓨터에서 빌드한 보조 앱';
let dir = '';
let apk = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'gestalt-setup-'));
  apk = join(dir, 'helper.apk');
  writeFileSync(apk, BUILT);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** 설치하면 깔린 앱이 바뀌는 기기 하나 */
function deviceWith(before: string | null, afterInstall: string | null = BUILT): FakeAdb {
  let installed = before;
  return new FakeAdb([
    [/^version$/, { stdout: 'Android Debug Bridge version 1.0.41\n' }],
    [/^devices -l$/, { stdout: 'List of devices attached\nPHONE1 device\n' }],
    [/shell getprop/, { stdout: '15\nPhone X\n\n\n\n\n' }],
    [HELPER_QUERY, () => installedApk(installed)],
    [
      / install /,
      () => {
        installed = afterInstall;
        return {};
      },
    ],
  ]);
}

function setup(adb: FakeAdb, build: () => Promise<string>) {
  return runSetup({ platform: 'android' }, { android: () => androidSetupSteps({ adb, build }) });
}

describe('셋업', () => {
  it.each([null, '다른 앱'])('깔린 보조 앱이 %s이면 빌드해서 깐다', async (installed) => {
    const adb = deviceWith(installed);
    const report = await setup(adb, async () => apk);
    expect(report.exitCode).toBe(0);
    expect(adb.matching(/ install /)).toEqual([`-s PHONE1 install -r ${apk}`]);
  });

  it('이미 같은 것이 깔려 있으면 설치하지 않는다', async () => {
    const adb = deviceWith(BUILT);
    expect((await setup(adb, async () => apk)).exitCode).toBe(0);
    expect(adb.matching(/ install /)).toEqual([]);
  });

  it('기기를 지정하면 다른 기기에는 깔지도 묻지도 않는다', async () => {
    const adb = new FakeAdb([
      [/^devices -l$/, { stdout: 'List of devices attached\nPHONE1 device\nPHONE2 device\n' }],
      [/shell getprop/, { stdout: '15\nPhone X\n\n\n\n\n' }],
    ]);
    await runSetup(
      { platform: 'android', deviceId: 'PHONE1' },
      { android: () => androidSetupSteps({ adb, build: async () => apk }) },
    );
    expect(adb.matching(/-s PHONE1 install/)).toHaveLength(1);
    expect(adb.matching(/PHONE2/)).toEqual([]);
  });

  it('기기가 없으면 빌드하지 않고 멈춘다', async () => {
    const build = vi.fn(async () => apk);
    const report = await setup(new FakeAdb([[/^version$/, { stdout: 'adb' }]]), build);
    expect(report.exitCode).toBe(1);
    expect(report.steps.map(({ status }) => status)).toEqual(['ok', 'failed', 'skipped']);
    expect(build).not.toHaveBeenCalled();
  });

  it('빌드 도구가 없으면 무엇이 필요한지 알린다', async () => {
    const report = await setup(deviceWith(null), async () => {
      throw new DeviceError('tool_missing', '보조 앱을 빌드하려면 JDK 11 이상이 필요해요');
    });
    expect(report.exitCode).toBe(1);
    expect(report.steps.at(-1)).toMatchObject({ code: 'tool_missing' });
    expect(report.steps.at(-1)!.detail).toContain('JDK 11');
  });

  it('깐 뒤에도 기기에서 확인되지 않으면 됐다고 하지 않는다', async () => {
    const report = await setup(deviceWith(null, null), async () => apk);
    expect(report.exitCode).toBe(1);
  });

  it('지원하지 않는 플랫폼은 그렇다고 알리고 0이 아닌 값으로 끝난다', async () => {
    const report = await runSetup({ platform: 'ios' }, {});
    expect(report).toMatchObject({ exitCode: 1, steps: [{ code: 'unsupported' }] });
  });
});
