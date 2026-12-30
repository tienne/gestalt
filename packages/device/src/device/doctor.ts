import { createAdbRunner } from './android/adb.js';
import { builtHelperApk, readHelperState } from './android/helper-build.js';
import { androidConnectionSteps, type AndroidStepOptions } from './android/steps.js';
import type { InstalledState } from './native-companion.js';
import {
  pickedDevice,
  runSteps,
  type DeviceStep,
  type StepCatalog,
  type StepReport,
  type StepTarget,
} from './steps.js';
import { DeviceError } from './types.js';

const HELPER_PROBLEM: Record<Exclude<InstalledState, 'current'>, string> = {
  missing: '안 깔려 있어요',
  outdated: '깔린 것이 이 컴퓨터에서 빌드한 것과 달라요',
};

export interface AndroidDoctorOptions extends AndroidStepOptions {
  /** 깔려 있어야 하는 보조 앱 파일. 안 주면 이 컴퓨터에서 빌드해 둔 것을 쓴다 */
  apk?: () => string;
}

export function androidDoctorSteps(options: AndroidDoctorOptions = {}): DeviceStep[] {
  const { adb = createAdbRunner(), apk = builtHelperApk } = options;
  return [
    ...androidConnectionSteps(adb),
    {
      id: 'helper',
      title: '보조 앱',
      run: async (context) => {
        const state = await readHelperState(adb, pickedDevice(context).id, apk());
        if (state === 'current') return '깔려 있어요';
        throw new DeviceError(
          'helper_required',
          `${HELPER_PROBLEM[state]}. 한글 입력이 안 되고 화면을 느리게 읽어요. device setup을 해 주세요`,
        );
      },
    },
  ];
}

/** 쓸 수 있는 상태인지 보기만 한다. 기기와 컴퓨터에 아무것도 깔거나 바꾸지 않는다 */
export function runDoctor(
  target: StepTarget,
  catalog: StepCatalog = { android: () => androidDoctorSteps() },
): Promise<StepReport> {
  return runSteps(target, catalog);
}
