import { errorMessage } from '#core/core/errors.js';
import {
  DeviceError,
  type Device,
  type DeviceKind,
  type FailCode,
  type Platform,
} from './types.js';

/** 셋업하거나 점검할 대상. 기기가 하나뿐이면 platform만 있어도 된다 */
export interface StepTarget {
  platform: Platform;
  kind?: DeviceKind;
  deviceId?: string;
}

export interface StepContext {
  readonly target: StepTarget;
  /** 기기를 고르는 단계가 채운다 */
  device: Device | null;
}

/** 셋업이나 점검의 한 단계. 되면 사용자에게 보여줄 한 줄을 돌려주고 안 되면 던진다 */
export interface DeviceStep {
  id: string;
  title: string;
  run(context: StepContext): Promise<string>;
}

export interface StepResult {
  id: string;
  title: string;
  status: 'ok' | 'failed' | 'skipped';
  detail: string;
  code?: FailCode;
}

export interface StepReport {
  target: StepTarget;
  device: Device | null;
  steps: StepResult[];
  /** CLI가 그대로 종료값으로 쓴다 */
  exitCode: 0 | 1;
}

/** 플랫폼마다 단계 목록을 만드는 함수. 새 플랫폼은 여기에 한 칸을 더한다 */
export type StepCatalog = Partial<Record<Platform, (target: StepTarget) => DeviceStep[]>>;

function failure(error: unknown): Pick<StepResult, 'status' | 'detail' | 'code'> {
  return {
    status: 'failed',
    detail: errorMessage(error),
    code: error instanceof DeviceError ? error.code : 'failed',
  };
}

/** 뒤 단계는 앞 단계가 된 것을 전제로 해서 한 단계가 실패하면 나머지는 돌리지 않는다 */
export async function runSteps(target: StepTarget, catalog: StepCatalog): Promise<StepReport> {
  const createSteps = catalog[target.platform];
  if (!createSteps) {
    const unsupported = new DeviceError('unsupported', `${target.platform}는 아직 지원하지 않아요`);
    const step = { id: 'platform', title: '플랫폼', ...failure(unsupported) };
    return { target, device: null, steps: [step], exitCode: 1 };
  }

  const context: StepContext = { target, device: null };
  const steps: StepResult[] = [];
  let failed = false;
  for (const { id, title, run } of createSteps(target)) {
    if (failed) {
      steps.push({ id, title, status: 'skipped', detail: '앞 단계가 안 돼서 건너뛰었어요' });
      continue;
    }
    try {
      steps.push({ id, title, status: 'ok', detail: await run(context) });
    } catch (e) {
      failed = true;
      steps.push({ id, title, ...failure(e) });
    }
  }
  return { target, device: context.device, steps, exitCode: failed ? 1 : 0 };
}

/** 고른 기기를 돌려준다. 여럿이면 아무거나 고르지 않고 어느 것인지 묻는다 */
export function pickDevice(devices: readonly Device[], target: Partial<StepTarget>): Device {
  const matching = devices.filter(
    (device) =>
      (target.platform === undefined || device.platform === target.platform) &&
      (target.kind === undefined || device.kind === target.kind) &&
      (target.deviceId === undefined || device.id === target.deviceId),
  );
  const ready = matching.filter((device) => device.state === 'ready');
  if (ready.length === 1) return ready[0]!;
  if (ready.length > 1) {
    const list = ready.map((device) => `${device.id} (${device.name})`).join(', ');
    throw new DeviceError('invalid_input', `기기가 여럿이에요. 하나를 골라 주세요: ${list}`);
  }
  const unavailable = matching[0];
  if (unavailable) {
    throw new DeviceError(
      'device_unavailable',
      `${unavailable.id}를 쓸 수 없어요. ${unavailable.stateDetail ?? '연결을 확인해 주세요'}`,
    );
  }
  throw new DeviceError(
    'device_not_found',
    target.deviceId === undefined
      ? '붙어 있는 기기가 없어요. 기기를 연결하거나 에뮬레이터를 켜 주세요'
      : `${target.deviceId} 기기를 못 찾았어요. 연결을 확인해 주세요`,
  );
}

export function pickedDevice(context: StepContext): Device {
  if (context.device) return context.device;
  throw new Error('기기를 고르는 단계가 먼저 돌아야 해요');
}
