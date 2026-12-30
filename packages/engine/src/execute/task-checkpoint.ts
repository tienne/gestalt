import { randomUUID } from 'node:crypto';
import type {
  BaselineScope,
  BaselineSkipReason,
  ExecuteSession,
  TaskCheckpoint,
  TaskCheckpointReason,
  WorkingTreeBaseline,
  WorktreeBaseline,
} from '#core/core/types.js';
import { log } from '#core/core/log.js';
import { errorMessage } from '#core/core/errors.js';
import { captureWorkingTreeBaseline } from './artifact-verifier.js';
import { isTaskBreakerOn, openTaskBlocks, sessionReadyTaskIds } from './task-breaker.js';
import { buildDepMap, taskIdsWithStatus } from './parallel-groups.js';

const CHECKPOINT_ID_LENGTH = 8;

/** 이벤트에 그대로 남는 값. 라이브와 replay가 같은 값을 받는다 */
export interface TaskCheckpointRecord {
  checkpoint: TaskCheckpoint;
  assignedTaskIds: string[];
}

/** 기준점을 쌓는 데 쓰는 세션 저장소. ExecuteSessionManager가 맞는다 */
export interface CheckpointStore {
  get(sessionId: string): ExecuteSession;
  addTaskCheckpoint(sessionId: string, record: TaskCheckpointRecord): void;
}

export function usesTaskBaseline(session: ExecuteSession): boolean {
  return session.taskBaseline !== 'session';
}

export function applyTaskCheckpoint(session: ExecuteSession, record: TaskCheckpointRecord): void {
  const { checkpoint, assignedTaskIds } = record;
  session.taskCheckpoints = [...(session.taskCheckpoints ?? []), checkpoint];
  session.taskCheckpointIds = {
    ...session.taskCheckpointIds,
    ...Object.fromEntries(assignedTaskIds.map((id) => [id, checkpoint.checkpointId])),
  };
}

/** 재실행으로 다시 여는 태스크의 배정을 지운다. 앞 실행의 기준점과 견주면 앞 실행의 변경까지 섞인다 */
export function clearTaskCheckpoints(session: ExecuteSession, taskIds: readonly string[]): void {
  if (!session.taskCheckpointIds) return;
  session.taskCheckpointIds = Object.fromEntries(
    Object.entries(session.taskCheckpointIds).filter(([id]) => !taskIds.includes(id)),
  );
}

/**
 * 지금 착수할 수 있는 태스크. 차단을 끄면 재실행 대상이 nextTaskIds에 안 나오고
 * 실패한 태스크 뒤의 태스크도 돌 수 있어서 결과만 보고 따로 고른다
 */
function startableTaskIds(session: ExecuteSession): string[] {
  if (isTaskBreakerOn(session)) return sessionReadyTaskIds(session);
  const plan = session.executionPlan;
  if (!plan) return [];
  const done = taskIdsWithStatus(session.taskResults, ['completed', 'skipped']);
  const ended = taskIdsWithStatus(session.taskResults, ['completed', 'skipped', 'failed']);
  const deps = buildDepMap(plan.atomicTasks);
  return plan.dagValidation.topologicalOrder.filter(
    (id) => !done.has(id) && [...(deps.get(id) ?? [])].every((dep) => ended.has(dep)),
  );
}

/** 파일을 바꾸고 있을 수 있는 태스크. 막힌 태스크는 사람이 직접 고치는 중일 수 있다 */
export function activeTaskIds(session: ExecuteSession): string[] {
  return [
    ...new Set([...startableTaskIds(session), ...openTaskBlocks(session).map((b) => b.taskId)]),
  ];
}

function assignedIndex(session: ExecuteSession, taskId: string): number {
  const id = session.taskCheckpointIds?.[taskId];
  return id ? (session.taskCheckpoints ?? []).findIndex((c) => c.checkpointId === id) : -1;
}

/** 배정 뒤로 착수 가능했던 적이 있는지. 다시 착수 가능해져도 처음 기준점을 지켜야 그사이 변경이 안 사라진다 */
function hasBeenActive(session: ExecuteSession, taskId: string): boolean {
  const from = Math.max(0, assignedIndex(session, taskId));
  return (session.taskCheckpoints ?? []).slice(from).some((c) => c.activeTaskIds.includes(taskId));
}

export interface TaskBaseline {
  baseline: WorkingTreeBaseline;
  scope: BaselineScope;
}

/** 워크트리의 시작 기준. worktree가 없으면 처음 execute_start가 잡은 기준이다 */
export function startBaselineOf(session: ExecuteSession, worktree?: string): WorktreeBaseline {
  if (worktree) return session.worktreeBaselines?.[worktree] ?? {};
  return { baseline: session.workingTreeBaseline, skipped: session.workingTreeBaselineSkipped };
}

/**
 * 태스크를 견줄 기준점. 배정된 기준점을 못 쓰면 워크트리의 시작 기준이고 그것도 없으면 null이다.
 * 다른 워크트리에서 잡은 기준점은 커밋과 파일 해시가 이 워크트리와 달라서 안 쓴다
 */
export function taskBaselineOf(
  session: ExecuteSession,
  taskId: string,
  worktree?: string,
): TaskBaseline | null {
  const start = startBaselineOf(session, worktree).baseline;
  if (!start) return null;
  if (!usesTaskBaseline(session)) return { baseline: start, scope: 'session' };
  const checkpoint = session.taskCheckpoints?.[assignedIndex(session, taskId)];
  const checkpointAt = checkpoint?.worktree ?? session.workingTreeBaseline?.repoRoot;
  if (!checkpoint || checkpointAt !== start.repoRoot) return { baseline: start, scope: 'session' };
  if (checkpoint.reason === 'execution_start') return { baseline: start, scope: 'task' };
  return checkpoint.baseline
    ? { baseline: checkpoint.baseline, scope: 'task' }
    : { baseline: start, scope: 'session' };
}

