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
        { id: 'a', label: 'A', group: 0, x: 40, y: 20 },
        { id: 'b', label: 'B', group: 0, x: 120, y: 20 },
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

  it('진행 중 선은 info-fill 실선이고 흐르는 점은 첫 진행 중 선 하나에만 붙는다', () => {
    const html = nodeGraph({
      nodes: [
        { id: 'a', label: 'A', group: 0, x: 40, y: 20 },
        { id: 'b', label: 'B', group: 0, x: 120, y: 20 },
        { id: 'c', label: 'C', group: 0, x: 120, y: 80 },
      ],
      edges: [
        { from: 'a', to: 'b', active: true },
        { from: 'a', to: 'c', active: true },
        { from: 'b', to: 'c', pending: true },
      ],
      groups: ['묶음'],
    });
    expect(html.match(/class="vs-edge is-active"/g)).toHaveLength(2);
    expect(html.match(/class="vs-edge-dot"/g)).toHaveLength(1);
    expect(html).toContain(
      '<circle class="vs-edge-dot" cx="40" cy="20" r="3" style="--vs-dx:80px;--vs-dy:0px"/>',
    );
    expect(html.match(/class="vs-edge is-pending"/g)).toHaveLength(1);
    expect(VISUAL_CSS).toContain('.vs-edge.is-active line{stroke:var(--gestalt-color-info-fill)}');
    expect(VISUAL_CSS).not.toMatch(/\.vs-edge\.is-active[^{]*\{[^}]*dasharray/);
  });

  it('진행 중 표시를 더해도 시작 전 선의 출력은 그대로다', () => {
    const html = nodeGraph({
      nodes: [
        { id: 'a', label: 'A', group: 0, x: 40, y: 20 },
        { id: 'b', label: 'B', group: 0, x: 120, y: 20 },
      ],
      edges: [{ from: 'a', to: 'b', pending: true, label: '다음' }],
      groups: ['묶음'],
    });
    expect(html).toContain(
      '<g class="vs-edge is-pending"><line x1="40" y1="20" x2="120" y2="20" marker-end="url(#vs-arrow)"/><text x="80" y="14" text-anchor="middle">다음</text></g>',
    );
    expect(html).not.toContain('vs-edge-dot');
    expect(VISUAL_CSS).toContain(
      '.vs-edge.is-pending line{stroke-dasharray:var(--gestalt-dash-pending)}',
    );
  });

  it('모션을 줄이면 진행 중 기호는 멈추고 흐르는 점은 사라진다', () => {
    const media = VISUAL_CSS.match(/@media \(prefers-reduced-motion:reduce\)\{(.*)\}\n/)![1]!;
    expect(media).toMatch(/\.vs-activity\{animation:none/);
    expect(media).toMatch(/\.vs-edge-dot\{display:none\}/);
    expect(VISUAL_CSS).toMatch(/\[data-gestalt-motion="reduce"\] \.vs-activity\{animation:none/);
    expect(VISUAL_CSS).toMatch(/\[data-gestalt-motion="reduce"\] \.vs-edge-dot\{display:none\}/);
    expect(VISUAL_CSS).toMatch(
      /\.vs-activity\{[^}]*animation:vs-spin var\(--gestalt-motion-activity,1200ms\) var\(--gestalt-ease-linear,linear\) infinite/,
    );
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
