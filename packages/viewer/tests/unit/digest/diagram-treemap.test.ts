import { describe, expect, it } from 'vitest';
import {
  lintDigest,
  lintErrors,
  parseDigest,
  renderDigestMarkdown,
  squarify,
  treemapSvg,
  walkDiagram,
  type Diagram,
} from '#viewer/digest/index.js';
import type { Box } from '#viewer/digest/svg-extended.js';
import { renderDigestHtml } from '#viewer/digest/render-html.js';
import { sampleTranscript } from './fixture.js';
import { issuesOf, rawWith, rectsInside, sec, withDiagram, withFigure } from './diagram-helpers.js';

const budget: Extract<Diagram, { kind: 'treemap' }> = {
  kind: 'treemap',
  caption: '예산 배분',
  unit: '억 원',
  items: [
    {
      label: '인건비',
      cite: { key: 1, from: 1, to: 1 },
      children: [
        { label: '개발', value: 40 },
        { label: '운영', value: 20 },
      ],
    },
    { label: '인프라', value: 25, cite: { key: 3, from: 3, to: 3 } },
    { label: '마케팅', value: 10 },
    { label: '기타', value: 5 },
  ],
};

describe('트리맵 도식', () => {
  describe('스키마', () => {
    it('묶음은 2~8개, 묶음마다 하위 항목은 8개까지 받는다', () => {
      expect(parseDigest(rawWith(budget)).ok).toBe(true);
      expect(parseDigest(rawWith({ ...budget, items: budget.items.slice(0, 1) })).ok).toBe(false);
      const nine = Array.from({ length: 9 }, () => ({ label: 'x', value: 1 }));
      expect(parseDigest(rawWith({ ...budget, items: nine })).ok).toBe(false);
      const crowded = structuredClone(budget);
      crowded.items[0]!.children = nine;
      expect(parseDigest(rawWith(crowded)).ok).toBe(false);
    });

    it('value는 0보다 큰 숫자만 받는다', () => {
      const zero = structuredClone(budget);
      zero.items[1]!.value = 0;
      expect(parseDigest(rawWith(zero)).ok).toBe(false);
    });

    it('Infinity는 막고 큰 유한값은 받는다', () => {
      const inf = structuredClone(budget);
      inf.items[1]!.value = JSON.parse('1e400') as number;
      expect(parseDigest(rawWith(inf)).ok).toBe(false);
      const kid = structuredClone(budget);
      kid.items[0]!.children![0]!.value = JSON.parse('1e400') as number;
      expect(parseDigest(rawWith(kid)).ok).toBe(false);
      const big = structuredClone(budget);
      big.items[1]!.value = 3000000000000;
      expect(parseDigest(rawWith(big)).ok).toBe(true);
    });
  });

  describe('lint', () => {
    it('정상 트리맵은 에러가 없다', () => {
      expect(lintErrors(lintDigest(withDiagram(budget), sampleTranscript()))).toEqual([]);
    });

    it('value도 children도 없는 묶음은 DIAGRAM_TREEMAP_VALUE로 막는다', () => {
      const d = structuredClone(budget);
      delete d.items[2]!.value;
      expect(issuesOf(withDiagram(d), 'DIAGRAM_TREEMAP_VALUE')).toMatchObject([
        { severity: 'error', path: 'reports.0.sections.0.diagram.items.2.value' },
      ]);
    });

    it('묶음 value와 하위 합이 다르면 DIAGRAM_TREEMAP_SUM으로 경고한다', () => {
      const d = structuredClone(budget);
      d.items[0]!.value = 70;
      expect(issuesOf(withDiagram(d), 'DIAGRAM_TREEMAP_SUM')).toMatchObject([
        { severity: 'warning', path: 'reports.0.sections.0.diagram.items.0.value' },
      ]);
      d.items[0]!.value = 60;
      expect(issuesOf(withDiagram(d), 'DIAGRAM_TREEMAP_SUM')).toEqual([]);
    });

    it('하위 합이 숫자 범위를 넘으면 DIAGRAM_VALUE_OVERFLOW로 막는다', () => {
      const d = structuredClone(budget);
      d.items[0]!.children = [
        { label: 'a', value: 1e308 },
        { label: 'b', value: 1e308 },
      ];
      expect(issuesOf(withDiagram(d), 'DIAGRAM_VALUE_OVERFLOW')).toMatchObject([
        { severity: 'error', path: 'reports.0.sections.0.diagram.items.0.children' },
      ]);
    });

    it('묶음 값을 모두 더한 합이 숫자 범위를 넘으면 DIAGRAM_VALUE_OVERFLOW로 한 번 막는다', () => {
      const d = structuredClone(budget);
      d.items = [
        { label: 'a', value: 1e308 },
        { label: 'b', value: 1e308 },
      ];
      expect(issuesOf(withDiagram(d), 'DIAGRAM_VALUE_OVERFLOW')).toMatchObject([
        { severity: 'error', path: 'reports.0.sections.0.diagram.items' },
      ]);
    });

    it('하위 합 경고 메시지에 부동소수 잡음이 안 나간다', () => {
      const d = structuredClone(budget);
      d.items[0]!.value = 1;
      d.items[0]!.children = [
        { label: 'a', value: 0.1 },
        { label: 'b', value: 0.2 },
      ];
      const [issue] = issuesOf(withDiagram(d), 'DIAGRAM_TREEMAP_SUM');
      expect(issue!.message).toContain('하위 합 0.3이');
    });

    it('칸이 24개를 넘으면 DIAGRAM_SIZE로 막는다', () => {
      const kids = Array.from({ length: 8 }, (_, k) => ({ label: `x${k}`, value: 1 }));
      const d = {
        ...budget,
        items: Array.from({ length: 4 }, (_, k) => ({ label: `g${k}`, children: kids })),
      };
      expect(issuesOf(withDiagram(d), 'DIAGRAM_SIZE')).toMatchObject([
        { severity: 'error', path: 'reports.0.sections.0.diagram.items' },
      ]);
    });

    it('figure 블록에서도 걸린다', () => {
      const d = structuredClone(budget);
      delete d.items[3]!.value;
      expect(issuesOf(withFigure(d), 'DIAGRAM_TREEMAP_VALUE')).toHaveLength(1);
    });

    it('묶음과 하위 항목이 라벨 칸으로 돈다', () => {
      const paths = [...walkDiagram(budget, 'd')].map((n) => n.labelPath);
      expect(paths).toContain('d.items.0.label');
      expect(paths).toContain('d.items.0.children.1.label');
    });
  });

  describe('squarify', () => {
    const box = { x: 0, y: 0, w: 400, h: 200 };
    const cells = squarify([50, 30, 15, 5], box);

    it('칸 면적이 값에 비례하고 전체 면적을 다 채운다', () => {
      const areas = cells.map((c) => c.w * c.h);
      expect(areas.reduce((a, b) => a + b, 0)).toBeCloseTo(400 * 200);
      expect(areas[0]! / areas[1]!).toBeCloseTo(50 / 30);
    });

    it('칸끼리 겹치지 않고 상자 밖으로 안 나간다', () => {
      for (const c of cells) {
        expect(c.x).toBeGreaterThanOrEqual(-0.01);
        expect(c.x + c.w).toBeLessThanOrEqual(400.01);
        expect(c.y + c.h).toBeLessThanOrEqual(200.01);
      }
      for (const [i, a] of cells.entries()) {
        for (const b of cells.slice(i + 1)) {
          const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
          const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
          expect(ox <= 0.01 || oy <= 0.01).toBe(true);
        }
      }
    });

    it.each([
      ['합이 숫자 범위를 넘는 값', [Number.MAX_VALUE, Number.MAX_VALUE]],
      ['합이 0인 값', [0, 0]],
    ])('%s은 NaN 없이 빈 칸으로 돌려준다', (_, values) => {
      const out = squarify(values, box);
      expect(out).toHaveLength(2);
      for (const c of out) {
        expect(c.w).toBe(0);
        expect(c.h).toBe(0);
        for (const v of [c.x, c.y, c.w, c.h]) expect(Number.isNaN(v)).toBe(false);
      }
    });
  });

  describe('squarify 누적 계산', () => {
    // 행을 매번 다시 훑는 기준 구현. 누적 계산이 같은 배치를 내는지 견주는 데 쓴다
    function squarifyByRescan(values: number[], box: Box): Box[] {
      const out: Box[] = values.map(() => ({ x: box.x, y: box.y, w: 0, h: 0 }));
      const total = values.reduce((a, b) => a + b, 0);
      if (!Number.isFinite(total) || total <= 0) return out;
      const scale = (box.w * box.h) / total;
      const order = values.map((_, i) => i).sort((a, b) => values[b]! - values[a]!);
      let rest = { ...box };
      const area = (row: number[]) => row.reduce((a, i) => a + values[i]! * scale, 0);
      const worst = (row: number[], side: number) => {
        const s = area(row);
        const areas = row.map((i) => values[i]! * scale);
        return Math.max(
          (side * side * Math.max(...areas)) / (s * s),
          (s * s) / (side * side * Math.min(...areas)),
        );
      };
      const lay = (row: number[]) => {
        const s = area(row);
        if (rest.w >= rest.h) {
          const cw = s / rest.h;
          let y = rest.y;
          for (const i of row) {
            const h = (values[i]! * scale) / cw;
            out[i] = { x: rest.x, y, w: cw, h };
            y += h;
          }
          rest = { x: rest.x + cw, y: rest.y, w: rest.w - cw, h: rest.h };
        } else {
          const rh = s / rest.w;
          let x = rest.x;
          for (const i of row) {
            const w = (values[i]! * scale) / rh;
            out[i] = { x, y: rest.y, w, h: rh };
            x += w;
          }
          rest = { x: rest.x, y: rest.y + rh, w: rest.w, h: rest.h - rh };
        }
      };
      let row: number[] = [];
      for (const i of order) {
        const side = Math.min(rest.w, rest.h);
        if (row.length === 0 || worst([...row, i], side) <= worst(row, side)) {
          row.push(i);
        } else {
          lay(row);
          row = [i];
        }
      }
      if (row.length) lay(row);
      return out;
    }

    // 시드를 고정한 의사 난수라 돌 때마다 같은 입력이다
    function seeded(seed: number): () => number {
      let x = seed;
      return () => {
        x = (x * 1103515245 + 12345) % 2147483648;
        return x / 2147483648;
      };
    }

    it('행 전체를 다시 훑는 기준 구현과 같은 배치를 낸다', () => {
      const rand = seeded(7);
      const boxes: Box[] = [
        { x: 0, y: 0, w: 400, h: 200 },
        { x: 10, y: 20, w: 120, h: 480 },
        { x: 0, y: 0, w: 300, h: 300 },
      ];
      for (let round = 0; round < 60; round++) {
        const n = 1 + Math.floor(rand() * 120);
        const values = Array.from({ length: n }, () =>
          rand() < 0.2 ? 1 + Math.floor(rand() * 5) : Math.round(rand() * 5000) + 1,
        );
        for (const box of boxes)
          expect(squarify(values, box)).toEqual(squarifyByRescan(values, box));
      }
    });

    it('칸이 수십만 개여도 인자 펼침 한도에 걸리지 않는다', () => {
      const values = new Array<number>(300_000).fill(1);
      const out = squarify(values, { x: 0, y: 0, w: 1000, h: 1000 });
      expect(out).toHaveLength(300_000);
      expect(out.every((c) => Number.isFinite(c.w) && Number.isFinite(c.h))).toBe(true);
    });
  });

  describe('SVG', () => {
    const svg = treemapSvg(budget.items, budget.unit, { sec }, '예산 트리맵');

    it('하위 항목이 있는 묶음은 테두리와 머리 글자를 두고 그 안에 하위 칸을 놓는다', () => {
      expect(svg).toMatch(/class="dg-node dg-tgroup dg-s1 dg-cite"/);
      expect(svg).toContain('>인건비 60억 원</text>');
      expect(svg.match(/class="dg-node dg-tcell dg-s1"/g)).toHaveLength(2);
    });

    it('값은 적힌 숫자에 단위만 붙이고 aria와 title에 싣는다', () => {
      expect(svg).toMatch(/aria-label="인프라, 0분 15초로 이동, 25억 원"/);
      expect(svg).toContain('<title>마케팅, 10억 원</title>');
      expect(svg).not.toMatch(/%/);
    });

    it('작은 칸은 숫자를 자르지 않고 뺀다', () => {
      const tiny = treemapSvg(
        [
          { label: '큰 항목', value: 9990 },
          { label: '작은 항목', value: 12345 / 1000 },
        ],
        '명',
        {},
      );
      expect(tiny).not.toMatch(/>[\d.]+…/);
      expect(tiny).toContain('<title>작은 항목, 12.345명</title>');
    });

    it('하위 합은 부동소수 잡음을 걷고 원래 큰 값은 그대로 둔다', () => {
      const sum = treemapSvg(
        [
          {
            label: '묶음',
            children: [
              { label: 'a', value: 0.1 },
              { label: 'b', value: 0.2 },
            ],
          },
          { label: '큰 값', value: 1234567890123 },
        ],
        '',
        {},
      );
      expect(sum).toContain('<title>묶음, 0.3');
      expect(sum).toMatch(/aria-label="묶음, 0\.3/);
      expect(sum).not.toContain('0.30000000000000004');
      expect(sum).toContain('<title>큰 값, 1234567890123</title>');
    });

    it('묶음 칸이 작아 못 그린 하위 항목은 title과 aria에 적는다', () => {
      const small = treemapSvg(
        [
          { label: '큰 항목', value: 990 },
          {
            label: '작은 묶음',
            children: [
              { label: '갑', value: 6, cite: { key: 1, from: 1, to: 1 } },
              { label: '을', value: 4 },
            ],
          },
        ],
        '명',
        { sec },
      );
      expect(small).not.toContain('<title>갑, 6명</title>');
      expect(small).toContain(
        '<title>작은 묶음, 10명, 하위 2개: 갑 6명(출처 있음), 을 4명</title>',
      );
      expect(small).toMatch(/aria-label="작은 묶음, 10명, 하위 2개: 갑 6명\(출처 있음\), 을 4명"/);
      expect(small).not.toMatch(/>10명, 하위/);
    });

    it('lint 없이 넘치는 값이 들어와도 좌표에 NaN이 안 나온다', () => {
      const out = treemapSvg(
        [
          { label: 'a', value: 1e308 },
          { label: 'b', value: 1e308 },
        ],
        '',
        {},
      );
      expect(out).not.toContain('NaN');
    });

    it('색은 계열색 클래스로만 칠한다', () => {
      expect(svg).not.toMatch(/#[0-9a-f]{3,6}\b/i);
      expect(svg).toMatch(/dg-s4/);
    });

    it('상자가 전부 viewBox 안에 든다', () => {
      expect(rectsInside(svg)).toBe(true);
    });
  });

  describe('렌더', () => {
    it('목록 보기는 묶음과 하위 항목 뒤에 값을 적는다', () => {
      const { html } = renderDigestHtml(withDiagram(budget), sampleTranscript());
      expect(html).toContain('dg-treemap');
      expect(html).toContain('인건비 (60억 원)');
      expect(html).toMatch(/<li>개발 \(40억 원\)<\/li>/);
    });

    it('목록 보기의 묶음 합도 부동소수 잡음을 걷는다', () => {
      const d = structuredClone(budget);
      d.items[0]!.children = [
        { label: '개발', value: 0.1 },
        { label: '운영', value: 0.2 },
      ];
      const { html } = renderDigestHtml(withDiagram(d), sampleTranscript());
      expect(html).toContain('인건비 (0.3억 원)');
      expect(html).not.toContain('0.30000000000000004');
    });

    it('마크다운은 같은 트리를 들여쓴 목록으로 낸다', () => {
      const md = renderDigestMarkdown(withDiagram(budget), sampleTranscript());
      expect(md).toMatch(/- 인건비 \(60억 원\).*\n {2}- 개발 \(40억 원\)/);
      expect(md).toContain('- 기타 (5억 원)');
    });
  });
});
