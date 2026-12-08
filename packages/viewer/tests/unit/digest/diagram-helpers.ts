import { lintDigest, type Diagram, type Digest } from '#viewer/digest/index.js';
import { sampleDigest, sampleTranscript } from './fixture.js';

/** 도식 종류별 테스트가 같이 쓰는 틀. 첫 대섹션은 0~5번 문장이다 */

export const sec = (c: { key: number }) => c.key * 5;

export const withDiagram = (diagram: Diagram): Digest => {
  const d = sampleDigest();
  d.reports[0]!.sections[0]!.diagram = diagram;
  return d;
};

/** 스키마 검사 전 날것. 스키마가 거절할 값을 넣을 때 쓴다 */
export const rawWith = (diagram: unknown) => {
  const r = JSON.parse(JSON.stringify(sampleDigest()));
  r.reports[0].sections[0].diagram = diagram;
  return r;
};

export const issuesOf = (d: Digest, code: string) =>
  lintDigest(d, sampleTranscript()).filter((i) => i.code === code);

export const withFigure = (diagram: Diagram): Digest => ({
  ...sampleDigest(),
  extensions: [
    {
      template: 'visual',
      title: '그림 해설',
      lang: 'ko',
      blocks: [
        { type: 'text', text: '개념 하나를 놓았다.' },
        {
          type: 'figure',
          title: '그림',
          diagram,
          explanation: '그림 설명이다.',
          cite: { key: 1, from: 1, to: 1 },
        },
      ],
    },
  ],
});

/** svg 크기 */
export const viewBox = (svg: string) => {
  const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)!;
  return { w: +m[1]!, h: +m[2]! };
};

/** x, y, width, height가 다 붙은 rect가 전부 viewBox 안에 드는지 */
export const rectsInside = (svg: string) => {
  const { w, h } = viewBox(svg);
  for (const m of svg.matchAll(
    /<rect(?: class="[^"]*")? x="(-?[\d.]+)" y="(-?[\d.]+)" width="([\d.]+)" height="([\d.]+)"/g,
  )) {
    const [x, y, rw, rh] = [+m[1]!, +m[2]!, +m[3]!, +m[4]!];
    if (x < 0 || y < 0 || x + rw > w + 0.5 || y + rh > h + 0.5) return false;
  }
  return true;
};
