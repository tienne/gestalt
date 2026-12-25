import { dirname } from 'node:path';
import type { ExecuteSession } from '#core/core/types.js';
import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import { resolveSessionOrigin } from '#core/utils/session-origin.js';
import {
  blockedTasksPath,
  listBlockedTasks,
  replaceBlockedTasks,
  type BlockedTaskInput,
  type BlockedTaskItem,
} from './blocked-task-pending.js';
import type { ExecuteSessionManager } from './session.js';
import { waitingTaskBlocks } from './task-breaker.js';

function toInputs(session: ExecuteSession, cwd: string): BlockedTaskInput[] {
  const open = waitingTaskBlocks(session);
  if (open.length === 0) return [];
  const origin = resolveSessionOrigin(cwd);
  const branch = origin.branch ?? session.origin?.branch;
  const titles = new Map(session.executionPlan?.atomicTasks.map((t) => [t.taskId, t.title]));
  return open.map((block) => ({
    id: block.blockId,
    sessionId: session.sessionId,
    repoRoot: origin.repoRoot ?? session.origin?.repoRoot ?? cwd,
    worktreePath: origin.worktreePath ?? session.origin?.worktreePath ?? cwd,
    ...(branch !== undefined ? { branch } : {}),
    taskId: block.taskId,
    title: titles.get(block.taskId) ?? block.taskId,
    failures: block.failures,
    reason: block.lastReason,
    lastKind: block.lastKind,
    blockedAt: block.blockedAt,
  }));
}

function sameIds(stored: readonly BlockedTaskItem[], session: ExecuteSession): boolean {
  const open = waitingTaskBlocks(session).map((b) => b.blockId);
  return stored.length === open.length && stored.every((i) => open.includes(i.id));
}

/**
 * 대기 목록에 적힌 사람 답을 세션에 반영하고 목록을 지금 열린 막힘에 맞춘다.
 * 목록을 못 읽거나 못 써도 실행은 이어져야 해서 던지지 않고 사람에게 전할 경고를 돌려준다
 */
export function syncBlockedTasks(
  manager: ExecuteSessionManager,
  sessionId: string,
  cwd: string,
): string[] {
  const warnings: string[] = [];
  const attempt = (what: string, run: () => void): void => {
    try {
      run();
    } catch (e) {
      const reason = errorMessage(e);
      log(`[blocked-task] ${what}: ${reason}`);
      // 막힌 적 없는 세션에는 남의 목록이 깨졌다는 경고를 싣지 않는다
      if (manager.get(sessionId).taskBlocks) {
        warnings.push(`막힌 태스크 목록: ${what} (${reason}, ${dirname(blockedTasksPath())})`);
      }
    }
  };

  let stored: BlockedTaskItem[] | undefined;
  attempt('적힌 답을 읽지 못했어요', () => {
    stored = listBlockedTasks().filter((i) => i.sessionId === sessionId);
  });
  for (const { id, answer, answeredFrom } of stored ?? []) {
    if (answer) manager.resolveTaskBlock(sessionId, id, answer, answeredFrom);
  }

  const session = manager.get(sessionId);
  if (stored ? sameIds(stored, session) : waitingTaskBlocks(session).length === 0) return warnings;
  attempt('목록을 고치지 못했어요', () => {
    replaceBlockedTasks(sessionId, toInputs(session, cwd));
  });
  return warnings;
}
