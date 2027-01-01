import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  lines: [],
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
    ['누락된 결과 파일', undefined],
    ['빈 결과 파일', ''],
    ['잘린 JSON', ocrJson.slice(0, -1)],
    ['뒤에 다른 글자가 붙은 JSON', noisyStdout],
    ['OCR 결과 형태가 아닌 JSON', '{}'],
  ])('%s을 받으면 원본을 복사하고 unchecked 경고를 남긴다', async (_label, contents) => {
    execSwift.mockImplementation(async (_command, [_script, _action, , resultPath]) => {
      if (resultPath && contents !== undefined) writeFileSync(resultPath, contents);
      return { stdout: ocrJson, stderr: '' };
    });

    const result = await redact();

    expect(result.pii).toBe('unchecked');
    expect(result.warnings[0]).toContain('OCR');
    expect(readFileSync(result.outputPath, 'utf8')).toBe('original');
    expect(execSwift).toHaveBeenCalledTimes(1);
    const resultPath = execSwift.mock.calls[0]![1][3]!;
    expect(existsSync(dirname(resultPath))).toBe(false);
  });
});
