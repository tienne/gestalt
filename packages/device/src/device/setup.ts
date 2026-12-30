import { createAdbRunner } from './android/adb.js';
import {
  buildAndroidHelper,
  HELPER_NAME,
  installAndroidHelper,
  readInstalledHelper,
} from './android/helper-build.js';
import {
  androidConnectionSteps,
  pickedDevice,
  runSteps,
  type AndroidStepOptions,
  type DeviceStep,
  type StepCatalog,
  type StepReport,
  type StepTarget,
} from './doctor.js';
import { compareInstalled, resolveCompanion } from './native-companion.js';
import { DeviceError } from './types.js';

export interface AndroidSetupOptions extends AndroidStepOptions {
  /** 깔 apk를 만들어 경로를 돌려준다 */
  build?: () => Promise<string>;
}

export function androidSetupSteps(options: AndroidSetupOptions = {}): DeviceStep[] {
  const {
    adb = createAdbRunner(),
    expectedVersion = () => resolveCompanion(HELPER_NAME).version,
    build = () => buildAndroidHelper(),
  } = options;
  return [
    ...androidConnectionSteps(adb),
    {
      id: 'helper',
      title: '보조 앱 설치',
      run: async (context) => {
        const { id } = pickedDevice(context);
        const expected = expectedVersion();
        const isCurrent = async (): Promise<boolean> =>
          compareInstalled(await readInstalledHelper(adb, id), expected) === 'current';

        if (await isCurrent()) return `이미 깔려 있어요 (${expected})`;
        await installAndroidHelper(adb, id, await build());
        if (await isCurrent()) return `빌드해서 깔았어요 (${expected})`;
        throw new DeviceError('failed', '보조 앱을 깔았는데 기기에서 확인되지 않아요');
      },
    },
  ];
}

/** 사용자가 직접 부를 때만 돈다. 다른 코드가 알아서 부르지 않는다 */
export function runSetup(
  target: StepTarget,
  catalog: StepCatalog = { android: () => androidSetupSteps() },
): Promise<StepReport> {
  return runSteps(target, catalog);
}
