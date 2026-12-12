import type { MotionId } from '../theme/motion.js';
import { BADGE_CSS, CARD_CSS, TABLE_CSS, TAB_CSS } from '../theme/css.js';
import {
  BUTTON_CSS,
  DIALOG_CSS,
  DISCLOSURE_CSS,
  EMPTY_CSS,
  AGO_CSS,
  STEPS_CSS,
  TASK_ROW_CSS,
  FIELD_CSS,
  POPOVER_CSS,
  TOGGLE_GROUP_CSS,
} from '../ui/css.js';

/**
 * 시각화 카탈로그. 모든 요소가 안정적인 ID를 갖고 문서 사이트, 제품 렌더러, 이행표가 같은 ID로 서로를 찾는다.
 * ID는 저장값이라 이름을 바꿔도 그대로 둔다. 조합(combo-*)은 기본 요소 위에 상태 순서를 얹은 사용 패턴이라 따로 표시한다.
 */

export const CATEGORIES = [
  { id: 'chart-number', name: '차트·수치' },
  { id: 'compare-ratio', name: '비교·비율' },
  { id: 'flow-structure', name: '흐름·관계·구조' },
  { id: 'time-event', name: '시간·이벤트' },
  { id: 'state-matrix', name: '상태·매트릭스' },
  { id: 'evidence-change', name: '근거·변경' },
  { id: 'slide-composition', name: '장표 구성·시각적 서술' },
  { id: 'motion-interaction', name: '모션·전환·조작' },
] as const;

export type CategoryId = (typeof CATEGORIES)[number]['id'];

/** 요소가 받는 데이터 필드. 문서의 데이터, 표기 칸이 이 이름을 그대로 보여준다 */
export type DataField =
  | 'title'
  | 'value'
  | 'unit'
  | 'denominator'
  | 'axis'
  | 'series'
  | 'label'
  | 'time'
  | 'duration'
  | 'relation'
  | 'node'
  | 'group'
  | 'state'
  | 'source'
  | 'quote'
  | 'before'
  | 'after'
  | 'step'
  | 'focus'
  | 'image';

export interface CatalogOrigin {
  product: string;
  file: string;
  /** 그 제품 안에서 부르는 이름(도식 kind, 위젯 kind, 템플릿 장 역할) */
  name?: string;
}

export interface CatalogItem {
  id: string;
  category: CategoryId;
  name: string;
  purpose: string;
  data: DataField[];
  /** 표기 규칙. 단위, 분모, 범례처럼 정지본에서도 꼭 보여야 하는 것 */
  notation: string[];
  states: string[];
  operations: string[];
  motions: MotionId[];
  colorRoles: string[];
  origins: CatalogOrigin[];
  /** 조합이면 기반 요소 ID */
  basedOn?: string[];
  combo?: boolean;
}

const DIGEST_DIAGRAM = (
  name: string,
  file = 'packages/viewer/src/digest/svg.ts',
): CatalogOrigin => ({
  product: 'Video Digest',
  file,
  name,
});
const DIGEST_EXTENDED = (name: string) =>
  DIGEST_DIAGRAM(name, 'packages/viewer/src/digest/svg-extended.ts');
const LENS_WIDGET = (name: string): CatalogOrigin => ({
  product: 'Lens',
  file: 'packages/viewer/src/digest/render-widgets.ts',
  name,
});
const SLIDE = (name: string): CatalogOrigin => ({
  product: 'Presentation',
  file: 'plugin/role-agents/presentation-designer/templates/*.html',
  name,
});
const PRD = (name: string): CatalogOrigin => ({
  product: 'PRD View',
  file: 'packages/viewer/src/digest/render-prd-views.ts',
  name,
});
const ONBOARDING = (name: string): CatalogOrigin => ({
  product: 'Onboarding',
  file: 'packages/viewer/src/onboarding/visuals.ts',
  name,
});

const SERIES = ['series-1', 'series-2', 'series-3', 'series-4', 'series-5', 'series-6'];
const BASE = ['text', 'text-muted', 'border', 'surface'];
// 진행 중과 시작 전을 선 모양으로 가르는 규칙. 노드 그래프와 레인 그래프가 같이 따른다
const FLOW_NOTATION = [
  '진행 중 선은 info-fill 실선이고 흐르는 점이 붙는다',
  '흐르는 점은 한 화면에 하나다',
  '시작 전 대상으로 가는 선만 점선(dash-pending)이다',
];
const STATUS = [
  'success-fill',
  'warning-fill',
  'danger-fill',
  'info-fill',
  'success-text',
  'warning-text',
  'danger-text',
  'info-text',
];

type Draft = Omit<
  CatalogItem,
  'notation' | 'states' | 'operations' | 'motions' | 'colorRoles' | 'origins'
> &
  Partial<
    Pick<CatalogItem, 'notation' | 'states' | 'operations' | 'motions' | 'colorRoles' | 'origins'>
  >;

const item = (d: Draft): CatalogItem => ({
  notation: [],
  states: ['정지'],
  operations: [],
  motions: [],
  colorRoles: BASE,
  origins: [],
  ...d,
});

const combo = (
  id: string,
  category: CategoryId,
  name: string,
  purpose: string,
  data: DataField[],
  basedOn: string[],
  extra: Partial<CatalogItem>,
): CatalogItem => item({ id, category, name, purpose, data, basedOn, combo: true, ...extra });

