import type {
  ExecuteSession,
  InterviewSession,
  SessionOrigin,
  TaskGroup,
} from '#core/core/types.js';
import { TEXT_INPUT_SESSION_ID } from '#engine/spec/passthrough-generator.js';
import type { SpecRecord } from '#engine/spec/repository.js';
import type { StatusRole } from '#design-system/theme/status.js';
import {
  PHASES,
  executePhases,
  executeStatusKey,
  type PhaseMark,
  type TrailList,
  type TrailRow,
} from './list-model.js';
import { ROLE_BY_STATE, type TrailState } from './status.js';
import type { ExecuteActivity, TrailData } from './store.js';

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
  state: TrailState;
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
  state: TrailState;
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

export interface TrailDetail {
  id: string;
  title: string;
  statusKey: string;
  state: TrailState;
  pills: DetailPill[];
  cards: DetailCard[];
  edges: DetailEdge[];
  /** 완료된 태스크 artifacts의 중복 없는 합집합, 경로 순 */
  files: string[];
  fileTree: FileNode[];
  activity: DetailActivity;
  origin: SessionOrigin;
  updatedAt: string;
  /** 캔버스 크기(px) */
  width: number;
  height: number;
}

export const CARD_W = 264;
export const CARD_H = 124;
/** 캔버스 가장자리와 카드 사이 여백 */
export const CANVAS_PAD = 16;
/** 줌 하한은 제안서 본문 값 40%다. 이보다 작으면 글자가 font-size-11 아래로 줄어 읽히지 않는다 */
export const ZOOM_MIN = 0.4;
export const ZOOM_MAX = 1.5;
const GAP_X = 72;
const GAP_Y = 32;

/** 목록 행마다 상세를 만든다. 실행이 없는 행은 알약과 활동 패널만 채운다 */
export function buildTrailDetails(data: TrailData, list: TrailList): TrailDetail[] {
  const executeById = new Map(data.executes.map((e) => [e.sessionId, e]));
  const specById = new Map(data.specs.map((s) => [s.spec.metadata.specId, s]));
  const interviewById = new Map(data.interviews.map((i) => [i.sessionId, i]));
  return list.rows.map((row) => {
    const execute = row.executeId ? executeById.get(row.executeId) : undefined;
    const spec = row.specId ? specById.get(row.specId) : undefined;
    const interview = row.interviewId ? interviewById.get(row.interviewId) : undefined;
    if (execute)
      return buildExecuteDetail(row, execute, interview, data.activity?.[execute.sessionId]);
    return buildSummaryDetail(row, spec, interview);
  });
}

