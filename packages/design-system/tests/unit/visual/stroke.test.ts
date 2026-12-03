import { describe, expect, it } from 'vitest';
import { VISUAL_CSS } from '#design-system/theme/css.js';
import { nodeGraph } from '#design-system/visual/render.js';
import { cycleHuman } from '#design-system/visual/render-combo.js';

describe('선과 점선', () => {
  it('공통 CSS의 선 굵기는 stroke 토큰을 읽는다', () => {
    // 도넛 두께(22)는 도형 크기라 선 굵기 토큰 대상이 아니다
    const literal = [...VISUAL_CSS.matchAll(/stroke-width:([0-9.]+)/g)].map((m) => m[1]);
    expect(literal).toEqual(['22', '22']);
  });

  it('점선 패턴은 dash-pending 하나만 쓴다', () => {
    const dashes = [...VISUAL_CSS.matchAll(/stroke-dasharray:([^;}]+)/g)].map((m) => m[1]);
    expect(dashes).toEqual(['var(--gestalt-dash-pending)']);
    expect(VISUAL_CSS).not.toMatch(/is-human[^{]*\{[^}]*dasharray/);
  });

  it('아직 정해지지 않은 연결만 점선 클래스를 단다', () => {
    const html = nodeGraph({
      nodes: [
        { id: 'a', label: 'A', group: 0, x: 10, y: 10 },
        { id: 'b', label: 'B', group: 0, x: 90, y: 10 },
      ],
      edges: [
        { from: 'a', to: 'b', pending: true },
        { from: 'b', to: 'a' },
      ],
      groups: ['묶음'],
    });
    expect(html.match(/class="vs-edge is-pending"/g)).toHaveLength(1);
    expect(html).not.toContain('stroke-dasharray');
  });

  it('사람 단계는 점선 대신 기호와 라벨로 알린다', () => {
    const html = cycleHuman({ steps: ['계획', '실행', '평가', '승인'], human: 3 });
    expect(html).not.toContain('stroke-dasharray');
    expect(html).not.toContain('is-pending');
    expect(html).toContain('👤 승인');
    expect(html).toContain('승인, 사람 개입, 사람이 맡는 단계');
    expect(html).toMatch(/<li class="vs-s2"><span class="vs-key"><\/span>👤 사람 개입<\/li>/);
    expect(html).toMatch(/<text[^>]*>다시<\/text>/);
  });
});
