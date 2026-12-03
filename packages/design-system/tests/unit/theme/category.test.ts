import { describe, expect, it } from 'vitest';
import {
  CATEGORY,
  CATEGORY_COLORS,
  categoryCssVars,
  categoryFill,
  categoryOnFill,
  categoryVar,
  PRODUCT_CATEGORY_ORDER,
} from '#design-system/theme/category.js';
import { contrastRatio } from '#design-system/theme/color.js';
import { checkCategoryContrast } from '#design-system/visual/contrast.js';

describe('범주색', () => {
  it('이름 표가 색 목록 순서와 맞는다', () => {
    expect(Object.keys(CATEGORY)).toEqual(CATEGORY_COLORS.map((c) => c.name));
    for (const [name, id] of Object.entries(CATEGORY))
      expect(CATEGORY_COLORS[id - 1]!.name).toBe(name);
  });

  it('라이트, 다크 두 벌이 바탕과 면 위에서 3:1, 채운 면 위 글자가 4.5:1을 넘는다', () => {
    expect(checkCategoryContrast()).toEqual([]);
  });

  it('제품 브릭은 예전 팔레트와 같은 면 색에 흰 글자다', () => {
    expect(PRODUCT_CATEGORY_ORDER.map(categoryFill)).toEqual([
      '#0f766e',
      '#c2410c',
      '#be185d',
      '#0369a1',
      '#4d7c0f',
      '#92400e',
      '#6d28d9',
      '#475569',
    ]);
    for (const id of PRODUCT_CATEGORY_ORDER) {
      expect(categoryOnFill(id)).toBe('#FFFFFF');
      expect(contrastRatio(categoryOnFill(id), categoryFill(id))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('라이트는 text, fill, on-fill을 다 깔고 다크는 text만 덮는다', () => {
    const light = categoryCssVars('light');
    const dark = categoryCssVars('dark');
    for (const [i, c] of CATEGORY_COLORS.entries()) {
      const id = i + 1;
      expect(light).toContain(`${categoryVar(id, 'text')}:${c.light};`);
      expect(light).toContain(`${categoryVar(id, 'fill')}:${c.fill};`);
      expect(light).toContain(`${categoryVar(id, 'on-fill')}:`);
      expect(dark).toContain(`${categoryVar(id, 'text')}:${c.dark};`);
    }
    expect(dark).not.toContain('-fill:');
  });
});
