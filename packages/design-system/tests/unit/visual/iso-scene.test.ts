import { describe, expect, it, vi } from 'vitest';
import { Window } from 'happy-dom';
import {
  activeAt,
  autoCells,
  boundsOf,
  boxDistance,
  cellToFloor,
  depthOf,
  isoFromNodeGraph,
  isoScene,
  ISO_SCENE_CSS,
  ISO_SCENE_JS,
  ISO_SHAPE_KINDS,
  labelBox,
  LAYER_COLS,
  LAYER_ROWS,
  layoutScene,
  lintIsoScene,
  overlapArea,
  placeNodes,
  project,
  routeLink,
  unproject,
  whenAttr,
  type IsoSceneData,
  type IsoWhen,
  type PlacedNode,
} from '#design-system/visual/iso-scene/index.js';
import {
  BADGE_PAIR_GAP,
  BADGE_R,
  coversTrack,
  TOKEN_R,
  together,
} from '#design-system/visual/iso-scene/layout.js';
import { VISUAL_STEP_JS } from '#design-system/visual/runtime.js';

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

  it('같은 층 노드는 LAYER_ROWS줄 간격으로 위아래로 벌린다', () => {
    const cells = autoCells(
      [{ id: 's' }, { id: 'a' }, { id: 'b' }],
      [
        { from: 's', to: 'a' },
        { from: 's', to: 'b' },
      ],
    );
    expect(cells.get('s')).toEqual({ col: 0, row: 0 });
    expect(cells.get('a')!.col).toBe(LAYER_COLS);
    expect(cells.get('b')!.col).toBe(LAYER_COLS);
    expect(cells.get('b')!.row - cells.get('a')!.row).toBe(LAYER_ROWS);
  });

  it('도는 연결은 노드 수 안에서 멈추고 자기 연결과 없는 노드 연결은 층을 안 바꾼다', () => {
    const cycle = autoCells(
      [{ id: 'x' }, { id: 'y' }],
      [
        { from: 'x', to: 'y' },
        { from: 'y', to: 'x' },
      ],
    );
    for (const c of cycle.values()) expect(c.col / LAYER_COLS).toBeLessThan(2);
    const lone = autoCells(
      [{ id: 'x' }],
      [
        { from: 'x', to: 'x' },
        { from: 'x', to: 'nope' },
        { from: 'nope', to: 'x' },
      ],
    );
    expect(lone.get('x')).toEqual({ col: 0, row: 0 });
  });

  it('꺾을 모서리가 두 노드 바닥 안에 다 들어가면 곧은 선으로 간다', () => {
    const at = (id: string, cx: number, cy: number): PlacedNode => ({
      node: { id },
      shape: 'box',
      cx,
      cy,
      w: 2,
      d: 2,
      h: 1,
    });
    expect(routeLink(at('a', 0, 0), at('b', 1, 1), 'elbow')).toHaveLength(2);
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
    const { placed, tagBoxes, shapes } = layoutScene(d);
    expect(tagBoxes.get('l')).toHaveLength(1);
    expect(shapes.size).toBe(2);
    const bb = boundsOf(shapes.get('l')!.outline);
    const chosen = tagBoxes.get('l')![0]!;
    expect(chosen.x).not.toBeCloseTo(bb.x + bb.w + 6);
    expect(overlapArea(chosen, labelBox(placed[1]!))).toBe(0);
  });

  it('단계가 다른 태그 묶음도 태그마다 함께 보이는 이름표를 피한다', () => {
    const d: IsoSceneData = {
      flavor: 'wks',
      steps: ['1', '2'],
      nodes: [
        {
          id: 'l',
          shape: 'box',
          label: '왼쪽',
          at: { col: 0, row: 0 },
          tags: [
            { text: '아주 긴 태그 문구입니다', when: [1, 1] },
            { text: '아주 긴 태그 문구입니다', when: [2, 2] },
          ],
        },
        // 빈 자리 도형은 바닥 사각형 점수에서 빠져서 이름표 겹침만으로 자리를 옮겨야 한다
        { id: 'r', shape: 'ghost', label: '오른쪽 이름표', at: { col: 2, row: -2.5 } },
      ],
    };
    expect(lintIsoScene(d).filter((i) => i.code === 'label-overlap')).toEqual([]);
    const { shapes, tagBoxes } = layoutScene(d);
    const bb = boundsOf(shapes.get('l')!.outline);
    expect(tagBoxes.get('l')![0]!.x).not.toBeCloseTo(bb.x + bb.w + 6);
  });
});

