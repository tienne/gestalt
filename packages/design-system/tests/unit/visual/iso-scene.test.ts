import { describe, expect, it } from 'vitest';
import {
  cellToFloor,
  depthOf,
  isoFromNodeGraph,
  isoScene,
  ISO_SCENE_CSS,
  layoutScene,
  lintIsoScene,
  placeNodes,
  project,
  routeLink,
  unproject,
  type IsoSceneData,
} from '#design-system/visual/iso-scene/index.js';

const small = (flavor: 'dts' | 'wks'): IsoSceneData => ({
  flavor,
  title: '작은 장면',
  steps: ['보내기', '받기'],
  nodes: [
    {
      id: 'a',
      shape: 'box',
      label: '보내는 쪽',
      face: 'A',
      glyph: 'laptop',
      tone: 1,
      at: { col: 0, row: 0 },
      state: { on: [1, 1] },
    },
    {
      id: 'b',
      shape: 'cylinder',
      label: '받는 쪽',
      tone: 2,
      at: { col: 4, row: 0 },
      state: { on: 2, lock: 2 },
    },
    {
      id: 'c',
      shape: 'figure',
      label: '사람',
      tone: 3,
      at: { col: 2, row: 3 },
      tags: [{ text: '대기', tone: 'warning', when: [1, 1] }],
    },
  ],
  links: [
    { from: 'a', to: 'b', label: '요청', tokens: ['envelope'], lock: 2 },
    { from: 'b', to: 'c', dashed: true },
  ],
  metrics: [{ label: '보낸 수', value: '1', values: ['0', '1'], changed: 2 }],
});

describe('투영', () => {
  it('바닥 좌표를 2:1 마름모로 옮기고 높이는 화면 위쪽으로 올린다', () => {
    expect(project(1, 0)).toEqual([14, 7]);
    expect(project(0, 1)).toEqual([14, -7]);
    expect(project(0, 0, 10)).toEqual([0, -10]);
  });

  it('unproject는 project를 되돌린다', () => {
    for (const [x, y] of [
      [0, 0],
      [3, -2],
      [-1.5, 4.25],
    ] as const) {
      const [sx, sy] = project(x, y);
      const [ux, uy] = unproject(sx, sy);
      expect(ux).toBeCloseTo(x, 9);
      expect(uy).toBeCloseTo(y, 9);
    }
  });

  it('화면 칸 한 칸은 가로 56px, 세로 28px이다', () => {
    const [x, y] = cellToFloor({ col: 1, row: 1 });
    expect(project(x, y)).toEqual([56, 28]);
  });
});

describe('깊이 정렬', () => {
  it('x - y가 클수록 앞이라 나중에 칠한다', () => {
    expect(depthOf(3, 0)).toBeGreaterThan(depthOf(0, 0));
    expect(depthOf(0, 3)).toBeLessThan(depthOf(0, 0));
  });

  it('화면 아래쪽 노드가 DOM에서 뒤에 나온다', () => {
    const d: IsoSceneData = {
      flavor: 'dts',
      nodes: [
        { id: 'front', shape: 'box', at: { col: 0, row: 4 } },
        { id: 'back', shape: 'box', at: { col: 0, row: 0 } },
      ],
    };
    const html = isoScene(d);
    expect(html.indexOf('data-id="back"')).toBeLessThan(html.indexOf('data-id="front"'));
  });
});

describe('배치', () => {
  it('칸을 안 적으면 연결 순서대로 왼쪽에서 오른쪽으로 놓는다', () => {
    const placed = placeNodes({
      nodes: [{ id: 'z' }, { id: 'y' }, { id: 'x' }],
      links: [
        { from: 'x', to: 'y' },
        { from: 'y', to: 'z' },
      ],
    });
    const sx = (id: string) => {
      const p = placed.find((q) => q.node.id === id)!;
      return project(p.cx, p.cy)[0];
    };
    expect(sx('x')).toBeLessThan(sx('y'));
    expect(sx('y')).toBeLessThan(sx('z'));
  });

  it('꺾은선은 다른 노드를 덜 지나가는 모서리를 고른다', () => {
    const placed = placeNodes({
      nodes: [
        { id: 'a', shape: 'box', at: { col: 0, row: 0 } },
        { id: 'b', shape: 'box', at: { col: 4, row: 2 } },
        { id: 'block', shape: 'box', at: { col: 2, row: -1 } },
      ],
    });
    const [a, b, block] = placed;
    const free = routeLink(a!, b!, 'elbow', []);
    const avoided = routeLink(a!, b!, 'elbow', [block!]);
    expect(free).toHaveLength(3);
    expect(avoided).toHaveLength(3);
    const corner = avoided[1]!;
    const inBlock =
      Math.abs(corner[0] - block!.cx) < block!.w / 2 &&
      Math.abs(corner[1] - block!.cy) < block!.d / 2;
    expect(inBlock).toBe(false);
  });

  it('태그는 함께 보이는 이름표를 피해 자리를 옮긴다', () => {
    const d: IsoSceneData = {
      flavor: 'wks',
      nodes: [
        {
          id: 'l',
          shape: 'box',
          label: '왼쪽',
          at: { col: 0, row: 0 },
          tags: [{ text: '아주 긴 태그 문구입니다' }],
        },
        { id: 'r', shape: 'box', label: '오른쪽 이름표', at: { col: 2.5, row: -0.5 } },
      ],
    };
    expect(lintIsoScene(d).filter((i) => i.code === 'label-overlap')).toEqual([]);
    const { tagBoxes, shapes } = layoutScene(d);
    expect(tagBoxes.get('l')).toHaveLength(1);
    expect(shapes.size).toBe(2);
  });
});