/**
 * 내 기준점 뒤로 같은 작업 폴더에서 함께 돌 수 있었던 다른 태스크.
 * 세션 기준점으로 견줄 때는 언제 돌았는지 가를 수 없어 다른 태스크 전부다
 */
export function siblingTaskIds(
  session: ExecuteSession,
  taskId: string,
  scope: BaselineScope,
): string[] {
  const others = (session.executionPlan?.atomicTasks ?? [])
    .map((t) => t.taskId)
    .filter((id) => id !== taskId);
  if (scope === 'session') return others;

  const from = assignedIndex(session, taskId);
  const seen = new Set(activeTaskIds(session));
  (session.taskCheckpoints ?? []).slice(from).forEach((checkpoint, i) => {
    for (const id of checkpoint.activeTaskIds) seen.add(id);
    // 내 기준점을 만든 태스크는 내가 시작하기 전에 끝났다
    if (i > 0 && checkpoint.taskId) seen.add(checkpoint.taskId);
  });
  return others.filter((id) => seen.has(id));
}

function checkpointId(): string {
  return `cp-${randomUUID().slice(0, CHECKPOINT_ID_LENGTH)}`;
}

/** 실행을 시작할 때의 기준점. 세션 기준점을 가리키기만 해서 git을 다시 안 부른다 */
export function executionStartCheckpoint(session: ExecuteSession): TaskCheckpointRecord | null {
  if (!usesTaskBaseline(session) || !session.workingTreeBaseline) return null;
  const active = activeTaskIds(session);
  return {
    checkpoint: { checkpointId: checkpointId(), reason: 'execution_start', activeTaskIds: active },
    assignedTaskIds: active,
  };
}

async function captureAt(
  cwd: string,
): Promise<{ baseline: WorkingTreeBaseline } | { baselineSkipped: BaselineSkipReason }> {
  try {
    const baseline = await captureWorkingTreeBaseline(cwd);
    if (baseline) return { baseline };
  } catch (e) {
    log('[task-checkpoint] baseline capture failed:', errorMessage(e));
  }
  return { baselineSkipped: 'baseline_failed' };
}

/**
 * 지금 작업 트리를 기준점으로 쌓고 taskIds에 배정한다. worktree의 시작 기준이 없으면 처음 워크트리에서 잡고
 * 그것도 없으면 견줄 폴더를 몰라 아무것도 안 한다
 */
export async function stackTaskCheckpoint(
  store: CheckpointStore,
  sessionId: string,
  input: { reason: TaskCheckpointReason; taskIds: string[]; taskId?: string; worktree?: string },
): Promise<void> {
  const session = store.get(sessionId);
  const start = startBaselineOf(session, input.worktree).baseline ?? session.workingTreeBaseline;
  if (!start || !usesTaskBaseline(session)) return;

  // git을 기다리는 사이에 끝나거나 열린 태스크도 이 기준점과 겹친다. 앞뒤 목록을 합쳐 둔다
  const before = activeTaskIds(session);
  // 받을 태스크가 없으면 견줄 일도 없어 git을 안 부른다. 형제를 가리는 데 쓸 목록만 남긴다
  const captured = input.taskIds.length > 0 ? await captureAt(start.cwd) : {};
  store.addTaskCheckpoint(sessionId, {
    checkpoint: {
      checkpointId: checkpointId(),
      reason: input.reason,
      ...(input.taskId ? { taskId: input.taskId } : {}),
      worktree: start.repoRoot,
      ...captured,
      activeTaskIds: [...new Set([...before, ...activeTaskIds(store.get(sessionId))])],
    },
    assignedTaskIds: input.taskIds,
  });
}

/** 결과를 기록하고 기준점을 쌓는다. 이 기록으로 처음 착수 가능해진 태스크가 그 기준점을 받는다 */
export async function recordWithCheckpoint(
  store: CheckpointStore,
  sessionId: string,
  taskId: string,
  record: () => void,
  worktree?: string,
): Promise<void> {
  const before = new Set(startableTaskIds(store.get(sessionId)));
  record();
  const session = store.get(sessionId);
  await stackTaskCheckpoint(store, sessionId, {
    reason: 'task_recorded',
    taskId,
    worktree,
    taskIds: startableTaskIds(session).filter(
      (id) => !before.has(id) && !hasBeenActive(session, id),
    ),
  });
}

/**
 * 사람 답으로 막힘이 풀려 새로 착수 가능해진 태스크에 기준점을 준다.
 * submitting은 이번 호출로 결과를 내는 태스크다. 이미 일을 마쳤으니 지금 트리를 기준으로 삼으면 바뀐 게 없어 보인다
 */
export async function checkpointUnblockedTasks(
  store: CheckpointStore,
  sessionId: string,
  submitting?: string,
): Promise<void> {
  const session = store.get(sessionId);
  if (session.status !== 'executing' || !session.taskCheckpoints) return;
  const answered = (session.taskBlocks ?? []).some((b) => b.resolution);
  if (!answered) return;
  const opened = startableTaskIds(session).filter(
    (id) => id !== submitting && !hasBeenActive(session, id),
  );
  if (opened.length === 0) return;
  await stackTaskCheckpoint(store, sessionId, { reason: 'task_unblocked', taskIds: opened });
}
