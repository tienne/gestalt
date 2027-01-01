import { errorMessage } from '#core/core/errors.js';
import { runSendAction, type SendProgress } from './action-loop.js';
import { captureScreen } from './capture.js';
import {
  runWithCleanup,
  type CleanupRegistrar,
  type Leftover,
  type WorkOutcome,
} from './cleanup.js';
import { createDefaultDrivers, type DefaultDriverOptions } from './default-drivers.js';
import { readDndStatus, turnOffDnd, turnOnDnd, type DndResult } from './dnd.js';
import type { DndState, Driver } from './driver.js';
import { selectDriver } from './driver-select.js';
import { REAL_DEVICE_ID, SIMULATOR_ID } from './ios/devices.js';
import type { RedactedPii, Redactor } from './redactor.js';
import { pickDevice, type StepTarget } from './steps.js';
import {
  ABORTED,
  DeviceError,
  type Action,
  type ActionResult,
  type Device,
  type FailReason,
  type Platform,
  type ScreenTree,
} from './types.js';

/** 다룰 기기. 붙어 있는 기기가 하나뿐이면 비워도 된다 */
export type DeviceTarget = Partial<StepTarget>;

export interface DeviceServiceOptions {
  /** 드라이버는 작업마다 새로 만든다. 만든 세션과 임시 파일을 그 작업의 cleanup에 등록해야 해서다 */
  createDrivers?: (options: DefaultDriverOptions) => Driver[];
  /** 없으면 research 캡처를 하지 않는다 */
  redactor?: Redactor;
  settleMs?: number;
}

export interface RunActionOptions {
  target?: DeviceTarget;
  signal?: AbortSignal;
}

/** 읽기도 같은 모양으로 답한다. 실패한 읽기는 기기를 바꾸지 않았으므로 not_sent다 */
export interface DeviceActionResult extends ActionResult {
  action: Action['type'];
  device?: Device;
  devices?: Device[];
  screen?: ScreenTree;
  capturePath?: string;
  /** research 캡처에만 싣는다 */
  pii?: RedactedPii;
  dnd?: DndState;
  /** stop이 세션을 끈 기기의 id */
  stopped?: string[];
}

const DND_REMINDER = '작업이 끝나면 dnd off를 불러 켜기 전 상태로 되돌려 주세요';

type PartialResult = Omit<DeviceActionResult, 'action'>;

/** CLI와 MCP가 함께 쓰는 실행기. 실패도 던지지 않고 결과로 돌려준다 */
export class DeviceService {
  constructor(private readonly options: DeviceServiceOptions = {}) {}

  async run(
    action: Action,
    { target = {}, signal }: RunActionOptions = {},
  ): Promise<DeviceActionResult> {
    const progress: SendProgress = {};
    const outcome = await runWithCleanup(
      (cleanup) => this.execute(action, target, { cleanup, signal, progress }),
      { signal },
    );
    const result = resultOf(outcome, progress);
    const turnedOnDnd =
      action.type === 'dnd' && action.mode === 'on' && result.status !== 'not_sent';
    return {
      action: action.type,
      ...result,
      warnings: [
        ...result.warnings,
        ...(turnedOnDnd ? [DND_REMINDER] : []),
        ...outcome.leftovers.map(leftoverWarning),
      ],
    };
  }

  private async execute(
    action: Action,
    target: DeviceTarget,
    context: { cleanup: CleanupRegistrar; signal?: AbortSignal; progress: SendProgress },
  ): Promise<PartialResult> {
    const { cleanup, signal, progress } = context;
    const { createDrivers = createDefaultDrivers, redactor, settleMs } = this.options;
    const drivers = createDrivers({ cleanup, signal });
    if (action.type === 'stop') return stopSessions(drivers, target);
    const found = await listDevices(drivers, target);
    if (action.type === 'list_devices') {
      const devices = found.devices.filter(
        ({ kind }) => target.kind === undefined || kind === target.kind,
      );
      return { status: 'done', devices, warnings: found.warnings };
    }

    const device = pickFrom(found, target);
    const driver = selectDriver(drivers, device, action.type);
    const used = { device, driverUsed: driver.kind };
    switch (action.type) {
      case 'read_screen': {
        const screen = await driver.readScreen(device.id);
        return { status: 'done', ...used, screen, warnings: [] };
      }
      case 'capture': {
        const captured = await captureScreen(driver, device.id, action, { cleanup, redactor });
        return {
          status: 'done',
          ...used,
          capturePath: captured.path,
          ...(captured.pii && { pii: captured.pii }),
          warnings: captured.warnings,
        };
      }
      case 'dnd':
        return { ...used, ...(await this.runDnd(driver, device.id, action.mode, context)) };
      default:
        return {
          ...used,
          ...(await runSendAction(driver, device.id, action, { signal, settleMs, progress })),
        };
    }
  }

  private async runDnd(
    driver: Driver,
    deviceId: string,
    mode: 'on' | 'off' | 'status',
    { cleanup, progress }: { cleanup: CleanupRegistrar; progress: SendProgress },
  ): Promise<PartialResult> {
    if (mode === 'status') return dndResult(await readDndStatus(driver, deviceId));
    progress.sending = true;
    // cleanup을 넘기면 이 호출이 끝나자마자 되돌린다. 켜 두려고 부른 것이라 넘기지 않는다.
    // 중단했을 때 바꾸던 일이 끝나기를 기다리게 open으로만 감싼다
    const result = await cleanup.open('방해 금지 바꾸기', () =>
      mode === 'on' ? turnOnDnd(driver, deviceId) : turnOffDnd(driver, deviceId),
    );
    progress.sent = result;
    return dndResult(result);
  }
}

