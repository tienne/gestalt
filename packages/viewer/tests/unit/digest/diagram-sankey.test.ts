import { describe, expect, it } from 'vitest';
import {
  lintDigest,
  lintErrors,
  parseDigest,
  renderDigestMarkdown,
  sankeyColumns,
  sankeyNodeValue,
  sankeySvg,
  walkDiagram,
  type Diagram,
} from '#viewer/digest/index.js';
import { renderDigestHtml } from '#viewer/digest/render-html.js';
import { sampleTranscript } from './fixture.js';
import { issuesOf, rawWith, rectsInside, sec, withDiagram, withFigure } from './diagram-helpers.js';

const funnel: Extract<Diagram, { kind: 'sankey' }> = {
  kind: 'sankey',
  caption: '가입 경로',
  unit: '명',
  nodes: [
    { label: '검색', cite: { key: 1, from: 1, to: 1 } },
    { label: '추천' },
    { label: '가입' },
    { label: '이탈' },
  ],
  links: [
    { from: 0, to: 2, value: 60 },
    { from: 0, to: 3, value: 40 },
    { from: 1, to: 2, value: 30 },
    { from: 1, to: 3, value: 10 },
  ],
};

describe('생키 도식', () => {
  describe('스키마', () => {
    it('노드는 2~12개, 흐름은 1~20개를 받는다', () => {
      expect(parseDigest(rawWith(funnel)).ok).toBe(true);
      expect(parseDigest(rawWith({ ...funnel, nodes: funnel.nodes.slice(0, 1) })).ok).toBe(false);
      expect(parseDigest(rawWith({ ...funnel, links: [] })).ok).toBe(false);
      const many = Array.from({ length: 21 }, () => ({ from: 0, to: 2, value: 1 }));
      expect(parseDigest(rawWith({ ...funnel, links: many })).ok).toBe(false);
    });

    it('value는 0보다 큰 숫자만 받는다', () => {
      const zero = structuredClone(funnel);
      zero.links[0]!.value = 0;
      expect(parseDigest(rawWith(zero)).ok).toBe(false);
    });

    it('Infinity는 막고 큰 유한값은 받는다', () => {
      const inf = structuredClone(funnel);
      inf.links[0]!.value = JSON.parse('1e400') as number;
      expect(parseDigest(rawWith(inf)).ok).toBe(false);
      const big = structuredClone(funnel);
      big.links[0]!.value = 3000000000000;
      expect(parseDigest(rawWith(big)).ok).toBe(true);
    });
  });

  describe('lint', () => {
    it('정상 생키는 에러도 경고도 없다', () => {
      const issues = lintDigest(withDiagram(funnel), sampleTranscript()).filter((i) =>
        i.code.startsWith('DIAGRAM_SANKEY'),
      );
      expect(issues).toEqual([]);
      expect(lintErrors(lintDigest(withDiagram(funnel), sampleTranscript()))).toEqual([]);
    });

    it('없는 노드나 제자리로 돌아오는 흐름은 DIAGRAM_SANKEY_NODE로 막는다', () => {
      const d = structuredClone(funnel);
      d.links[1]!.to = 7;
      d.links[2]!.to = 1;
      expect(issuesOf(withDiagram(d), 'DIAGRAM_SANKEY_NODE')).toMatchObject([
        { severity: 'error', path: 'reports.0.sections.0.diagram.links.1.to' },
        { severity: 'error', path: 'reports.0.sections.0.diagram.links.2.to' },
      ]);
    });

    it('없는 노드로 제자리를 가리키면 자기 순환보다 없는 노드로 알린다', () => {
      const d = structuredClone(funnel);
      d.links[0] = { from: 9, to: 9, value: 1 };
      const [issue] = issuesOf(withDiagram(d), 'DIAGRAM_SANKEY_NODE');
      expect(issue).toMatchObject({ path: 'reports.0.sections.0.diagram.links.0.from' });
      expect(issue!.message).toContain('없는 노드 9번');
    });

    it('노드에 들고 나는 합이 숫자 범위를 넘으면 DIAGRAM_VALUE_OVERFLOW로 막는다', () => {
      const d = structuredClone(funnel);
      d.links[0]!.value = 1e308;
      d.links[1]!.value = 1e308;
      expect(issuesOf(withDiagram(d), 'DIAGRAM_VALUE_OVERFLOW')).toMatchObject([
        { severity: 'error', path: 'reports.0.sections.0.diagram.nodes.0' },
      ]);
    });

    it('같은 열 노드의 흐름을 더한 합이 숫자 범위를 넘으면 DIAGRAM_VALUE_OVERFLOW로 한 번 막는다', () => {
      const d = structuredClone(funnel);
      d.links = [
        { from: 0, to: 2, value: 1e308 },
        { from: 1, to: 3, value: 1e308 },
      ];
      expect(issuesOf(withDiagram(d), 'DIAGRAM_VALUE_OVERFLOW')).toMatchObject([
        { severity: 'error', path: 'reports.0.sections.0.diagram.links' },
      ]);
    });

    it('흐름이 돌면 DIAGRAM_SANKEY_CYCLE로 막는다', () => {
      const d = structuredClone(funnel);
      d.links.push({ from: 2, to: 0, value: 5 });
      expect(issuesOf(withDiagram(d), 'DIAGRAM_SANKEY_CYCLE')).toMatchObject([
        { severity: 'error', path: 'reports.0.sections.0.diagram.links' },
      ]);
    });

    it('흐름이 안 닿는 노드는 DIAGRAM_SANKEY_ORPHAN으로 경고한다', () => {
      const d = structuredClone(funnel);
      d.nodes.push({ label: '광고' });
      expect(issuesOf(withDiagram(d), 'DIAGRAM_SANKEY_ORPHAN')).toMatchObject([
        { severity: 'warning', path: 'reports.0.sections.0.diagram.nodes.4' },
      ]);
    });

    it('5열 이상 이어지면 DIAGRAM_SANKEY_DEEP으로 경고한다', () => {
      const chain: Extract<Diagram, { kind: 'sankey' }> = {
        kind: 'sankey',
        caption: '단계',
        nodes: ['a', 'b', 'c', 'd', 'e'].map((label) => ({ label })),
        links: [0, 1, 2, 3].map((i) => ({ from: i, to: i + 1, value: 1 })),
      };
      expect(issuesOf(withDiagram(chain), 'DIAGRAM_SANKEY_DEEP')).toHaveLength(1);
      chain.nodes.pop();
      chain.links.pop();
      expect(issuesOf(withDiagram(chain), 'DIAGRAM_SANKEY_DEEP')).toEqual([]);
    });

    it('figure 블록에서도 걸린다', () => {
      const d = structuredClone(funnel);
      d.links[0]!.from = 9;
      expect(issuesOf(withFigure(d), 'DIAGRAM_SANKEY_NODE')).toHaveLength(1);
    });

    it('노드가 라벨 칸으로 돈다', () => {
      const paths = [...walkDiagram(funnel, 'd')].map((n) => n.labelPath);
      expect(paths).toEqual([
        'd.nodes.0.label',
        'd.nodes.1.label',
        'd.nodes.2.label',
        'd.nodes.3.label',
      ]);
    });
  });

  describe('열 배치', () => {
    it('출발 노드는 첫 열, 들어오기만 하는 노드는 마지막 열에 둔다', () => {
      expect(sankeyColumns(4, funnel.links)).toEqual([0, 0, 1, 1]);
      const skip = [
        { from: 0, to: 1, value: 1 },
        { from: 1, to: 2, value: 1 },
        { from: 0, to: 3, value: 1 },
      ];
      expect(sankeyColumns(4, skip)).toEqual([0, 1, 2, 2]);
    });

    it('노드 양은 부동소수 합 잡음을 걷는다', () => {
      const links = [
        { from: 0, to: 1, value: 0.1 },
        { from: 0, to: 1, value: 0.2 },
      ];
      expect(sankeyNodeValue(0, links)).toBe(0.3);
    });

    it('노드 크기는 들어온 양과 나간 양 중 큰 쪽이다', () => {
      expect(sankeyNodeValue(0, funnel.links)).toBe(100);
      expect(sankeyNodeValue(2, funnel.links)).toBe(90);
    });
  });

  describe('SVG', () => {
    const svg = sankeySvg(funnel.nodes, funnel.links, funnel.unit, { sec }, '가입 생키');

    it('흐름마다 띠 하나를 출발 노드 계열색으로 그린다', () => {
      expect(svg.match(/class="dg-ribbon dg-s\d"/g)).toHaveLength(4);
      expect(svg).toContain('<title>검색 → 가입: 60명</title>');
      expect(svg).toMatch(/class="dg-ribbon dg-s2"[^>]*><title>추천 → 가입/);
    });

    it('노드 막대 높이가 양에 비례한다', () => {
      const heights = [
        ...svg.matchAll(/class="dg-node dg-snode[^"]*"[\s\S]*?<rect[^>]* height="([\d.]+)"/g),
      ].map((m) => Number(m[1]));
      expect(heights).toHaveLength(4);
      expect(heights[0]! / heights[1]!).toBeCloseTo(100 / 40, 1);
    });

    it('노드에 aria와 출처 링크가 붙는다', () => {
      expect(svg).toContain('aria-label="검색, 0분 5초로 이동, 100명"');
      expect(svg).toContain('aria-label="추천, 40명"');
      expect(svg).toMatch(/class="dg-node dg-snode dg-s1 dg-cite"/);
    });

    it('도착만 하는 노드는 계열색 대신 중립색이다', () => {
      expect(svg.match(/class="dg-node dg-snode dg-sink"/g)).toHaveLength(2);
    });

    it('색은 계열색 클래스로만 칠한다', () => {
      expect(svg).not.toMatch(/#[0-9a-f]{3,6}\b/i);
    });

    it('상자가 전부 viewBox 안에 든다', () => {
      expect(rectsInside(svg)).toBe(true);
    });
  });

  describe('렌더', () => {
    it('목록 보기는 흐름마다 출발 → 도착과 양을 적는다', () => {
      const { html } = renderDigestHtml(withDiagram(funnel), sampleTranscript());
      expect(html).toContain('dg-sankey');
      expect(html).toContain('<li>검색 → 가입 <b>60명</b></li>');
    });

    it('마크다운은 출발, 도착, 양 표로 낸다', () => {
      const md = renderDigestMarkdown(withDiagram(funnel), sampleTranscript());
      expect(md).toContain('| 출발 | 도착 | 양 |');
      expect(md).toContain('| 추천 | 이탈 | 10명 |');
    });
  });
});
