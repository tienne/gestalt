import { pickDevice, type DeviceStep } from '../steps.js';
import { readOutput, type AdbRunner } from './adb.js';
import { AndroidDriver } from './android-driver.js';

export interface AndroidStepOptions {
  adb?: AdbRunner;
}

/** 셋업과 점검이 같이 쓰는 앞 단계 */
export function androidConnectionSteps(adb: AdbRunner): DeviceStep[] {
  return [
    {
      id: 'adb',
      title: 'adb',
      run: async () => {
        const output = readOutput(await adb.run(['version']), 'adb 버전을 보다가');
        return output.split('\n')[0]!.trim();
      },
    },
    {
      id: 'device',
      title: '기기 연결',
      run: async (context) => {
        const devices = await new AndroidDriver({ adb }).listDevices({
          deviceId: context.target.deviceId,
        });
        const device = pickDevice(devices, context.target);
        context.device = device;
        return `${device.id} (${device.name}, Android ${device.osVersion ?? '버전 모름'})`;
      },
    },
  ];
}
