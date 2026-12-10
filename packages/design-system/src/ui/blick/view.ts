import type { StatusRole } from '../../theme/status.js';
import type { BlickState } from './status.js';

// Blick 화면 조각이 받는 모양이다. 세션이나 주문을 이 모양으로 바꾸는 일은 화면을 쓰는 쪽 패키지가 한다

/** I S P E V 다섯 칸 하나의 표시. 빈 문자열은 아직 안 온 단계다 */
export type PhaseMark = 'done' | 'active' | 'gate' | 'fail' | '';

export const PHASES = [
  { key: 'I', name: 'Interview' },
  { key: 'S', name: 'Spec' },
  { key: 'P', name: 'Plan' },
  { key: 'E', name: 'Execute' },
  { key: 'V', name: 'Evolve' },
] as const;

/** 행이나 상세를 시작한 자리. core의 SessionOrigin과 같은 모양인지는 viewer의 list-model.ts가 typecheck로 지킨다 */
export interface BlickOrigin {
  /** 메인 체크아웃 경로. 같은 레포의 워크트리끼리 같다 */
  repoRoot?: string;
  worktreePath?: string;
  branch?: string;
}

/** 세션을 시작한 컨덕터 주문으로 돌아가는 링크. 컨덕터 밖에서 시작한 세션에는 없다 */
export interface OrderLink {
  /** 같은 페이지 주문 탭의 해시(`#order/<id>`)만 그린다. 그 밖이면 칸을 그리지 않는다. id는 encodeURIComponent한 값이라 `/`나 `%`가 있어도 해시 한 칸이다 */
  href: string;
}

export type EntrySkill = 'solve' | 'interview' | 'spec' | 'execute';
export type RowKind = 'execute' | 'spec' | 'interview';

export interface BlickRow {
  /** 행의 대표 세션 ID. 실행이 있으면 실행, 없으면 스펙, 그것도 없으면 인터뷰다 */
  id: string;
  kind: RowKind;
  title: string;
  entrySkill: EntrySkill;
  /** PIPELINE_STATUS_ROLE의 키 */
  statusKey: string;
  state: BlickState;
  /** 마지막 이벤트가 오래된 진행 중 세션. 상태는 idle로 내리고 표시만 남긴다 */
  stale: boolean;
  phases: PhaseMark[];
  nowCode: string;
  nowRole: StatusRole;
  nowDetail: string;
  score: string;
  scoreRole: StatusRole;
  origin: BlickOrigin;
  /** 묶는 기준 레포. origin이 없으면 실행 세션의 대상 레포로 추정하고 그것도 없으면 비어 있다 */
  repoRoot?: string;
  updatedAt: string;
  executeId?: string;
  specId?: string;
  interviewId?: string;
  orderLink?: OrderLink;
}

export type GroupKey = 'running' | 'gate' | 'recent';
export type FilterKey = 'all' | 'running' | 'gate' | 'done';

export interface BlickGroup {
  key: GroupKey;
  label: string;
  rows: BlickRow[];
  spinner?: boolean;
}

export interface BlickList {
  rows: BlickRow[];
  /** 빈 묶음은 뺀다 */
  groups: BlickGroup[];
  counts: Record<FilterKey, number>;
  /** 좁힌 레포. 전체 보기거나 현재 위치가 레포가 아니면 비어 있다 */
  repoRoot?: string;
  /** 레포 필터로 숨긴 행 수 */
  hiddenCount: number;
}

export const FILTERS: { key: FilterKey; label: string; match: (row: BlickRow) => boolean }[] = [
  { key: 'all', label: '전체', match: () => true },
  { key: 'running', label: '진행 중', match: (r) => r.state === 'running' },
  { key: 'gate', label: '사람 대기', match: (r) => r.state === 'gate' },
  {
    key: 'done',
    label: '완료',
    match: (r) => r.state === 'done' || r.state === 'failed' || r.state === 'idle',
  },
];

export interface DetailPill {
  key: string;
  name: string;
  mark: PhaseMark;
  /** 알약 옆 요약 수치. 비어 있으면 그리지 않는다 */
  metric: string;
}

export interface DetailTask {
  taskId: string;
  title: string;
  state: BlickState;
  /** sub_tasks_spawned로 생긴 태스크 */
  spawned: boolean;
  /** Evolve가 다시 실행시킨 세대. 처음 실행분은 비어 있다 */
  generation?: number;
}

export interface DetailCard {
  groupId: string;
  name: string;
  domain: string;
  principle: 'figure' | 'ground';
  state: BlickState;
  /** 지금 고치는 태스크가 이 카드에 있다. 계속 도는 링은 이 카드에만 준다 */
  active: boolean;
  done: number;
  total: number;
  files: number;
  tasks: DetailTask[];
  x: number;
  y: number;
}

export interface DetailEdge {
  from: string;
  to: string;
}

export interface FileNode {
  name: string;
  path: string;
  children: FileNode[];
}

export interface DetailActivity {
  lastEventType: string;
  lastEventAt: string;
  activeTaskIds: string[];
  /** 최신 평가 점수. 평가가 없으면 비어 있다 */
  score?: string;
  scoreRole: StatusRole;
}

/** 단계 세부의 한 줄. 세션이 남긴 글을 그대로 받으므로 그릴 때 이스케이프한다 */
export interface StageQa {
  question: string;
  /** 답을 안 받았거나 답이 공백뿐이면 비어 있다 */
  answer?: string;
}

export type StageKey = 'interview' | 'spec';

/** interview나 spec 단계 카드를 펼치면 보이는 질문 답변 */
export interface StageDetail {
  key: StageKey;
  /** null은 단계는 지났는데 로컬에서 기록을 못 찾은 경우다. 빈 배열과 달리 '모름'으로 그린다 */
  items: StageQa[] | null;
}

export interface BlickDetail {
  id: string;
  title: string;
  statusKey: string;
  state: BlickState;
  pills: DetailPill[];
  /** interview, spec 순으로 싣고 아직 안 왔거나 건너뛴 단계는 뺀다 */
  stages: StageDetail[];
  orderLink?: OrderLink;
  cards: DetailCard[];
  edges: DetailEdge[];
  /** 완료된 태스크 artifacts의 중복 없는 합집합, 경로 순 */
  files: string[];
  fileTree: FileNode[];
  activity: DetailActivity;
  origin: BlickOrigin;
  updatedAt: string;
  /** 캔버스 크기(px) */
  width: number;
  height: number;
}

export const CARD_W = 264;
export const CARD_H = 124;
/** 캔버스 가장자리와 카드 사이 여백 */
export const CANVAS_PAD = 16;
/** 줌 하한은 제안서 본문 값 40%다. 이보다 작으면 글자가 type-caption-size 아래로 줄어 읽히지 않는다 */
export const ZOOM_MIN = 0.4;
export const ZOOM_MAX = 1.5;
