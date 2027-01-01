import { expect, it, vi } from 'vitest';
import { AndroidDriver } from '#device/device/android/android-driver.js';
import { CleanupScope } from '#device/device/cleanup.js';
import { createDefaultDrivers } from '#device/device/default-drivers.js';
import { IosRunnerDriver } from '#device/device/ios/runner-driver.js';

vi.mock('#device/device/android/android-driver.js', () => ({ AndroidDriver: vi.fn() }));
vi.mock('#device/device/ios/runner-driver.js', () => ({ IosRunnerDriver: vi.fn() }));

it('기본 드라이버마다 정리할 자리와 중단 신호를 넘긴다', () => {
  const cleanup = new CleanupScope();
  const { signal } = new AbortController();
  expect(createDefaultDrivers({ cleanup, signal })).toHaveLength(2);
  for (const driver of [AndroidDriver, IosRunnerDriver]) {
    const options = vi.mocked(driver).mock.calls[0]![0]!;
    expect(options.cleanup).toBe(cleanup);
    expect(options.signal).toBe(signal);
  }
});
