import { describe, expect, it } from 'vitest';
import {
  lintDigest,
  lintErrors,
  parseDigest,
  renderDigestMarkdown,
  swimlaneColumns,
  swimlaneSvg,
  walkDiagram,
  type Diagram,
} from '#viewer/digest/index.js';
import { renderDigestHtml } from '#viewer/digest/render-html.js';
import { sampleTranscript } from './fixture.js';
import { issuesOf, rawWith, rectsInside, sec, withDiagram, withFigure } from './diagram-helpers.js';

const review: Extract<Diagram, { kind: 'swimlane' }> = {
  kind: 'swimlane',
  caption: '코드 리뷰',
  lanes: ['작성자', '리뷰어'],
  steps: [
    { label: 'PR 생성', lane: 0, cite: { key: 1, from: 1, to: 1 } },
    { label: '리뷰', lane: 1 },
    { label: '수정', lane: 0 },
    { label: '재수정', lane: 0 },
    { label: '승인', lane: 1, cite: { key: 3, from: 3, to: 3 } },
  ],
};

describe('스윔레인 도식', () => {
  describe('스키마', () => {
    it('줄은 2~5개, 단계는 2~10개를 받는다', () => {
      expect(parseDigest(rawWith(review)).ok).toBe(true);
      expect(parseDigest(rawWith({ ...review, lanes: ['하나'] })).ok).toBe(false);
      const many = Array.from({ length: 11 }, () => ({ label: 'x', lane: 0 }));
      expect(parseDigest(rawWith({ ...review, steps: many })).ok).toBe(false);
    });

    it('lane은 0 이상 정수만 받는다', () => {
      const bad = {
        ...review,
        steps: [
          { label: 'a', lane: -1 },
          { label: 'b', lane: 1.5 },
        ],
      };
      expect(parseDigest(rawWith(bad)).ok).toBe(false);
    });
  });

  describe('lint', () => {
    it('정상 스윔레인은 에러가 없다', () => {
      expect(lintErrors(lintDigest(withDiagram(review), sampleTranscript()))).toEqual([]);
    });

    it('없는 줄을 가리키면 DIAGRAM_LANE_UNKNOWN으로 그 단계를 짚는다', () => {
      const d = structuredClone(review);
      d.steps[2]!.lane = 3;
      expect(issuesOf(withDiagram(d), 'DIAGRAM_LANE_UNKNOWN')).toMatchObject([
        { severity: 'error', path: 'reports.0.sections.0.diagram.steps.2.lane' },
      ]);
    });

    it('단계 없는 줄은 DIAGRAM_LANE_EMPTY로 경고한다', () => {
      const d = { ...review, lanes: [...review.lanes, '디자이너'] };
      expect(issuesOf(withDiagram(d), 'DIAGRAM_LANE_EMPTY')).toMatchObject([
        { severity: 'warning', path: 'reports.0.sections.0.diagram.lanes.2' },
      ]);
    });

    it('figure 블록에서도 걸린다', () => {
      const d = structuredClone(review);
      d.steps[0]!.lane = 4;
      expect(issuesOf(withFigure(d), 'DIAGRAM_LANE_UNKNOWN')).toHaveLength(1);
    });

    it('줄 이름과 단계가 라벨 칸으로 돈다', () => {
      const paths = [...walkDiagram(review, 'd')].map((n) => n.labelPath);
      expect(paths).toContain('d.lanes.1');
      expect(paths).toContain('d.steps.4.label');
    });
  });

  describe('SVG', () => {
    const svg = swimlaneSvg(review.lanes, review.steps, { sec }, '리뷰 스윔레인');

    it('줄만 바뀌면 같은 열에 쌓고 같은 줄에 머물거나 방향이 꺾이면 다음 열로 간다', () => {
      expect(swimlaneColumns(review.steps)).toEqual([0, 0, 1, 2, 2]);
      const down = [0, 1, 2, 2, 1, 0, 1].map((lane) => ({ lane }));
      expect(swimlaneColumns(down)).toEqual([0, 0, 0, 1, 1, 1, 2]);
    });

    it('단계는 맡은 줄 높이에 놓이고 순서대로 오른쪽으로 간다', () => {
      const box = (label: string) => {
        const m = new RegExp(`<title>${label}</title><rect x="([\\d.]+)" y="([\\d.]+)"`).exec(svg)!;
        return { x: +m[1]!, y: +m[2]! };
      };
      expect(box('리뷰').y).toBeGreaterThan(box('PR 생성').y);
      expect(box('수정').y).toBe(box('PR 생성').y);
      expect(box('리뷰').x).toBe(box('PR 생성').x);
      expect(box('수정').x).toBeGreaterThan(box('리뷰').x);
      expect(box('재수정').x).toBeGreaterThan(box('수정').x);
    });

    it('줄 이름을 왼쪽에 쓰고 단계 aria에 맡은 줄을 싣는다', () => {
      expect(svg).toContain('>작성자</text>');
      expect(svg).toContain('>리뷰어</text>');
      expect(svg).toMatch(/aria-label="리뷰, 리뷰어 담당"/);
      expect(svg).toMatch(/aria-label="PR 생성, 0분 5초로 이동, 작성자 담당"/);
    });

    it('줄이 바뀌면 꺾인 화살표로 잇는다', () => {
      expect(svg).toMatch(/<path d="M[\d.]+ [\d.]+H[\d.]+V[\d.]+H[\d.]+"/);
    });

    it('상자가 전부 viewBox 안에 든다', () => {
      expect(rectsInside(svg)).toBe(true);
    });
  });

  describe('렌더', () => {
    it('목록 보기는 단계 앞에 줄 이름을 적는다', () => {
      const { html } = renderDigestHtml(withDiagram(review), sampleTranscript());
      expect(html).toContain('dg-swimlane');
      expect(html).toMatch(/<li><b>리뷰어<\/b> 리뷰<\/li>/);
    });

    it('마크다운은 번호 목록에 줄 이름을 굵게 붙인다', () => {
      const md = renderDigestMarkdown(withDiagram(review), sampleTranscript());
      expect(md).toContain('2. **리뷰어** 리뷰\n3. **작성자** 수정');
    });
  });
});
