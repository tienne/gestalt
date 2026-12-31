import { createAdbRunner } from './android/adb.js';
import { builtHelperApk, HELPER_STATE_MESSAGE, readHelperState } from './android/helper-build.js';
import { androidConnectionSteps, type AndroidStepOptions } from './android/steps.js';
import { readRunnerState, RUNNER_NAME, RUNNER_STATE_MESSAGE } from './ios/runner-build.js';
import { readIosSigningConfig } from './ios/signing-config.js';
import { iosPreparationSteps, type IosFindings, type IosStepOptions } from './ios/steps.js';
import { resolveCompanion } from './native-companion.js';
import {
  pickedDevice,
  runSteps,
  type DeviceStep,
  type StepCatalog,
  type StepReport,
  type StepTarget,
} from './steps.js';
import { DeviceError } from './types.js';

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
          `${HELPER_STATE_MESSAGE[state]}. 한글 입력이 안 되고 화면을 느리게 읽어요. device setup을 해 주세요`,
        );
      },
    },
  ];
}

export function iosDoctorSteps(options: IosStepOptions = {}): DeviceStep[] {
  const findings: Partial<IosFindings> = {};
  const signing = () => {
    const config = readIosSigningConfig();
    if (config.appId !== null) return config;
    throw new DeviceError('helper_required', '러너의 앱 ID가 없어요. device setup을 해 주세요');
  };
  return [
    ...iosPreparationSteps(findings, { ...options, signing, mustBeBooted: true }),
    {
      id: 'runner',
      title: '러너',
      run: async () => {
        const { xcode, target } = findings as IosFindings;
        const companion = resolveCompanion(RUNNER_NAME);
        const state = readRunnerState(xcode, target, { companion });
        if (state === 'current') return `러너 ${companion.version}을 빌드해 뒀어요`;
        throw new DeviceError(
          'helper_required',
          `${RUNNER_STATE_MESSAGE[state]}. device setup을 해 주세요`,
        );
      },
    },
  ];
}

/** 쓸 수 있는 상태인지 보기만 한다. 기기와 컴퓨터에 아무것도 깔거나 바꾸지 않는다 */
export function runDoctor(
  target: StepTarget,
  catalog: StepCatalog = { android: () => androidDoctorSteps(), ios: () => iosDoctorSteps() },
): Promise<StepReport> {
  return runSteps(target, catalog);
}
