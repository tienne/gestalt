import { createAdbRunner } from './android/adb.js';
import { AndroidDriver } from './android/android-driver.js';
import { createAndroidHelperPort } from './android/helper-client.js';
import type { CleanupRegistrar } from './cleanup.js';
import type { Driver } from './driver.js';

export interface DefaultDriverOptions {
  /** 이번 작업이 끝날 때 정리할 것을 드라이버가 등록하는 자리 */
  cleanup?: CleanupRegistrar;
}

/** 새 드라이버는 여기에 더한다. 고르는 순서는 드라이버의 priority가 정한다 */
export function createDefaultDrivers(options: DefaultDriverOptions = {}): Driver[] {
  const adb = createAdbRunner();
  return [new AndroidDriver({ ...options, adb, helper: createAndroidHelperPort({ adb }) })];
}