export function buildExecuteDetail(
  row: Pick<TrailRow, 'id' | 'title' | 'statusKey' | 'state' | 'origin' | 'updatedAt'>,
  execute: ExecuteSession,
  interview: InterviewSession | undefined,
  activity: ExecuteActivity | undefined,
): TrailDetail {
  const plan = execute.executionPlan;
  const groups = plan?.taskGroups ?? [];
  const taskById = new Map((plan?.atomicTasks ?? []).map((t) => [t.taskId, t]));
  const resultById = new Map(execute.taskResults.map((r) => [r.taskId, r]));
  const evaluating = execute.evaluateStage !== undefined || execute.evolveStage !== undefined;
  const live = execute.status === 'executing' || execute.status === 'awaiting_human';
  const activeTaskIds =
    execute.status === 'executing' && !evaluating
      ? execute.nextTaskIds.length > 0
        ? execute.nextTaskIds
        : execute.nextTaskId
          ? [execute.nextTaskId]
          : []
      : [];
  const active = new Set(activeTaskIds);
  const generation = activity?.taskGeneration ?? {};
  const figureAC = new Set(
    (plan?.classifiedACs ?? []).filter((c) => c.classification === 'figure').map((c) => c.acIndex),
  );
  const groupOfTask = new Map<string, string>();
  for (const g of groups) for (const id of g.taskIds) groupOfTask.set(id, g.groupId);

  const taskState = (taskId: string, subStatus?: string): TrailState => {
    const result = resultById.get(taskId);
    if (result?.status === 'completed' || subStatus === 'completed') return 'done';
    if (result?.status === 'failed' || subStatus === 'failed') return 'failed';
    if (active.has(taskId) || subStatus === 'in_progress') return 'running';
    return 'idle';
  };
  const withGen = (taskId: string) => {
    const gen = generation[taskId];
    return gen !== undefined && gen > 0 ? { generation: gen } : {};
  };

  const spawnedByGroup = new Map<string, DetailTask[]>();
  for (const sub of execute.subTasks) {
    const groupId = groupOfTask.get(sub.parentTaskId);
    if (!groupId) continue;
    const list = spawnedByGroup.get(groupId) ?? [];
    list.push({
      taskId: sub.taskId,
      title: sub.title,
      state: taskState(sub.taskId, sub.status),
      spawned: true,
      ...withGen(sub.taskId),
    });
    spawnedByGroup.set(groupId, list);
  }

  const positions = layoutGroups(groups, taskById);
  const cards: DetailCard[] = groups.map((g) => {
    const tasks: DetailTask[] = [
      ...g.taskIds.map((taskId) => ({
        taskId,
        title: taskById.get(taskId)?.title ?? taskId,
        state: taskState(taskId),
        spawned: false,
        ...withGen(taskId),
      })),
      ...(spawnedByGroup.get(g.groupId) ?? []),
    ];
    const files = new Set<string>();
    for (const t of tasks) {
      const result = resultById.get(t.taskId);
      if (result?.status === 'completed') for (const a of result.artifacts) files.add(a);
    }
    const done = tasks.filter((t) => t.state === 'done').length;
    const pos = positions.get(g.groupId) ?? { x: 0, y: 0 };
    return {
      groupId: g.groupId,
      name: g.name,
      domain: g.domain,
      principle: g.taskIds.some((id) => taskById.get(id)?.sourceAC.some((ac) => figureAC.has(ac)))
        ? 'figure'
        : 'ground',
      state: cardState(tasks, live),
      active: tasks.some((t) => t.state === 'running' && active.has(t.taskId)),
      done,
      total: tasks.length,
      files: files.size,
      tasks,
      ...pos,
    };
  });

  const files = [
    ...new Set(
      execute.taskResults.filter((r) => r.status === 'completed').flatMap((r) => r.artifacts),
    ),
  ].sort();
  const evaluation = execute.evaluationResult;
  const total = plan?.atomicTasks.length ?? 0;
  const done = execute.completedTaskIds.length;
  const marks = executePhases(execute, interview);
  const textInput = execute.spec.metadata.interviewSessionId === TEXT_INPUT_SESSION_ID;
  const resolution = interview?.resolutionScore?.overall ?? execute.spec.metadata.resolutionScore;
  const metrics = [
    textInput ? '텍스트 입력' : resolution != null ? `해상도 ${resolution.toFixed(2)}` : '',
    `AC ${execute.spec.acceptanceCriteria.length}개`,
    plan ? `${groups.length}그룹 ${total}태스크` : `${execute.currentStep}/4단계`,
    total > 0 ? `${Math.round((done / total) * 100)}%` : '',
    execute.currentGeneration > 0
      ? `Gen ${execute.currentGeneration}`
      : evaluation
        ? `점수 ${evaluation.overallScore.toFixed(2)}`
        : '',
  ];
  const width = Math.max(CARD_W, ...cards.map((c) => c.x + CARD_W));
  const height = Math.max(CARD_H, ...cards.map((c) => c.y + CARD_H));

  return {
    id: row.id,
    title: row.title,
    statusKey: row.statusKey,
    state: row.state,
    pills: PHASES.map((p, i) => ({
      key: p.key,
      name: p.name,
      mark: textInput && i === 0 ? '' : marks[i]!,
      metric: metrics[i]!,
    })),
    cards,
    edges: groupEdges(groups, taskById, groupOfTask),
    files,
    fileTree: buildFileTree(files),
    activity: {
      lastEventType: activity?.lastEventType ?? executeStatusKey(execute),
      lastEventAt: activity?.lastEventAt ?? execute.updatedAt,
      activeTaskIds,
      ...(evaluation ? { score: evaluation.overallScore.toFixed(2) } : {}),
      scoreRole: evaluation ? (evaluation.overallScore >= 0.85 ? 'success' : 'warning') : 'neutral',
    },
    origin: row.origin,
    updatedAt: row.updatedAt,
    width: groups.length > 0 ? width : 0,
    height: groups.length > 0 ? height : 0,
  };
}

