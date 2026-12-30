import { createAdbRunner } from './android/adb.js';
import {
  buildAndroidHelper,
  installAndroidHelper,
  readHelperState,
} from './android/helper-build.js';
import { androidConnectionSteps, type AndroidStepOptions } from './android/steps.js';
import {
  pickedDevice,
  runSteps,
  type DeviceStep,
  type StepCatalog,
  type StepReport,
  type StepTarget,
} from './steps.js';
import { DeviceError } from './types.js';

export interface AndroidSetupOptions extends AndroidStepOptions {
  /** 깔 apk의 경로를 돌려준다. 안 주면 소스로 빌드하고 빌드해 둔 것이 있으면 그것을 쓴다 */
  build?: () => Promise<string>;
}

export function androidSetupSteps(options: AndroidSetupOptions = {}): DeviceStep[] {
  const { adb = createAdbRunner(), build = () => buildAndroidHelper() } = options;
  return [
    ...androidConnectionSteps(adb),
    {
      id: 'helper',
      title: '보조 앱 설치',
      run: async (context) => {
        const { id } = pickedDevice(context);
        const apk = await build();
        if ((await readHelperState(adb, id, apk)) === 'current') return '이미 깔려 있어요';
        await installAndroidHelper(adb, id, apk);
        if ((await readHelperState(adb, id, apk)) === 'current') return '빌드해서 깔았어요';
        throw new DeviceError('failed', '보조 앱을 깔았는데 기기에서 확인되지 않아요');
      },
    },
  ];
}

/** 기기에 앱을 까는 동작이라 사용자가 직접 요청했을 때만 부른다 */
export function runSetup(
  target: StepTarget,
  catalog: StepCatalog = { android: () => androidSetupSteps() },
): Promise<StepReport> {
  return runSteps(target, catalog);
}
