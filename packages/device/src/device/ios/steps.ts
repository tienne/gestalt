import type { CommandRunner } from '../command.js';
import { pickDevice, pickedDevice, type DeviceStep, type StepContext } from '../steps.js';
import { DeviceError, type Device } from '../types.js';
import { listRealDevices, listSimulators } from './devices.js';
import { MIN_IOS_VERSION, type RunnerTarget } from './runner-build.js';
import { deviceSigningArgs, type IosSigningConfig } from './signing-config.js';
import { findXcode, type FindXcodeOptions, type Xcode } from './xcode.js';

export interface IosStepOptions extends FindXcodeOptions {
  run?: CommandRunner;
}

/** 앞 단계가 알아낸 것. 뒤 단계가 이어서 쓴다 */
export interface IosFindings {
  xcode: Xcode;
  target: RunnerTarget;
}

function runsRunner({ osVersion }: Device): boolean {
  return (
    osVersion === null || osVersion.localeCompare(MIN_IOS_VERSION, 'en', { numeric: true }) >= 0
  );
}

function describe({ id, name, osVersion }: Device): string {
  return `${id} (${name}, iOS ${osVersion ?? '버전 모름'})`;
}

/** 시뮬레이터용 러너는 모든 시뮬레이터가 같이 써서 하나를 고르지 않아도 된다 */
function describeSimulators(simulators: readonly Device[], mustBeBooted: boolean): string {
  const usable = simulators.filter(runsRunner);
  if (usable.length === 0) {
    throw new DeviceError(
      'device_not_found',
      `iOS ${MIN_IOS_VERSION} 이상 시뮬레이터가 없어요. Xcode 설정에서 iOS 런타임을 받아 주세요`,
    );
  }
  const booted = usable.filter((device) => device.state === 'ready');
  if (booted.length > 0) return `켜진 시뮬레이터: ${booted.map(describe).join(', ')}`;
  if (mustBeBooted) {
    throw new DeviceError('device_unavailable', '켜진 시뮬레이터가 없어요. 하나 켜 주세요');
  }
  return `켜진 시뮬레이터가 없어요. 쓰기 전에 하나 켜 주세요 (쓸 수 있는 것 ${usable.length}개)`;
}

async function findDevice(
  { target }: StepContext,
  xcode: Xcode,
  options: IosStepOptions,
  mustBeBooted: boolean,
): Promise<{ device: Device | null; detail: string }> {
  const { kind, deviceId } = target;
  if (kind === 'emulator') {
    throw new DeviceError('invalid_input', 'iOS의 대상은 simulator나 real이에요');
  }
  const simulators = kind === 'real' ? [] : await listSimulators(xcode, options.run);
  if (kind === 'simulator' && deviceId === undefined) {
    const booted = simulators.filter((device) => device.state === 'ready' && runsRunner(device));
    return {
      device: booted.length === 1 ? booted[0]! : null,
      detail: describeSimulators(simulators, mustBeBooted),
    };
  }
  const named = simulators.find((simulator) => simulator.id === deviceId);
  const real = kind === 'simulator' || named ? [] : await listRealDevices(xcode, options.run);
  const device = named && !mustBeBooted ? named : pickDevice([...simulators, ...real], target);
  if (!runsRunner(device)) {
    throw new DeviceError(
      'unsupported',
      `iOS ${MIN_IOS_VERSION} 이상만 다뤄요. ${describe(device)}`,
    );
  }
  return { device, detail: describe(device) };
}

function describeSigning({ teamId, provisioningProfile }: IosSigningConfig): string {
  if (provisioningProfile !== null) return `프로파일 ${provisioningProfile}로 서명해요`;
  return `팀 ${teamId}로 Xcode가 자동 서명해요`;
}

/**
 * 셋업과 점검이 같이 쓰는 앞 단계. 알아낸 것을 findings에 채운다.
 * 셋업은 꺼진 시뮬레이터로도 할 수 있고 점검은 바로 쓸 수 있는지 보는 것이라 켜져 있어야 한다.
 */
export function iosPreparationSteps(
  findings: Partial<IosFindings>,
  options: IosStepOptions & { mustBeBooted: boolean; signing: () => IosSigningConfig },
): DeviceStep[] {
  const { mustBeBooted, signing } = options;
  return [
    {
      id: 'xcode',
      title: 'Xcode',
      run: async () => {
        const xcode = await findXcode(options);
        findings.xcode = xcode;
        return `Xcode ${xcode.version} (${xcode.build}), ${xcode.developerDir}`;
      },
    },
    {
      id: 'device',
      title: '기기 상태',
      run: async (context) => {
        const found = await findDevice(context, findings.xcode!, options, mustBeBooted);
        context.device = found.device;
        return found.detail;
      },
    },
    {
      id: 'signing',
      title: '서명 설정',
      run: async (context) => {
        if ((context.device?.kind ?? context.target.kind) === 'simulator') {
          findings.target = { kind: 'simulator' };
          return '시뮬레이터는 서명 설정이 필요 없어요';
        }
        const config = signing();
        // 빠진 값이 있으면 빌드하기 전에 여기서 알린다
        deviceSigningArgs(config);
        findings.target = { kind: 'real', deviceId: pickedDevice(context).id, signing: config };
        return describeSigning(config);
      },
    },
  ];
}
