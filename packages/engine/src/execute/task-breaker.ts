import { createHash } from 'node:crypto';
import { acIdsAt } from '#core/core/ac-refs.js';
import { TASK_BREAKER_THRESHOLD } from '#core/core/constants.js';
import { redactSecrets } from '#core/utils/redact-secrets.js';
import type {
  ArtifactCheck,
  AtomicTask,
  BaselineScope,
  ExecuteSession,
  ReasonGap,
  TaskBlock,
  TaskExecutionResult,
  TaskExecutionStatus,
  TaskFailureKind,
} from '#core/core/types.js';
import {
  computeReadyTaskIds,
  dependentTaskIds,
  findNextReadyTask,
  taskIdsWithStatus,
  type TaskHold,
} from './parallel-groups.js';

const FAILURE_REASON_LIMIT = 300;
const BLOCK_ID_LENGTH = 12;

export const BLOCK_ID_PREFIX = 'block-';

export interface TaskFailure {
  kind: TaskFailureKind;
  reason: string;
}

/** 응답에 싣는 태스크 하나의 연속 실패 상태 */
export interface TaskAttempts {
  taskId: string;
  consecutiveFailures: number;
  threshold: number;
  remaining: number;
  blocked: boolean;
}

type BreakerSetting = Pick<ExecuteSession, 'taskBreakerThreshold'>;

export function breakerThreshold(session: BreakerSetting): number {
  return session.taskBreakerThreshold ?? TASK_BREAKER_THRESHOLD;
}

export function isTaskBreakerOn(session: BreakerSetting): boolean {
  return breakerThreshold(session) > 0;
}

/** 에이전트가 적은 글을 저장할 모양으로 다듬는다. 비밀 값을 가리고 한 줄로 줄인다 */
export function clipReason(reason: string): string {
  // 자른 뒤에 가리면 잘린 토큰이 패턴에 안 걸린다
  const oneLine = redactSecrets(reason).replace(/\s+/g, ' ').trim();
  return oneLine.length <= FAILURE_REASON_LIMIT
    ? oneLine
    : `${oneLine.slice(0, FAILURE_REASON_LIMIT)}…`;
}

/** failed로 보고된 결과만 실패로 센다. 실행과 재실행이 같이 쓴다 */
export function failureOfResult(result: TaskExecutionResult): TaskFailure | null {
  if (result.status !== 'failed') return null;
  return { kind: 'reported_failed', reason: clipReason(result.output) };
}

/** 대조 실패 이벤트에 남는 값. 라이브와 replay가 같은 값으로 세려고 이벤트 모양을 그대로 받는다 */
export interface VerificationFailureRecord {
  taskId: string;
  failed: ArtifactCheck[];
  failedCount: number;
  totalCount?: number;
  truncated?: boolean;
  missingArtifacts?: boolean;
  error?: string;
  baselineScope?: BaselineScope;
  reasonGaps?: ReasonGap[];
  reasonGapCount?: number;
}

function reasonGapText(gaps: readonly ReasonGap[]): string {
  const paths = (cause: ReasonGap['cause']) =>
    gaps.filter((g) => g.cause === cause).map((g) => g.path);
  const unreported = paths('unreported');
  const unplanned = paths('unplanned');
  return [
    ...(unreported.length > 0 ? [`보고에 빠졌던 파일 ${unreported.join(', ')}`] : []),
    ...(unplanned.length > 0 ? [`계획에 없던 파일 ${unplanned.join(', ')}`] : []),
  ].join(' / ');
}

/** git을 못 불러 확인하지 못한 것(error)은 태스크 탓이 아니라서 안 센다 */
export function failureOfVerification(record: VerificationFailureRecord): TaskFailure | null {
  if (record.error) return null;
  const failed = record.failed ?? [];
  const gaps = record.reasonGaps ?? [];
  if (gaps.length > 0 && failed.length === 0 && !record.missingArtifacts) {
    return {
      kind: 'reason_missing',
      reason: clipReason(`바꾼 이유를 안 적은 파일이 있다: ${reasonGapText(gaps)}`),
    };
  }
  const files = failed.map((f) => `${f.path}(${f.status})`).join(', ');
  const mismatch = record.missingArtifacts
    ? '완료로 보고했지만 바뀐 파일을 하나도 안 적었다'
    : `완료로 보고한 파일이 실제 작업 트리와 다르다: ${files}`;
  // 파일 목록이 길면 뒤가 잘리므로 이유가 빠졌다는 사실을 맨 앞에 둔다
  const reason =
    gaps.length > 0
      ? `바꾼 이유를 안 적은 파일도 ${record.reasonGapCount ?? gaps.length}개 있다. ${mismatch}. ${reasonGapText(gaps)}`
      : mismatch;
  return { kind: 'verification_failed', reason: clipReason(reason) };
}