/** 실행 전인 스펙 행이나 인터뷰만 있는 행 */
function buildSummaryDetail(
  row: TrailRow,
  spec: SpecRecord | undefined,
  interview: InterviewSession | undefined,
): TrailDetail {
  const resolution = interview?.resolutionScore?.overall ?? spec?.spec.metadata.resolutionScore;
  const textInput = spec?.spec.metadata.interviewSessionId === TEXT_INPUT_SESSION_ID;
  const metrics = [
    textInput ? '텍스트 입력' : resolution != null ? `해상도 ${resolution.toFixed(2)}` : '',
    spec ? `AC ${spec.spec.acceptanceCriteria.length}개` : '',
    '',
    '',
    '',
  ];
  return {
    id: row.id,
    title: row.title,
    statusKey: row.statusKey,
    state: row.state,
    pills: PHASES.map((p, i) => ({
      key: p.key,
      name: p.name,
      mark: row.phases[i]!,
      metric: metrics[i]!,
    })),
    cards: [],
    edges: [],
    files: [],
    fileTree: [],
    activity: {
      lastEventType: spec ? 'spec.generated' : `interview ${interview?.status ?? ''}`.trim(),
      lastEventAt: row.updatedAt,
      activeTaskIds: [],
      scoreRole: 'neutral',
    },
    origin: row.origin,
    updatedAt: row.updatedAt,
    width: 0,
    height: 0,
  };
}

function cardState(tasks: DetailTask[], live: boolean): TrailState {
  if (tasks.some((t) => t.state === 'running')) return 'running';
  if (tasks.some((t) => t.state === 'failed')) return 'failed';
  if (tasks.length > 0 && tasks.every((t) => t.state === 'done')) return 'done';
  // 일부만 끝난 카드는 세션이 살아 있을 때만 진행 중으로 본다
  if (live && tasks.some((t) => t.state === 'done')) return 'running';
  return 'idle';
}

/** 그룹 사이 의존. 태스크 dependsOn이 다른 그룹을 가리키면 선 하나다 */
export function groupEdges(
  groups: TaskGroup[],
  taskById: Map<string, { dependsOn: string[] }>,
  groupOfTask: Map<string, string>,
): DetailEdge[] {
  const seen = new Set<string>();
  const edges: DetailEdge[] = [];
  for (const g of groups) {
    for (const taskId of g.taskIds) {
      for (const dep of taskById.get(taskId)?.dependsOn ?? []) {
        const from = groupOfTask.get(dep);
        if (!from || from === g.groupId) continue;
        const key = `${from}>${g.groupId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push({ from, to: g.groupId });
      }
    }
  }
  return edges;
}

/** 의존 깊이를 열로, 같은 깊이 안의 순서를 행으로 놓는다 */
function layoutGroups(
  groups: TaskGroup[],
  taskById: Map<string, { dependsOn: string[] }>,
): Map<string, { x: number; y: number }> {
  const groupOfTask = new Map<string, string>();
  for (const g of groups) for (const id of g.taskIds) groupOfTask.set(id, g.groupId);
  const parents = new Map<string, Set<string>>();
  for (const e of groupEdges(groups, taskById, groupOfTask)) {
    const set = parents.get(e.to) ?? new Set<string>();
    set.add(e.from);
    parents.set(e.to, set);
  }
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const depthOf = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    // 계획 검증이 순환을 막지만 옛 데이터에서 무한 재귀를 막으려고 둔다
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let d = 0;
    for (const p of parents.get(id) ?? []) d = Math.max(d, depthOf(p) + 1);
    visiting.delete(id);
    depth.set(id, d);
    return d;
  };
  const rowsInColumn = new Map<number, number>();
  const out = new Map<string, { x: number; y: number }>();
  for (const g of groups) {
    const col = depthOf(g.groupId);
    const row = rowsInColumn.get(col) ?? 0;
    rowsInColumn.set(col, row + 1);
    out.set(g.groupId, { x: col * (CARD_W + GAP_X), y: row * (CARD_H + GAP_Y) });
  }
  return out;
}

export function buildFileTree(paths: string[]): FileNode[] {
  const root: FileNode = { name: '', path: '', children: [] };
  for (const path of paths) {
    let node = root;
    const parts = path.split('/').filter(Boolean);
    parts.forEach((part, i) => {
      const sub = parts.slice(0, i + 1).join('/');
      let child = node.children.find((c) => c.name === part);
      if (!child) {
        child = { name: part, path: sub, children: [] };
        node.children.push(child);
      }
      node = child;
    });
  }
  const sort = (nodes: FileNode[]) => {
    nodes.sort((a, b) => {
      const dirA = a.children.length > 0 ? 0 : 1;
      const dirB = b.children.length > 0 ? 0 : 1;
      return dirA - dirB || a.name.localeCompare(b.name);
    });
    for (const n of nodes) sort(n.children);
  };
  sort(root.children);
  return root.children;
}

/** 상태 역할 표 확인용. 카드와 행의 색 역할은 상태에서만 나온다 */
export function detailRole(state: TrailState): StatusRole {
  return ROLE_BY_STATE[state];
}