/** 기기가 끊긴 뒤에도 끌 수 있게 기기 목록을 보지 않는다 */
async function stopSessions(
  drivers: readonly Driver[],
  { platform, ...query }: DeviceTarget,
): Promise<PartialResult> {
  const stopped = await Promise.all(
    drivers
      .filter((driver) => platform === undefined || driver.platform === platform)
      .map((driver) => driver.closeSessions?.(query) ?? []),
  );
  return { status: 'done', stopped: stopped.flat(), warnings: [] };
}

interface FoundDevices {
  devices: Device[];
  warnings: string[];
}

/** 못 읽은 드라이버가 있으면 찾는 기기가 거기 있었을 수 있어 이유를 함께 알린다 */
function pickFrom({ devices, warnings }: FoundDevices, target: DeviceTarget): Device {
  try {
    return pickDevice(devices, target);
  } catch (e) {
    if (!(e instanceof DeviceError) || warnings.length === 0) throw e;
    throw new DeviceError(e.code, [e.message, ...warnings].join('. '), { cause: e });
  }
}

const PLATFORM_NAME: Record<Platform, string> = { android: 'Android', ios: 'iOS' };

/** Xcode를 쓸 수 없는 컴퓨터에서는 iOS 기기를 못 찾는 것이 정상이다 */
function isUnsupported(error: unknown): boolean {
  return error instanceof DeviceError && error.code === 'unsupported';
}

/** `--target real`만 주면 두 플랫폼이 다 해당해서 정하지 않는다 */
function platformOf({ platform, kind, deviceId }: DeviceTarget): Platform | undefined {
  if (platform !== undefined) return platform;
  if (kind === 'simulator') return 'ios';
  if (kind === 'emulator') return 'android';
  if (deviceId === undefined) return undefined;
  return SIMULATOR_ID.test(deviceId) || REAL_DEVICE_ID.test(deviceId) ? 'ios' : 'android';
}

async function listDevices(
  drivers: readonly Driver[],
  target: DeviceTarget,
): Promise<FoundDevices> {
  const wanted = platformOf(target);
  const usable = drivers.filter(({ platform }) => wanted === undefined || platform === wanted);
  if (usable.length === 0) {
    throw new DeviceError('unsupported', `${wanted}는 아직 지원하지 않아요`);
  }
  const lists = await Promise.allSettled(
    usable.map((driver) => driver.listDevices({ deviceId: target.deviceId, kind: target.kind })),
  );
  const failures = lists.flatMap((list, i) =>
    list.status === 'rejected' ? [{ platform: usable[i]!.platform, error: list.reason }] : [],
  );
  if (failures.length === usable.length) throw failures[0]!.error;

  const byId = new Map<string, Device>();
  for (const list of lists) {
    if (list.status !== 'fulfilled') continue;
    for (const device of list.value) {
      const key = `${device.platform}:${device.id}`;
      // 드라이버 하나가 못 쓴다고 해도 다른 드라이버가 쓸 수 있으면 쓸 수 있는 기기다
      if (byId.get(key)?.state !== 'ready') byId.set(key, device);
    }
  }
  return {
    devices: [...byId.values()],
    warnings: failures
      .filter(({ error }) => !isUnsupported(error))
      .map(({ platform, error }) => {
        const name = PLATFORM_NAME[platform];
        return `${name} 기기는 확인하지 못했어요. ${name}를 안 쓰면 넘어가도 돼요 (${errorMessage(error)})`;
      }),
  };
}

function dndResult({ state, ...result }: DndResult): PartialResult {
  return { ...result, ...(state && { dnd: state }) };
}

function resultOf(outcome: WorkOutcome<PartialResult>, progress: SendProgress): PartialResult {
  switch (outcome.status) {
    case 'success':
      return outcome.value;
    case 'aborted':
      return abortedResult(progress);
    case 'failed':
      return {
        status: progress.sending ? 'unknown' : 'not_sent',
        warnings: [],
        failReason: failReasonOf(outcome.error),
      };
  }
}

function abortedResult({ sending, sent, pressedTarget }: SendProgress): PartialResult {
  const status = sent?.status ?? (sending ? 'unknown' : 'not_sent');
  const warnings = sent?.warnings ?? [];
  const pressed = pressedTarget && status !== 'not_sent' ? { pressedTarget } : {};
  // 이미 끝난 조작은 중단해도 되돌리지 않는다
  if (status === 'done') return { status, ...pressed, warnings: [...warnings, ABORTED.message] };
  return { status, ...pressed, warnings, failReason: ABORTED };
}

function failReasonOf(error: unknown): FailReason {
  if (error instanceof DeviceError) return error.failReason;
  return { code: 'failed', message: errorMessage(error) };
}

function leftoverWarning({ label, reason }: Leftover): string {
  return `정리하지 못한 것이 있어요: ${label} (${reason})`;
}