/** 실패 하나를 그 태스크의 연속 실패에 더한다. 라이브와 replay가 같이 쓴다 */
export function countTaskFailure(
  session: ExecuteSession,
  taskId: string,
  failure: TaskFailure | null,
): void {
  if (!failure) return;
  session.taskFailures = {
    ...session.taskFailures,
    [taskId]: {
      count: (session.taskFailures?.[taskId]?.count ?? 0) + 1,
      lastKind: failure.kind,
      lastReason: failure.reason,
    },
  };
}

export function resetTaskFailures(session: ExecuteSession, taskIds: readonly string[]): void {
  if (!session.taskFailures) return;
  const kept = Object.entries(session.taskFailures).filter(([id]) => !taskIds.includes(id));
  session.taskFailures = kept.length > 0 ? Object.fromEntries(kept) : undefined;
}

/** 기록된 결과를 연속 실패에 반영한다. 같은 태스크의 completed만 0으로 돌린다 */
export function foldTaskResult(session: ExecuteSession, result: TaskExecutionResult): void {
  if (result.status === 'completed') resetTaskFailures(session, [result.taskId]);
  else countTaskFailure(session, result.taskId, failureOfResult(result));
}

/** 사람이 건너뛰기로 한 태스크. 에이전트가 스스로 낸 skipped는 빠진다 */
export function personSkippedTaskIds(session: Pick<ExecuteSession, 'taskResults'>): string[] {
  return session.taskResults.filter((r) => r.personDecision === 'skip').map((r) => r.taskId);
}

/** 사람 답을 기다리는 막힘. 차단을 끄면 앞서 막힌 것도 없는 것으로 본다 */
export function openTaskBlocks(
  session: BreakerSetting & Pick<ExecuteSession, 'taskBlocks'>,
): TaskBlock[] {
  if (!isTaskBreakerOn(session)) return [];
  return (session.taskBlocks ?? []).filter((b) => !b.resolution);
}

/** 아직 답을 받을 수 있는 막힘. 끝난 세션의 막힘에는 답해도 이을 실행이 없다 */
export function waitingTaskBlocks(session: ExecuteSession): TaskBlock[] {
  return session.terminationReason || session.status === 'failed' ? [] : openTaskBlocks(session);
}

export function findOpenTaskBlock(session: ExecuteSession, taskId: string): TaskBlock | undefined {
  return openTaskBlocks(session).find((b) => b.taskId === taskId);
}

/** 기준 횟수에 닿았고 아직 안 막힌 태스크면 새 막힘을 만든다 */
export function nextTaskBlock(
  session: ExecuteSession,
  taskId: string,
  blockedAt: string,
): TaskBlock | null {
  const streak = session.taskFailures?.[taskId];
  if (!streak || !isTaskBreakerOn(session)) return null;
  if (streak.count < breakerThreshold(session) || findOpenTaskBlock(session, taskId)) return null;

  const earlier = (session.taskBlocks ?? []).filter((b) => b.taskId === taskId).length;
  const digest = createHash('sha256')
    .update(JSON.stringify([session.sessionId, taskId, earlier]))
    .digest('hex');
  return {
    blockId: `${BLOCK_ID_PREFIX}${digest.slice(0, BLOCK_ID_LENGTH)}`,
    taskId,
    failures: streak.count,
    lastKind: streak.lastKind,
    lastReason: streak.lastReason,
    blockedAt,
  };
}

/**
 * 이 태스크의 제출을 받지 않는 이유. 받아도 되면 null이다.
 * 사람이 직접 고침이나 건너뛰기를 고른 뒤 늦게 온 제출도 사람 결정을 덮지 못하게 돌려보낸다
 */
export function refusedSubmission(session: ExecuteSession, taskId: string): string | null {
  if (session.terminationReason === 'blocked_task_abort') {
    return 'A person ended this session because a task was blocked. Do not submit more results';
  }
  if (!isTaskBreakerOn(session)) return null;
  const block = findOpenTaskBlock(session, taskId);
  if (block) {
    return (
      `Task "${taskId}" is blocked after ${block.failures} consecutive failures ` +
      `(last: ${block.lastReason}). A person has to choose what to do (decision ${block.blockId}). ` +
      'Do not retry it. Continue with the other ready tasks'
    );
  }
  const settled = session.taskResults.find((r) => r.taskId === taskId)?.personDecision;
  return settled
    ? `A person already settled task "${taskId}" (${settled}). Its result is not replaced`
    : null;
}

export function taskAttempts(session: ExecuteSession, taskId: string): TaskAttempts | undefined {
  if (!isTaskBreakerOn(session)) return undefined;
  const threshold = breakerThreshold(session);
  const consecutiveFailures = session.taskFailures?.[taskId]?.count ?? 0;
  return {
    taskId,
    consecutiveFailures,
    threshold,
    remaining: Math.max(0, threshold - consecutiveFailures),
    blocked: findOpenTaskBlock(session, taskId) !== undefined,
  };
}

const DONE_STATUSES: readonly TaskExecutionStatus[] = ['completed', 'skipped'];