describe('라벨과 배지, 패킷', () => {
  const flow = (over: Partial<NonNullable<IsoSceneData['links']>[number]> = {}): IsoSceneData => ({
    flavor: 'wks',
    nodes: [
      { id: 'a', at: { col: 0, row: 3 } },
      { id: 'b', at: { col: 6, row: 0 } },
    ],
    links: [{ from: 'a', to: 'b', label: '요청 보내기', tokens: ['envelope'], ...over }],
  });

  it('boxDistance는 상자 안이면 0, 밖이면 가장 가까운 변이나 꼭짓점까지 거리다', () => {
    const box = { x: 0, y: 0, w: 10, h: 10 };
    expect(boxDistance(box, [5, 5])).toBe(0);
    expect(boxDistance(box, [14, 5])).toBe(4);
    expect(boxDistance(box, [13, 14])).toBe(5);
  });

  it('패킷이 흐르는 선의 라벨은 패킷이 온전히 지나갈 만큼 비켜선다', () => {
    const { links, tracks } = layoutScene(flow());
    const gap = Math.min(...tracks[0]!.points.map((p) => boxDistance(links[0]!.label!, p)));
    expect(gap).toBeGreaterThanOrEqual(TOKEN_R);
    expect(lintIsoScene(flow())).toEqual([]);
  });

  it('패킷이 없는 선의 라벨은 선에 붙어 있다', () => {
    const { links } = layoutScene(flow({ tokens: undefined }));
    const { pts, label } = links[0]!;
    const mid = [(pts[0]![0] + pts[1]![0]) / 2, (pts[0]![1] + pts[1]![1]) / 2] as const;
    expect(boxDistance(label!, mid)).toBeCloseTo(6);
  });

  it('먼저 적은 연결의 라벨도 나중에 적은 연결의 패킷을 피한다', () => {
    const d: IsoSceneData = {
      ...flow({ tokens: undefined }),
      links: [
        { from: 'a', to: 'b', label: '요청 보내기' },
        { from: 'b', to: 'a', tokens: ['envelope'] },
      ],
    };
    const { links, tracks } = layoutScene(d);
    expect(coversTrack(links[0]!.label!, tracks[0]!)).toBe(false);
  });

  // 이름표는 자리가 고정이라 이름표 밑으로 패킷이 지나가면 lint만 알릴 수 있다
  const underName = (linkWhen?: IsoWhen, nameWhen?: IsoWhen): IsoSceneData => ({
    flavor: 'wks',
    steps: ['1', '2'],
    nodes: [
      { id: 'a', at: { col: 0, row: 0 } },
      { id: 'b', at: { col: 8, row: 0 } },
      { id: 'm', shape: 'ghost', label: '가운데', at: { col: 4, row: -1.5 }, when: nameWhen },
    ],
    links: [{ from: 'a', to: 'b', tokens: ['envelope'], when: linkWhen }],
  });

  it('패킷 가운데가 라벨 밑으로 지나가면 경고하고 같은 단계에 안 보이면 넘어간다', () => {
    expect(lintIsoScene(underName())).toEqual([
      expect.objectContaining({
        code: 'packet-overlap',
        severity: 'warning',
        path: 'nodes[2].label',
      }),
    ]);
    expect(lintIsoScene(underName([1, 1], [2, 2]))).toEqual([]);
  });

  it('라벨이 패킷 가장자리만 스치면 가린 것으로 보지 않는다', () => {
    const track = { index: 0, r: TOKEN_R, points: [[0, 0] as const], when: [] };
    expect(coversTrack({ x: 1, y: -5, w: 10, h: 10 }, track)).toBe(false);
    expect(coversTrack({ x: -1, y: -5, w: 10, h: 10 }, track)).toBe(true);
  });

  const lockedUnderName = (lock: IsoWhen, nameWhen: IsoWhen): IsoSceneData => {
    const d = underName(undefined, nameWhen);
    return { ...d, links: [{ from: 'a', to: 'b', lock }] };
  };

  it('라벨이 연결 자물쇠를 가리면 경고하고 같은 단계에 안 켜지면 넘어간다', () => {
    expect(lintIsoScene(lockedUnderName(1, 1))).toEqual([
      expect.objectContaining({
        code: 'badge-overlap',
        severity: 'warning',
        path: 'nodes[2].label',
      }),
    ]);
    expect(lintIsoScene(lockedUnderName([1, 1], [2, 2]))).toEqual([]);
  });

  it('배지가 켜지는 노드의 태그는 배지를 가리지 않는다', () => {
    const d: IsoSceneData = {
      flavor: 'dts',
      nodes: [{ id: 'a', state: { warn: true }, tags: [{ text: '느림' }] }],
    };
    const { badges, tagBoxes } = layoutScene(d);
    expect(boxDistance(tagBoxes.get('a')![0]!, badges[0]!.at)).toBeGreaterThanOrEqual(BADGE_R);
    expect(lintIsoScene(d)).toEqual([]);
  });

  it('방패와 자물쇠가 함께 켜지는 단계에는 비켜난 자물쇠 자리도 배지로 본다', () => {
    const { badges, badgeAt } = layoutScene({
      flavor: 'dts',
      steps: ['1', '2'],
      nodes: [{ id: 'a', state: { shield: 2, lock: 1 } }],
    });
    const [x, y] = badgeAt.get('a')!;
    expect(badges).toContainEqual(
      expect.objectContaining({ at: [x - BADGE_PAIR_GAP, y], when: [2, 1] }),
    );
  });
});

