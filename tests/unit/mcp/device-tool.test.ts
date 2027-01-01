import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DeviceService } from '#device/device/service.js';
import type { VisionRunner } from '#viewer/research/pii-image.js';
import { deviceInputSchema, type DeviceInput } from '../../../src/mcp/schemas.js';
import { createDeviceRedactor } from '../../../src/mcp/tools/device-redactor.js';
import { handleDevice, type DeviceHandlerOptions } from '../../../src/mcp/tools/device.js';

const temps: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ges-device-tool-'));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(result: object = { status: 'done', warnings: [] }) {
  const run = vi.fn().mockResolvedValue(result);
  const createService = vi.fn(() => ({ run }) as unknown as DeviceService);
  const call = (input: DeviceInput, options: Partial<DeviceHandlerOptions> = {}) =>
    handleDevice(deviceInputSchema.parse(input), '/repo', {
      visionScript: '/skills/pii-vision.swift',
      createService,
      ...options,
    });
  return { run, createService, call };
}

describe('ges_device', () => {
  it('action 값마다 공통 실행기를 부른다', async () => {
    const { run, call } = setup();
    const point = { x: 1, y: 2 };
    const cases: [DeviceInput, object][] = [
      [{ action: 'list_devices' }, { type: 'list_devices' }],
      [{ action: 'read_screen' }, { type: 'read_screen' }],
      [
        { action: 'tap', label: '결제하기' },
        { type: 'tap', targetLabel: '결제하기' },
      ],
      [
        { action: 'tap', coordinates: point },
        { type: 'tap', coordinates: point },
      ],
      [
        { action: 'input_text', text: '안녕' },
        { type: 'input_text', text: '안녕' },
      ],
      [
        { action: 'swipe', from: point, to: { x: 3, y: 4 }, durationMs: 300 },
        { type: 'swipe', from: point, to: { x: 3, y: 4 }, durationMs: 300 },
      ],
      [{ action: 'back' }, { type: 'back' }],
      [{ action: 'stop' }, { type: 'stop' }],
      [
        { action: 'launch_app', appId: 'com.example.app' },
        { type: 'launch_app', appId: 'com.example.app' },
      ],
      [{ action: 'capture' }, { type: 'capture', purpose: 'default' }],
      [
        { action: 'capture', outputPath: 'shot.png' },
        { type: 'capture', purpose: 'default', outputPath: resolve('/repo/shot.png') },
      ],
      [
        { action: 'capture', purpose: 'research', slug: 'demo', captureId: 'home' },
        { type: 'capture', purpose: 'research', slug: 'demo', captureId: 'home' },
      ],
      [
        { action: 'dnd', mode: 'on' },
        { type: 'dnd', mode: 'on' },
      ],
    ];
    for (const [input, action] of cases) {
      run.mockClear();
      expect(await call({ ...input, platform: 'android', deviceId: 'emulator-1' })).toMatchObject({
        ok: true,
      });
      expect(run).toHaveBeenCalledTimes(1);
      expect(run.mock.calls[0]![0]).toEqual(action);
      expect(run.mock.calls[0]![1]).toMatchObject({
        target: { platform: 'android', deviceId: 'emulator-1' },
      });
    }
  });

  it('셋업과 점검은 공통 단계 실행을 부른다', async () => {
    const { run, call } = setup();
    const report = { target: { platform: 'android' }, device: null, steps: [], exitCode: 1 };
    const runSetup = vi.fn().mockResolvedValue({ ...report, exitCode: 0 });
    const runDoctor = vi.fn().mockResolvedValue(report);
    const target = { platform: 'android', kind: 'emulator', deviceId: 'emulator-1' } as const;

    const setupResult = await call(
      { action: 'setup', ...target },
      { setup: runSetup, doctor: runDoctor },
    );
    expect(setupResult).toMatchObject({ ok: true, action: 'setup', steps: [] });
    expect(runSetup).toHaveBeenCalledWith(target);
    expect(runDoctor).not.toHaveBeenCalled();

    const doctorResult = await call(
      { action: 'doctor', ...target },
      { setup: runSetup, doctor: runDoctor },
    );
    expect(doctorResult).toMatchObject({ ok: false, action: 'doctor' });
    expect(runDoctor).toHaveBeenCalledWith(target);
    expect(run).not.toHaveBeenCalled();
  });

  it('필요한 칸이 빠지면 기기를 부르지 않고 이유를 준다', async () => {
    const { createService, call } = setup();
    const cases: [DeviceInput, string][] = [
      [{ action: 'tap' }, 'label이나 coordinates'],
      [{ action: 'tap', label: '다음', coordinates: { x: 1, y: 1 } }, '하나만'],
      [{ action: 'input_text' }, 'text'],
      [{ action: 'swipe', from: { x: 1, y: 1 } }, 'from과 to'],
      [{ action: 'launch_app' }, 'appId'],
      [{ action: 'dnd' }, 'mode'],
      [{ action: 'capture', purpose: 'research', outputPath: 'a.png' }, 'outputPath'],
      [{ action: 'capture', slug: 'demo', captureId: 'home' }, 'purpose: "research"'],
      [{ action: 'capture', slug: 'demo' }, 'purpose: "research"'],
      [{ action: 'capture', captureId: 'home' }, 'purpose: "research"'],
      [{ action: 'setup' }, 'platform'],
    ];
    for (const [input, message] of cases) {
      const result = await call(input);
      expect(result).toMatchObject({
        ok: false,
        errors: [{ message: expect.stringContaining(message) }],
      });
    }
    expect(createService).not.toHaveBeenCalled();
  });

  it('done이 아니면 ok가 false이고 결과는 그대로 싣는다', async () => {
    const result = { action: 'tap', status: 'unknown', warnings: ['화면을 확인하세요'] };
    const { call } = setup(result);
    expect(await call({ action: 'tap', label: '다음' })).toEqual({ ok: false, ...result });
  });

  it('요청이 취소되면 하던 작업에 중단 신호를 준다', async () => {
    const { run, call } = setup();
    const controller = new AbortController();
    await call({ action: 'read_screen' }, { signal: controller.signal });
    const { signal } = run.mock.calls[0]![1] as { signal: AbortSignal };
    expect(signal.aborted).toBe(false);
    controller.abort();
    expect(signal.aborted).toBe(true);
  });

  it('서버가 꺼지면 하던 작업을 중단하고 끝나기를 기다린다', async () => {
    vi.resetModules();
    const fresh = await import('../../../src/mcp/tools/device.js');
    let cleaned = false;
    const run = vi.fn(
      (_action: unknown, { signal }: { signal: AbortSignal }) =>
        new Promise((done) => {
          signal.addEventListener('abort', () => {
            setTimeout(() => {
              cleaned = true;
              done({ status: 'not_sent', warnings: [] });
            }, 10);
          });
        }),
    );
    const pending = fresh.handleDevice({ action: 'read_screen' }, '/repo', {
      visionScript: '',
      createService: () => ({ run }) as unknown as DeviceService,
    });
    await fresh.stopDeviceWork();
    expect(cleaned).toBe(true);
    await expect(pending).resolves.toMatchObject({ ok: false });
  });
});

