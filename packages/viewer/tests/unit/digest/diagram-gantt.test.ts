import { describe, expect, it } from 'vitest';
import {
  ganttBusy,
  ganttRange,
  ganttSvg,
  lintDigest,
  lintErrors,
  parseDigest,
  renderDigestMarkdown,
  walkDiagram,
  type Diagram,
} from '#viewer/digest/index.js';
import { renderDigestHtml } from '#viewer/digest/render-html.js';
import { sampleTranscript } from './fixture.js';
import { issuesOf, rawWith, rectsInside, sec, withDiagram, withFigure } from './diagram-helpers.js';

const launch: Extract<Diagram, { kind: 'gantt' }> = {
  kind: 'gantt',
  caption: '출시 준비',
  periods: ['1주', '2주', '3주', '4주'],
  tasks: [
    { label: '기획', start: 0, end: 0, cite: { key: 1, from: 1, to: 1 } },
    { label: '디자인', start: 1, end: 2, after: 0 },
    { label: '개발', start: 1, end: 3, after: 0 },
    { label: 'QA', start: 3, end: 3, after: 1, cite: { key: 3, from: 3, to: 3 } },
  ],
};

describe('간트 도식', () => {
  describe('스키마', () => {
    it('기간 칸은 2~12개, 작업은 2~10개를 받는다', () => {
      expect(parseDigest(rawWith(launch)).ok).toBe(true);
      expect(parseDigest(rawWith({ ...launch, periods: ['1주'] })).ok).toBe(false);
      const many = Array.from({ length: 11 }, () => ({ label: 'x', start: 0, end: 0 }));
      expect(parseDigest(rawWith({ ...launch, tasks: many })).ok).toBe(false);
    });

    it('start와 end는 0 이상 정수만 받는다', () => {
      const bad = {
        ...launch,
        tasks: [
          { label: 'a', start: -1, end: 0 },
          { label: 'b', start: 0, end: 1.5 },
        ],
      };
      expect(parseDigest(rawWith(bad)).ok).toBe(false);
    });
  });

  describe('lint', () => {
    it('정상 간트는 에러가 없다', () => {
      expect(lintErrors(lintDigest(withDiagram(launch), sampleTranscript()))).toEqual([]);
    });

    it('끝 칸이 시작보다 앞이거나 칸 수를 넘으면 DIAGRAM_GANTT_RANGE로 막는다', () => {
      const d = structuredClone(launch);
      d.tasks[1]!.end = 0;
      d.tasks[2]!.end = 5;
      expect(issuesOf(withDiagram(d), 'DIAGRAM_GANTT_RANGE')).toMatchObject([
        { severity: 'error', path: 'reports.0.sections.0.diagram.tasks.1.end' },
        { severity: 'error', path: 'reports.0.sections.0.diagram.tasks.2.end' },
      ]);
    });

    it('after가 자기나 뒤 작업을 가리키면 DIAGRAM_GANTT_AFTER로 막는다', () => {
      const d = structuredClone(launch);
      d.tasks[1]!.after = 1;
      d.tasks[2]!.after = 3;
      expect(issuesOf(withDiagram(d), 'DIAGRAM_GANTT_AFTER')).toMatchObject([
        { severity: 'error', path: 'reports.0.sections.0.diagram.tasks.1.after' },
        { severity: 'error', path: 'reports.0.sections.0.diagram.tasks.2.after' },
      ]);
    });

    it('앞 작업이 끝나기 전에 시작하면 DIAGRAM_GANTT_AFTER_OVERLAP으로 경고한다', () => {
      const d = structuredClone(launch);
      d.tasks[3]!.start = 2;
      expect(issuesOf(withDiagram(d), 'DIAGRAM_GANTT_AFTER_OVERLAP')).toMatchObject([
        { severity: 'warning', path: 'reports.0.sections.0.diagram.tasks.3.start' },
      ]);
    });

    it('앞 작업 끝 칸에서 시작해도 경고하고 그 다음 칸 이상을 안내한다', () => {
      const d = structuredClone(launch);
      d.tasks[2]!.start = 0;
      const [issue] = issuesOf(withDiagram(d), 'DIAGRAM_GANTT_AFTER_OVERLAP');
      expect(issue).toMatchObject({ path: 'reports.0.sections.0.diagram.tasks.2.start' });
      expect(issue!.message).toContain('start를 1 이상으로');
    });

    it('figure 블록에서도 걸린다', () => {
      const d = structuredClone(launch);
      d.tasks[0]!.end = 9;
      expect(issuesOf(withFigure(d), 'DIAGRAM_GANTT_RANGE')).toHaveLength(1);
    });

    it('기간 칸 이름과 작업이 라벨 칸으로 돈다', () => {
      const paths = [...walkDiagram(launch, 'd')].map((n) => n.labelPath);
      expect(paths).toContain('d.periods.3');
      expect(paths).toContain('d.tasks.2.label');
    });
  });

  describe('SVG', () => {
    const svg = ganttSvg(launch.periods, launch.tasks, { sec }, '출시 간트');
    const bar = (label: string) => {
      const m = new RegExp(
        `<title>${label}, [^<]*</title><text[^>]*>[^<]*</text><rect x="([\\d.]+)" y="([\\d.]+)" width="([\\d.]+)"`,
      ).exec(svg)!;
      return { x: +m[1]!, y: +m[2]!, w: +m[3]! };
    };

    it('막대는 시작 칸에서 시작해 끝 칸까지 닿고 작업마다 한 줄씩 내려간다', () => {
      expect(bar('디자인').x).toBe(bar('개발').x);
      expect(bar('개발').w).toBeGreaterThan(bar('디자인').w);
      expect(bar('기획').x).toBeLessThan(bar('디자인').x);
      expect(bar('디자인').y).toBeGreaterThan(bar('기획').y);
    });

    it('작업 색은 계열색 클래스로 돌려 쓴다', () => {
      expect(svg).toMatch(/class="dg-node dg-gtask dg-s1 dg-cite"/);
      expect(svg).toMatch(/class="dg-node dg-gtask dg-s2"/);
      expect(svg).not.toMatch(/#[0-9a-f]{3,6}\b/i);
    });

    it('작업이 둘 이상 걸친 칸만 바탕을 칠한다', () => {
      expect(ganttBusy(launch.periods, launch.tasks)).toEqual([[0], [1, 2], [1, 2], [2, 3]]);
      expect(svg.match(/class="dg-gbusy"/g)).toHaveLength(3);
      expect(svg).toContain('<title>2주 동시 진행: 디자인, 개발</title>');
    });

    it('기간 칸 이름을 위에 쓰고 작업 aria에 기간을 싣는다', () => {
      expect(svg).toContain('>3주</text>');
      expect(svg).toMatch(/aria-label="디자인, 2주~3주"/);
      expect(svg).toMatch(/aria-label="기획, 0분 5초로 이동, 1주"/);
    });

    it('after마다 꺾인 화살표를 하나씩 긋는다', () => {
      expect(svg.match(/<path d="M[\d.]+ [\d.]+H[\d.]+V[\d.]+"/g)).toHaveLength(3);
    });

    it('상자가 전부 viewBox 안에 든다', () => {
      expect(rectsInside(svg)).toBe(true);
    });
  });

  describe('렌더', () => {
    it('기간 글자는 한 칸이면 칸 이름만, 여러 칸이면 처음과 끝을 잇는다', () => {
      expect(ganttRange(launch.periods, launch.tasks[0]!)).toBe('1주');
      expect(ganttRange(launch.periods, launch.tasks[2]!)).toBe('2주~4주');
    });

    it('목록 보기는 작업 앞에 기간을, 뒤에 선행 작업을 적고 동시 진행 칸을 따로 적는다', () => {
      const { html } = renderDigestHtml(withDiagram(launch), sampleTranscript());
      expect(html).toContain('dg-gantt');
      expect(html).toMatch(/<li><b>2주~3주<\/b> 디자인 \(기획 다음\)<\/li>/);
      expect(html).toContain(
        '<p>동시 진행: 2주(디자인, 개발), 3주(디자인, 개발), 4주(개발, QA)</p>',
      );
    });

    it('마크다운은 물결을 이스케이프해 취소선으로 안 읽히게 한다', () => {
      const md = renderDigestMarkdown(withDiagram(launch), sampleTranscript());
      expect(md).toContain('2. **2주\\~3주** 디자인 (기획 다음)');
      expect(md).toContain('동시 진행: 2주(디자인, 개발)');
    });
  });
});