export const CATALOG: CatalogItem[] = [
  // 차트, 수치
  item({
    id: 'stat-card',
    category: 'chart-number',
    name: '수치 카드',
    purpose: '핵심 숫자 하나와 그 숫자가 무엇을 재는지를 함께 보인다',
    data: ['value', 'unit', 'label', 'source'],
    notation: ['단위는 숫자 옆에 붙인다', '원문 정밀도를 바꾸지 않는다'],
    colorRoles: [...BASE],
    origins: [DIGEST_DIAGRAM('stat'), SLIDE('stat'), ONBOARDING('stat-card')],
    motions: ['motion-enter'],
  }),
  item({
    id: 'big-number',
    category: 'chart-number',
    name: '큰 숫자',
    purpose: '장표 한 장을 숫자 하나와 한 줄 맥락으로 채운다',
    data: ['value', 'unit', 'label', 'source'],
    notation: ['맥락 문장 한 줄', '출처는 하단'],
    colorRoles: [...BASE],
    origins: [SLIDE('number')],
    motions: ['motion-enter', 'motion-data'],
  }),
  item({
    id: 'bar-horizontal',
    category: 'chart-number',
    name: '가로 막대',
    purpose: '항목 이름이 긴 값을 같은 축에서 비교한다',
    data: ['label', 'value', 'unit', 'axis', 'focus', 'source'],
    notation: ['막대 끝에 값 라벨', '축은 0에서 시작', '강조 대상은 이름도 함께 굵게'],
    states: ['정지', '강조'],
    operations: ['강조 대상 바꾸기'],
    motions: ['motion-reveal', 'motion-emphasis'],
    colorRoles: [...BASE, 'accent-fill', 'text-muted'],
    origins: [SLIDE('bar-chart'), ONBOARDING('bar-horizontal')],
  }),
  item({
    id: 'bar-vertical',
    category: 'chart-number',
    name: '세로 막대',
    purpose: '순서가 있는 범주나 짧은 기간의 값을 비교한다',
    data: ['label', 'value', 'unit', 'axis', 'source'],
    notation: ['막대 위 값 라벨', '축은 0에서 시작'],
    motions: ['motion-reveal'],
    colorRoles: [...BASE, 'series-1', 'series-2'],
    origins: [SLIDE('bar-chart')],
  }),
  item({
    id: 'trend-line',
    category: 'chart-number',
    name: '추세선',
    purpose: '시간이나 세대에 따른 값의 변화를 계열별로 보인다',
    data: ['series', 'time', 'value', 'unit', 'axis', 'source'],
    notation: ['계열마다 선 모양과 표식이 다르다', '선 끝에 직접 라벨', '축 범위를 적는다'],
    motions: ['motion-data'],
    colorRoles: [...BASE, ...SERIES],
    origins: [
      {
        product: 'Execute Evolution',
        file: 'packages/code-graph/src/graph-viz/evolution-html-generator.ts',
        name: 'Chart.js line',
      },
    ],
  }),
  item({
    id: 'donut',
    category: 'chart-number',
    name: '도넛',
    purpose: '전체에서 한 부분이 차지하는 비율을 보인다',
    data: ['value', 'denominator', 'unit', 'label', 'source'],
    notation: ['중앙에 비율 숫자', '분모를 같이 적는다'],
    motions: ['motion-data'],
    colorRoles: [...BASE, 'series-1'],
  }),
  item({
    id: 'treemap',
    category: 'chart-number',
    name: '트리맵',
    purpose: '값 크기를 면적으로 보여 어느 항목이 큰 몫을 차지하는지 보인다',
    data: ['value', 'unit', 'label', 'group', 'source'],
    notation: ['값은 원문 숫자 그대로', '묶음마다 계열색 하나', '작은 칸은 글자를 빼고 title에만'],
    motions: ['motion-enter'],
    colorRoles: [...BASE, ...SERIES],
    origins: [DIGEST_EXTENDED('treemap')],
  }),
  item({
    id: 'bar-transition',
    category: 'chart-number',
    name: '막대 전환',
    purpose: '조건을 바꿨을 때 같은 항목의 값이 어떻게 달라지는지 보인다',
    data: ['label', 'value', 'unit', 'state', 'source'],
    notation: ['조건 이름이 버튼에 그대로', '두 조건 모두 원문 값'],
    states: ['조건 A', '조건 B'],
    operations: ['조건 토글'],
    motions: ['motion-data'],
    colorRoles: [...BASE, 'accent-fill', 'series-2'],
    origins: [LENS_WIDGET('toggleBars')],
  }),

  // 비교, 비율
  item({
    id: 'comparison-cards',
    category: 'compare-ratio',
    name: '비교 카드',
    purpose: '두세 대안의 이득과 비용을 나란히 놓는다',
    data: ['group', 'label', 'value', 'source'],
    notation: ['카드마다 같은 칸 순서'],
    colorRoles: [...BASE, 'border-strong'],
    origins: [
      {
        product: 'Research HTML',
        file: 'packages/viewer/src/research/render-html.ts',
        name: '비교표',
      },
    ],
  }),
  item({
    id: 'compare-columns',
    category: 'compare-ratio',
    name: '양쪽 비교',
    purpose: '두 대상의 속성을 같은 줄에서 견준다',
    data: ['group', 'label', 'source'],
    notation: ['왼쪽과 오른쪽 제목 고정'],
    origins: [DIGEST_DIAGRAM('compare'), PRD('compare'), ONBOARDING('compare-columns')],
    motions: ['motion-enter'],
  }),
  item({
    id: 'dot-grid',
    category: 'compare-ratio',
    name: '점 격자',
    purpose: '100칸처럼 분모를 먼저 보이고 해당 칸을 채운다',
    data: ['value', 'denominator', 'label', 'source'],
    notation: ['분모가 먼저 보인다', '채운 칸 수를 숫자로도 적는다'],
    motions: ['motion-reveal'],
    colorRoles: [...BASE, 'series-1'],
  }),
  item({
    id: 'heatmap',
    category: 'compare-ratio',
    name: '히트맵',
    purpose: '행과 열이 만나는 칸의 값 크기를 농도로 보인다',
    data: ['label', 'group', 'value', 'unit', 'source'],
    notation: ['칸마다 값 숫자', '농도 범례'],
    operations: ['칸 초점'],
    colorRoles: [...BASE, 'series-1', 'highlight'],
    origins: [LENS_WIDGET('heatmap')],
  }),
  item({
    id: 'layer-stack',
    category: 'compare-ratio',
    name: '층 구조',
    purpose: '층마다 범주와 대표 수치를 쌓아 위계를 보인다',
    data: ['group', 'label', 'value', 'focus'],
    notation: ['층 이름 왼쪽, 값 오른쪽'],
    states: ['정지', '현재 층'],
    operations: ['층 이동'],
    motions: ['motion-navigate'],
    colorRoles: [...BASE, 'accent-fill', 'highlight'],
    origins: [ONBOARDING('layer-stack')],
  }),
  item({
    id: 'balance-scale',
    category: 'compare-ratio',
    name: '저울',
    purpose: '두 쪽 근거를 올려 판단이 어느 쪽으로 기우는지 보인다',
    data: ['group', 'label', 'value', 'step'],
    notation: ['양쪽 근거 목록이 같이 보인다'],
    states: ['기준 n개'],
    operations: ['기준 하나씩 올리기'],
    motions: ['motion-data'],
    colorRoles: [...BASE, 'border-strong', 'series-2'],
  }),

  // 흐름, 관계, 구조
  item({
    id: 'flow',
    category: 'flow-structure',
    name: '흐름',
    purpose: '단계가 한 방향으로 이어지는 과정을 보이고 조건에서 예와 아니오로 나뉜다',
    data: ['node', 'relation', 'label'],
    notation: [
      '화살표 방향',
      '단계 번호',
      '조건 단계는 양 끝이 뾰족한 상자이고 목록에 (조건)을 적는다',
      '분기 화살표 옆에 예와 아니오를 적는다',
    ],
    motions: ['motion-enter', 'motion-reveal'],
    colorRoles: [...BASE, 'accent-fill'],
    origins: [DIGEST_DIAGRAM('flow'), PRD('flow'), ONBOARDING('flow')],
  }),
  item({
    id: 'cycle',
    category: 'flow-structure',
    name: '순환',
    purpose: '끝이 처음으로 돌아오는 반복 과정을 보인다',
    data: ['node', 'relation'],
    notation: ['시작 지점 표시'],
    motions: ['motion-enter'],
    colorRoles: [...BASE, 'accent-fill'],
    origins: [DIGEST_DIAGRAM('cycle'), ONBOARDING('cycle')],
  }),
  item({
    id: 'tree',
    category: 'flow-structure',
    name: '트리',
    purpose: '상위 개념에서 하위 항목으로 갈라지는 구조를 보인다',
    data: ['node', 'relation', 'group'],
    motions: ['motion-enter'],
    colorRoles: [...BASE, 'accent-fill'],
    origins: [DIGEST_DIAGRAM('tree'), ONBOARDING('tree')],
  }),
  item({
    id: 'causal',
    category: 'flow-structure',
    name: '인과',
    purpose: '원인과 결과의 연결을 근거와 함께 보인다',
    data: ['node', 'relation', 'source'],
    notation: ['관계 이름을 선 위에'],
    motions: ['motion-enter'],
    colorRoles: [...BASE, 'accent-fill'],
    origins: [DIGEST_DIAGRAM('causal')],
  }),
  item({
    id: 'fishbone',
    category: 'flow-structure',
    name: '피시본',
    purpose: '결과 하나에 원인 묶음을 뼈로 달아 원인을 한눈에 늘어놓는다',
    data: ['node', 'group', 'relation', 'source'],
    notation: ['결과는 오른쪽 머리', '원인 뼈는 위아래 번갈아'],
    motions: ['motion-enter'],
    colorRoles: [...BASE, 'accent-fill', 'on-accent'],
    origins: [DIGEST_EXTENDED('fishbone')],
  }),
  item({
    id: 'sankey',
    category: 'flow-structure',
    name: '생키',
    purpose: '출발에서 도착으로 넘어가는 양을 띠 두께로 보여 어디로 얼마나 빠지는지 보인다',
    data: ['node', 'relation', 'value', 'unit', 'source'],
    notation: [
      '띠 두께는 원문 값에 비례',
      '띠 색은 출발 노드 계열색',
      '도착만 하는 노드는 중립색',
      '왼쪽에서 오른쪽 한 방향',
    ],
    motions: ['motion-enter'],
    colorRoles: [...BASE, ...SERIES],
    origins: [DIGEST_EXTENDED('sankey')],
  }),
  item({
    id: 'hub',
    category: 'flow-structure',
    name: '허브',
    purpose: '중심 개념 하나에 주변 요소가 붙는 구조를 보인다',
    data: ['node', 'relation', 'focus'],
    states: ['정지', '초점'],
    motions: ['motion-enter', 'motion-emphasis'],
    colorRoles: [...BASE, 'accent-fill'],
    origins: [DIGEST_DIAGRAM('hub'), ONBOARDING('hub')],
  }),
  item({
    id: 'node-graph',
    category: 'flow-structure',
    name: '노드 그래프',
    purpose: '여러 종류의 노드와 관계를 범례와 함께 탐색한다',
    data: ['node', 'relation', 'group', 'source'],
    notation: ['노드 종류 범례', '관계 종류는 선 모양으로도 구분', ...FLOW_NOTATION],
    states: ['정지', '초점', '이웃 강조'],
    operations: ['검색', '초점', '확대와 이동'],
    motions: ['motion-emphasis', 'motion-navigate', 'motion-activity'],
    colorRoles: [...BASE, ...SERIES, 'focus', 'info-fill'],
    origins: [
      { product: 'Architecture', file: 'packages/viewer/src/architecture/html-renderer.ts' },
      { product: 'Code Graph', file: 'packages/code-graph/src/graph-viz/html-generator.ts' },
      ONBOARDING('node-graph'),
    ],
  }),
  item({
    id: 'iso-scene',
    category: 'flow-structure',
    name: '아이소메트릭 장면',
    purpose:
      '시스템 흐름이나 사람과 기관 사이 신뢰 경계를 바닥 위 입체 도형과 연결선으로 보이고 단계마다 상태가 어떻게 바뀌는지 따라간다',
    data: ['node', 'relation', 'group', 'state', 'value', 'label', 'step', 'source'],
    notation: [
      '도형은 바닥 다각형을 세운 것(extrude)이고 상자, 판, 원기둥, 육각기둥, 사람, 기지국, 서버 랙, 건물, 빈 자리 프리셋이 있다',
      '노드 자리는 화면 칸(col, row)으로 적고 없으면 연결을 따라 층을 나눠 놓는다',
      '이름표는 잉크 테두리 알약이고 강조는 바닥판, 뚫림은 위험 색 면, 방패와 자물쇠는 배지로 표시한다',
      '지표 카드는 장면 위, 범례는 장면 아래에 둔다',
      '두 결(dts: 흐름과 지표, wks: 사람과 신뢰 경계)은 같은 데이터 꼴을 쓴다',
    ],
    states: ['정지', '강조', '경고', '뚫림', '방패', '잠금', '단계 n'],
    operations: ['단계 이전과 다음'],
    motions: ['motion-reveal', 'motion-emphasis', 'motion-data', 'motion-ambient'],
    colorRoles: [
      ...BASE,
      ...SERIES,
      ...STATUS,
      'success-subtle',
      'danger-subtle',
      'line-strong',
      'sheet',
    ],
    origins: [ONBOARDING('iso-scene')],
  }),
  item({
    id: 'state-machine',
    category: 'flow-structure',
    name: '상태 머신',
    purpose: '상태와 전이 조건을 보이고 현재 상태를 따라간다',
    data: ['state', 'relation', 'step'],
    states: ['상태 n'],
    operations: ['단계 이전과 다음'],
    motions: ['motion-reveal'],
    colorRoles: [...BASE, 'accent-fill'],
    origins: [LENS_WIDGET('stateMachine')],
  }),
  item({
    id: 'sequence',
    category: 'flow-structure',
    name: '시퀀스',
    purpose: '참여자 사이에 오가는 메시지 순서를 보인다',
    data: ['node', 'relation', 'step'],
    notation: [
      '응답 메시지는 점선 화살표',
      '되풀이되는 메시지 묶음은 점선 틀로 감싸고 틀 머리에 ↻와 반복 조건을 적는다',
    ],
    states: ['단계 n'],
    operations: ['단계 이전과 다음'],
    motions: ['motion-reveal'],
    colorRoles: [...BASE, 'accent-fill'],
    origins: [
      LENS_WIDGET('sequence'),
      { product: 'Architecture', file: 'packages/viewer/src/architecture/sequence-views.ts' },
      ONBOARDING('sequence'),
    ],
  }),
  item({
    id: 'swimlane',
    category: 'flow-structure',
    name: '스윔레인',
    purpose: '누가 어떤 단계를 맡는지 줄을 나눠 보인다',
    data: ['group', 'node', 'relation', 'step'],
    states: ['단계 n'],
    operations: ['단계 이전과 다음'],
    motions: ['motion-reveal'],
    colorRoles: [...BASE, 'accent-fill'],
    origins: [LENS_WIDGET('swimlane'), DIGEST_EXTENDED('swimlane')],
  }),
  item({
    id: 'lane-graph',
    category: 'flow-structure',
    name: '레인 그래프',
    purpose: '여러 갈래가 나뉘고 합쳐지는 흐름을 줄 단위로 보인다',
    data: ['group', 'node', 'relation', 'step'],
    notation: FLOW_NOTATION,
    states: ['단계 n'],
    operations: ['단계 이전과 다음'],
    motions: ['motion-reveal', 'motion-activity'],
    colorRoles: [...BASE, ...SERIES.slice(0, 4), 'info-fill'],
    origins: [LENS_WIDGET('laneGraph')],
  }),
  item({
    id: 'analogy-map',
    category: 'flow-structure',
    name: '비유 지도',
    purpose: '원래 개념과 비유를 짝지어 대응 관계를 보인다',
    data: ['node', 'relation', 'label'],
    notation: ['원문과 비유를 구분 표기'],
    operations: ['짝 초점'],
    colorRoles: [...BASE, 'accent-text', 'highlight'],
    origins: [LENS_WIDGET('analogyMap')],
  }),
  item({
    id: 'group-map',
    category: 'flow-structure',
    name: '묶음 지도',
    purpose: '기능을 쓰임새별 묶음으로 나눠 각 묶음이 언제 쓰이고 무엇이 들었는지 한 화면에 보인다',
    data: ['group', 'label', 'node'],
    notation: [
      '묶음마다 번호와 계열색을 단다',
      '언제 쓰는지 한두 문장',
      '칩은 묶음에 든 명령이나 기능 이름을 그대로 적는다',
      '카드 순서가 읽는 순서다',
    ],
    operations: ['카드를 눌러 묶음 설명으로 이동'],
    motions: ['motion-navigate'],
    colorRoles: [...BASE, ...SERIES, 'focus'],
    origins: [ONBOARDING('group-map')],
  }),

  // 시간, 이벤트
  item({
    id: 'timeline',
    category: 'time-event',
    name: '타임라인',
    purpose: '사건을 시간 순서로 놓는다',
    data: ['time', 'label', 'source'],
    notation: ['시각 표기를 원문 그대로'],
    motions: ['motion-enter', 'motion-reveal'],
    colorRoles: [...BASE, 'accent-fill'],
    origins: [DIGEST_DIAGRAM('timeline'), PRD('timeline'), ONBOARDING('timeline')],
  }),
  item({
    id: 'gantt',
    category: 'time-event',
    name: '간트',
    purpose: '작업마다 시작과 끝 칸에 막대를 놓아 겹치는 기간과 선후 관계를 보인다',
    data: ['time', 'duration', 'label', 'relation', 'source'],
    notation: [
      '작업이 둘 이상 걸친 칸은 바탕을 칠한다',
      '선행 작업은 막대 끝에서 다음 막대 머리로 화살표',
    ],
    motions: ['motion-enter', 'motion-reveal'],
    colorRoles: [...BASE, 'accent-fill', ...SERIES],
    origins: [DIGEST_EXTENDED('gantt')],
  }),
  item({
    id: 'calendar',
    category: 'time-event',
    name: '달력',
    purpose: '날짜에 걸친 일정이나 사건을 칸으로 보인다',
    data: ['time', 'label', 'state'],
    operations: ['날짜 칸 초점'],
    colorRoles: [...BASE, 'accent-fill', 'highlight'],
    origins: [LENS_WIDGET('calendar')],
  }),
  item({
    id: 'stepper',
    category: 'time-event',
    name: '스테퍼',
    purpose: '순서가 있는 단계를 하나씩 넘기며 설명한다',
    data: ['step', 'label', 'source'],
    notation: [
      '되돌아가는 흐름은 본 흐름 위 화살표',
      '곁가지는 본 흐름 아래로 갈라졌다 돌아오는 점선 고리와 점선 카드로 그린다',
    ],
    states: ['단계 n'],
    operations: ['단계 이전과 다음', '화살표 키'],
    motions: ['motion-reveal'],
    colorRoles: [...BASE, 'accent-fill', 'on-accent'],
    origins: [LENS_WIDGET('stepper'), ONBOARDING('stepper')],
  }),
  item({
    id: 'step-slider',
    category: 'time-event',
    name: '단계 슬라이더',
    purpose: '정수 단계를 슬라이더로 골라 상태를 비교한다',
    data: ['step', 'value', 'label'],
    states: ['단계 n'],
    operations: ['슬라이더', '화살표 키'],
    motions: ['motion-reveal', 'motion-data'],
    colorRoles: [...BASE, 'accent-fill'],
    origins: [LENS_WIDGET('stepSlider')],
  }),
  item({
    id: 'event-log',
    category: 'time-event',
    name: '이벤트 로그',
    purpose: '실시간으로 쌓이는 사건을 시각, 출처, 상태와 함께 보인다',
    data: ['time', 'label', 'state', 'source'],
    notation: ['시각은 고정 폭 숫자', '소스 배지'],
    states: ['읽는 중', '새 항목 있음'],
    operations: ['접고 펴기', '필터'],
    motions: ['motion-live'],
    colorRoles: [...BASE, ...STATUS],
    origins: [
      { product: 'Peer', file: 'packages/peer/src/peer/viewer-html.ts' },
      { product: 'Conductor 결과', file: 'packages/conductor/src/conductor-web/html.ts' },
    ],
  }),
  item({
    id: 'duration-bar',
    category: 'time-event',
    name: '기간 막대',
    purpose: '전체 시간 안에서 구간 길이를 비교한다',
    data: ['duration', 'label', 'unit'],
    notation: ['구간 길이 숫자', '전체 길이'],
    colorRoles: [...BASE, 'accent-fill', 'series-2'],
  }),

  // 상태, 매트릭스
  item({
    id: 'status-badge',
    category: 'state-matrix',
    name: '상태 배지',
    purpose: '업무 상태를 색, 기호, 라벨로 함께 보인다',
    data: ['state', 'label'],
    notation: ['색만으로 구분하지 않는다. 기호와 라벨이 같이 있다'],
    colorRoles: STATUS,
    origins: [
      { product: 'Conductor 결과', file: 'packages/conductor/src/conductor-web/html.ts' },
      { product: 'Local PR', file: 'packages/local-pr/src/local-pr-web/html-generator.ts' },
    ],
  }),
  item({
    id: 'status-matrix',
    category: 'state-matrix',
    name: '상태 매트릭스',
    purpose: '행과 열이 만나는 칸마다 상태를 보인다',
    data: ['label', 'group', 'state'],
    notation: ['빈 값은 빈 칸이 아니라 "없음"으로'],
    operations: ['칸 초점'],
    colorRoles: [...BASE, ...STATUS],
    origins: [PRD('status matrix')],
  }),
  item({
    id: 'quadrant',
    category: 'state-matrix',
    name: '사분면',
    purpose: '두 기준으로 항목을 네 칸에 나눈다',
    data: ['axis', 'label', 'group'],
    notation: ['두 축 이름'],
    colorRoles: [...BASE, 'accent-fill'],
    origins: [DIGEST_DIAGRAM('matrix')],
    motions: ['motion-enter'],
  }),
  item({
    id: 'mark-grid',
    category: 'state-matrix',
    name: '격자표',
    purpose:
      '단계와 자리가 만나는 칸에 점과 짧은 라벨을 찍어 어느 단계가 어디에 무엇을 남기는지 보인다',
    data: ['axis', 'group', 'label', 'source'],
    notation: [
      '열 머리에 행위자 배지(사람, AI, 코드)는 글자와 색을 같이 쓴다',
      '점이 없는 칸은 빈칸',
      '결론 한 줄은 표 아래 캡션',
    ],
    motions: ['motion-enter'],
    colorRoles: [...BASE, 'accent-fill', 'series-1', 'series-2', 'series-3'],
    origins: [DIGEST_EXTENDED('grid')],
  }),
  item({
    id: 'choice-grid',
    category: 'state-matrix',
    name: '선택 격자',
    purpose: '여러 선택지 중 고른 것을 표시한다',
    data: ['label', 'focus'],
    states: ['선택'],
    colorRoles: [...BASE, 'accent-fill', 'on-accent'],
    origins: [DIGEST_DIAGRAM('pickGrid')],
    motions: ['motion-emphasis'],
  }),

  // 근거, 변경
  item({
    id: 'source-cite',
    category: 'evidence-change',
    name: '출처 표시',
    purpose: '문장이나 값이 어디서 왔는지 원문 위치로 잇는다',
    data: ['source', 'time'],
    notation: ['위치(쪽, 타임코드)를 링크 텍스트로'],
    operations: ['출처 열기'],
    colorRoles: [...BASE, 'accent-text', 'focus'],
    origins: [
      {
        product: 'Video Digest',
        file: 'packages/viewer/src/digest/render-blocks.ts',
        name: 'cite',
      },
      { product: 'Lens', file: 'packages/viewer/src/digest/render-lens.ts', name: 'loc' },
      ONBOARDING('source-cite'),
    ],
  }),
  item({
    id: 'quote-card',
    category: 'evidence-change',
    name: '인용 카드',
    purpose: '원문 문장을 그대로 옮기고 출처를 붙인다',
    data: ['quote', 'source'],
    notation: ['원문 그대로', '재구성과 구분'],
    colorRoles: [...BASE, 'border-strong'],
    origins: [
      { product: 'Lens', file: 'packages/viewer/src/digest/render-lens.ts', name: 'quote' },
      SLIDE('quote'),
    ],
  }),
  item({
    id: 'line-highlight',
    category: 'evidence-change',
    name: '줄 강조',
    purpose: '긴 원문에서 읽을 줄만 강조하고 나머지는 남긴다',
    data: ['quote', 'focus', 'source'],
    states: ['강조 줄 n'],
    operations: ['강조 줄 이동'],
    motions: ['motion-emphasis'],
    colorRoles: [...BASE, 'highlight'],
  }),
  item({
    id: 'before-after',
    category: 'evidence-change',
    name: '전후 비교',
    purpose: '바뀌기 전과 후를 같은 틀에서 견준다',
    data: ['before', 'after', 'label', 'source'],
    notation: ['전과 후 라벨 고정'],
    states: ['전', '후'],
    operations: ['전후 토글'],
    motions: ['motion-data'],
    colorRoles: [...BASE, 'accent-fill'],
    origins: [DIGEST_DIAGRAM('beforeAfter'), LENS_WIDGET('beforeAfter')],
  }),
  item({
    id: 'diff',
    category: 'evidence-change',
    name: '변경 비교',
    purpose: '추가, 삭제, 변경을 줄 단위로 보인다',
    data: ['before', 'after', 'state'],
    notation: ['+ − ~ 기호가 색과 같이 붙는다'],
    colorRoles: [
      ...BASE,
      'diff-added-bg',
      'diff-removed-bg',
      'diff-changed-bg',
      'diff-added-text',
      'diff-removed-text',
      'diff-changed-text',
    ],
    origins: [
      { product: 'Local PR', file: 'packages/local-pr/src/local-pr-web/html-generator.ts' },
      { product: 'Architecture Delta', file: 'packages/viewer/src/architecture/delta-renderer.ts' },
    ],
  }),

  // 장표 구성
  ...(
    [
      ['slide-cover', '표지', '제목, 부제, 발표자와 날짜', ['title', 'label']],
      ['slide-chapter', '챕터 구분', '큰 번호와 챕터 제목', ['title', 'step']],
      ['slide-statement', '결론 한 문장', '한 문장과 짧은 보조 설명', ['title', 'label']],
      ['slide-number', '숫자 장표', '큰 숫자와 맥락, 출처', ['value', 'unit', 'source']],
      ['slide-compare', '비교 장표', '두 쪽을 같은 칸 순서로', ['group', 'label']],
      ['slide-quote', '인용 장표', '인용문과 말한 사람, 출처', ['quote', 'source']],
      ['slide-list', '목록 장표', '항목을 하나씩 공개', ['label', 'step']],
      ['slide-process', '프로세스 장표', '번호 붙은 단계 흐름', ['step', 'label']],
      [
        'slide-bar-chart',
        '막대 차트 장표',
        '막대와 값 라벨, 출처',
        ['label', 'value', 'unit', 'source'],
      ],
      ['slide-image', '이미지 장표', '이미지와 캡션, 출처', ['image', 'source']],
      ['slide-qa', '문답 장표', '질문과 답을 차례로', ['label', 'step']],
    ] as const
  ).map(([id, name, purpose, data]) =>
    item({
      id,
      category: 'slide-composition',
      name,
      purpose,
      data: [...data],
      colorRoles: ['background', 'text', 'text-muted', 'border-strong', 'accent-fill'],
      motions:
        id === 'slide-list' || id === 'slide-process' || id === 'slide-qa'
          ? ['motion-enter', 'motion-reveal']
          : ['motion-enter'],
      operations:
        id === 'slide-list' || id === 'slide-process' || id === 'slide-qa'
          ? ['클릭으로 다음 항목']
          : [],
      origins: [SLIDE(id.replace('slide-', ''))],
    }),
  ),

  // 모션
  ...(
    ['enter', 'reveal', 'emphasis', 'data', 'navigate', 'live', 'activity', 'ambient'] as const
  ).map((m) =>
    item({
      id: `motion-${m}`,
      category: 'motion-interaction',
      name: {
        enter: '진입',
        reveal: '순차 공개',
        emphasis: '강조',
        data: '데이터 전환',
        navigate: '탐색',
        live: '실시간 갱신',
        activity: '진행 중 표시',
        ambient: '장면 배경 흐름',
      }[m],
      purpose: '공통 모션 정의(motion.ts)를 그대로 보인다',
      data: ['step', 'state'],
      states: ['시작', '최종', '모션 축소'],
      operations: ['재생', '되감기'],
      motions: [`motion-${m}` as MotionId],
      colorRoles: [...BASE, 'accent-fill', 'highlight'],
    }),
  ),

  // 조합 — 수치와 시간
  combo(
    'combo-donut-sync',
    'chart-number',
    '도넛과 숫자 동기화',
    '호 길이와 중앙 숫자가 같은 값으로 함께 자란다',
    ['value', 'denominator', 'unit', 'source'],
    ['donut', 'stat-card'],
    {
      motions: ['motion-data'],
      states: ['0', '최종 값'],
      operations: ['재생'],
      colorRoles: [...BASE, 'accent-fill'],
    },
  ),
  combo(
    'combo-dot-grid',
    'compare-ratio',
    '분모 먼저 공개하는 100점 격자',
    '빈 100칸을 먼저 보이고 해당 칸을 채운다',
    ['value', 'denominator', 'source'],
    ['dot-grid'],
    {
      motions: ['motion-reveal'],
      states: ['분모', '채움'],
      operations: ['단계 이전과 다음'],
      colorRoles: [...BASE, 'accent-fill'],
    },
  ),
  combo(
    'combo-axis-band',
    'chart-number',
    '고정 축 구간 강조',
    '축과 곡선은 그대로 두고 구간 음영만 옮긴다',
    ['axis', 'value', 'label', 'focus'],
    ['trend-line'],
    {
      motions: ['motion-emphasis'],
      states: ['구간 n'],
      operations: ['구간 이동'],
      colorRoles: [...BASE, 'accent-fill', 'highlight'],
    },
  ),
  combo(
    'combo-trend-label',
    'chart-number',
    '추세선 끝 직접 라벨',
    '선 끝에 계열 이름과 마지막 값을 붙여 범례를 따로 보지 않게 한다',
    ['series', 'time', 'value', 'unit'],
    ['trend-line'],
    {
      motions: ['motion-reveal'],
      states: ['선', '선과 라벨'],
      operations: ['단계 이전과 다음'],
      colorRoles: [...BASE, ...SERIES.slice(0, 3)],
    },
  ),
  combo(
    'combo-formula',
    'chart-number',
    '산식, 가정, 결과 동시 표시',
    '계산식의 각 항과 가정을 결과와 한 화면에 둔다',
    ['value', 'unit', 'label', 'source'],
    ['stat-card', 'bar-horizontal'],
    { states: ['정지'], colorRoles: [...BASE, 'border-strong', 'accent-fill'] },
  ),
  combo(
    'combo-duration-deviation',
    'time-event',
    '전체 시간과 구간별 편차',
    '전체 길이와 계획 대비 구간 편차를 함께 보인다',
    ['duration', 'value', 'unit', 'label'],
    ['duration-bar'],
    { states: ['정지'], colorRoles: [...BASE, 'accent-fill', 'warning-fill', 'success-fill'] },
  ),
  combo(
    'combo-waveform',
    'time-event',
    '파형과 대사 동기화',
    '파형 위 현재 구간을 띄우고 그 구간 대사를 옆에 보인다',
    ['time', 'quote', 'focus'],
    ['line-highlight', 'timeline'],
    {
      motions: ['motion-emphasis'],
      states: ['구간 n'],
      operations: ['구간 이동'],
      colorRoles: [...BASE, 'accent-fill', 'highlight'],
    },
  ),

  // 조합 — 설명과 탐색
  combo(
    'combo-chapter-map',
    'slide-composition',
    '전체 지도와 현재 위치',
    '전체 챕터를 한 지도에 두고 지금 위치만 표시한다',
    ['step', 'label', 'focus'],
    ['slide-chapter', 'layer-stack'],
    {
      motions: ['motion-navigate'],
      states: ['현재 n'],
      operations: ['챕터 선택'],
      colorRoles: [...BASE, 'accent-fill', 'on-accent'],
    },
  ),
  combo(
    'combo-capture-zoom',
    'evidence-change',
    '원문 캡처 한 줄 확대',
    '원문 캡처는 그대로 두고 읽을 한 줄만 확대한다',
    ['quote', 'image', 'source', 'focus'],
    ['line-highlight', 'quote-card'],
    {
      motions: ['motion-emphasis'],
      states: ['전체', '확대'],
      operations: ['단계 이전과 다음'],
      colorRoles: [...BASE, 'highlight', 'border-strong'],
    },
  ),
  combo(
    'combo-judgment-revision',
    'evidence-change',
    '최초 판단, 새 근거, 수정 판단',
    '처음 판단에 취소선을 긋고 새 근거와 바뀐 판단을 붙인다',
    ['before', 'after', 'source'],
    ['before-after', 'diff'],
    {
      motions: ['motion-data'],
      states: ['최초', '근거', '수정'],
      operations: ['단계 이전과 다음'],
      colorRoles: [...BASE, 'diff-removed-text', 'diff-added-text', 'border-strong'],
    },
  ),
  combo(
    'combo-fixed-reveal',
    'slide-composition',
    '고정 배치에서 변화만 공개',
    '배치는 그대로 두고 바뀐 칸만 차례로 채운다',
    ['step', 'label'],
    ['slide-list'],
    {
      motions: ['motion-reveal'],
      states: ['단계 n'],
      operations: ['단계 이전과 다음'],
      colorRoles: [...BASE],
    },
  ),
  combo(
    'combo-branch-reveal',
    'flow-structure',
    '분기선과 도착점 동시 공개',
    '갈래 선과 그 끝 결과를 한 단위로 함께 보인다',
    ['node', 'relation', 'step'],
    ['flow', 'tree'],
    {
      motions: ['motion-reveal'],
      states: ['갈래 n'],
      operations: ['단계 이전과 다음'],
      colorRoles: [...BASE, 'accent-fill', 'series-2'],
    },
  ),
  combo(
    'combo-converge',
    'flow-structure',
    '여러 입력이 한 결과로 수렴',
    '입력 여럿이 한 결과로 모이는 흐름을 보인다',
    ['node', 'relation'],
    ['flow', 'hub'],
    {
      motions: ['motion-reveal'],
      states: ['입력', '결과'],
      operations: ['단계 이전과 다음'],
      colorRoles: [...BASE, 'accent-fill', 'series-2', 'series-3'],
      origins: [ONBOARDING('combo-converge')],
    },
  ),
  combo(
    'combo-cycle-human',
    'flow-structure',
    '순환과 사람 개입 지점',
    '순환 경로에서 사람이 끼는 지점을 따로 표시한다',
    ['node', 'relation', 'focus'],
    ['cycle'],
    {
      motions: ['motion-reveal'],
      states: ['경로', '닫힘'],
      operations: ['단계 이전과 다음'],
      colorRoles: [...BASE, 'accent-fill', 'warning-text'],
    },
  ),
  combo(
    'combo-iso-steps',
    'flow-structure',
    '단계로 따라가는 아이소메트릭 장면',
    '장면 배치는 그대로 두고 단계마다 강조, 뚫림, 잠금 상태와 지표 값만 바꿔 흐름을 따라간다',
    ['node', 'relation', 'state', 'value', 'step'],
    ['iso-scene', 'step-slider'],
    {
      motions: ['motion-reveal', 'motion-emphasis', 'motion-data', 'motion-ambient'],
      states: ['단계 n'],
      operations: ['단계 이전과 다음', '화살표 키'],
      colorRoles: [...BASE, ...SERIES, ...STATUS],
    },
  ),
  combo(
    'combo-matrix-reveal',
    'state-matrix',
    '행과 열을 유지하는 셀 공개',
    '행과 열 머리는 처음부터 두고 셀만 차례로 채운다',
    ['label', 'group', 'state', 'step'],
    ['status-matrix'],
    {
      motions: ['motion-reveal'],
      states: ['셀 n'],
      operations: ['단계 이전과 다음'],
      colorRoles: [...BASE, ...STATUS],
    },
  ),
];

