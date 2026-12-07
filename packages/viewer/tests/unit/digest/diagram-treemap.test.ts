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

    it('마크다운은 같은 트리를 들여쓴 목록으로 낸다', () => {
      const md = renderDigestMarkdown(withDiagram(budget), sampleTranscript());
      expect(md).toMatch(/- 인건비 \(60억 원\).*\n {2}- 개발 \(40억 원\)/);
      expect(md).toContain('- 기타 (5억 원)');
    });
  });
});
