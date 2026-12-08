import { describe, expect, it } from 'vitest';
import {
  fishboneSvg,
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

const churn: Extract<Diagram, { kind: 'fishbone' }> = {
  kind: 'fishbone',
  caption: '이탈 원인',
  effect: { label: '가입 후 이탈', cite: { key: 1, from: 1, to: 1 } },
  causes: [
    { title: '온보딩', items: [{ label: '단계가 많음' }, { label: '설명 부족' }] },
    { title: '가격', items: [{ label: '체험 기간 짧음', cite: { key: 3, from: 3, to: 3 } }] },
    { title: '성능', items: [{ label: '첫 화면 느림' }] },
    { title: '알림', items: [] },
  ],
};

describe('피시본 도식', () => {
  describe('스키마', () => {
    it('원인 뼈는 4~6개, 뼈마다 세부 원인은 0~4개를 받는다', () => {
      expect(parseDigest(rawWith(churn)).ok).toBe(true);
      expect(parseDigest(rawWith({ ...churn, causes: churn.causes.slice(0, 3) })).ok).toBe(false);
      const seven = Array.from({ length: 7 }, (_, k) => ({ title: `원인 ${k}`, items: [] }));
      expect(parseDigest(rawWith({ ...churn, causes: seven })).ok).toBe(false);
      const five = Array.from({ length: 5 }, () => ({ label: 'x' }));
      const crowded = structuredClone(churn);
      crowded.causes[0]!.items = five;
      expect(parseDigest(rawWith(crowded)).ok).toBe(false);
    });

    it('items를 빼면 빈 배열로 받는다', () => {
      const raw = rawWith({ ...churn, causes: churn.causes.map(({ title }) => ({ title })) });
      const r = parseDigest(raw);
      expect(r.ok).toBe(true);
    });
  });

  describe('lint', () => {
    it('정상 피시본은 에러가 없다', () => {
      expect(lintErrors(lintDigest(withDiagram(churn), sampleTranscript()))).toEqual([]);
    });

    it('세부 원인이 하나도 없으면 DIAGRAM_FISHBONE_BARE로 경고한다', () => {
      const d = { ...churn, causes: churn.causes.map((c) => ({ ...c, items: [] })) };
      expect(issuesOf(withDiagram(d), 'DIAGRAM_FISHBONE_BARE')).toMatchObject([
        { severity: 'warning', path: 'reports.0.sections.0.diagram.causes' },
      ]);
      expect(issuesOf(withDiagram(churn), 'DIAGRAM_FISHBONE_BARE')).toEqual([]);
    });

    it('figure 블록에서도 걸린다', () => {
      const d = { ...churn, causes: churn.causes.map((c) => ({ ...c, items: [] })) };
      expect(issuesOf(withFigure(d), 'DIAGRAM_FISHBONE_BARE')).toHaveLength(1);
    });

    it('결과와 원인 이름, 세부 원인이 라벨 칸으로 돈다', () => {
      const paths = [...walkDiagram(churn, 'd')].map((n) => n.labelPath);
      expect(paths).toContain('d.effect.label');
      expect(paths).toContain('d.causes.3.title');
      expect(paths).toContain('d.causes.1.items.0.label');
    });
  });

  describe('SVG', () => {
    const svg = fishboneSvg(churn.effect, churn.causes, { sec }, '이탈 피시본');
    const box = (label: string) => {
      const m = new RegExp(`<title>${label}</title><rect x="([\\d.]+)" y="([\\d.]+)"`).exec(svg)!;
      return { x: +m[1]!, y: +m[2]! };
    };

    it('결과는 오른쪽 끝 머리 상자에 둔다', () => {
      expect(svg).toMatch(/class="dg-node dg-head dg-cite"/);
      for (const c of churn.causes) expect(box('가입 후 이탈').x).toBeGreaterThan(box(c.title).x);
    });

    it('원인 뼈는 위와 아래를 번갈아 놓인다', () => {
      expect(box('온보딩').y).toBeLessThan(box('가입 후 이탈').y);
      expect(box('가격').y).toBeGreaterThan(box('가입 후 이탈').y);
      expect(box('성능').y).toBe(box('온보딩').y);
      expect(box('알림').y).toBe(box('가격').y);
      expect(box('성능').x).toBeGreaterThan(box('온보딩').x);
    });

    it('세부 원인은 뼈 왼쪽에 놓이고 aria에 원인 이름을 싣는다', () => {
      expect(box('단계가 많음').x).toBeLessThan(box('온보딩').x + 40);
      expect(svg).toMatch(/aria-label="설명 부족, 온보딩"/);
      expect(svg).toMatch(/aria-label="체험 기간 짧음, 0분 15초로 이동, 가격"/);
    });

    it('세부 원인의 가지 선은 그 노드 g 안, 글자 뒤에 붙는다', () => {
      const items = svg.match(/<g class="dg-node dg-fitem[^"]*"[^>]*>.*?<\/g>/g)!;
      expect(items.length).toBeGreaterThan(0);
      for (const g of items) expect(g).toMatch(/<\/text><path d="M[\d.]+ [\d.]+H[\d.]+"\/><\/g>$/);
    });

    it('뼈마다 비스듬한 선을 하나씩 긋는다', () => {
      expect(svg.match(/<path d="M[\d.]+ [\d.]+L[\d.]+ [\d.]+"/g)!.length).toBeGreaterThanOrEqual(
        4,
      );
    });

    it('상자가 전부 viewBox 안에 들고 뼈가 많아도 높이는 그대로다', () => {
      expect(rectsInside(svg)).toBe(true);
      const six = [...churn.causes, { title: '지원', items: [] }, { title: '경쟁', items: [] }];
      const wide = fishboneSvg(churn.effect, six, {});
      expect(rectsInside(wide)).toBe(true);
      expect(viewBox(wide).h).toBe(viewBox(svg).h);
      expect(viewBox(wide).w).toBeGreaterThan(viewBox(svg).w);
    });
  });

  describe('렌더', () => {
    it('목록 보기는 결과 아래 원인 이름, 그 아래 세부 원인을 단다', () => {
      const { html } = renderDigestHtml(withDiagram(churn), sampleTranscript());
      expect(html).toContain('dg-fishbone');
      expect(html).toContain('결과: 가입 후 이탈');
      expect(html).toMatch(/<li>온보딩<ul><li>단계가 많음<\/li>/);
    });

    it('마크다운은 같은 트리를 들여쓴 목록으로 낸다', () => {
      const md = renderDigestMarkdown(withDiagram(churn), sampleTranscript());
      expect(md).toMatch(/- 결과: 가입 후 이탈.*\n {2}- 온보딩\n {4}- 단계가 많음/);
    });
  });
});
