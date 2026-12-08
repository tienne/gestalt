import { describe, expect, it } from 'vitest';
import {
  GRID_COLS_MAX,
  GRID_ROWS_MAX,
  gridLabelLines,
  gridSvg,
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

const lap: Extract<Diagram, { kind: 'grid' }> = {
  kind: 'grid',
  caption: '시안은 목업 저장소에만 남고 Jira에는 링크만 간다',
  columns: [
    { title: '요청', actor: 'human', note: '기획이 요청' },
    { title: '시안 만들기', actor: 'ai' },
    { title: '배포', actor: 'code', note: '와플 업로드' },
  ],
  rows: [
    { title: '작업 폴더', note: '내 노트북, git 아님' },
    { title: '목업 저장소' },
    { title: 'Jira' },
  ],
  marks: [
    { row: 1, col: 2, label: '와플 링크' },
    { row: 0, col: 1, label: '시안 코드, manifest', cite: { key: 1, from: 1, to: 1 } },
    { row: 2, col: 0, label: '티켓' },
  ],
};

const longColumns = Array.from({ length: GRID_COLS_MAX + 1 }, (_, k) => ({ title: `단계 ${k}` }));

describe('격자표 도식', () => {
  describe('스키마', () => {
    it('열은 2~8개, 행은 2~6개를 받는다', () => {
      expect(parseDigest(rawWith(lap)).ok).toBe(true);
      expect(parseDigest(rawWith({ ...lap, columns: [lap.columns[0]] })).ok).toBe(false);
      expect(parseDigest(rawWith({ ...lap, columns: longColumns })).ok).toBe(false);
      const rows = Array.from({ length: GRID_ROWS_MAX + 1 }, (_, k) => ({ title: `행 ${k}` }));
      expect(parseDigest(rawWith({ ...lap, rows })).ok).toBe(false);
    });

    it('행위자는 human, ai, code만 받는다', () => {
      const bad = { ...lap, columns: [{ title: 'a', actor: 'robot' }, lap.columns[1]] };
      expect(parseDigest(rawWith(bad)).ok).toBe(false);
    });

    it('칸 라벨은 20자, 머리 부제는 24자까지다', () => {
      const mark = (label: string) => ({ ...lap, marks: [{ row: 0, col: 0, label }] });
      expect(parseDigest(rawWith(mark('가'.repeat(20)))).ok).toBe(true);
      expect(parseDigest(rawWith(mark('가'.repeat(21)))).ok).toBe(false);
      const note = (n: number) => ({
        ...lap,
        rows: [{ title: 'a', note: '가'.repeat(n) }, lap.rows[1]],
      });
      expect(parseDigest(rawWith(note(24))).ok).toBe(true);
      expect(parseDigest(rawWith(note(25))).ok).toBe(false);
    });

    it('row와 col은 0 이상 정수만 받는다', () => {
      const bad = { ...lap, marks: [{ row: -1, col: 0.5, label: 'x' }] };
      expect(parseDigest(rawWith(bad)).ok).toBe(false);
    });

    it('marks를 빼면 빈 배열로 받는다', () => {
      const { marks: _marks, ...rest } = lap;
      const r = parseDigest(rawWith(rest));
      expect(r.ok).toBe(true);
    });
  });

  describe('lint', () => {
    it('정상 격자표는 에러가 없다', () => {
      expect(lintErrors(lintDigest(withDiagram(lap), sampleTranscript()))).toEqual([]);
    });

    it('점이 하나도 없으면 DIAGRAM_EMPTY로 막는다', () => {
      expect(issuesOf(withDiagram({ ...lap, marks: [] }), 'DIAGRAM_EMPTY')).toMatchObject([
        { severity: 'error', path: 'reports.0.sections.0.diagram.marks' },
      ]);
    });

    it('표 밖을 가리키면 DIAGRAM_GRID_UNKNOWN으로 그 칸을 짚는다', () => {
      const d = structuredClone(lap);
      d.marks[1]!.row = 3;
      d.marks[2]!.col = 5;
      expect(issuesOf(withDiagram(d), 'DIAGRAM_GRID_UNKNOWN')).toMatchObject([
        { severity: 'error', path: 'reports.0.sections.0.diagram.marks.1.row' },
        { severity: 'error', path: 'reports.0.sections.0.diagram.marks.2.col' },
      ]);
    });

    it('같은 칸에 점이 둘이면 DIAGRAM_GRID_DUP로 뒤의 점을 짚는다', () => {
      const d = structuredClone(lap);
      d.marks.push({ row: 1, col: 2, label: '또' });
      expect(issuesOf(withDiagram(d), 'DIAGRAM_GRID_DUP')).toMatchObject([
        { severity: 'error', path: 'reports.0.sections.0.diagram.marks.3' },
      ]);
    });

    it('figure 블록에서도 걸린다', () => {
      expect(issuesOf(withFigure({ ...lap, marks: [] }), 'DIAGRAM_EMPTY')).toHaveLength(1);
    });

    it('머리 이름과 부제, 칸 라벨이 라벨 칸으로 돈다', () => {
      const paths = [...walkDiagram(lap, 'd')].map((n) => n.labelPath);
      expect(paths).toEqual(
        expect.arrayContaining([
          'd.columns.0.title',
          'd.columns.0.note',
          'd.rows.0.note',
          'd.rows.2.title',
          'd.marks.1.label',
        ]),
      );
      expect(paths).not.toContain('d.columns.1.note');
    });
  });

  describe('SVG', () => {
    const svg = gridSvg(lap.columns, lap.rows, lap.marks, { sec }, '목업 격자표');

    const dot = (label: string) => {
      const m = new RegExp(
        `<title>[^<]*: ${label}</title><rect[^>]*/><circle class="dg-gdot" cx="([\\d.]+)" cy="([\\d.]+)"`,
      ).exec(svg)!;
      return { x: +m[1]!, y: +m[2]! };
    };

    it('점은 행과 열이 만나는 칸에 놓인다', () => {
      expect(dot('티켓').x).toBeLessThan(dot('시안 코드, manifest').x);
      expect(dot('시안 코드, manifest').x).toBeLessThan(dot('와플 링크').x);
      expect(dot('시안 코드, manifest').y).toBeLessThan(dot('와플 링크').y);
      expect(dot('와플 링크').y).toBeLessThan(dot('티켓').y);
    });

    it('점은 적은 순서와 상관없이 열 순서로 뜬다', () => {
      const order = [
        ...svg.matchAll(/<g class="dg-step" style="--i:(\d+)"><g [^>]*><title>([^<]*)</g),
      ].map((m) => m[2]);
      expect(order).toEqual([
        'Jira, 요청: 티켓',
        '작업 폴더, 시안 만들기: 시안 코드, manifest',
        '목업 저장소, 배포: 와플 링크',
      ]);
    });

    it('열 머리에 행위자 배지를 글자와 계열색으로 단다', () => {
      expect(svg).toMatch(/<g class="dg-axis dg-gbadge dg-s1">.*?>사람<\/text>/);
      expect(svg).toMatch(/<g class="dg-axis dg-gbadge dg-s2">.*?>AI<\/text>/);
      expect(svg).toMatch(/<g class="dg-axis dg-gbadge dg-s3">.*?>코드<\/text>/);
    });

    it('머리 부제를 작은 글자로 단다', () => {
      expect(svg).toContain('>내 노트북, git 아님</text>');
      expect(svg).toContain('>와플 업로드</text>');
    });

    it('칸 aria에 행과 열 이름을 싣고 출처가 있으면 링크로 읽는다', () => {
      expect(svg).toMatch(/aria-label="티켓, Jira, 요청"/);
      expect(svg).toMatch(
        /aria-label="시안 코드, manifest, 0분 5초로 이동, 작업 폴더, 시안 만들기"/,
      );
      expect(svg).toContain('role="group"');
    });

    it('칸 라벨이 넘치면 띄어쓰기에서 두 줄로 접고 행을 높인다', () => {
      expect(gridLabelLines('커밋')).toEqual(['커밋']);
      expect(gridLabelLines('시안 코드, manifest', 80)).toEqual(['시안 코드,', 'manifest']);
      expect(gridLabelLines('가'.repeat(20), 80)).toEqual(['가'.repeat(6), '가'.repeat(5) + '…']);
      const one = gridSvg(lap.columns, lap.rows, [{ row: 0, col: 0, label: '커밋' }]);
      const two = gridSvg(lap.columns, lap.rows, [{ row: 0, col: 0, label: '가'.repeat(20) }]);
      expect(viewBox(two).h).toBeGreaterThan(viewBox(one).h);
      expect(two.match(/<text [^>]*>가+…?<\/text>/g)).toHaveLength(2);
      expect(rectsInside(two)).toBe(true);
    });

    it('점이 없는 칸은 그리지 않는다', () => {
      expect(svg.match(/class="dg-gdot"/g)).toHaveLength(3);
    });

    it('표 밖을 가리킨 점은 건너뛴다', () => {
      const out = gridSvg(lap.columns, lap.rows, [...lap.marks, { row: 5, col: 0, label: '밖' }]);
      expect(out).not.toContain('>밖</text>');
    });

    it('행위자와 부제가 없으면 머리가 낮아진다', () => {
      const bare = gridSvg(
        lap.columns.map((c) => ({ title: c.title })),
        lap.rows,
        lap.marks,
      );
      expect(viewBox(bare).h).toBeLessThan(viewBox(svg).h);
      expect(bare).not.toContain('dg-gbadge');
    });

    it('상자가 전부 viewBox 안에 든다', () => {
      expect(rectsInside(svg)).toBe(true);
      const wide = gridSvg(
        longColumns.slice(0, 8).map((c) => ({ ...c, actor: 'ai' as const, note: '가'.repeat(24) })),
        lap.rows,
        [{ row: 2, col: 7, label: '가'.repeat(20) }],
      );
      expect(rectsInside(wide)).toBe(true);
    });

    it('색은 클래스로만 칠한다', () => {
      expect(svg).not.toMatch(/fill="#|stroke="#|style="[^"]*(fill|stroke|color):/);
    });
  });

  describe('렌더', () => {
    it('목록 보기는 열마다 행위자와 부제를 괄호로 붙이고 점 찍힌 행을 단다', () => {
      const { html } = renderDigestHtml(withDiagram(lap), sampleTranscript());
      expect(html).toContain('dg-mark-grid');
      expect(html).toContain('<li>요청 (사람, 기획이 요청)<ul><li>Jira: 티켓</li></ul></li>');
      expect(html).toContain('<li>시안 만들기 (AI)<ul><li>작업 폴더: 시안 코드, manifest');
    });

    it('결론은 표 아래 캡션으로 나간다', () => {
      const { html } = renderDigestHtml(withDiagram(lap), sampleTranscript());
      expect(html).toMatch(
        /<div class="dg-bar"><span>시안은 목업 저장소에만 남고 Jira에는 링크만 간다<\/span>/,
      );
    });

    it('마크다운은 표로 옮기고 빈 칸은 비운다', () => {
      const md = renderDigestMarkdown(withDiagram(lap), sampleTranscript());
      expect(md).toContain(
        '| | 요청 (사람, 기획이 요청) | 시안 만들기 (AI) | 배포 (코드, 와플 업로드) |',
      );
      expect(md).toContain('| --- | --- | --- | --- |');
      expect(md).toMatch(
        /\| 작업 폴더 \(내 노트북, git 아님\) \| {3}\| ● 시안 코드, manifest \S+ \| {3}\|/,
      );
      expect(md).toContain('| Jira | ● 티켓 |   |   |');
    });

    it('마크다운은 라벨의 |를 이스케이프하고 같은 칸의 점 둘을 쉼표로 잇는다', () => {
      // lint를 안 거치는 경로라 같은 칸 두 번도 그대로 들어온다
      const d = {
        ...lap,
        marks: [
          { row: 2, col: 0, label: 'a|b' },
          { row: 2, col: 0, label: '또' },
        ],
      };
      const md = renderDigestMarkdown(withDiagram(d), sampleTranscript());
      expect(md).toContain('| Jira | ● a\\|b, ● 또 |   |   |');
    });
  });
});
