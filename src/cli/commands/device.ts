import { resolve } from 'node:path';
import { InvalidArgumentError } from 'commander';
import { DeviceService, type DeviceActionResult } from '#device/device/service.js';
import { runDoctor } from '#device/device/doctor.js';
import { runSetup } from '#device/device/setup.js';
import type { StepReport } from '#device/device/steps.js';
import type {
  Action,
  Device,
  DeviceKind,
  Element,
  Platform,
  Point,
  ScreenTree,
} from '#device/device/types.js';
import { createDeviceRedactor, visionScriptPath } from '../../mcp/tools/device-redactor.js';

export interface DeviceCommonOptions {
  platform?: Platform;
  target?: DeviceKind;
  device?: string;
  repoRoot?: string;
  json?: boolean;
}

export interface DeviceCaptureOptions extends DeviceCommonOptions {
  out?: string;
  research?: boolean;
  slug?: string;
  captureId?: string;
}

const EXIT_FAILED = 1;
/** 눌렸는지 모르는 것과 안 눌린 것을 종료값으로도 가른다 */
const EXIT_UNKNOWN = 2;
const EXIT_ABORTED = 130;
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

export function parsePoint(value: string): Point {
  const match = /^(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/.exec(value);
  if (!match) throw new InvalidArgumentError('좌표는 540,1200처럼 써요.');
  return { x: Number(match[1]!), y: Number(match[2]!) };
}

export function parseDuration(value: string): number {
  if (!/^[1-9]\d*$/.test(value)) throw new InvalidArgumentError('밀리초를 양의 정수로 써요.');
  return Number(value);
}

export async function deviceActionCommand(
  action: Action,
  options: DeviceCommonOptions,
): Promise<void> {
  const service = new DeviceService({
    redactor: createDeviceRedactor({
      repoRoot: resolve(options.repoRoot ?? process.cwd()),
      visionScript: visionScriptPath(),
    }),
  });
  const controller = new AbortController();
  // 정리하는 동안 또 눌러도 끝까지 치운다. 여기서 죽으면 가리지 않은 캡처가 임시 폴더에 남는다
  const stop = () => {
    if (!controller.signal.aborted) console.error('하던 일을 정리하고 끝낼게요');
    controller.abort();
  };
  for (const name of STOP_SIGNALS) process.on(name, stop);
  try {
    const result = await service.run(action, {
      target: { platform: options.platform, kind: options.target, deviceId: options.device },
      signal: controller.signal,
    });
    if (options.json) console.log(JSON.stringify(result, null, 2));
    else printResult(result);
    // 중단해도 이미 돌던 글자 인식이 몇 분 더 살아 있을 수 있어 기다리지 않고 끝낸다
    if (controller.signal.aborted) process.exit(EXIT_ABORTED);
    process.exitCode = exitCodeOf(result);
  } finally {
    for (const name of STOP_SIGNALS) process.off(name, stop);
  }
}

export function deviceTapCommand(
  label: string | undefined,
  { at, ...options }: DeviceCommonOptions & { at?: Point },
): Promise<void> {
  if ((label === undefined) === (at === undefined)) {
    return reject('누를 요소의 라벨이나 --at 좌표 중 하나만 주세요');
  }
  return deviceActionCommand(
    label === undefined ? { type: 'tap', coordinates: at! } : { type: 'tap', targetLabel: label },
    options,
  );
}

export function deviceCaptureCommand({
  out,
  research,
  slug,
  captureId,
  ...options
}: DeviceCaptureOptions): Promise<void> {
  if (research) {
    if (out !== undefined) {
      return reject(
        '--research는 --out을 받지 않아요. --slug와 --capture-id로 저장 위치가 정해져요',
      );
    }
    return deviceActionCommand({ type: 'capture', purpose: 'research', slug, captureId }, options);
  }
  // 가려진 줄 알고 원본을 쓰는 일을 막는다
  if (slug !== undefined || captureId !== undefined) {
    return reject('--slug와 --capture-id는 --research와 함께 써요');
  }
  return deviceActionCommand(
    { type: 'capture', purpose: 'default', ...(out !== undefined && { outputPath: resolve(out) }) },
    options,
  );
}

export async function deviceStepsCommand(
  name: 'setup' | 'doctor',
  options: DeviceCommonOptions & { platform: Platform },
): Promise<void> {
  const run = name === 'setup' ? runSetup : runDoctor;
  const report = await run({
    platform: options.platform,
    kind: options.target,
    deviceId: options.device,
  });
  if (options.json) console.log(JSON.stringify(report, null, 2));
  else printSteps(report);
  process.exitCode = report.exitCode;
}

async function reject(message: string): Promise<void> {
  console.error(message);
  process.exitCode = EXIT_FAILED;
}

function exitCodeOf({ status }: DeviceActionResult): number {
  if (status === 'done') return 0;
  return status === 'unknown' ? EXIT_UNKNOWN : EXIT_FAILED;
}

function printResult(result: DeviceActionResult): void {
  const { status, failReason, pressedTarget, capturePath, pii, dnd, stopped, warnings } = result;
  if (result.devices) printDevices(result.devices);
  if (pressedTarget) {
    const { label, coordinates } = pressedTarget;
    console.log(`누른 자리: ${label ? `"${label}" ` : ''}${pointText(coordinates)}`);
  }
  if (capturePath) console.log(capturePath);
  if (pii) console.log(`pii: ${pii}`);
  if (dnd) console.log(`방해 금지: ${dnd.on ? '켜짐' : '꺼짐'}`);
  if (stopped) {
    console.log(stopped.length > 0 ? `껐어요: ${stopped.join(', ')}` : '켜 둔 세션이 없어요');
  }
  const screen = result.screen ?? result.screenAfter;
  if (screen) printScreen(screen);
  if (status === 'done' && !result.devices && !capturePath && !dnd && !stopped && !screen)
    console.log('됐어요');

  for (const warning of warnings) console.error(`경고: ${warning}`);
  if (status === 'unknown') {
    console.error('기기가 받았는지 몰라요. 다시 보내기 전에 화면을 확인하세요');
  }
  if (failReason) console.error(`${failReason.message} (${failReason.code})`);
}

function printDevices(devices: readonly Device[]): void {
  if (devices.length === 0) console.log('찾는 기기가 없어요. 연결과 고른 조건을 확인해 주세요');
  for (const { id, platform, kind, osVersion, name, state, stateDetail } of devices) {
    const detail = state === 'ready' ? '' : `  못 씀: ${stateDetail ?? '이유 모름'}`;
    console.log(`${id}  ${platform} ${osVersion ?? '?'}  ${kind}  ${name}${detail}`);
  }
}

function printScreen({ foregroundApp, orientation, screenSize, elements }: ScreenTree): void {
  const size = `${screenSize.width}x${screenSize.height}`;
  console.log(`${foregroundApp ?? '앱 모름'}  ${size} ${orientation}  요소 ${elements.length}개`);
  for (const element of elements) console.log(elementLine(element));
}

function elementLine({ role, label, value, frame, enabled }: Element): string {
  const center = {
    x: Math.round(frame.x + frame.width / 2),
    y: Math.round(frame.y + frame.height / 2),
  };
  return [
    pointText(center),
    role,
    JSON.stringify(label),
    ...(value === null ? [] : [`값 ${JSON.stringify(value)}`]),
    ...(enabled ? [] : ['꺼져 있음']),
  ].join('  ');
}

const pointText = ({ x, y }: Point): string => `${x},${y}`;

const STEP_MARKS = { ok: '✓', failed: '✗', skipped: '-' } as const;

function printSteps({ device, steps }: StepReport): void {
  if (device) console.log(`${device.name} (${device.id})`);
  for (const { title, status, detail } of steps) {
    console.log(`${STEP_MARKS[status]} ${title}: ${detail}`);
  }
}
