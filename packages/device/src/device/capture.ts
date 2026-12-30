import { mkdtempSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { errorMessage } from '#core/core/errors.js';
import type { CleanupRegistrar, TrackedResource } from './cleanup.js';
import type { Driver } from './driver.js';
import type { RedactedCopy, RedactedPii, Redactor } from './redactor.js';
import { DeviceError, type Action } from './types.js';

/** device 스킬의 지우기 가드가 이 접두어로 임시 폴더를 확인한다 */
const TEMP_PREFIX = 'gestalt-device.';

export type CaptureAction = Extract<Action, { type: 'capture' }>;

export interface CaptureContext {
  cleanup: CleanupRegistrar;
  redactor?: Redactor;
}

export interface CaptureResult {
  /** research면 가린 사본이고 그 밖에는 가리지 않은 캡처다 */
  path: string;
  /** research에만 있다 */
  pii?: RedactedPii;
  warnings: string[];
}

/** 못 찍거나 못 가리면 DeviceError를 던진다. research의 메시지에는 원본 경로가 없다 */
export function captureScreen(
  driver: Driver,
  deviceId: string,
  action: CaptureAction,
  context: CaptureContext,
): Promise<CaptureResult> {
  return action.purpose === 'research'
    ? captureRedacted(driver, deviceId, action, context)
    : capturePlain(driver, deviceId, action.outputPath, context.cleanup);
}

interface TempDir {
  path: string;
  resource: TrackedResource;
  /** 정리할 때 지우지 않고 남긴다 */
  keep(): void;
  /** 글에서 이 폴더와 그 안의 파일 경로를 지운다 */
  hide(text: string): string;
}

function openTempDir(cleanup: CleanupRegistrar): TempDir {
  const path = mkdtempSync(join(tmpdir(), TEMP_PREFIX));
  const hide = pathHider(path);
  let kept = false;
  const resource = cleanup.track('캡처 임시 폴더', async () => {
    if (kept) return;
    try {
      await rm(path, { recursive: true, force: true, maxRetries: 3 });
    } catch (e) {
      // eslint-disable-next-line preserve-caught-error -- cause를 실으면 원본 폴더 경로가 함께 나간다
      throw new Error(hide(errorMessage(e)));
    }
  });
  return { path, resource, keep: () => (kept = true), hide };
}

async function capturePlain(
  driver: Driver,
  deviceId: string,
  outputPath: string | undefined,
  cleanup: CleanupRegistrar,
): Promise<CaptureResult> {
  if (outputPath !== undefined) {
    if (!/\.png$/i.test(outputPath)) {
      throw new DeviceError(
        'invalid_input',
        '캡처는 PNG라서 저장할 파일 이름이 .png로 끝나야 해요',
      );
    }
    const path = resolve(outputPath);
    await driver.capture(deviceId, path);
    return { path, warnings: [] };
  }
  const temp = openTempDir(cleanup);
  const path = join(temp.path, 'capture.png');
  await driver.capture(deviceId, path);
  temp.keep();
  return { path, warnings: [] };
}

async function captureRedacted(
  driver: Driver,
  deviceId: string,
  { slug, captureId }: Extract<CaptureAction, { purpose: 'research' }>,
  { cleanup, redactor }: CaptureContext,
): Promise<CaptureResult> {
  if (!slug || !captureId) {
    throw new DeviceError(
      'invalid_input',
      'research 캡처는 slug와 captureId가 있어야 가린 사본을 저장할 수 있어요',
    );
  }
  if (!redactor) {
    throw new DeviceError('unsupported', '개인정보를 가리는 구현이 없어서 캡처하지 않았어요');
  }

  const temp = openTempDir(cleanup);
  const inputPath = join(temp.path, 'original.png');
  let copy: RedactedCopy;
  try {
    await driver.capture(deviceId, inputPath);
    copy = await redactor({ inputPath, workDir: temp.path, slug, captureId });
    if (isInside(copy.path, temp.path)) {
      throw new DeviceError('failed', '가린 사본이 원본과 같은 폴더에 있어서 쓰지 않았어요');
    }
  } catch (e) {
    const code = e instanceof DeviceError ? e.code : 'failed';
    // cause를 실으면 원본 경로가 든 메시지가 함께 나간다
    throw new DeviceError(code, temp.hide(errorMessage(e)));
  }

  const warnings = copy.warnings.map((warning) => temp.hide(warning));
  // 여기서 못 지우면 작업이 끝날 때 한 번 더 시도하고 그래도 남으면 결과의 경고로 알린다
  await temp.resource.release().catch(() => {});
  return { path: copy.path, pii: copy.pii, warnings };
}

function realPathOf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function isInside(path: string, dir: string): boolean {
  const fromDir = relative(realPathOf(dir), realPathOf(path));
  return !fromDir.startsWith('..') && !isAbsolute(fromDir);
}

/** macOS의 임시 폴더는 /var와 /private/var 두 이름으로 나와서 둘 다 지운다 */
function pathHider(dir: string): (text: string) => string {
  const names = [realPathOf(dir), dir].map((path) => path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`(?:${names.join('|')})(?:/[^\\s'",)]*)?`, 'g');
  return (text) => text.replace(pattern, '(원본)');
}
