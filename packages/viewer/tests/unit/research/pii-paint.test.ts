import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  isVisionAvailable,
  redactImageFile,
  swiftRunner,
  type PaintItem,
  type VisionRunner,
} from '#viewer/research/pii-image.js';
import { createPiiRedactor } from '#viewer/research/pii.js';

const here = dirname(fileURLToPath(import.meta.url));
const vision = swiftRunner(
  resolve(here, '../../../../../plugin/skills/research/scripts/pii-vision.swift'),
);
const sample = swiftRunner(resolve(here, 'pii-leak-sample.swift'));
const dir = resolve('.gestalt-test', `pii-paint-${randomUUID()}`);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

interface RowCount {
  secret: number;
  neighbor: number;
}

/** 가짜 값의 색이 픽셀 수에 섞이지 않게 지우기만 하고 글자는 안 그린다 */
const eraseOnly: VisionRunner = async (args) => {
  if (args[0] === 'paint') {
    const plan = JSON.parse(readFileSync(args[2]!, 'utf-8')) as { items: PaintItem[] };
    writeFileSync(
      args[2]!,
      JSON.stringify({ items: plan.items.map((i) => ({ ...i, text: i.text && '' })) }),
    );
  }
  return vision(args);
};

describe.skipIf(!(await isVisionAvailable()))('실제 Vision과 paint의 픽셀', () => {
  // Vision이 머신 부하에 따라 가끔 unknownError를 낸다
  it(
    '원래 글자는 한 픽셀도 안 남고 띄어 쓴 옆 글자는 그대로다',
    { retry: 2, timeout: 120_000 },
    async () => {
      mkdirSync(dir, { recursive: true });
      const input = resolve(dir, 'in.png');
      await sample(['make', input]);
      const before = JSON.parse(await sample(['count', input])) as RowCount[];

      const result = await redactImageFile({
        inputPath: input,
        outputBase: resolve(dir, 'out'),
        pii: createPiiRedactor('paint-seed'),
        run: eraseOnly,
      });
      expect(result.warnings).toEqual([]);
      expect(result.pii).toBe('replaced');

      const after = JSON.parse(await sample(['count', result.outputPath])) as RowCount[];
      expect(before.every((r) => r.secret > 500 && r.neighbor > 500)).toBe(true);
      expect(after.map((r) => r.secret)).toEqual(before.map(() => 0));
      expect(after.map((r) => r.neighbor)).toEqual(before.map((r) => r.neighbor));
    },
  );
});
