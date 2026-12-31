import { createAdbRunner } from './android/adb.js';
import { AndroidDriver } from './android/android-driver.js';
import { createAndroidHelperPort } from './android/helper-client.js';
import type { CleanupRegistrar } from './cleanup.js';
import type { Driver } from './driver.js';
import { IosRunnerDriver } from './ios/runner-driver.js';

export interface DefaultDriverOptions {
  /** 이번 작업이 끝날 때 정리할 것을 드라이버가 등록하는 자리 */
  cleanup: CleanupRegistrar;
  /** 작업을 멈추라는 신호. 준비가 필요한 조작은 드라이버가 보내기 직전에 다시 본다 */
  signal?: AbortSignal;
}

/** 새 드라이버는 여기에 더한다. 고르는 순서는 드라이버의 priority가 정한다 */
export function createDefaultDrivers({ cleanup, signal }: DefaultDriverOptions): Driver[] {
  const adb = createAdbRunner();
  return [
    new AndroidDriver({ adb, helper: createAndroidHelperPort({ adb }), cleanup, signal }),
    new IosRunnerDriver({ cleanup, signal }),
  ];
}
