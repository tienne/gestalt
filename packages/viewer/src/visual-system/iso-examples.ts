import {
  isoFromNodeGraph,
  isoScene,
  type IsoSceneData,
} from '#design-system/visual/iso-scene/index.js';
import type { Source } from '#design-system/visual/render.js';

/**
 * 아이소메트릭 장면 예제. 두 결(dts, wks)을 Gestalt 자체 흐름으로만 그린다.
 * 참고한 제품의 문구, 인물, 그림은 옮기지 않는다.
 */

const GS: Source = { label: 'Gestalt 예시 데이터' };

/** dts 결: 시스템 흐름과 지표. 로컬 PR이 워크트리에서 리뷰 DB까지 가는 길 */
export const ISO_DTS: IsoSceneData = {
  flavor: 'dts',
  title: '로컬 PR이 저장되기까지',
  steps: ['요청', '처리', '저장', '그래프 조회'],
  metrics: [
    {
      label: '응답 시간',
      value: '1.2s',
      values: ['—', '120ms', '180ms', '1.2s'],
      glyph: 'hourglass',
      tone: 'danger',
      changed: 4,
    },
    {
      label: '저장된 PR',
      value: '12',
      values: ['11', '11', '12', '12'],
      glyph: 'database',
      tone: 'success',
      changed: [3, 3],
    },
    { label: '그래프 노드', value: '2,418', glyph: 'gear' },
  ],
  nodes: [
    {
      id: 'wt',
      shape: 'slab',
      label: '워크트리',
      glyph: 'laptop',
      tone: 2,
      at: { col: 0, row: 2 },
      state: { on: [1, 1] },
    },
    {
      id: 'mcp',
      shape: 'box',
      label: 'MCP 서버',
      face: 'PR',
      glyph: 'server',
      tone: 1,
      at: { col: 3, row: 0 },
      state: { on: [2, 2] },
    },
    {
      id: 'db',
      shape: 'cylinder',
      label: 'reviews.db',
      glyph: 'database',
      tone: 3,
      at: { col: 6, row: 2 },
      state: { on: [3, 3] },
    },
    {
      id: 'graph',
      shape: 'box',
      label: '코드 그래프',
      glyph: 'gear',
      tone: 4,
      at: { col: 3, row: 4.5 },
      progress: 0.6,
      state: { on: [4, 4], warn: 4 },
      tags: [{ text: '느림 1.2s', tone: 'danger', glyph: 'hourglass', when: 4 }],
    },
  ],
  links: [
    { from: 'wt', to: 'mcp', label: 'pr create', tokens: ['envelope'] },
    { from: 'mcp', to: 'db', label: 'INSERT', tokens: ['dot'], tone: 'accent', when: 2 },
    { from: 'mcp', to: 'graph', label: '영향 범위', dashed: true, when: 4 },
  ],
  legend: [
    { label: '요청', token: 'envelope' },
    { label: '쓰기', tone: 'accent' },
    { label: '조회(캐시 없음)', tone: 'neutral' },
  ],
  source: GS,
};

