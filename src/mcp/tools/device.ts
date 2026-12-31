import { resolve } from 'node:path';
import { runDoctor } from '#device/device/doctor.js';
import { DeviceService, type DeviceActionResult } from '#device/device/service.js';
import { runSetup } from '#device/device/setup.js';
import type { StepReport } from '#device/device/steps.js';
import type { Action } from '#device/device/types.js';
import type { DeviceInput } from '../schemas.js';
import { createDeviceRedactor } from './device-redactor.js';
import { fail, type ToolFailure } from './tool-failure.js';

export interface DeviceHandlerOptions {
  visionScript: string;
  /** 부른 쪽이 요청을 취소하면 중단한다 */
  signal?: AbortSignal;
  createService?: (options: ConstructorParameters<typeof DeviceService>[0]) => DeviceService;
  setup?: typeof runSetup;
  doctor?: typeof runDoctor;
}

type DeviceResponse =
  | ToolFailure
  | ({ ok: boolean } & DeviceActionResult)
  | ({ ok: boolean; action: 'setup' | 'doctor' } & Omit<StepReport, 'exitCode'>);

const shutdown = new AbortController();
const running = new Set<Promise<unknown>>();

/** 서버가 꺼질 때 하던 작업을 중단하고 원본 캡처와 세션 정리가 끝나기를 기다린다 */
export async function stopDeviceWork(): Promise<void> {
  shutdown.abort();
  await Promise.allSettled(running);
}

export async function handleDevice(
  input: DeviceInput,
  cwd: string,
  options: DeviceHandlerOptions,
): Promise<DeviceResponse> {
  const { action, platform, kind, deviceId } = input;
  if (action === 'setup' || action === 'doctor') {
    if (!platform) return fail('PLATFORM_REQUIRED', `${action}에는 platform이 필요해요`);
    const { setup = runSetup, doctor = runDoctor } = options;
    const run = action === 'setup' ? setup : doctor;
    const { exitCode, ...report } = await run({ platform, kind, deviceId });
    return { ok: exitCode === 0, action, ...report };
  }

  const repoRoot = resolve(cwd, input.repoRoot ?? '.');
  const deviceAction = toAction(input, repoRoot);
  if (typeof deviceAction === 'string') return fail('INVALID_INPUT', deviceAction);

  const { createService = (serviceOptions) => new DeviceService(serviceOptions) } = options;
  const service = createService({
    redactor: createDeviceRedactor({ repoRoot, visionScript: options.visionScript }),
  });
  const signal = AbortSignal.any([shutdown.signal, ...(options.signal ? [options.signal] : [])]);
  const work = service.run(deviceAction, { target: { platform, kind, deviceId }, signal });
  running.add(work);
  try {
    const result = await work;
    return { ok: result.status === 'done', ...result };
  } finally {
    running.delete(work);
  }
}

/** 빠진 칸이 있으면 이유를 글자로 돌려준다 */
function toAction(input: DeviceInput, repoRoot: string): Action | string {
  switch (input.action) {
    case 'list_devices':
    case 'read_screen':
    case 'back':
    case 'stop':
      return { type: input.action };
    case 'tap': {
      const { label, coordinates } = input;
      if (label !== undefined && coordinates) return 'label과 coordinates 중 하나만 주세요';
      if (label !== undefined) return { type: 'tap', targetLabel: label };
      if (coordinates) return { type: 'tap', coordinates };
      return 'tap에는 label이나 coordinates가 필요해요';
    }
    case 'input_text':
      if (input.text === undefined) return 'input_text에는 text가 필요해요';
      return { type: 'input_text', text: input.text };
    case 'swipe': {
      const { from, to, durationMs } = input;
      if (!from || !to) return 'swipe에는 from과 to가 필요해요';
      return { type: 'swipe', from, to, ...(durationMs !== undefined && { durationMs }) };
    }
    case 'launch_app':
      if (!input.appId) return 'launch_app에는 appId가 필요해요';
      return { type: 'launch_app', appId: input.appId };
    case 'capture':
      return toCapture(input, repoRoot);
    case 'dnd':
      if (!input.mode) return 'dnd에는 mode(on, off, status)가 필요해요';
      return { type: 'dnd', mode: input.mode };
    case 'setup':
    case 'doctor':
      return `${input.action}은 기기 조작이 아니에요`;
  }
}

function toCapture(
  { purpose = 'default', outputPath, slug, captureId }: DeviceInput,
  repoRoot: string,
): Action | string {
  if (purpose === 'research') {
    if (outputPath !== undefined) {
      return 'research 캡처는 outputPath를 받지 않아요. slug와 captureId로 저장 위치가 정해져요';
    }
    return { type: 'capture', purpose, slug, captureId };
  }
  if (slug !== undefined || captureId !== undefined) {
    return 'slug와 captureId는 purpose: "research"와 함께 써요';
  }
  return {
    type: 'capture',
    purpose,
    ...(outputPath !== undefined && { outputPath: resolve(repoRoot, outputPath) }),
  };
}
