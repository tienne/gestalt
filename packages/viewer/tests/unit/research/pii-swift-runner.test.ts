import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { redactImageFile, swiftRunner } from '#viewer/research/pii-image.js';
import { createPiiRedactor } from '#viewer/research/pii.js';

const { execSwift } = vi.hoisted(() => ({
  execSwift:
    vi.fn<(command: string, args: string[]) => Promise<{ stdout: string; stderr: string }>>(),
}));

vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>();
  const { promisify } = await import('node:util');
  return { ...original, execFile: Object.assign(vi.fn(), { [promisify.custom]: execSwift }) };
});

const ocrJson = JSON.stringify({
  width: 100,
  height: 100,
  languages: [],
  lines: [
    {
      text: 'sample',
      box: { x: 10, y: 20, w: 30, h: 40 },
      confidence: 1,
      tokens: [],
    },
  ],
  faces: [{ x: 10, y: 20, w: 30, h: 40 }],
  barcodes: [],
});
const noisyStdout =
  ocrJson +
  'E5RT encountered an STL exception. msg = On-device compilation within a VM only supports CPU currently..';

describe('Swift OCR 결과 전달', () => {
  let dir: string;
  let inputPath: string;
  const redact = () =>
    redactImageFile({
      inputPath,
      outputBase: join(dir, 'out'),
      pii: createPiiRedactor('swift-runner-seed'),
      run: swiftRunner('pii-vision.swift'),
    });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ges-pii-test-'));
    inputPath = join(dir, 'in.png');
    writeFileSync(inputPath, 'original');
    execSwift.mockReset();
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('stdout 뒤에 로그가 붙어도 결과 파일을 읽어 치환한다', async () => {
    execSwift.mockImplementation(async (_command, [_script, action, , resultPath, outputPath]) => {
      if (action === 'ocr' && resultPath) writeFileSync(resultPath, ocrJson);
      if (action === 'paint') writeFileSync(outputPath!, 'painted');
      return { stdout: noisyStdout, stderr: '' };
    });

    const result = await redact();

    expect(result.pii).toBe('replaced');
    expect(result.warnings).toEqual([]);
    expect(readFileSync(result.outputPath, 'utf8')).toBe('painted');
    expect(execSwift.mock.calls.map(([, args]) => args[1])).toEqual(['ocr', 'paint']);
    const resultPath = execSwift.mock.calls[0]![1][3]!;
    expect(existsSync(dirname(resultPath))).toBe(false);
  });

  it.each([
    ['누락된 결과 파일', undefined, 'ENOENT'],
    ['빈 결과 파일', '', 'OCR 결과를 JSON으로 읽을 수 없다.'],
    ['잘린 JSON', ocrJson.slice(0, -1), 'OCR 결과를 JSON으로 읽을 수 없다.'],
    ['뒤에 다른 글자가 붙은 JSON', noisyStdout, 'OCR 결과를 JSON으로 읽을 수 없다.'],
    ['OCR 결과 형태가 아닌 JSON', '{}', 'OCR 결과의 형식이 올바르지 않다.'],
    ['손상된 UTF-8', Buffer.from(ocrJson.replace('"sample"', '"\xff"'), 'latin1'), /utf-8/i],
  ])('%s을 받으면 원본을 복사하고 unchecked 경고를 남긴다', async (_label, contents, reason) => {
    execSwift.mockImplementation(async (_command, [_script, _action, , resultPath]) => {
      if (resultPath && contents !== undefined) writeFileSync(resultPath, contents);
      return { stdout: ocrJson, stderr: '' };
    });

    const result = await redact();

    expect(result.pii).toBe('unchecked');
    expect(result.warnings).toEqual([expect.stringMatching(reason)]);
    expect(result.warnings[0]).not.toContain('sample');
    expect(readFileSync(result.outputPath, 'utf8')).toBe('original');
    expect(execSwift).toHaveBeenCalledTimes(1);
    const resultPath = execSwift.mock.calls[0]![1][3]!;
    expect(existsSync(dirname(resultPath))).toBe(false);
  });

  it('결과 파일이 크기 한도를 넘으면 읽지 않고 제거한다', async () => {
    execSwift.mockImplementation(async (_command, [_script, _action, , resultPath]) => {
      if (resultPath) {
        writeFileSync(resultPath, ocrJson);
        truncateSync(resultPath, 64 * 1024 * 1024 + 1);
      }
      return { stdout: ocrJson, stderr: '' };
    });

    const result = await redact();

    expect(result.pii).toBe('unchecked');
    expect(result.warnings[0]).toContain('OCR 결과가 허용 크기를 넘었다.');
    expect(readFileSync(result.outputPath, 'utf8')).toBe('original');
    expect(execSwift).toHaveBeenCalledTimes(1);
    const resultPath = execSwift.mock.calls[0]![1][3]!;
    expect(existsSync(dirname(resultPath))).toBe(false);
  });
});