function taskHold(session: ExecuteSession): TaskHold {
  return {
    failed: taskIdsWithStatus(session.taskResults, ['failed']),
    blocked: new Set(openTaskBlocks(session).map((b) => b.taskId)),
  };
}

/** 지금 착수할 수 있는 태스크. 세션의 nextTaskIds와 resume 응답이 같이 쓴다 */
export function sessionReadyTaskIds(session: ExecuteSession): string[] {
  const plan = session.executionPlan;
  if (!plan) return [];
  const { topologicalOrder } = plan.dagValidation;
  if (!isTaskBreakerOn(session)) {
    return computeReadyTaskIds(plan.atomicTasks, topologicalOrder, session.completedTaskIds);
  }
  const done = [...taskIdsWithStatus(session.taskResults, DONE_STATUSES)];
  return computeReadyTaskIds(plan.atomicTasks, topologicalOrder, done, taskHold(session));
}

/**
 * 다음에 돌릴 태스크 하나. doneWhenOff는 차단을 껐을 때 끝난 것으로 볼 상태다.
 * 실행과 재실행이 예전부터 다른 값을 쓰고 있어서 껐을 때의 동작을 그대로 두려고 받는다
 */
export function sessionNextTask(
  session: ExecuteSession,
  doneWhenOff: readonly TaskExecutionStatus[],
  candidates?: readonly string[],
): AtomicTask | null {
  const plan = session.executionPlan;
  if (!plan) return null;
  if (!isTaskBreakerOn(session)) {
    return findNextReadyTask(plan, taskIdsWithStatus(session.taskResults, doneWhenOff), candidates);
  }
  const done = taskIdsWithStatus(session.taskResults, DONE_STATUSES);
  return findNextReadyTask(plan, done, candidates, taskHold(session));
}

export function refreshReadyTasks(session: ExecuteSession): void {
  if (!session.executionPlan) return;
  // nextTaskId를 nextTaskIds[0]에서 파생시켜 둘의 불일치를 구조적으로 차단한다
  session.nextTaskIds = sessionReadyTaskIds(session);
  session.nextTaskId = session.nextTaskIds[0] ?? null;
}

/** 막혔거나, 막힌 태스크를 기다리느라 못 돌았거나, 사람이 건너뛴 태스크 */
export function unfinishedByBreaker(session: ExecuteSession): {
  blocked: string[];
  waiting: string[];
  skipped: string[];
} {
  const blocked = openTaskBlocks(session).map((b) => b.taskId);
  const done = taskIdsWithStatus(session.taskResults, DONE_STATUSES);
  const waiting = [
    ...dependentTaskIds(session.executionPlan?.atomicTasks ?? [], new Set(blocked)),
  ].filter((id) => !done.has(id));
  const skipped = personSkippedTaskIds(session);
  return { blocked, waiting, skipped };
}

/** 점수가 넘어도 막힘 때문에 성공으로 끝내면 안 되는지. 막힘이 풀려도 다시 평가하기 전에는 끝낼 수 없다 */
export function breakerHoldsSuccess(
  session: BreakerSetting & Pick<ExecuteSession, 'taskBlocks' | 'unblockedSinceEvaluation'>,
): boolean {
  return openTaskBlocks(session).length > 0 || session.unblockedSinceEvaluation === true;
}

export type UnfinishedState = 'blocked' | 'waiting' | 'skipped';

export interface UnfinishedAc {
  acId: string;
  taskId: string;
  state: UnfinishedState;
  gap: string;
}

/**
 * 막힘 때문에 못 끝낸 태스크의 AC. 채점자가 충족으로 봐도 미충족이다.
 * 여러 태스크가 한 AC를 나눠 맡으면 하나만 못 끝나도 든다
 */
export function unfinishedAcs(session: ExecuteSession): UnfinishedAc[] {
  const { blocked, waiting, skipped } = unfinishedByBreaker(session);
  const states = new Map<string, UnfinishedState>([
    ...skipped.map((id) => [id, 'skipped'] as const),
    ...waiting.map((id) => [id, 'waiting'] as const),
    ...blocked.map((id) => [id, 'blocked'] as const),
  ]);
  return (session.executionPlan?.atomicTasks ?? []).flatMap((task) => {
    const state = states.get(task.taskId);
    if (!state) return [];
    const acIds = task.sourceACIds ?? acIdsAt(session.spec, task.sourceAC);
    const gap = UNFINISHED_GAPS[state](task.taskId);
    return acIds.map((acId) => ({ acId, taskId: task.taskId, state, gap }));
  });
}

const UNFINISHED_GAPS: Record<UnfinishedState, (taskId: string) => string> = {
  blocked: (id) => `태스크 ${id}이(가) 연속으로 실패해 막혔고 사람의 답을 기다린다`,
  waiting: (id) => `앞 태스크가 막혀 태스크 ${id}을(를) 못 돌렸다`,
  skipped: (id) => `사람이 태스크 ${id}을(를) 건너뛰기로 했다`,
};
