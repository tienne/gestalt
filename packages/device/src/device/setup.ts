import { createAdbRunner } from './android/adb.js';
import {
  buildAndroidHelper,
  installAndroidHelper,
  readHelperState,
} from './android/helper-build.js';
import { androidConnectionSteps, type AndroidStepOptions } from './android/steps.js';
import { buildIosRunner, readRunnerState } from './ios/runner-build.js';
import { ensureIosAppId, readIosSigningConfig } from './ios/signing-config.js';
import { iosPreparationSteps, type IosFindings, type IosStepOptions } from './ios/steps.js';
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

/** 러너를 빌드해 두기까지만 한다. 기기에는 띄울 때 xcodebuild가 깐다 */
export function iosSetupSteps(options: IosStepOptions = {}): DeviceStep[] {
  const findings: Partial<IosFindings> = {};
  const signing = () => {
    ensureIosAppId();
    return readIosSigningConfig();
  };
  return [
    ...iosPreparationSteps(findings, { ...options, signing, mustBeBooted: false }),
    {
      id: 'runner',
      title: '러너 빌드',
      run: async () => {
        const { xcode, target } = findings as IosFindings;
        const reused = readRunnerState(xcode, target) === 'current';
        const { xctestrun } = await buildIosRunner(xcode, target, { run: options.run });
        return reused ? '이미 빌드해 뒀어요' : `빌드했어요. ${xctestrun}`;
      },
    },
  ];
}

/** 실기기에 앱을 깔거나 애플 계정으로 서명하는 동작이라 사용자가 직접 요청했을 때만 부른다 */
export function runSetup(
  target: StepTarget,
  catalog: StepCatalog = { android: () => androidSetupSteps(), ios: () => iosSetupSteps() },
): Promise<StepReport> {
  return runSteps(target, catalog);
}
