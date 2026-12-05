import type { ExecuteSession, InterviewSession, SessionOrigin } from '#core/core/types.js';
import { CACHE_MAX_ENTRIES, hasOrigin, resolveSessionOrigin } from '#core/utils/session-origin.js';
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { TEXT_INPUT_SESSION_ID } from '#engine/spec/passthrough-generator.js';
import type { SpecRecord } from '#engine/spec/repository.js';
import type { StatusRole } from '#design-system/theme/status.js';
import type { BlickData } from './store.js';
import { pipelineRole, stateOf, type BlickState } from './status.js';

/** I S P E V 다섯 칸 하나의 표시. 빈 문자열은 아직 안 온 단계다 */
export type PhaseMark = 'done' | 'active' | 'gate' | 'fail' | '';

export const PHASES = [
  { key: 'I', name: 'Interview' },
  { key: 'S', name: 'Spec' },
  { key: 'P', name: 'Plan' },
  { key: 'E', name: 'Execute' },
  { key: 'V', name: 'Evolve' },
] as const;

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
  origin: SessionOrigin;
  /** 묶는 기준 레포. origin이 없으면 실행 세션의 대상 레포로 추정하고 그것도 없으면 비어 있다 */
  repoRoot?: string;
  updatedAt: string;
  executeId?: string;
  specId?: string;
  interviewId?: string;
}

export type GroupKey = 'running' | 'gate' | 'recent';
export type FilterKey = 'all' | 'running' | 'gate' | 'done';