describe('device 캡처의 가리기 어댑터', () => {
  const PHONE = '010-1234-5678';
  const ocr = (text: string) =>
    JSON.stringify({
      width: 100,
      height: 100,
      languages: ['ko'],
      lines: [
        {
          text,
          box: { x: 0, y: 0, w: 50, h: 10 },
          confidence: 1,
          tokens: [{ start: 0, end: text.length, box: { x: 0, y: 0, w: 50, h: 10 } }],
        },
      ],
      faces: [],
      barcodes: [],
    });

  function fixture() {
    const repoRoot = tempDir();
    const workDir = tempDir();
    const inputPath = join(workDir, 'original.png');
    writeFileSync(inputPath, 'original');
    const captures = join(repoRoot, '.gestalt/research/demo/captures');
    const redact = (run: VisionRunner, ids = { slug: 'demo', captureId: 'home' }) =>
      createDeviceRedactor({ repoRoot, visionScript: '', run })({ inputPath, workDir, ...ids });
    return { inputPath, captures, redact };
  }

  it('가린 사본만 research 캡처 폴더에 둔다', async () => {
    const { captures, redact } = fixture();
    const copy = await redact(async ([command, , , output]) => {
      if (command === 'ocr') return ocr(PHONE);
      writeFileSync(output!, 'redacted');
      return '';
    });
    expect(copy).toEqual({ path: join(captures, 'home.png'), pii: 'replaced', warnings: [] });
    expect(readFileSync(copy.path, 'utf8')).toBe('redacted');
  });

  it('가릴 것이 없으면 보증이 아니라고 알린다', async () => {
    const { redact } = fixture();
    const copy = await redact(async () => ocr('다음'));
    expect(copy.pii).toBe('none');
    expect(copy.warnings.join()).toContain('보증은 아니에요');
  });

  it('같은 captureId로 다시 찍으면 거절하고 앞서 찍은 사본을 그대로 둔다', async () => {
    const { captures, redact } = fixture();
    const first = vi.fn(async () => ocr('첫 화면'));
    const { path } = await redact(first);
    writeFileSync(path, '첫 화면');
    const second = vi.fn(async () => ocr('둘째 화면'));
    await expect(redact(second)).rejects.toThrow('다른 captureId로');
    expect(second).not.toHaveBeenCalled();
    expect(readFileSync(path, 'utf8')).toBe('첫 화면');

    // 글자를 찾는 사이에 다른 작업이 같은 이름으로 저장한 경우
    const raced = join(captures, 'raced.png');
    const run = async () => {
      writeFileSync(raced, '먼저 온 것');
      return ocr('늦게 온 것');
    };
    await expect(redact(run, { slug: 'demo', captureId: 'raced' })).rejects.toThrow('captureId로');
    expect(readFileSync(raced, 'utf8')).toBe('먼저 온 것');
  });

  it('글자 인식이나 그리기가 실패하면 원본을 옮기지 않고 경로도 알리지 않는다', async () => {
    const { inputPath, captures, redact } = fixture();
    const failures: VisionRunner[] = [
      async () => {
        throw new Error(`swift ocr ${inputPath} 실패`);
      },
      async ([command]) => {
        if (command === 'ocr') return ocr(PHONE);
        throw new Error(`swift paint ${inputPath} 실패`);
      },
    ];
    for (const run of failures) {
      const error = await redact(run).then(
        () => null,
        (e: Error) => e,
      );
      expect(error?.message).toContain('가리지 못해');
      expect(error?.message).toContain('swift --version');
      expect(error?.message).not.toContain(PHONE);
      expect(error?.message).not.toContain(inputPath);
      expect(existsSync(captures)).toBe(false);
    }
  });

  it('저장 폴더를 벗어나는 이름은 글자 인식 전에 거절한다', async () => {
    const { redact } = fixture();
    const run = vi.fn();
    await expect(redact(run, { slug: '../밖', captureId: 'home' })).rejects.toThrow('slug는');
    await expect(redact(run, { slug: 'demo', captureId: '../밖' })).rejects.toThrow('captureId는');
    expect(run).not.toHaveBeenCalled();
  });

  it('글자 인식을 못 쓰는 환경이면 던진다', async () => {
    const workDir = tempDir();
    mkdirSync(workDir, { recursive: true });
    const redactor = createDeviceRedactor({
      repoRoot: tempDir(),
      visionScript: join(workDir, `${randomUUID()}.swift`),
    });
    await expect(
      redactor({ inputPath: join(workDir, 'a.png'), workDir, slug: 'demo', captureId: 'home' }),
    ).rejects.toThrow('가리지 못해');
  });
});
