import type { BlockedTaskChoice, ExecuteSession } from '#core/core/types.js';
import { gestaltNotify } from '#core/utils/notifier.js';
import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import { syncBlockedTasks } from '#engine/execute/blocked-task-sync.js';
import type { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { checkpointUnblockedTasks } from '#engine/execute/task-checkpoint.js';
import {
  taskAttempts,
  unfinishedByBreaker,
  waitingTaskBlocks,
  type TaskAttempts,
} from '#engine/execute/task-breaker.js';
import type { ExecuteInput } from '../../schemas.js';
import type { IHostAdapter } from '../../host-adapter.js';
import { pendingDecisionFields } from '../pending-decisions.js';
import { formatError } from '../tool-failure.js';
import { recordExecutionOutcome } from './outcome-record.js';
import { releaseActiveSession } from './utils.js';

/** 태스크 결과를 낸 응답에 싣는 연속 실패 상태. 차단을 껐으면 칸을 안 만든다 */
export function taskAttemptFields(
  session: ExecuteSession,
  taskId: string,
): { taskAttempts?: TaskAttempts } {
  const attempts = taskAttempts(session, taskId);
  return attempts ? { taskAttempts: attempts } : {};
}

/** 막힌 태스크가 있을 때만 붙는 안내 문구 */
export function blockedTaskNote(session: ExecuteSession): string {
  const { blocked, waiting } = unfinishedByBreaker(session);
  if (blocked.length === 0) return '';
  const held = waiting.length > 0 ? ` (의존해서 함께 멈춘 태스크: ${waiting.join(', ')})` : '';
  return ` 연속 실패로 막힌 태스크: ${blocked.join(', ')}${held}. decisions의 질문을 사람에게 보여 주고 답을 기다리세요. 대신 답하거나 막힌 태스크를 다시 내지 마세요.`;
}

export interface PersonDecidedTask {
  taskId: string;
  choice: BlockedTaskChoice;
  /** 답한 명령을 돌린 폴더. 대기 파일에 직접 적은 답이면 null */
  answeredFrom: string | null;
}

/** 막힌 태스크에 받은 사람 답 전부. 에이전트가 대신 답했으면 사람이 알아채도록 드러낸다. 없으면 칸을 안 만든다 */
export function personDecidedFields(session: ExecuteSession): {
  personDecidedTasks?: PersonDecidedTask[];
} {
  const decided = (session.taskBlocks ?? []).flatMap(({ taskId, resolution }) =>
    resolution
      ? [{ taskId, choice: resolution.choice, answeredFrom: resolution.answeredFrom ?? null }]
      : [],
  );
  return decided.length > 0 ? { personDecidedTasks: decided } : {};
}

/** personDecidedTasks를 실은 응답에만 붙는 안내 문구 */
export function personDecidedNote(session: ExecuteSession): string {
  if (!personDecidedFields(session).personDecidedTasks) return '';
  return ' personDecidedTasks의 태스크와 선택, answeredFrom을 사람에게 그대로 보여 주고 직접 답한 것이 맞는지 확인받으세요.';
}

/** 사람이 실행을 끝낸 세션에서도 부를 수 있는 action. 나머지는 끝낸 실행을 되살릴 수 있다 */
const ALLOWED_AFTER_ABORT = new Set(['status', 'audit', 'evolution_viz']);

export interface BlockedTaskGuard {
  /** 핸들러 대신 돌려줄 응답 */
  refusal?: string;
  /** 핸들러 응답에 막힌 태스크와 결정을 싣는다 */
  finish(reply: string): string;
}

export function findSession(engine: PassthroughExecuteEngine, sessionId: string | undefined) {
  if (!sessionId) return undefined;
  try {
    return engine.getSession(sessionId);
  } catch (e) {
    // 없는 세션은 핸들러가 제 문구로 알린다
    log(`[execute] session lookup failed: ${errorMessage(e)}`);
    return undefined;
  }
}

function isAborted(session: ExecuteSession): boolean {
  return session.terminationReason === 'blocked_task_abort';
}

/**
 * 세션을 다루는 모든 호출의 앞뒤에서 막힌 태스크 목록을 맞춘다. 앞에서는 그사이 적힌 사람 답을 반영하고
 * 뒤에서는 이번 호출로 생기거나 닫힌 막힘을 목록에 적는다
 */
export function guardBlockedTasks(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  adapter: IHostAdapter,
): BlockedTaskGuard {
  const session = findSession(engine, input.sessionId);
  if (!session) return { finish: (reply) => reply };

  const { sessionId } = session;
  const manager = engine.getSessionManager();
  const cwd =
    session.assignedWorktree ?? input.cwd ?? session.origin?.worktreePath ?? process.cwd();
  let released = session.terminationReason !== undefined;
  // 답은 핸들러가 도는 사이에도 적힐 수 있어서 앞뒤 동기화 뒤에 모두 본다
  const releaseWhenAborted = (): void => {
    if (released) return;
    const ended = engine.getSession(sessionId);
    if (!isAborted(ended)) return;
    released = true;
    recordExecutionOutcome(ended, input.cwd);
    try {
      releaseActiveSession(adapter, cwd, sessionId);
    } catch (e) {
      // 활성 세션 기록이 남아도 실행은 이미 끝났다
      log(`[blocked-task] could not clear the active session: ${errorMessage(e)}`);
    }
  };
  const warnings = syncBlockedTasks(manager, sessionId, cwd);
  const blockedBefore = new Set(
    waitingTaskBlocks(engine.getSession(sessionId)).map((b) => b.blockId),
  );

  const aborted = isAborted(engine.getSession(sessionId));
  releaseWhenAborted();

  const finish = (reply: string): string => {
    const after = new Set([...warnings, ...syncBlockedTasks(manager, sessionId, cwd)]);
    releaseWhenAborted();
    const now = engine.getSession(sessionId);
    const open = waitingTaskBlocks(now);
    const ended = now.terminationReason !== undefined;
    const decided = ended ? personDecidedFields(now) : {};
    if (open.length === 0 && after.size === 0 && !decided.personDecidedTasks) return reply;

    const added = open.filter((b) => !blockedBefore.has(b.blockId));
    if (added.length > 0) {
      gestaltNotify({
        event: 'task_blocked',
        message: `연속 실패로 막힌 태스크: ${added.map((b) => b.taskId).join(', ')} — 답을 기다립니다`,
      });
    }
    return mergeFields(
      reply,
      {
        ...(open.length > 0 ? blockedTaskFields(now, cwd) : {}),
        ...decided,
        ...(after.size > 0 ? { blockedTaskWarnings: [...after] } : {}),
      },
      ended ? personDecidedNote(now) : '',
    );
  };

  if (aborted && !ALLOWED_AFTER_ABORT.has(input.action)) {
    const refusal = formatError(
      `A person ended this session because a task was blocked, so "${input.action}" is not available. Report the blocked task and stop. Start a new session if the person asks for one.`,
    );
    return { refusal, finish };
  }
  return { finish };
}

/** 방금 반영한 사람 답으로 열린 태스크가 있으면 호스트가 손대기 전의 트리를 기준점으로 잡는다 */
export async function checkpointAnsweredTasks(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
): Promise<void> {
  const session = findSession(engine, input.sessionId);
  if (!session) return;
  const submitting = input.taskResult?.taskId ?? input.reExecuteTaskResult?.taskId;
  await checkpointUnblockedTasks(engine.getSessionManager(), session.sessionId, submitting);
}

function blockedTaskFields(session: ExecuteSession, cwd: string): Record<string, unknown> {
  const { waiting } = unfinishedByBreaker(session);
  return {
    blockedTasks: waitingTaskBlocks(session).map((b) => ({
      taskId: b.taskId,
      decisionId: b.blockId,
      failures: b.failures,
      lastReason: b.lastReason,
    })),
    ...(waiting.length > 0 ? { waitingOnBlockedTaskIds: waiting } : {}),
    ...pendingDecisionFields(cwd),
  };
}

/** 핸들러가 이미 실은 칸은 그대로 두고 note만 hint 뒤에 붙인다. JSON 객체가 아닌 응답은 손대지 않는다 */
function mergeFields(reply: string, fields: Record<string, unknown>, note: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(reply);
  } catch (e) {
    log(`[blocked-task] reply is not JSON, blocked tasks were not attached: ${errorMessage(e)}`);
    return reply;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return reply;
  const merged: Record<string, unknown> = { ...fields, ...parsed };
  const hint = typeof merged['hint'] === 'string' ? merged['hint'] : '';
  if (note && !hint.includes(note.trim())) merged['hint'] = `${hint}${note}`.trim();
  return JSON.stringify(merged, null, reply.startsWith('{\n') ? 2 : undefined);
}