export interface BlickGroup {
  key: GroupKey;
  label: string;
  rows: BlickRow[];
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

export interface BuildListOptions {
  /** 현재 레포. 주면 이 레포 행만 남긴다. 레포를 모르는 행은 숨긴다 */
  repoRoot?: string;
  /** 지금 시각(ms). 테스트가 고정한다 */
  now?: number;
  /** 옛 세션의 대상 경로를 레포로 바꾼다. 테스트가 git 없이 바꿔 끼운다 */
  resolveRepo?: (path: string) => string | undefined;
}

/** 이보다 오래 이벤트가 없는 진행 중 세션은 멈춘 것으로 본다 */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

const GROUPS: { key: GroupKey; label: string; match: (row: BlickRow) => boolean }[] = [
  { key: 'running', label: '진행 중', match: (r) => r.state === 'running' },
  { key: 'gate', label: '사람 판단 대기', match: (r) => r.state === 'gate' },
  { key: 'recent', label: '최근', match: (r) => r.state !== 'running' && r.state !== 'gate' },
];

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

/**
 * 옛 세션의 대상 경로를 레포 루트로 바꾼다. 이벤트에 적힌 경로라 사라졌거나 레포가 아닐 수 있어서
 * `.git`이 있는 절대 경로일 때만 git을 부른다. 워크트리는 `.git`이 파일이어도 걸려서 메인 레포로 묶인다
 */
export const defaultResolveRepo = (path: string): string | undefined =>
  isAbsolute(path) && existsSync(join(path, '.git'))
    ? resolveSessionOrigin(path).repoRoot
    : undefined;

/**
 * 경로별 결과를 기억하는 resolver. 서버가 하나 만들어 접을 때마다 같은 걸 넘긴다.
 * 옛 세션의 레포는 시작 이벤트를 다시 쓰지 않는 한 안 바뀌고 사라진 경로의 결과도 그대로라 만료 없이 둔다.
 * 상한은 core의 git 조회 캐시와 같은 값을 써서 경로가 끝없이 늘어나는 db에서도 메모리를 묶어 둔다
 */
export function cachedRepoResolver(
  resolve: (path: string) => string | undefined = defaultResolveRepo,
): (path: string) => string | undefined {
  const cache = new Map<string, string | undefined>();
  return (path) => {
    if (cache.has(path)) return cache.get(path);
    const repo = resolve(path);
    if (cache.size >= CACHE_MAX_ENTRIES) cache.clear();
    cache.set(path, repo);
    return repo;
  };
}

export function buildBlickList(data: BlickData, opts: BuildListOptions = {}): BlickList {
  const now = opts.now ?? Date.now();
  const resolveRepo = opts.resolveRepo ?? defaultResolveRepo;
  const specById = new Map(data.specs.map((s) => [s.spec.metadata.specId, s]));
  const interviewById = new Map(data.interviews.map((i) => [i.sessionId, i]));
  const usedSpecs = new Set<string>();
  const usedInterviews = new Set<string>();
  const rows: BlickRow[] = [];

  for (const execute of data.executes) {
    const spec = specById.get(execute.specId);
    const interview = interviewOf(execute.spec.metadata.interviewSessionId, interviewById);
    usedSpecs.add(execute.specId);
    if (interview) usedInterviews.add(interview.sessionId);
    rows.push(executeRow(execute, spec, interview, now, resolveRepo));
  }
  for (const spec of data.specs) {
    const specId = spec.spec.metadata.specId;
    if (usedSpecs.has(specId)) continue;
    const interview = interviewOf(spec.spec.metadata.interviewSessionId, interviewById);
    if (interview) usedInterviews.add(interview.sessionId);
    rows.push(specRow(spec, interview));
  }
  for (const interview of data.interviews) {
    if (usedInterviews.has(interview.sessionId)) continue;
    rows.push(interviewRow(interview, now));
  }

  rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const visible = opts.repoRoot ? rows.filter((r) => r.repoRoot === opts.repoRoot) : rows;
  const counts = Object.fromEntries(
    FILTERS.map((f) => [f.key, visible.filter(f.match).length]),
  ) as Record<FilterKey, number>;
  const groups = GROUPS.map((g) => ({
    key: g.key,
    label: g.label,
    rows: visible.filter(g.match),
  })).filter((g) => g.rows.length > 0);

  return {
    rows: visible,
    groups,
    counts,
    ...(opts.repoRoot ? { repoRoot: opts.repoRoot } : {}),
    hiddenCount: rows.length - visible.length,
  };
}

function interviewOf(
  id: string | undefined,
  byId: Map<string, InterviewSession>,
): InterviewSession | undefined {
  if (!id || id === TEXT_INPUT_SESSION_ID) return undefined;
  return byId.get(id);
}

function titleOf(text: string): string {
  const line = text.split('\n')[0]!.trim();
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

function latest(...stamps: (string | undefined)[]): string {
  return (
    stamps
      .filter((s): s is string => !!s)
      .sort()
      .at(-1) ?? ''
  );
}

function isStale(updatedAt: string, now: number): boolean {
  const t = Date.parse(updatedAt);
  return !Number.isNaN(t) && now - t > STALE_AFTER_MS;
}

function interviewPhase(interview: InterviewSession | undefined): PhaseMark {
  if (!interview) return '';
  if (interview.status === 'completed') return 'done';
  if (interview.status === 'aborted') return 'fail';
  return 'active';
}

/** 실행 세션의 상태 이름. 종료 사유가 있으면 그게 우선이다 */
export function executeStatusKey(execute: ExecuteSession): string {
  const reason = execute.terminationReason;
  if (reason && reason !== 'success') return reason;
  return execute.status;
}

export function executePhases(
  execute: ExecuteSession,
  interview: InterviewSession | undefined,
): PhaseMark[] {
  const role = pipelineRole(executeStatusKey(execute));
  const evaluating = execute.evaluateStage !== undefined || execute.evolveStage !== undefined;
  const plan: PhaseMark = execute.status === 'planning' ? 'active' : 'done';
  let exec: PhaseMark = '';
  let verify: PhaseMark = '';
  if (execute.status === 'executing') {
    exec = evaluating ? 'done' : 'active';
    verify = evaluating ? 'active' : '';
  } else if (execute.status === 'awaiting_human') {
    exec = 'done';
    verify = 'gate';
  } else if (execute.status === 'completed' || execute.status === 'failed') {
    exec = evaluating || execute.evaluationResult ? 'done' : role === 'danger' ? 'fail' : 'done';
    verify = role === 'danger' ? 'fail' : execute.evaluationResult || evaluating ? 'done' : '';
  }
  // human_escalation처럼 끝난 뒤에도 사람 판단을 기다리는 종료 사유는 V 칸을 대기로 둔다
  if (role === 'warning') verify = 'gate';
  return [interviewPhase(interview), 'done', plan, exec, verify];
}

function repoOfExecute(
  execute: ExecuteSession,
  origin: SessionOrigin,
  resolveRepo: (path: string) => string | undefined,
): string | undefined {
  if (origin.repoRoot) return origin.repoRoot;
  const guess = execute.targetRepository?.root ?? execute.codeGraphRepoRoot;
  if (!guess) return undefined;
  return resolveRepo(guess) ?? guess;
}

function executeRow(
  execute: ExecuteSession,
  spec: SpecRecord | undefined,
  interview: InterviewSession | undefined,
  now: number,
  resolveRepo: (path: string) => string | undefined,
): BlickRow {
  const origin = pickOrigin(execute.origin, spec?.origin, interview?.origin);
  const updatedAt = latest(execute.updatedAt, spec?.generatedAt, interview?.updatedAt);
  let statusKey = executeStatusKey(execute);
  let state = stateOf(statusKey);
  const stale = state === 'running' && isStale(updatedAt, now);
  if (stale) state = 'idle';
  const total = execute.executionPlan?.atomicTasks.length ?? 0;
  const done = execute.completedTaskIds.length;
  const evaluation = execute.evaluationResult;
  const current = executeNow(execute, statusKey, stale);
  if (stale) statusKey = 'pending';
  return {
    id: execute.sessionId,
    kind: 'execute',
    title: titleOf(execute.spec.goal),
    entrySkill: interview ? 'solve' : 'execute',
    statusKey,
    state,
    stale,
    phases: executePhases(execute, interview),
    nowCode: current.nowCode,
    nowRole: current.nowRole,
    nowDetail: current.nowDetail,
    score: evaluation ? evaluation.overallScore.toFixed(2) : total > 0 ? `${done}/${total}` : '—',
    scoreRole: evaluation ? (evaluation.overallScore >= 0.85 ? 'success' : 'warning') : 'neutral',
    origin,
    ...optionalRepo(repoOfExecute(execute, origin, resolveRepo)),
    updatedAt,
    executeId: execute.sessionId,
    specId: execute.specId,
    ...(interview ? { interviewId: interview.sessionId } : {}),
  };
}

function executeNow(
  execute: ExecuteSession,
  statusKey: string,
  stale: boolean,
): Pick<BlickRow, 'nowCode' | 'nowRole' | 'nowDetail'> {
  const gen = execute.currentGeneration > 0 ? `, Gen ${execute.currentGeneration}` : '';
  if (stale) return { nowCode: '멈춤', nowRole: 'neutral', nowDetail: `${execute.status}${gen}` };
  if (execute.status === 'awaiting_human') {
    const gate = execute.humanGates.find((g) => g.status === 'open');
    return {
      nowCode: 'awaiting_human',
      nowRole: 'warning',
      nowDetail: gate ? titleOf(gate.question) : '사람 판단 대기',
    };
  }
  if (execute.status === 'planning')
    return {
      nowCode: `plan ${execute.currentStep}/4`,
      nowRole: 'info',
      nowDetail: '실행 계획 세우는 중',
    };
  if (execute.status === 'executing') {
    if (execute.evolveStage)
      return {
        nowCode: `evolve ${execute.evolveStage}`,
        nowRole: 'info',
        nowDetail: `개선 중${gen}`,
      };
    if (execute.evaluateStage)
      return {
        nowCode: `evaluate`,
        nowRole: 'info',
        nowDetail: `${execute.evaluateStage} 검사${gen}`,
      };
    const taskId = execute.nextTaskIds[0] ?? execute.nextTaskId;
    const task = execute.executionPlan?.atomicTasks.find((t) => t.taskId === taskId);
    return {
      nowCode: taskId ?? 'executing',
      nowRole: 'info',
      nowDetail: task ? titleOf(task.title) : '태스크 실행 중',
    };
  }
  const evaluation = execute.evaluationResult;
  const satisfied = evaluation?.verifications.filter((v) => v.satisfied).length;
  return {
    nowCode: statusKey,
    nowRole: pipelineRole(statusKey),
    nowDetail: evaluation
      ? `AC ${satisfied}/${evaluation.verifications.length} 충족${gen}`
      : execute.status === 'plan_complete'
        ? '계획 완료, 실행 전'
        : `${execute.status}${gen}`,
  };
}

function specRow(spec: SpecRecord, interview: InterviewSession | undefined): BlickRow {
  const acCount = spec.spec.acceptanceCriteria.length;
  const origin = pickOrigin(spec.origin, interview?.origin);
  return {
    id: spec.spec.metadata.specId,
    kind: 'spec',
    title: titleOf(spec.spec.goal),
    entrySkill: 'spec',
    statusKey: 'pending',
    state: 'idle',
    stale: false,
    phases: [interviewPhase(interview), 'done', '', '', ''],
    nowCode: `AC ${acCount}`,
    nowRole: 'neutral',
    nowDetail: '스펙 완료, 실행 전',
    score: '—',
    scoreRole: 'neutral',
    origin,
    ...optionalRepo(origin.repoRoot),
    updatedAt: latest(spec.generatedAt, interview?.updatedAt),
    specId: spec.spec.metadata.specId,
    ...(interview ? { interviewId: interview.sessionId } : {}),
  };
}

function interviewRow(interview: InterviewSession, now: number): BlickRow {
  const statusKey =
    interview.status === 'completed'
      ? 'completed'
      : interview.status === 'aborted'
        ? 'caller'
        : 'in_progress';
  let state = stateOf(statusKey);
  const stale = state === 'running' && isStale(interview.updatedAt, now);
  if (stale) state = 'idle';
  const score = interview.resolutionScore?.overall;
  const origin = interview.origin ?? {};
  return {
    id: interview.sessionId,
    kind: 'interview',
    title: titleOf(interview.topic) || '(주제 없음)',
    entrySkill: 'interview',
    statusKey: stale ? 'pending' : statusKey,
    state,
    stale,
    phases: [interviewPhase(interview), '', '', '', ''],
    nowCode: stale ? '멈춤' : `라운드 ${interview.rounds.length}`,
    nowRole: stale ? 'neutral' : pipelineRole(statusKey),
    nowDetail: score !== undefined ? `해상도 ${score.toFixed(2)}` : '해상도 미측정',
    score: score !== undefined ? score.toFixed(2) : '—',
    scoreRole: score === undefined ? 'neutral' : score >= 0.8 ? 'success' : 'warning',
    origin,
    ...optionalRepo(origin.repoRoot),
    updatedAt: interview.updatedAt,
    interviewId: interview.sessionId,
  };
}

function pickOrigin(...origins: (SessionOrigin | undefined)[]): SessionOrigin {
  return origins.find(hasOrigin) ?? {};
}

function optionalRepo(repoRoot: string | undefined): { repoRoot?: string } {
  return repoRoot ? { repoRoot } : {};
}