/** wks 결: 사람, 기관, 신뢰 경계. 세션 공유 메시지가 중계를 거쳐 팀원에게 가는 길 */
export const ISO_WKS: IsoSceneData = {
  flavor: 'wks',
  title: '세션 공유의 신뢰 경계',
  steps: ['평문 전송', '엿보기', '봉인', '잠금 확인'],
  metrics: [
    {
      label: '노출된 메시지',
      value: '0',
      values: ['0', '3', '3', '0'],
      glyph: 'eye',
      tone: 'danger',
      changed: [2, 3],
    },
    {
      label: '봉인 비율',
      value: '100%',
      values: ['0%', '0%', '100%', '100%'],
      glyph: 'sealed',
      tone: 'success',
      changed: 3,
    },
  ],
  panel: {
    title: '공유 점검',
    at: { col: -4.5, row: -6 },
    lines: [
      { text: '보내기 전에 봉인한다', mark: { tone: 'success', when: [3, 3] } },
      { text: '중계는 내용을 못 본다', mark: { tone: 'danger', when: [2, 2] } },
      { text: '열쇠는 받는 사람만 갖는다', mark: { tone: 'success', when: 4 } },
    ],
  },
  nodes: [
    { id: 'me', shape: 'figure', label: '공유하는 사람', tone: 2, at: { col: 0, row: 1 } },
    {
      id: 'relay',
      shape: 'tower',
      label: '중계',
      tone: 5,
      at: { col: 3, row: -0.5 },
      state: { pwned: [2, 2], shield: 4 },
    },
    {
      id: 'peer',
      shape: 'figure',
      label: '보는 팀원',
      tone: 1,
      at: { col: 6, row: 1 },
      state: { lock: 4 },
    },
    {
      id: 'eve',
      shape: 'figure',
      label: '엿보는 쪽',
      tone: 'neutral',
      at: { col: 1.5, row: 4.5 },
      state: { pwned: [2, 2] },
      tags: [{ text: '읽음: 평문', tone: 'danger', glyph: 'eye', when: [2, 2] }],
      when: [2, 2],
    },
    { id: 'daemon', shape: 'rack', label: 'peer 데몬', tone: 6, at: { col: 6.5, row: -3.5 } },
    {
      id: 'store',
      shape: 'building',
      label: '사내 저장소',
      glyph: 'bank',
      tone: 3,
      at: { col: 9.5, row: -1.5 },
    },
    { id: 'off', shape: 'ghost', label: '꺼진 기기', at: { col: 9.5, row: 2.5 } },
    { id: 'hub', shape: 'hex', label: '키 보관', glyph: 'key', tone: 4, at: { col: 8, row: 4.5 } },
  ],
  links: [
    { from: 'me', to: 'relay', tokens: ['envelope'], when: [1, 2] },
    { from: 'me', to: 'relay', tokens: ['sealed'], lock: 3, when: 3 },
    { from: 'relay', to: 'peer', tokens: ['envelope'], when: [1, 2] },
    { from: 'relay', to: 'peer', tokens: ['sealed'], lock: 3, when: 3 },
    { from: 'relay', to: 'eve', label: '복사', tone: 'danger', dashed: true, when: [2, 2] },
    { from: 'hub', to: 'peer', tokens: ['key'], label: '열쇠', when: 4 },
    { from: 'peer', to: 'daemon', dashed: true },
    { from: 'daemon', to: 'store' },
    { from: 'store', to: 'off', dashed: true, arrow: 'none' },
  ],
  legend: [
    { label: '평문', token: 'envelope' },
    { label: '봉인', token: 'sealed' },
    { label: '열쇠', token: 'key' },
    { label: '새어 나감', tone: 'danger' },
  ],
  source: GS,
};

/** 기존 관계 그래프 데이터를 그대로 넘긴 예 */
export const ISO_FROM_GRAPH: IsoSceneData = isoFromNodeGraph({
  title: 'visual-system 모듈(관계 그래프에서 변환)',
  groups: ['데이터', '렌더', '문서'],
  nodes: [
    { id: 'c', label: 'color', group: 0, x: 90, y: 60 },
    { id: 'cat', label: 'catalog', group: 0, x: 90, y: 190 },
    { id: 'r', label: 'render', group: 1, x: 280, y: 125 },
    { id: 'ex', label: 'examples', group: 1, x: 420, y: 60 },
    { id: 'd', label: 'docs', group: 2, x: 470, y: 200 },
  ],
  edges: [
    { from: 'c', to: 'r' },
    { from: 'cat', to: 'd' },
    { from: 'r', to: 'ex', active: true },
    { from: 'ex', to: 'd', label: '예제', pending: true },
  ],
  focus: ['r'],
  source: GS,
});

/** 단계 조합 예: 배포 흐름에서 단계마다 강조와 지표만 바뀐다 */
export const ISO_STEPS: IsoSceneData = {
  flavor: 'dts',
  title: '릴리스 한 번의 흐름',
  steps: ['태그', '빌드', '게시', '확인'],
  metrics: [
    {
      label: '단계',
      value: '4/4',
      values: ['1/4', '2/4', '3/4', '4/4'],
      glyph: 'signal',
      changed: [2, 4],
    },
    {
      label: '빌드 시간',
      value: '3m 45s',
      values: ['—', '3m 45s', '3m 45s', '3m 45s'],
      glyph: 'hourglass',
      changed: [2, 2],
    },
  ],
  nodes: [
    {
      id: 'tag',
      shape: 'slab',
      label: 'git tag',
      glyph: 'doc',
      tone: 2,
      at: { col: 0, row: 0 },
      state: { on: [1, 1] },
    },
    {
      id: 'ci',
      shape: 'box',
      label: 'CI',
      glyph: 'gear',
      tone: 1,
      at: { col: 3, row: 0 },
      state: { on: [2, 2] },
    },
    {
      id: 'reg',
      shape: 'cylinder',
      label: 'npm',
      glyph: 'cloud',
      tone: 3,
      at: { col: 6, row: 0 },
      state: { on: [3, 3] },
    },
    {
      id: 'user',
      shape: 'figure',
      label: '설치하는 사람',
      tone: 5,
      at: { col: 9, row: 0 },
      state: { on: [4, 4], shield: 4 },
    },
  ],
  links: [
    { from: 'tag', to: 'ci', when: 2, tokens: ['dot'], tone: 'accent' },
    { from: 'ci', to: 'reg', when: 3, tokens: ['dot'], tone: 'accent' },
    { from: 'reg', to: 'user', when: 4, label: 'install' },
  ],
  source: GS,
};

