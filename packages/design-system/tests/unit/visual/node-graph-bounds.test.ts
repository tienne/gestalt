import { describe, expect, it } from 'vitest';
import { nodeGraph } from '#design-system/visual/render.js';
import { converge } from '#design-system/visual/render-combo.js';

const W = 560;
const H = 260;

function rects(html: string): Array<{ x: number; y: number; w: number; h: number }> {
  return [
    ...html.matchAll(/<rect x="([-0-9.]+)" y="([-0-9.]+)" width="([0-9.]+)" height="([0-9.]+)"/g),
  ].map((m) => ({ x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) }));
}

function expectInside(html: string): void {
  const all = rects(html);
  expect(all.length).toBeGreaterThan(0);
  for (const r of all) {
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.x + r.w).toBeLessThanOrEqual(W);
    expect(r.y + r.h).toBeLessThanOrEqual(H);
  }
}

describe('관계 그래프 상자 자리', () => {
  it('가장자리 좌표에 놓인 긴 상자도 그림 안에 든다', () => {
    const html = nodeGraph({
      nodes: [
        { id: 'a', label: '수업 화면', group: 0, x: 40, y: 8 },
        { id: 'b', label: '아주 긴 결과 상자 이름', group: 0, x: 540, y: 255 },
      ],
      edges: [{ from: 'a', to: 'b' }],
      groups: ['묶음'],
    });
    expectInside(html);
  });

  it('선은 옮긴 상자 가운데에서 시작한다', () => {
    const html = nodeGraph({
      nodes: [
        { id: 'a', label: '수업 화면', group: 0, x: 40, y: 60 },
        { id: 'b', label: 'B', group: 0, x: 300, y: 60 },
      ],
      edges: [{ from: 'a', to: 'b' }],
      groups: ['묶음'],
    });
    const rect = rects(html)[0]!;
    const line = html.match(/<line x1="([-0-9.]+)"/)!;
    expect(Number(line[1])).toBe(rect.x + rect.w / 2);
  });

  it('안에 있던 상자는 자리가 그대로다', () => {
    const html = nodeGraph({
      nodes: [{ id: 'a', label: 'A', group: 0, x: 200, y: 100 }],
      edges: [],
      groups: ['묶음'],
    });
    expect(html).toContain('<rect x="168" y="85" width="64" height="30" rx="6"/>');
  });

  it('그림보다 넓은 상자는 가운데에 둔다', () => {
    const html = nodeGraph({
      nodes: [{ id: 'a', label: '가'.repeat(50), group: 0, x: 10, y: 100 }],
      edges: [],
      groups: ['묶음'],
    });
    const rect = rects(html)[0]!;
    expect(rect.x + rect.w / 2).toBe(W / 2);
  });

  it('수렴 그림의 긴 입력 라벨이 왼쪽 끝에서 안 잘린다', () => {
    expectInside(
      converge({
        inputs: ['notebridge.json', '노트 폴더', '이미 만든 페이지'],
        result: '바꿀 목록',
      }),
    );
  });
});
