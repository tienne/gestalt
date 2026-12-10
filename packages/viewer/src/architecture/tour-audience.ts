/**
 * 같은 투어 데이터를 읽는 사람에 따라 다른 순서로 묶는다. 데이터는 그대로 두고 stops 인덱스만 다시 늘어놓는다.
 * 개발자 쪽은 투어 데이터 순서(진입점, 허브, 거쳐 가는 파일, 위험한 곳) 그대로이고
 * 기획자와 디자이너 쪽은 화면, 기능, 담당 폴더 순서의 시나리오 투어다.
 * 어느 쪽인지와 어느 이름을 크게 보일지는 explain audience와 node-label.ts의 emphasisFor로 정한다
 */
import { DEFAULT_AUDIENCE, type Audience } from '#engine/explain/audience.js';
import { emphasisFor, type LabelSide } from './node-label.js';
import type { TourData, TourStopRole } from './tour.js';
import { areaOf } from './tour-sketch.js';

export type TourSide = 'developer' | 'planner';

export const TOUR_SIDES: readonly TourSide[] = ['developer', 'planner'];

/** 토글로 쪽을 바꿀 때 `<html data-reader>`에 넣는 audience. 기획자와 디자이너는 nontech에 잇는다 */
export const TOUR_SIDE_AUDIENCE: Record<TourSide, Audience> = {
  developer: 'peer',
  planner: 'nontech',
};

export const TOUR_SIDE_NAMES: Record<TourSide, string> = {
  developer: '개발자',
  planner: '기획자, 디자이너',
};

export const TOUR_ROLE_NAMES: Record<TourStopRole, string> = {
  entry: '진입점',
  hub: '허브',
  step: '거쳐 가는 파일',
  risk: '위험한 곳',
};

/**
 * reader가 고른 쪽. 기술 용어를 크게 보일 audience면 개발자 쪽이고 나머지는 기획자 쪽이다.
 * reader가 없으면 explain 기본값(peer)을 따라 개발자 쪽이다. 개발자용 코드 투어가 처음 모습이라서다
 */
export function tourSideOf(reader: Audience | undefined): TourSide {
  return emphasisFor(reader ?? DEFAULT_AUDIENCE) === 'technical' ? 'developer' : 'planner';
}

export type TourGroupKind = TourStopRole | 'screens' | 'features' | 'folder';

export interface TourGroup {
  /** 개발자 쪽은 `role:<역할>-<n>`, 기획자 쪽은 `screens`, `features`, `folder:<폴더>` */
  id: string;
  kind: TourGroupKind;
  title: string;
  /** data.stops 인덱스. 이 묶음 안에서 보일 순서다 */
  stops: number[];
  /** 이 묶음에 걸린 구조 그림 상자 id */
  nodes: string[];
  /** 이 묶음에서 따라갈 시나리오 id */
  scenarios: string[];
}

export interface TourProjection {
  side: TourSide;
  /** 이 쪽에서 크게 보일 이름 */
  emphasizedSide: LabelSide;
  groups: TourGroup[];
  /** 묶음을 펼친 stops 인덱스 순서. 모든 투어 파일이 한 번씩 나온다 */
  order: number[];
}

function developerGroups(data: TourData): TourGroup[] {
  const groups: TourGroup[] = [];
  data.stops.forEach((s, i) => {
    const last = groups[groups.length - 1];
    if (last !== undefined && last.kind === s.role) {
      last.stops.push(i);
      return;
    }
    groups.push({
      id: `role:${s.role}-${groups.length + 1}`,
      kind: s.role,
      title: TOUR_ROLE_NAMES[s.role],
      stops: [i],
      nodes: [],
      scenarios: [],
    });
  });
  return groups;
}

/** 화면 레이어 파일. 레이어 판정의 import 증거와 구조 그림 화면 상자에 실은 파일을 합친다 */
function screenFiles(data: TourData): Set<string> {
  const files = new Set(
    data.layers.evidence.ui.filter((e) => e.evidenceType === 'import').map((e) => e.evidenceSource),
  );
  for (const n of data.sketch.nodes) if (n.layer === 'ui') for (const f of n.files) files.add(f);
  return files;
}

function plannerGroups(data: TourData): TourGroup[] {
  const screens = screenFiles(data);
  const screenStops: number[] = [];
  const folders = new Map<string, number[]>();
  data.stops.forEach((s, i) => {
    if (screens.has(s.path)) {
      screenStops.push(i);
      return;
    }
    const area = areaOf(s.path);
    folders.set(area, [...(folders.get(area) ?? []), i]);
  });
  // 세션 모델이 쓴 시나리오가 실제 기능 흐름이라 앞에 두고 구조 그림을 따라가는 기본 시나리오는 뒤에 둔다
  const scenarios = [
    ...data.scenarios.filter((s) => s.source === 'session'),
    ...data.scenarios.filter((s) => s.source !== 'session'),
  ].map((s) => s.id);
  return [
    {
      id: 'screens',
      kind: 'screens',
      title: '화면',
      stops: screenStops,
      nodes: data.sketch.nodes.filter((n) => n.layer === 'ui').map((n) => n.id),
      scenarios: [],
    },
    {
      id: 'features',
      kind: 'features',
      title: '기능',
      stops: [],
      nodes: data.sketch.nodes
        .filter((n) => n.kind === 'layer' && n.layer !== 'ui')
        .map((n) => n.id),
      scenarios,
    },
    // 폴더는 개발자 순서에서 먼저 나온 파일의 폴더부터 보인다
    ...[...folders].map(
      ([area, stops]): TourGroup => ({
        id: `folder:${area}`,
        kind: 'folder',
        title: area === '.' ? '맨 위 폴더' : `${area}/`,
        stops,
        nodes: [],
        scenarios: [],
      }),
    ),
  ];
}

/**
 * 투어 데이터를 한쪽 순서로 묶는다. data는 읽기만 하고 같은 data면 같은 결과다.
 * 개발자 쪽 order는 0부터 stops 길이까지 그대로다
 */
export function projectTour(data: TourData, side: TourSide): TourProjection {
  const groups = side === 'developer' ? developerGroups(data) : plannerGroups(data);
  return {
    side,
    emphasizedSide: emphasisFor(TOUR_SIDE_AUDIENCE[side]),
    groups,
    order: groups.flatMap((g) => g.stops),
  };
}