/** 컨덕터 주문 처리: 워커 하나가 끊겼다가 이어받아 머지까지 가는 흐름 */
export const ISO_CONDUCTOR: IsoSceneData = {
  flavor: 'dts',
  title: '컨덕터가 주문 두 개를 머지까지 끌고 가는 길',
  steps: ['접수', '배정', '끊김', '재개', '머지'],
  metrics: [
    {
      label: '진행 중 주문',
      value: '0',
      values: ['2', '2', '2', '1', '0'],
      glyph: 'gear',
      changed: [4, 5],
    },
    {
      label: '끊긴 워커',
      value: '0',
      values: ['0', '0', '1', '0', '0'],
      glyph: 'warning',
      tone: 'danger',
      changed: [3, 3],
    },
    {
      label: '머지된 PR',
      value: '2',
      values: ['0', '0', '0', '1', '2'],
      glyph: 'check',
      tone: 'success',
      changed: [4, 5],
    },
  ],
  nodes: [
    {
      id: 'jira',
      shape: 'slab',
      label: '지라 티켓',
      glyph: 'doc',
      tone: 2,
      at: { col: 0, row: 0 },
      state: { on: [1, 1] },
    },
    {
      id: 'slack',
      shape: 'slab',
      label: '슬랙 요청',
      glyph: 'phone',
      tone: 2,
      at: { col: 0, row: 3 },
      state: { on: [1, 1] },
    },
    {
      id: 'cond',
      shape: 'box',
      label: '컨덕터',
      glyph: 'gear',
      tone: 1,
      at: { col: 3.5, row: 1.5 },
      state: { on: [2, 2] },
    },
    {
      id: 'wa',
      shape: 'slab',
      label: '워커 A',
      glyph: 'laptop',
      tone: 4,
      at: { col: 7, row: -0.5 },
      state: { warn: [3, 3], on: [4, 4] },
      tags: [
        { text: '세션 끊김', tone: 'danger', glyph: 'warning', when: [3, 3] },
        { text: '이어받음', tone: 'success', glyph: 'check', when: [4, 4] },
      ],
    },
    {
      id: 'wb',
      shape: 'slab',
      label: '워커 B',
      glyph: 'laptop',
      tone: 4,
      at: { col: 7, row: 3.5 },
      state: { on: [2, 3] },
    },
    {
      id: 'gh',
      shape: 'building',
      label: 'GitHub',
      glyph: 'globe',
      tone: 3,
      at: { col: 10.5, row: 1.5 },
      state: { on: 5, shield: 5 },
    },
  ],
  links: [
    { from: 'jira', to: 'cond', tokens: ['envelope'], when: [1, 1] },
    { from: 'slack', to: 'cond', tokens: ['envelope'], when: [1, 1] },
    {
      from: 'cond',
      to: 'wa',
      label: '주문 1',
      route: 'straight',
      tokens: ['dot'],
      tone: 'accent',
      when: 2,
    },
    {
      from: 'cond',
      to: 'wb',
      label: '주문 2',
      route: 'straight',
      tokens: ['dot'],
      tone: 'accent',
      when: 2,
    },
    { from: 'wa', to: 'gh', label: 'PR', when: 4 },
    { from: 'wb', to: 'gh', label: 'PR', when: 3 },
  ],
  legend: [
    { label: '요청', token: 'envelope' },
    { label: '진행 중 주문', tone: 'accent' },
  ],
  source: GS,
};

