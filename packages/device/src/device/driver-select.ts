import type { Capability, Driver } from './driver.js';
import { DeviceError, type Device } from './types.js';

/** 이 기기를 맡을 수 있는 드라이버를 먼저 쓸 순서로 돌려준다 */
export function driversFor(drivers: readonly Driver[], device: Device): Driver[] {
  return drivers
    .filter((driver) => driver.platform === device.platform)
    .filter((driver) => driver.supports?.(device) ?? true)
    .sort((a, b) => b.priority - a.priority);
}

export function selectDriver(
  drivers: readonly Driver[],
  device: Device,
  capability: Capability,
): Driver {
  const candidates = driversFor(drivers, device);
  const capable = candidates.find((driver) => driver.capabilities.has(capability));
  if (capable) return capable;
  // 방해 금지는 못 바꾸는 드라이버라도 직접 켜 달라는 안내를 dnd.ts가 만든다
  if (capability === 'dnd' && candidates[0]) return candidates[0];
  throw new DeviceError(
    'unsupported',
    candidates[0]
      ? `${device.name}에서는 이 동작(${capability})을 할 수 없어요`
      : `${device.name}을 다룰 수 있는 드라이버가 없어요`,
  );
}
