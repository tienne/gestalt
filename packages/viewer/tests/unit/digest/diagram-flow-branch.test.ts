import { describe, expect, it } from 'vitest';
import {
  flowSvg,
  lintDigest,
  lintErrors,
  parseDigest,
  renderDigestMarkdown,
  walkDiagram,
  type Diagram,
} from '#viewer/digest/index.js';
import { renderDigestHtml } from '#viewer/digest/render-html.js';
import { sampleTranscript } from './fixture.js';
import {
  issuesOf,
  rawWith,
  rectsInside,
  sec,
  viewBox,
  withDiagram,
  withFigure,
} from './diagram-helpers.js';

const order: Diagram = {
  kind: 'flow',
  caption: '주문 처리',
  steps: [
    { label: '주문 접수', cite: { key: 1, from: 1, to: 1 } },
    {
      label: '재고 있음?',
      branch: { noSteps: [{ label: '발주' }, { label: '입고' }], rejoin: true },
    },
    { label: '포장' },
    {
      label: '결제 성공?',
      branch: { yes: '성공', no: '실패', noSteps: [{ label: '주문 취소' }] },
    },
    { label: '출고', cite: { key: 4, from: 4, to: 4 } },
  ],
};

describe('흐름 도식의 조건 분기', () => {
  describe('스키마', () => {
    it('분기는 아니오 단계 1~3개를 받는다', () => {
      expect(parseDigest(rawWith(order)).ok).toBe(true);
      const branchOf = (n: number) => ({
        kind: 'flow',
        steps: [
          { label: 'a', branch: { noSteps: Array.from({ length: n }, () => ({ label: 'x' })) } },
          { label: 'b' },
        ],
      });
      expect(parseDigest(rawWith(branchOf(3))).ok).toBe(true);
      expect(parseDigest(rawWith(branchOf(0))).ok).toBe(false);
      expect(parseDigest(rawWith(branchOf(4))).ok).toBe(false);
    });

    it('분기 없는 흐름은 그대로 읽힌다', () => {
      const plain = { kind: 'flow', steps: [{ label: 'a' }, { label: 'b' }] };
      expect(parseDigest(rawWith(plain)).ok).toBe(true);
    });
  });

  describe('lint', () => {
    it('정상 분기는 에러가 없다', () => {
      expect(lintErrors(lintDigest(withDiagram(order), sampleTranscript()))).toEqual([]);
    });

    it('마지막 단계의 분기는 DIAGRAM_BRANCH_LAST로 막는다', () => {
      const d = {
        kind: 'flow',
        steps: [{ label: 'a' }, { label: 'b?', branch: { noSteps: [{ label: 'c' }] } }],
      } as Diagram;
      expect(issuesOf(withDiagram(d), 'DIAGRAM_BRANCH_LAST')).toMatchObject([
        { severity: 'error', path: 'reports.0.sections.0.diagram.steps.1.branch' },
      ]);
    });

    it('조건 단계가 셋이면 DIAGRAM_BRANCH_MANY로 세 번째를 짚는다', () => {
      const b = { noSteps: [{ label: 'x' }] };
      const d = {
        kind: 'flow',
        steps: [
          { label: 'a?', branch: b },
          { label: 'b?', branch: b },
          { label: 'c?', branch: b },
          { label: 'd' },
        ],
      } as Diagram;
      expect(issuesOf(withDiagram(d), 'DIAGRAM_BRANCH_MANY')).toMatchObject([
        { severity: 'error', path: 'reports.0.sections.0.diagram.steps.2.branch' },
      ]);
    });

    it('figure 블록에서도 걸린다', () => {
      const d = {
        kind: 'flow',
        steps: [{ label: 'a' }, { label: 'b?', branch: { noSteps: [{ label: 'c' }] } }],
      } as Diagram;
      expect(issuesOf(withFigure(d), 'DIAGRAM_BRANCH_LAST')).toHaveLength(1);
    });

    it('분기 글자와 아니오 단계도 라벨 칸으로 돈다', () => {
      const paths = [...walkDiagram(order, 'd')].map((n) => n.labelPath);
      expect(paths).toContain('d.steps.1.branch.noSteps.1.label');
      expect(paths).toContain('d.steps.3.branch.yes');
      expect(paths).toContain('d.steps.3.branch.no');
    });

    it('아니오 단계 출처가 대섹션 밖이면 그 자리를 짚는다', () => {
      const d = structuredClone(order) as Extract<Diagram, { kind: 'flow' }>;
      d.steps[1]!.branch!.noSteps[0]!.cite = { key: 8, from: 8, to: 8 };
      expect(issuesOf(withDiagram(d), 'DIAGRAM_CITE_OUT_OF_SECTION')[0]!.path).toBe(
        'reports.0.sections.0.diagram.steps.1.branch.noSteps.0.cite',
      );
    });
  });

  describe('SVG', () => {
    const steps = (order as Extract<Diagram, { kind: 'flow' }>).steps;

    it('분기가 있으면 단계가 넷 이하여도 세로로 쌓는다', () => {
      const svg = flowSvg(steps.slice(0, 3), { sec });
      const { w, h } = viewBox(svg);
      expect(h).toBeGreaterThan(w / 2);
    });

    it('조건 단계는 육각형으로 그리고 aria에 조건을 싣는다', () => {
      const svg = flowSvg(steps, { sec });
      expect(svg.match(/class="dg-node dg-decision"/g)).toHaveLength(2);
      expect(svg).toMatch(
        /<g class="dg-node dg-decision"[^>]*aria-label="재고 있음\?, 조건"><title>재고 있음\?<\/title><polygon /,
      );
      expect(svg).not.toMatch(/dg-decision"[^>]*><title>[^<]*<\/title><rect/);
    });

    it('예와 아니오 글자를 분기 옆에 쓰고 기본값은 예, 아니오다', () => {
      const svg = flowSvg(steps, { sec });
      for (const t of ['예', '아니오', '성공', '실패']) expect(svg).toContain(`>${t}</text>`);
    });

    it('분기가 돌아오면 다음 단계를 아니오 단계 아래로 미룬다', () => {
      const svg = flowSvg(steps, { sec });
      const y = (label: string) =>
        +new RegExp(`<title>${label}</title><rect x="[\\d.]+" y="([\\d.]+)"`).exec(svg)![1]!;
      expect(y('입고')).toBeGreaterThan(y('발주'));
      expect(y('포장')).toBeGreaterThan(y('입고'));
    });

    it('상자가 전부 viewBox 안에 든다', () => {
      expect(rectsInside(flowSvg(steps, { sec }))).toBe(true);
    });

    it('분기 없는 흐름은 예전처럼 가로로 그린다', () => {
      const svg = flowSvg([{ label: 'a' }, { label: 'b' }], {});
      expect(svg).not.toContain('dg-decision');
      expect(viewBox(svg).h).toBe(50);
    });
  });

  describe('렌더', () => {
    it('출처 달린 조건 단계도 hover와 키보드 포커스 표시가 육각형에 걸린다', () => {
      const { html } = renderDigestHtml(withDiagram(order), sampleTranscript());
      expect(html).toContain('.dg-svg .dg-cite:focus-visible :is(rect,polygon){');
      expect(html).toContain('.dg-svg .dg-cite:hover :is(rect,polygon){');
    });

    it('목록 보기는 조건 단계에 분기 하위 목록을 단다', () => {
      const { html } = renderDigestHtml(withDiagram(order), sampleTranscript());
      expect(html).toContain('dg-decision');
      expect(html).toMatch(
        /<li>재고 있음\? \(조건\)<ul><li>예: 3단계로<\/li><li>아니오: 발주 → 입고 → 3단계로 돌아감<\/li><\/ul><\/li>/,
      );
      expect(html).toContain('<li>실패: 주문 취소 → 끝</li>');
    });

    it('마크다운은 번호 목록 아래에 분기를 들여 쓴다', () => {
      const md = renderDigestMarkdown(withDiagram(order), sampleTranscript());
      expect(md).toContain(
        '2. 재고 있음? (조건)\n   - 예: 3단계로\n   - 아니오: 발주 → 입고 → 3단계로 돌아감',
      );
      expect(md).toContain('4. 결제 성공? (조건)\n   - 성공: 5단계로\n   - 실패: 주문 취소 → 끝');
    });
  });
});
