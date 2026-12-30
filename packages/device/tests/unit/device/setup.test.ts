import { describe, expect, it, vi } from 'vitest';
import { androidSetupSteps, runSetup } from '#device/device/setup.js';
import { DeviceError } from '#device/device/types.js';
import { FakeAdb } from './fake-adb.js';

const APK = '/cache/helper.apk';

/** 설치하면 버전이 바뀌는 기기 하나 */
function deviceWith(installed: string | null, afterInstall: string | null = 'v2'): FakeAdb {
  let version = installed;
  return new FakeAdb([
    [/^version$/, { stdout: 'Android Debug Bridge version 1.0.41\n' }],
    [/^devices -l$/, { stdout: 'List of devices attached\nPHONE1 device\n' }],
    [/shell getprop/, { stdout: '15\nPhone X\n\n\n\n\n' }],
    [/dumpsys package/, () => ({ stdout: version ? `  versionName=${version}\n` : '' })],
    [
      / install /,
      () => {
        version = afterInstall;
        return {};
      },
    ],
  ]);
}

function setup(adb: FakeAdb, build: () => Promise<string>) {
  return runSetup(
    { platform: 'android' },
    { android: () => androidSetupSteps({ adb, expectedVersion: () => 'v2', build }) },
  );
}

describe('셋업', () => {
  it.each([null, 'v1'])('보조 앱 버전이 %s이면 빌드해서 깐다', async (installed) => {
    const adb = deviceWith(installed);
    const report = await setup(adb, async () => APK);
    expect(report.exitCode).toBe(0);
    expect(adb.matching(/ install /)).toEqual([`-s PHONE1 install -r ${APK}`]);
  });

  it('이미 맞는 버전이면 빌드도 설치도 하지 않는다', async () => {
    const adb = deviceWith('v2');
    const build = vi.fn(async () => APK);
    expect((await setup(adb, build)).exitCode).toBe(0);
    expect(build).not.toHaveBeenCalled();
    expect(adb.matching(/ install /)).toEqual([]);
  });

  it('기기가 없으면 빌드하지 않고 멈춘다', async () => {
    const build = vi.fn(async () => APK);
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
    const report = await setup(deviceWith(null, null), async () => APK);
    expect(report.exitCode).toBe(1);
  });

  it('지원하지 않는 플랫폼은 그렇다고 알리고 0이 아닌 값으로 끝난다', async () => {
    const report = await runSetup({ platform: 'ios' });
    expect(report).toMatchObject({ exitCode: 1, steps: [{ code: 'unsupported' }] });
  });
});