describe('lint', () => {
  it('없는 노드를 가리키는 연결을 잡는다', () => {
    const issues = lintIsoScene({
      flavor: 'dts',
      nodes: [{ id: 'a' }],
      links: [{ from: 'a', to: 'nope' }],
    });
    expect(issues).toContainEqual(
      expect.objectContaining({ code: 'missing-ref', path: 'links[0].to', severity: 'error' }),
    );
  });

  it('같은 id와 바닥에서 겹치는 노드를 잡는다', () => {
    const issues = lintIsoScene({
      flavor: 'dts',
      nodes: [
        { id: 'a', at: { col: 0, row: 0 } },
        { id: 'a', at: { col: 0.2, row: 0 } },
      ],
    });
    expect(issues.map((i) => i.code)).toEqual(expect.arrayContaining(['duplicate-id', 'overlap']));
  });

  it('빈 자리 도형(ghost)은 겹쳐도 넘어간다', () => {
    const issues = lintIsoScene({
      flavor: 'wks',
      nodes: [
        { id: 'a', at: { col: 0, row: 0 } },
        { id: 'g', shape: 'ghost', at: { col: 0.2, row: 0 } },
      ],
    });
    expect(issues.filter((i) => i.code === 'overlap')).toEqual([]);
  });

  it('단계 수를 넘는 조건과 값 개수가 안 맞는 지표를 경고한다', () => {
    const issues = lintIsoScene({
      flavor: 'dts',
      steps: ['1', '2'],
      nodes: [{ id: 'a', state: { on: 3 } }],
      metrics: [{ label: 'm', value: '0', values: ['0'] }],
    });
    expect(issues.filter((i) => i.code === 'step-range').map((i) => i.path)).toEqual([
      'nodes[0].state.on',
    ]);
    expect(issues.filter((i) => i.code === 'metric-length').map((i) => i.path)).toEqual([
      'metrics[0].values',
    ]);
  });

  it('모르는 도형은 오류다', () => {
    const issues = lintIsoScene({ flavor: 'dts', nodes: [{ id: 'a', shape: 'pyramid' as never }] });
    expect(issues).toContainEqual(expect.objectContaining({ code: 'unknown-shape' }));
  });

  it('예시 장면은 깨끗하다', () => {
    expect(lintIsoScene(small('dts'))).toEqual([]);
    expect(lintIsoScene(small('wks'))).toEqual([]);
  });
});

describe('관계 그래프 변환', () => {
  it('그룹은 계열 색, 사람 단계는 사람 도형, 미정 연결은 점선이 된다', () => {
    const d = isoFromNodeGraph({
      groups: ['가', '나'],
      nodes: [
        { id: 'p', label: '사람', group: 0, x: 0, y: 0, human: true },
        { id: 's', label: '서버', group: 1, x: 200, y: 0 },
      ],
      edges: [{ from: 'p', to: 's', pending: true }],
      focus: ['s'],
    });
    expect(d.nodes.find((n) => n.id === 'p')!.shape).toBe('figure');
    expect(d.nodes.find((n) => n.id === 's')!.tone).toBe(2);
    expect(d.links![0]!.dashed).toBe(true);
    expect(d.nodes.find((n) => n.id === 's')!.state?.on).toBe(true);
    expect(lintIsoScene(d).filter((i) => i.severity === 'error')).toEqual([]);
  });
});

describe('렌더', () => {
  it.each(['dts', 'wks'] as const)('%s 장면 스냅숏', (flavor) => {
    expect(isoScene(small(flavor), `iso-${flavor}`)).toMatchSnapshot();
  });

  it('처음에는 마지막 단계 모습으로 그리고 단계 조건을 속성으로 남긴다', () => {
    const html = isoScene(small('dts'));
    expect(html).toMatch(
      /class="iso-node iso-tone-2 iso-k-cylinder is-on is-lock" data-iso="on@2- lock@2-"/,
    );
    expect(html).toContain('data-iso="show@1-1"');
    expect(html).toMatch(/class="iso-tag iso-mark-warning iso-hide"/);
    expect(html).toContain('data-iso-values="[&quot;0&quot;,&quot;1&quot;]"');
  });

  it('제품 색값 없이 토큰만 쓴다', () => {
    const html = isoScene(small('wks'));
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b(?!-)/);
    expect(ISO_SCENE_CSS).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(ISO_SCENE_CSS).toContain('prefers-reduced-motion');
  });
});