/** 장애 회고: 캐시 지연이 API로 번졌다가 차단하고 복구하는 순서 */
export const ISO_INCIDENT: IsoSceneData = {
  flavor: 'wks',
  title: '캐시 지연이 번진 장애 회고',
  steps: ['평상시', '캐시 지연', '번짐', '차단', '복구'],
  metrics: [
    {
      label: '에러율',
      value: '0.1%',
      values: ['0.1%', '0.4%', '12%', '3%', '0.1%'],
      glyph: 'warning',
      tone: 'danger',
      changed: [2, 4],
    },
    {
      label: 'p95 응답',
      value: '90ms',
      values: ['80ms', '900ms', '4.2s', '1.1s', '90ms'],
      glyph: 'hourglass',
      tone: 'warning',
      changed: [2, 4],
    },
  ],
  panel: {
    title: '회고 메모',
    at: { col: -4.5, row: -5.5 },
    lines: [
      { text: '캐시 응답이 먼저 느려졌다', mark: { tone: 'danger', when: [2, 2] } },
      { text: '재시도가 API 두 대로 번졌다', mark: { tone: 'danger', when: [3, 3] } },
      { text: '서킷 브레이커로 끊었다', mark: { tone: 'success', when: [4, 4] } },
      { text: '캐시 타임아웃을 줄였다', mark: { tone: 'success', when: 5 } },
    ],
  },
  nodes: [
    { id: 'users', shape: 'figure', label: '사용자', tone: 2, at: { col: 0, row: 1 } },
    {
      id: 'lb',
      shape: 'hex',
      label: '로드밸런서',
      glyph: 'signal',
      tone: 5,
      at: { col: 3, row: 1 },
    },
    {
      id: 'api1',
      shape: 'rack',
      label: 'API 1',
      tone: 1,
      at: { col: 6, row: -1.5 },
      state: { pwned: [3, 3], on: 5 },
    },
    {
      id: 'api2',
      shape: 'rack',
      label: 'API 2',
      tone: 1,
      at: { col: 6, row: 3.5 },
      state: { pwned: [3, 3], lock: [4, 4], on: 5 },
    },
    {
      id: 'redis',
      shape: 'cylinder',
      label: 'Redis',
      glyph: 'database',
      tone: 3,
      at: { col: 9.5, row: 1 },
      state: { warn: [2, 3], shield: 5 },
      tags: [{ text: '지연 900ms', tone: 'warning', glyph: 'hourglass', when: [2, 3] }],
    },
  ],
  links: [
    { from: 'users', to: 'lb', tokens: ['dot', 'dot'] },
    { from: 'lb', to: 'api1', tokens: ['dot'] },
    { from: 'lb', to: 'api2', tokens: ['dot'], lock: [4, 4] },
    { from: 'api1', to: 'redis', label: '조회' },
    { from: 'api2', to: 'redis', label: '재시도', tone: 'danger', dashed: true, when: [3, 3] },
  ],
  legend: [
    { label: '요청', token: 'dot' },
    { label: '재시도 폭주', tone: 'danger' },
  ],
  source: GS,
};

export const isoExamples = (): {
  catalogId: string;
  title: string;
  html: string;
  usage: string;
}[] => [
  {
    catalogId: 'iso-scene',
    title: 'dts 결 — 흐름과 지표',
    html: isoScene(ISO_DTS),
    usage: "isoScene({ flavor: 'dts', nodes, links, metrics, steps })",
  },
  {
    catalogId: 'iso-scene',
    title: 'wks 결 — 사람과 신뢰 경계',
    html: isoScene(ISO_WKS),
    usage: "isoScene({ flavor: 'wks', nodes, links, panel, steps })",
  },
  {
    catalogId: 'iso-scene',
    title: '관계 그래프에서 변환',
    html: isoScene(ISO_FROM_GRAPH),
    usage: 'isoScene(isoFromNodeGraph({ nodes, edges, groups, focus }))',
  },
  {
    catalogId: 'combo-iso-steps',
    title: '단계마다 강조 옮기기',
    html: isoScene(ISO_STEPS, 'combo-iso-steps'),
    usage: 'isoScene({ steps, nodes: [{ state: { on: [k, k] } }], metrics: [{ values }] })',
  },
  {
    catalogId: 'combo-iso-steps',
    title: '컨덕터 주문 처리',
    html: isoScene(ISO_CONDUCTOR, 'iso-conductor'),
    usage:
      'isoScene({ steps, nodes: [{ state: { warn: [3, 3] }, tags: [{ when: [3, 3] }] }], links: [{ when: 4 }] })',
  },
  {
    catalogId: 'iso-scene',
    title: '장애 회고 — 번짐과 복구',
    html: isoScene(ISO_INCIDENT, 'iso-incident'),
    usage: "isoScene({ flavor: 'wks', steps, panel: { lines: [{ mark: { when } }] }, metrics })",
  },
  {
    catalogId: 'motion-ambient',
    title: '선 위를 흐르는 토큰',
    html: isoScene(
      {
        flavor: 'wks',
        title: '봉인한 메시지 흐름',
        nodes: [
          { id: 'a', shape: 'figure', label: '보내는 사람', tone: 2, at: { col: 0, row: 0 } },
          { id: 't', shape: 'tower', label: '중계', tone: 5, at: { col: 3, row: 0 } },
          { id: 'b', shape: 'figure', label: '받는 사람', tone: 1, at: { col: 6, row: 0 } },
        ],
        links: [
          { from: 'a', to: 't', tokens: ['sealed', 'sealed'] },
          { from: 't', to: 'b', tokens: ['sealed', 'key'] },
        ],
        source: GS,
      },
      'motion-ambient',
    ),
    usage:
      '선마다 토큰이 3.2초 주기로 흐르고 양 끝에서 흐려진다. 모션을 줄이면 1/3, 2/3 자리에 멈춘다',
  },
];