export const catalogById = (id: string): CatalogItem | undefined =>
  CATALOG.find((c) => c.id === id);

/** 컴포넌트 견본에서 그리는 상태. 상태는 클래스가 아니라 ARIA 속성이나 네이티브 속성으로 만든다 */
export type ComponentState =
  | 'default'
  | 'hover'
  | 'focus'
  | 'pressed'
  | 'selected'
  | 'open'
  | 'disabled';

export interface ComponentEntry {
  id: string;
  name: string;
  /** 대표 선택자. 배지, 카드, 표, 탭은 .vs- 클래스이고 일반 UI는 data-scope다(docs/design-system.md) */
  selector: string;
  purpose: string;
  /** 이 컴포넌트의 CSS. 읽는 토큰은 여기서 뽑아 손으로 적은 목록이 CSS와 어긋나지 않게 한다 */
  css: string;
  states: ComponentState[];
  /** 같은 상태 안에서 모양만 다른 변형(조용한 버튼, 강조 카드 같은 것) */
  variants: string[];
  /** 쓰는 화면. 시각화 카탈로그와 같은 꼴로 출처를 단다 */
  origins: CatalogOrigin[];
}

const DIGEST: CatalogOrigin = {
  product: 'Video Digest',
  file: 'packages/viewer/src/digest/render-html.ts',
};
const LENS: CatalogOrigin = { product: 'Lens', file: 'packages/viewer/src/digest/render-lens.ts' };
const LOCAL_PR: CatalogOrigin = {
  product: '로컬 PR',
  file: 'packages/local-pr/src/local-pr-web/html-generator.ts',
};
const CONDUCTOR: CatalogOrigin = {
  product: '컨덕터',
  file: 'packages/conductor/src/conductor-web/html.ts',
};
const THEME_PICKER: CatalogOrigin = {
  product: '로컬 PR, 컨덕터, peer 테마 선택기',
  file: 'packages/design-system/src/theme/graph-theme.ts',
};