describe('단계 조건', () => {
  it('activeAt은 늘, k단계부터, a~b단계 조건을 푼다', () => {
    expect(activeAt(undefined, 1)).toBe(true);
    expect(activeAt(true, 1)).toBe(true);
    expect(activeAt(false, 1)).toBe(false);
    expect(activeAt(2, 1)).toBe(false);
    expect(activeAt(2, 3)).toBe(true);
    expect(activeAt([2, 3], 1)).toBe(false);
    expect(activeAt([2, 3], 3)).toBe(true);
    expect(activeAt([2, 3], 4)).toBe(false);
  });

  it('whenAttr은 런타임이 읽는 이름@시작-끝 꼴로 적는다', () => {
    expect(whenAttr('on', undefined)).toBe('');
    expect(whenAttr('on', true)).toBe('');
    expect(whenAttr('on', false)).toBe('on@0-0');
    expect(whenAttr('on', 2)).toBe('on@2-');
    expect(whenAttr('on', [1, 3])).toBe('on@1-3');
  });

  it('together는 두 묶음이 같은 단계에 함께 켜지는 때가 있는지 본다', () => {
    expect(together([[1, 1]], [[2, 2]], 2)).toBe(false);
    expect(together([1], [[2, 2]], 2)).toBe(true);
    expect(together([], [], 0)).toBe(true);
    expect(together([false], [], 0)).toBe(false);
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
    expect(
      lintIsoScene({ flavor: 'dts', nodes: [{ id: 'a' }], links: [{ from: 'nope', to: 'a' }] }),
    ).toContainEqual(expect.objectContaining({ code: 'missing-ref', path: 'links[0].from' }));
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

  const crowded = (ids: [string, string]): IsoSceneData => ({
    flavor: 'wks',
    nodes: [
      { id: ids[0], shape: 'box', label: '아주 긴 이름표 하나', at: { col: 0, row: 0 } },
      { id: ids[1], shape: 'box', label: '아주 긴 이름표 둘', at: { col: 2, row: 0 } },
    ],
  });

  it('함께 보이는 이름표가 겹치면 두 자리를 다 적어 경고한다', () => {
    const hit = lintIsoScene(crowded(['a', 'b'])).filter((i) => i.code === 'label-overlap');
    expect(hit).toEqual([expect.objectContaining({ path: 'nodes[1].label', severity: 'warning' })]);
    expect(hit[0]!.message).toContain('nodes[0].label');
    expect(hit[0]!.message).toContain('nodes[1].label');
  });

  it('id가 겹치면 라벨 자리를 믿을 수 없어 라벨 겹침은 보지 않는다', () => {
    const codes = lintIsoScene(crowded(['a', 'a'])).map((i) => i.code);
    expect(codes).toContain('duplicate-id');
    expect(codes).not.toContain('label-overlap');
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

  it.each<[string, IsoWhen]>([
    ['뒤집힌 범위', [3, 1]],
    ['0단계', 0],
    ['음수 단계', -1],
    ['정수가 아닌 단계', 1.5],
    ['정수가 아닌 범위 끝', [1, 2.5]],
  ])('%s는 단계 경고를 낸다', (_, w) => {
    const issues = lintIsoScene({
      flavor: 'dts',
      steps: ['1', '2', '3'],
      nodes: [{ id: 'a', state: { on: w } }],
    });
    expect(issues).toContainEqual(
      expect.objectContaining({ code: 'step-range', path: 'nodes[0].state.on' }),
    );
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

  it('초점 밖 노드는 상태가 없고 진행 중이 아닌 연결은 실선이며 좌표는 반 칸으로 반올림한다', () => {
    const d = isoFromNodeGraph({
      groups: ['가'],
      nodes: [
        { id: 'a', label: '가', group: 0, x: 0, y: 0 },
        { id: 'b', label: '나', group: 0, x: 70, y: 40 },
        { id: 'c', label: '다', group: 0, x: 150, y: 0 },
      ],
      edges: [{ from: 'a', to: 'b', pending: false }],
      steps: ['1', '2'],
      focus: ['c', 'a'],
    });
    const node = (id: string) => d.nodes.find((n) => n.id === id)!;
    expect(node('b').state).toBeUndefined();
    expect(node('c').state?.on).toEqual([1, 1]);
    expect(node('a').state?.on).toEqual([2, 2]);
    expect(node('b').at).toEqual({ col: 1.5, row: 1.5 });
    expect(d.links![0]!.dashed).toBeUndefined();
    expect(d.links![0]!.tokens).toBeUndefined();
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

  it('연결 수와 점선, 자물쇠, 토큰을 데이터대로 그린다', () => {
    const html = isoScene(small('dts'));
    const count = (re: RegExp) => (html.match(re) ?? []).length;
    expect(count(/class="iso-link[ "]/g)).toBe(2);
    expect(count(/class="iso-link[^"]* is-dashed[ "]/g)).toBe(1);
    expect(count(/class="iso-link[^"]* is-lock[ "]/g)).toBe(1);
    expect(count(/class="iso-token"/g)).toBe(1);
  });

  it('화면 낭독기용 이름에 상태와 연결 뜻을 싣는다', () => {
    const html = isoScene(small('dts'));
    expect(html).toContain(
      'data-iso-name="받는 쪽" role="listitem" aria-label="받는 쪽, 강조, 잠김"',
    );
    expect(html).toContain('data-iso-name="보내는 쪽" role="listitem" aria-label="보내는 쪽"');
    expect(html).toContain('data-link="0" role="listitem" aria-label="요청"');
    expect(html).toContain('data-link="1" role="listitem" aria-label="받는 쪽에서 사람까지, 미정"');
    expect(html).toContain(
      'class="iso-stage-wrap" tabindex="0" role="region" aria-label="장면 가로 스크롤"',
    );
    expect(html).toContain('role="list" aria-label="도형과 연결 목록"');
  });

  it('허용 목록 밖 톤과 스타일, 도형은 기본값으로 바꿔 class 속성을 깨지 않는다', () => {
    const html = isoScene({
      flavor: 'x" onload="' as never,
      nodes: [
        {
          id: 'a',
          shape: 'x" onload="' as never,
          tone: 'x" onload="' as never,
          tags: [{ text: 't', tone: 'x" onload="' as never }],
        },
      ],
      metrics: [{ label: 'm', value: '1', tone: 'x" onload="' as never }],
    });
    expect(html).not.toContain('onload');
    expect(html).toContain('iso-scene iso-dts');
    expect(html).toContain('iso-node iso-tone-neutral iso-k-box');
  });

  it('제품 색값 없이 토큰만 쓴다', () => {
    const literal = /#[0-9a-fA-F]{3,8}\b(?!-)|\b(?:rgba?|hsla?)\(/;
    for (const flavor of ['dts', 'wks'] as const) {
      expect(isoScene(small(flavor))).not.toMatch(literal);
      const every: IsoSceneData = {
        flavor,
        nodes: ISO_SHAPE_KINDS.map((shape, i) => ({
          id: shape,
          shape,
          at: { col: i * 3, row: 0 },
        })),
      };
      expect(isoScene(every)).not.toMatch(literal);
    }
    expect(ISO_SCENE_CSS).not.toMatch(literal);
    expect(ISO_SCENE_CSS).toContain('prefers-reduced-motion');
  });

  it('상대 색을 못 읽는 브라우저용 기본값을 @supports 밖에 둔다', () => {
    const at = ISO_SCENE_CSS.indexOf('@supports');
    expect(at).toBeGreaterThan(0);
    expect(ISO_SCENE_CSS.slice(0, at)).toMatch(/--iso-top:color-mix\(/);
    expect(ISO_SCENE_CSS.slice(0, at)).not.toContain('oklch(from');
  });
});

/**
 * happy-dom 창에 장면을 올리고 런타임을 돌린다. happy-dom의 옵저버는 아무것도 안 해서 지우거나 바꿔 끼우고
 * 경로 길이도 0을 돌려줘서 고정값으로 둔다
 */
function boot(scripts: string[], opts: { reduce?: boolean; observe?: () => void } = {}) {
  const window = new Window();
  const document = window.document;
  document.body.innerHTML = isoScene(small('dts'));
  const media = { reduce: opts.reduce ?? false };
  const w = window as unknown as Record<string, unknown>;
  if (opts.observe) {
    const observe = opts.observe;
    w.IntersectionObserver = class {
      observe = observe;
    };
  } else delete w.IntersectionObserver;
  w.matchMedia = (q: string) => ({
    matches: media.reduce,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  });
  const proto = window.SVGPathElement.prototype as unknown as Record<string, unknown>;
  proto.getTotalLength = () => 100;
  proto.getPointAtLength = (l: number) => ({ x: l, y: 0 });
  const raf = vi.fn((_cb: (t: number) => void) => 1);
  for (const src of scripts)
    new Function(
      'window',
      'document',
      'requestAnimationFrame',
      'getComputedStyle',
      'CustomEvent',
      'IntersectionObserver',
      src,
    )(
      window,
      document,
      raf,
      window.getComputedStyle.bind(window),
      window.CustomEvent,
      w.IntersectionObserver,
    );
  const iso = w.gestaltIso as { init(): void; apply(fig: unknown, k: number): void } | undefined;
  iso?.init();
  return { window, document, raf, media, iso: iso!, fig: document.querySelector('.iso-scene')! };
}

describe('런타임', () => {
  it('런타임 문자열은 ES5 스크립트로 해석된다', () => {
    expect(() => new Function(ISO_SCENE_JS)).not.toThrow();
  });

  it('보이는 장면의 토큰은 프레임을 돌리고 모션 축소에서는 돌리지 않는다', () => {
    expect(boot([ISO_SCENE_JS]).raf).toHaveBeenCalled();
    expect(boot([ISO_SCENE_JS], { reduce: true }).raf).not.toHaveBeenCalled();
  });

  it('init을 다시 불러도 장면에 옵저버를 한 번만 건다', () => {
    const observe = vi.fn();
    const { iso } = boot([ISO_SCENE_JS], { observe });
    iso.init();
    iso.init();
    expect(observe).toHaveBeenCalledTimes(1);
  });

  it('도중에 모션 축소가 켜지면 토큰을 렌더러가 놓은 정지 자리로 되돌린다', () => {
    const { raf, media, document } = boot([ISO_SCENE_JS]);
    const tok = document.querySelector('.iso-token')!;
    const home = tok.getAttribute('transform');
    const frame = raf.mock.calls[0]![0];
    frame(1234);
    expect(tok.getAttribute('transform')).not.toBe(home);
    media.reduce = true;
    frame(2345);
    expect(tok.getAttribute('transform')).toBe(home);
  });

  it('인쇄하는 동안 토큰을 정지 자리에 두고 인쇄가 끝나면 다시 돌린다', () => {
    const { window, raf, document } = boot([ISO_SCENE_JS]);
    const tok = document.querySelector('.iso-token')!;
    const home = tok.getAttribute('transform');
    const frame = raf.mock.calls[0]![0];
    frame(1234);
    expect(tok.getAttribute('transform')).not.toBe(home);
    window.dispatchEvent(new window.Event('beforeprint'));
    expect(tok.getAttribute('transform')).toBe(home);
    frame(2345);
    expect(tok.getAttribute('transform')).toBe(home);
    const before = raf.mock.calls.length;
    window.dispatchEvent(new window.Event('afterprint'));
    expect(raf.mock.calls.length).toBe(before + 1);
  });

  it('apply는 단계 조건대로 클래스와 지표 값, 이름을 바꾼다', () => {
    const { iso, fig } = boot([ISO_SCENE_JS], { reduce: true });
    iso.apply(fig, 1);
    const node = (id: string) => fig.querySelector(`[data-id="${id}"]`)!;
    expect(node('a').classList.contains('is-on')).toBe(true);
    expect(node('b').classList.contains('is-on')).toBe(false);
    expect(node('a').getAttribute('aria-label')).toBe('보내는 쪽, 강조');
    expect(node('b').getAttribute('aria-label')).toBe('받는 쪽');
    expect(fig.querySelector('.iso-mark-warning')!.classList.contains('iso-hide')).toBe(false);
    expect(fig.querySelector('[data-iso-values]')!.textContent).toBe('0');
  });

  it('이전 단계 버튼을 누르면 단계 이벤트가 그 장면과 단계 번호를 싣고 장면이 따라 바뀐다', () => {
    const { document, fig } = boot([VISUAL_STEP_JS, ISO_SCENE_JS], { reduce: true });
    const seen: { fig: unknown; k: number }[] = [];
    document.addEventListener('gestalt-visual-step', (ev) =>
      seen.push((ev as unknown as CustomEvent<{ fig: unknown; k: number }>).detail),
    );
    (fig.querySelector('[data-vs-step="prev"]') as unknown as HTMLElement).click();
    expect(seen).toEqual([{ fig, k: 1 }]);
    expect(fig.querySelector('[data-iso-values]')!.textContent).toBe('0');
  });
});
