import { describe, expect, it } from 'vitest';
import { layoutTreemap } from '#viewer/architecture/treemap-layout.js';

const BOX = { x: 0, y: 0, w: 1000, h: 440 };

const FILES = [
  { path: 'web/App.tsx', lines: 140 },
  { path: 'web/pages/Cart.tsx', lines: 260 },
  { path: 'web/pages/Checkout.tsx', lines: 310 },
  { path: 'api/server.ts', lines: 90 },
  { path: 'api/routes/order.ts', lines: 220 },
  { path: 'core/order.ts', lines: 420 },
  { path: 'core/pay.ts', lines: 280 },
  { path: 'core/money.ts', lines: 7 },
  { path: 'index.ts', lines: 12 },
];

const area = (b: { w: number; h: number }): number => b.w * b.h;

describe('트리맵 배치', () => {
  it('타일 넓이가 줄 수에 비례한다. 폴더가 달라도 줄 수당 넓이가 같다', () => {
    const layout = layoutTreemap(FILES, BOX);
    const tiles = layout.blocks.flatMap((b) => b.tiles);
    expect(tiles).toHaveLength(FILES.length);
    const total = FILES.reduce((a, f) => a + f.lines, 0);
    const perLine = area(BOX) / total;
    for (const t of tiles) {
      expect(area(t.box) / t.file.lines).toBeCloseTo(perLine, 6);
    }
  });

  it('폴더가 블록이고 파일 타일은 자기 블록 안에 있다', () => {
    const layout = layoutTreemap(FILES, BOX);
    expect(layout.blocks.map((b) => b.folder)).toEqual(['.', 'api', 'core', 'web']);
    const eps = 1e-6;
    for (const b of layout.blocks) {
      expect(b.lines).toBe(b.tiles.reduce((a, t) => a + t.file.lines, 0));
      expect(b.tiles.reduce((a, t) => a + area(t.box), 0)).toBeCloseTo(area(b.box), 6);
      for (const t of b.tiles) {
        expect(t.box.x).toBeGreaterThanOrEqual(b.box.x - eps);
        expect(t.box.y).toBeGreaterThanOrEqual(b.box.y - eps);
        expect(t.box.x + t.box.w).toBeLessThanOrEqual(b.box.x + b.box.w + eps);
        expect(t.box.y + t.box.h).toBeLessThanOrEqual(b.box.y + b.box.h + eps);
      }
    }
    const web = layout.blocks.find((b) => b.folder === 'web')!;
    expect(web.tiles.map((t) => t.file.path)).toEqual([
      'web/App.tsx',
      'web/pages/Cart.tsx',
      'web/pages/Checkout.tsx',
    ]);
  });

  it('블록이 전체 상자를 빈틈없이 채운다', () => {
    const layout = layoutTreemap(FILES, BOX);
    expect(layout.blocks.reduce((a, b) => a + area(b.box), 0)).toBeCloseTo(area(BOX), 6);
  });

  it('모노레포 패키지는 packages/<이름>까지를 폴더로 본다', () => {
    const layout = layoutTreemap(
      [
        { path: 'packages/core/src/a.ts', lines: 10 },
        { path: 'packages/core/src/b.ts', lines: 10 },
        { path: 'packages/ui/src/c.ts', lines: 10 },
      ],
      BOX,
    );
    expect(layout.blocks.map((b) => b.folder)).toEqual(['packages/core', 'packages/ui']);
  });

  it('줄 수가 0이거나 숫자가 아닌 파일은 넓이를 주지 않고 따로 돌려준다', () => {
    const layout = layoutTreemap(
      [
        { path: 'a/x.ts', lines: 10 },
        { path: 'a/empty.ts', lines: 0 },
        { path: 'a/nan.ts', lines: Number.NaN },
      ],
      BOX,
    );
    expect(layout.blocks.flatMap((b) => b.tiles.map((t) => t.file.path))).toEqual(['a/x.ts']);
    expect(layout.skipped.map((f) => f.path)).toEqual(['a/empty.ts', 'a/nan.ts']);
  });

  it('입력 순서가 달라도 같은 배치다', () => {
    const a = layoutTreemap(FILES, BOX);
    const b = layoutTreemap([...FILES].reverse(), BOX);
    expect(b).toEqual(a);
  });

  it('파일이 없으면 블록도 없다', () => {
    expect(layoutTreemap([], BOX).blocks).toEqual([]);
  });

  it('폴더 기준을 바꿀 수 있다', () => {
    const layout = layoutTreemap(FILES, BOX, { folderOf: () => 'all' });
    expect(layout.blocks).toHaveLength(1);
    expect(layout.blocks[0]!.box).toEqual(BOX);
  });
});
