import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureScreen, type CaptureAction } from '#device/device/capture.js';
import { runWithCleanup } from '#device/device/cleanup.js';
import type { Redactor } from '#device/device/redactor.js';
import { DeviceError } from '#device/device/types.js';
import { FakeDriver } from './fake-driver.js';

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>();
  return { ...actual, rm: vi.fn(actual.rm) };
});

const RESEARCH: CaptureAction = {
  type: 'capture',
  purpose: 'research',
  slug: 'sample',
  captureId: 'home',
};

let out: string;
beforeEach(() => {
  out = mkdtempSync(join(tmpdir(), 'capture-test-'));
});
afterEach(() => rmSync(out, { recursive: true, force: true }));

function capture(driver: FakeDriver, action: CaptureAction, redactor?: Redactor) {
  return runWithCleanup((cleanup) =>
    captureScreen(driver, 'device-1', action, { cleanup, redactor }),
  );
}

function originalPath(driver: FakeDriver): string {
  return String(driver.calls.find(({ method }) => method === 'capture')!.args[1]);
}

const saveCopy: Redactor = async ({ inputPath }) => {
  const path = join(out, 'home.png');
  writeFileSync(path, `가림:${readFileSync(inputPath, 'utf8')}`);
  return { path, pii: 'replaced', warnings: [`${inputPath} 를 읽었어요`] };
};

describe('research 캡처', () => {
  it('가리기가 없거나 실패하면 research 캡처를 돌려주지 않는다', async () => {
    const without = new FakeDriver();
    const missing = await capture(without, RESEARCH);
    expect(missing).toMatchObject({ status: 'failed', error: { code: 'unsupported' } });
    expect(without.callCount('capture')).toBe(0);

    const driver = new FakeDriver();
    const failed = await capture(driver, RESEARCH, async ({ inputPath }) => {
      throw new Error(`못 가렸어요: swift ocr ${realpathSync(inputPath)} '${inputPath}'`);
    });
    const original = originalPath(driver);
    expect(failed).toMatchObject({ status: 'failed', leftovers: [] });
    const { error } = failed as { error: DeviceError };
    expect(error).toBeInstanceOf(DeviceError);
    expect(error.message).toBe("못 가렸어요: swift ocr (원본) '(원본)'");
    expect(error.cause).toBeUndefined();
    expect(existsSync(dirname(original))).toBe(false);
  });

  it('가린 사본의 경로만 주고 원본은 폴더째 지운다', async () => {
    const driver = new FakeDriver();
    const outcome = await capture(driver, RESEARCH, saveCopy);
    expect(outcome).toEqual({
      status: 'success',
      value: { path: join(out, 'home.png'), pii: 'replaced', warnings: ['(원본) 를 읽었어요'] },
      leftovers: [],
    });
    expect(readFileSync(join(out, 'home.png'), 'utf8')).toBe('가림:fake-png');
    expect(existsSync(dirname(originalPath(driver)))).toBe(false);
  });

  it('slug나 captureId가 없으면 찍지 않는다', async () => {
    for (const missing of [{ slug: undefined }, { captureId: undefined }]) {
      const driver = new FakeDriver();
      const outcome = await capture(driver, { ...RESEARCH, ...missing }, saveCopy);
      expect(outcome).toMatchObject({ status: 'failed', error: { code: 'invalid_input' } });
      expect(driver.calls).toEqual([]);
    }
  });

  it('원본을 그대로 사본이라고 돌려주면 쓰지 않는다', async () => {
    const outcome = await capture(new FakeDriver(), RESEARCH, async ({ inputPath }) => ({
      path: realpathSync(inputPath),
      pii: 'none',
      warnings: [],
    }));
    expect(outcome).toMatchObject({ status: 'failed', error: { code: 'failed' } });
  });

  it('찍다가 실패해도 메시지에 원본 경로가 없고 폴더를 지운다', async () => {
    const driver = new FakeDriver();
    let original = '';
    driver.capture = async (_id, path) => {
      original = path;
      throw new Error(`${path}에 못 썼어요`);
    };
    const outcome = await capture(driver, RESEARCH, saveCopy);
    expect(outcome).toMatchObject({ status: 'failed', leftovers: [] });
    const { message } = (outcome as { error: DeviceError }).error;
    expect(message).toContain('(원본)');
    expect(message).not.toContain(dirname(original));
    expect(existsSync(dirname(original))).toBe(false);
  });

  it('원본을 못 지우면 경로 없이 남았다고 알린다', async () => {
    const driver = new FakeDriver();
    const denied = async (path: unknown) => {
      throw new Error(`EACCES: permission denied, rmdir '${String(path)}'`);
    };
    vi.mocked(rm).mockImplementationOnce(denied).mockImplementationOnce(denied);
    const outcome = await capture(driver, RESEARCH, saveCopy);
    const dir = dirname(originalPath(driver));
    rmSync(dir, { recursive: true });

    expect(outcome.status).toBe('success');
    expect(outcome.leftovers).toHaveLength(1);
    expect(outcome.leftovers[0]!.reason).toContain('(원본)');
    expect(JSON.stringify(outcome)).not.toContain(dir);
  });

  it('가리는 중에 중단해도 원본을 지운다', async () => {
    const driver = new FakeDriver();
    const stop = new AbortController();
    const outcome = await runWithCleanup(
      (cleanup) =>
        captureScreen(driver, 'device-1', RESEARCH, {
          cleanup,
          redactor: () => {
            stop.abort();
            return new Promise(() => {});
          },
        }),
      { signal: stop.signal },
    );
    expect(outcome).toEqual({ status: 'aborted', leftovers: [] });
    expect(existsSync(dirname(originalPath(driver)))).toBe(false);
  });
});

describe('일반 캡처', () => {
  it('저장할 곳을 안 주면 지우기 가드가 아는 임시 폴더에 남긴다', async () => {
    const outcome = await capture(new FakeDriver(), { type: 'capture', purpose: 'default' });
    if (outcome.status !== 'success') throw new Error('캡처가 실패했어요');
    const { path } = outcome.value;
    expect(path).toMatch(/\/gestalt-device\.[^/]+\/capture\.png$/);
    expect(existsSync(path)).toBe(true);
    rmSync(dirname(path), { recursive: true });
  });

  it('저장할 곳을 주면 그 파일에 쓴다', async () => {
    const outputPath = join(out, 'shot.png');
    const outcome = await capture(new FakeDriver(), {
      type: 'capture',
      purpose: 'default',
      outputPath,
    });
    expect(outcome).toMatchObject({ status: 'success', value: { path: outputPath } });
    expect(existsSync(outputPath)).toBe(true);
  });

  it('찍다가 실패하면 임시 폴더를 남기지 않는다', async () => {
    const driver = new FakeDriver();
    let path = '';
    driver.capture = async (_id, outputPath) => {
      path = outputPath;
      throw new DeviceError('timeout', '늦어요');
    };
    const outcome = await capture(driver, { type: 'capture', purpose: 'default' });
    expect(outcome).toMatchObject({ status: 'failed', leftovers: [] });
    expect(existsSync(dirname(path))).toBe(false);
  });

  it('PNG가 아닌 이름에는 쓰지 않는다', async () => {
    const driver = new FakeDriver();
    const outcome = await capture(driver, {
      type: 'capture',
      purpose: 'default',
      outputPath: join(out, 'notes.md'),
    });
    expect(outcome).toMatchObject({ status: 'failed', error: { code: 'invalid_input' } });
    expect(driver.calls).toEqual([]);
  });
});
