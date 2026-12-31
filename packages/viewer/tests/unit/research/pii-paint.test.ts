import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  isVisionAvailable,
  planRedaction,
  redactImageFile,
  swiftRunner,
  type OcrResult,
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

/** Vision은 머신 부하에 따라 가끔 unknownError를 낸다. 픽셀 단언까지 다시 돌지 않게 읽기만 다시 부른다 */
async function readAgain(args: string[], left = 2): Promise<string> {
  try {
    return await vision(args);
  } catch (error) {
    if (left === 0) throw error;
    return readAgain(args, left - 1);
  }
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
  return args[0] === 'ocr' ? readAgain(args) : vision(args);
};

// macOS에서만 돌고 PR CI의 macOS 작업에는 안 들어 있다. pii-vision.swift를 고치면 맥에서 직접 돌린다
describe.skipIf(!(await isVisionAvailable()))('실제 Vision과 paint의 픽셀', () => {
  const input = resolve(dir, 'in.png');
  const count = async (path: string) => JSON.parse(await sample(['count', path])) as RowCount[];

  beforeAll(async () => {
    mkdirSync(dir, { recursive: true });
    await sample(['make', input]);
  }, 60_000);

  it('원래 글자는 한 픽셀도 안 남고 띄어 쓴 옆 글자는 그대로다', { timeout: 120_000 }, async () => {
    const before = await count(input);
    const result = await redactImageFile({
      inputPath: input,
      outputBase: resolve(dir, 'out'),
      pii: createPiiRedactor('paint-seed'),
      run: eraseOnly,
    });
    expect(result.warnings).toEqual([]);
    expect(result.pii).toBe('replaced');

    const after = await count(result.outputPath);
    expect(before.every((r) => r.secret > 500 && r.neighbor > 500)).toBe(true);
    expect(after.map((r) => r.secret)).toEqual(before.map(() => 0));
    expect(after.map((r) => r.neighbor)).toEqual(before.map((r) => r.neighbor));
  });

  it('밑줄과 버튼 면 표본이 노린 모양으로 읽힌다', { timeout: 60_000 }, async () => {
    const ocr = JSON.parse(await readAgain(['ocr', input])) as OcrResult;
    const rowOf = (box: { y: number }) => Math.floor(box.y / 110);

    // 마지막 글자와 버튼 면이 한 덩어리가 안 되면 이 줄은 아무것도 확인하지 못한다
    const face = ocr.lines.find((l) => rowOf(l.box) === 10);
    expect(face?.ink?.some((p) => p.x <= 470 && p.x + p.w >= 500)).toBe(true);

    // 밑줄이 두 단어를 이어도 단어 사이를 찾았으면 다음 단어(430) 앞에서 멈춘다
    const { items } = planRedaction(ocr, createPiiRedactor('paint-seed'));
    const underlined = items.find((i) => rowOf(i.box) === 8 && i.box.x < 200);
    const { x, w } = underlined!.cover!;
    expect(x + w).toBeLessThan(425);
  });

  it('덮는 칸이 앞 항목과 겹쳐도 앞 항목의 가짜 값이 안 잘린다', { timeout: 120_000 }, async () => {
    // 표본 첫 줄의 전화번호와 이메일 자리다. 이메일을 지울 칸이 전화번호 끝 절반과 겹친다
    const phone: PaintItem = {
      type: 'text',
      text: '010-0000-0000',
      box: { x: 118, y: 40, w: 302, h: 46 },
      cover: { x: 110, y: 30, w: 316, h: 66 },
    };
    const mail: PaintItem = {
      type: 'text',
      text: '',
      box: { x: 430, y: 40, w: 370, h: 46 },
      cover: { x: 280, y: 30, w: 520, h: 66 },
    };
    const paint = async (name: string, items: PaintItem[]) => {
      const plan = resolve(dir, `${name}.json`);
      const out = resolve(dir, `${name}.png`);
      writeFileSync(plan, JSON.stringify({ items }));
      await vision(['paint', input, plan, out]);
      return (await count(out))[0]!;
    };
    const alone = await paint('alone', [phone]);
    const both = await paint('both', [phone, mail]);
    expect(alone.secret).toBeGreaterThan(500);
    expect(both).toEqual({ secret: alone.secret, neighbor: 0 });
  });

  it('칩 밖까지 덮어도 칩 색으로 지운다', { timeout: 60_000 }, async () => {
    const chip = resolve(dir, 'chip.png');
    const plan = resolve(dir, 'chip.json');
    const out = resolve(dir, 'chip-out.png');
    const cover = { x: 90, y: 20, w: 340, h: 80 };
    const item: PaintItem = {
      type: 'text',
      text: '',
      box: { x: 110, y: 40, w: 300, h: 40 },
      cover,
    };
    await sample(['chip', chip]);
    writeFileSync(plan, JSON.stringify({ items: [item] }));
    await vision(['paint', chip, plan, out]);
    expect(await count(out)).toEqual([{ secret: 0, neighbor: cover.w * cover.h }]);
  });
});