const BLICK: CatalogOrigin = {
  product: '실행 흐름 뷰어 (blick)',
  file: 'packages/design-system/src/ui/blick/render-detail.ts',
};
const DOCS_SAMPLE: CatalogOrigin = {
  product: '문서 사이트 견본',
  file: 'packages/viewer/src/visual-system/docs-components.ts',
};

/** 제품 화면들이 같이 쓰는 배지, 카드, 표, 탭과 일반 UI. 문서 사이트 컴포넌트 페이지가 이 순서로 그린다 */
export const COMPONENTS: ComponentEntry[] = [
  {
    id: 'badge',
    name: '상태 배지',
    selector: '.vs-badge',
    purpose: '상태를 색과 글자로 같이 보인다. 안에 늘 상태 이름을 둔다',
    css: BADGE_CSS,
    states: ['default'],
    variants: ['neutral', 'info', 'success', 'warning', 'danger'],
    origins: [
      LENS,
      LOCAL_PR,
      CONDUCTOR,
      { product: 'Lens 위젯', file: 'packages/viewer/src/digest/render-widgets.ts' },
    ],
  },
  {
    id: 'card',
    name: '카드',
    selector: '.vs-card',
    purpose: '따로 열고 닫히는 묶음을 바깥 테두리 한 줄로 닫는다',
    css: CARD_CSS,
    states: ['default', 'open'],
    variants: ['접기', '강조(is-accent)'],
    origins: [
      { product: 'Video Digest', file: 'packages/viewer/src/digest/render-blocks.ts' },
      LOCAL_PR,
      CONDUCTOR,
    ],
  },
  {
    id: 'table',
    name: '표',
    selector: '.vs-table',
    purpose: '목록 칸은 행 구분선으로만 가르고 행과 열을 같이 읽는 표만 칸을 닫는다',
    css: TABLE_CSS,
    states: ['default'],
    variants: ['기본', '칸 닫기(is-grid)', '좁게(is-compact)'],
    origins: [
      LENS,
      LOCAL_PR,
      { product: '컨덕터', file: 'packages/conductor/src/conductor/results-markdown.ts' },
    ],
  },
  {
    id: 'tabs',
    name: '탭',
    selector: '.vs-tabs',
    purpose: '같은 자리의 내용을 바꿔 보인다. 선택은 aria-selected나 aria-current로 표시한다',
    css: TAB_CSS,
    states: ['default', 'selected'],
    variants: [],
    origins: [DIGEST, CONDUCTOR],
  },
  {
    id: 'button',
    name: '버튼',
    selector: '[data-scope="button"]',
    purpose: '누르면 바로 일이 일어나는 자리. 켜고 끄는 버튼은 aria-pressed를 단다',
    css: BUTTON_CSS,
    states: ['default', 'hover', 'focus', 'pressed', 'disabled'],
    variants: ['기본', '조용한 버튼(data-variant="quiet")'],
    origins: [DIGEST, LENS, CONDUCTOR],
  },
  {
    id: 'toggle-group',
    name: '토글 묶음',
    selector: '[data-scope="toggle-group"]',
    purpose: '하나만 고르는 보기 전환. 묶음에 이름을 달고 버튼마다 aria-pressed를 둔다',
    css: TOGGLE_GROUP_CSS,
    states: ['default'],
    variants: [],
    origins: [
      DIGEST,
      LENS,
      { product: 'Lens 위젯', file: 'packages/viewer/src/digest/render-widgets.ts' },
    ],
  },
  {
    id: 'field',
    name: '입력칸과 선택',
    selector: '[data-scope="field"]',
    purpose: '글자를 넣거나 목록에서 고르는 자리. 높이는 버튼과 같다',
    css: FIELD_CSS,
    states: ['default', 'hover', 'focus', 'disabled'],
    variants: ['입력칸(input)', '선택(select)'],
    origins: [DIGEST, CONDUCTOR],
  },
  {
    id: 'disclosure',
    name: '접기',
    selector: '[data-scope="disclosure"]',
    purpose: '본문 곁의 덧붙임을 접어 둔다. 네이티브 details를 쓴다',
    css: DISCLOSURE_CSS,
    states: ['default', 'open'],
    variants: ['기본', '작은 접기(data-variant="quiet")'],
    origins: [LENS],
  },
  {
    id: 'popover',
    name: '팝오버',
    selector: '[data-scope="popover"]',
    purpose: '버튼 곁에 한 번 더 떠서 보이는 패널. Escape와 바깥 클릭으로 닫는다',
    css: POPOVER_CSS,
    states: ['open'],
    variants: [],
    origins: [
      THEME_PICKER,
      { product: 'Video Digest', file: 'packages/viewer/src/digest/viewer-js.ts' },
      { product: 'PRD 뷰어', file: 'packages/viewer/src/digest/render-prd.ts' },
      { product: '리서치', file: 'packages/viewer/src/research/render-html.ts' },
    ],
  },
  {
    id: 'dialog',
    name: '대화상자',
    selector: '[data-scope="dialog"]',
    purpose: '화면 위를 덮는 창. showModal()로만 열고 닫히면 연 버튼으로 초점을 돌려준다',
    css: DIALOG_CSS,
    states: ['open'],
    variants: [],
    origins: [
      { product: 'Video Digest', file: 'packages/viewer/src/digest/viewer-js.ts' },
      { product: 'Video Digest', file: 'packages/viewer/src/digest/render-slides.ts' },
    ],
  },
  {
    id: 'empty',
    name: '비어 있음',
    selector: '[data-scope="empty"]',
    purpose: '목록이나 본문 자리에 내용이 없다는 걸 알린다',
    css: EMPTY_CSS,
    states: ['default'],
    variants: [],
    origins: [LOCAL_PR],
  },
  {
    id: 'steps',
    name: '단계 띠',
    selector: '[data-scope="steps"]',
    purpose:
      '실행 단계를 한 줄로 늘어놓고 어디까지 왔는지 보인다. 지금 단계에는 aria-current="step"을 같이 단다',
    css: STEPS_CSS,
    states: ['default', 'focus'],
    variants: [
      '끝남(data-state="done")',
      '진행 중(data-state="current")',
      '사람 판단 대기(data-tone="warning")',
      '실패(data-tone="danger")',
    ],
    origins: [BLICK, DOCS_SAMPLE],
  },
  {
    id: 'task-row',
    name: '작업 행',
    selector: '[data-scope="task-row"]',
    purpose:
      '작업 이름과 상태 배지, 상대 시간을 한 줄에 놓는다. 진행 중인 행은 data-state="active"를 단다',
    css: TASK_ROW_CSS,
    states: ['default', 'focus'],
    variants: ['기본', '진행 중(data-state="active")'],
    origins: [BLICK, DOCS_SAMPLE],
  },
  {
    id: 'ago',
    name: '상대 시간',
    selector: '[data-scope="ago"]',
    purpose: 'time 요소에 datetime을 두고 "N분 전"처럼 보인다. 글자 갱신은 AGO_JS가 맡는다',
    css: AGO_CSS,
    states: ['default'],
    variants: [],
    origins: [BLICK, DOCS_SAMPLE],
  },
];

/** 컴포넌트가 읽는 --gestalt- 변수. CSS에 나온 순서대로 한 번씩 */
export function componentTokens(c: ComponentEntry): string[] {
  return [...new Set([...c.css.matchAll(/var\((--gestalt-[\w-]+)\)/g)].map((m) => m[1]!))];
}
