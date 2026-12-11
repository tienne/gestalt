import { compareSvg, flowSvg, wrapText } from '#viewer/digest/svg.js';
import { describe, expect, it } from 'vitest';

const LONG = '생각하는 쪽과 고치는 쪽이 갈라져 맥락을 두 번 넘겨야 하고 호출 비용이 따로 든다';

const columns = () => [
  { title: '전', items: [{ label: LONG }, { label: '짧다' }] },
  { title: '후', items: [{ label: '키 없이 돈다' }] },
];

const viewBox = (svg: string) => {
  const m = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
  return { w: Number(m![1]), h: Number(m![2]) };
};

const steps = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `단계 ${i + 1}` }));

describe('wrapText', () => {
  it('띄어쓰기에서 끊고 말줄임 없이 글자를 다 남긴다', () => {
    const lines = wrapText(LONG, 200);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(' ')).toBe(LONG);
    expect(lines.join('')).not.toContain('…');
  });

  it('한 줄에 안 드는 긴 낱말은 글자 단위로 자른다', () => {
    const word = '가'.repeat(40);
    const lines = wrapText(word, 120);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('')).toBe(word);
  });
});

describe('compareSvg wrapWidth', () => {
  it('옵션이 없으면 예전처럼 한 줄로 그리고 긴 칸은 말줄임으로 자른다', () => {
    const svg = compareSvg(columns());
    expect(svg).toContain('…');
    expect(svg).not.toContain('<tspan');
  });

  it('wrapWidth가 있으면 칸 안에서 줄을 바꿔 문장을 다 보인다', () => {
    const svg = compareSvg(columns(), { wrapWidth: 200 });
    expect(svg).not.toContain('…');
    expect(svg).toContain('<tspan');
    for (const line of wrapText(LONG, 200)) expect(svg).toContain(line);
  });
});

describe('flowSvg rowWidth', () => {
  it('옵션이 없으면 다섯 단계는 세로로 잇는다', () => {
    const { w, h } = viewBox(flowSvg(steps(5)));
    expect(h).toBeGreaterThan(w);
  });

  it('rowWidth 안에 들면 다섯 단계도 가로로 눕힌다', () => {
    const { w, h } = viewBox(flowSvg(steps(5), { rowWidth: 1200 }));
    expect(w).toBeGreaterThan(h);
  });

  it('rowWidth를 넘으면 넷 이하여도 세로로 잇는다', () => {
    const { w, h } = viewBox(flowSvg(steps(3), { rowWidth: 100 }));
    expect(h).toBeGreaterThan(w);
  });
});
