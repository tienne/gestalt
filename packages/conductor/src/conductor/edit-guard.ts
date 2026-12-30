import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { currentSessionId, handoffRecordPath, sessionDir } from './handoff.js';
import type { JsonOption } from './order-commands.js';
import type { CommandOutput, Ctx } from './run-context.js';
import { supersededRecordPath } from './session-owner.js';

/**
 * 컨덕터 세션의 파일 편집 차단.
 *
 * 거절은 PreToolUse 훅(`scripts/conductor-write-guard-hook.sh`)이 한다. 훅은 등록된 세션 디렉토리에
 * 아래 표시 파일이 있으면 통과시킨다. 등록 디렉토리를 지워 풀면 컴팩트 횟수까지 잃으므로 표시를 따로 둔다.
 */
const EDITS_ALLOWED_FILE = 'edits-allowed';

export function editsAllowedPath(stateDir: string, sessionId: string): string {
  return join(sessionDir(stateDir, sessionId), EDITS_ALLOWED_FILE);
}

/** `allow-edits`로 풀어 둔 차단을 되살린다. 안 풀었으면 아무것도 안 한다 */
export function restoreEditGuard(stateDir: string, sessionId: string): void {
  rmSync(editsAllowedPath(stateDir, sessionId), { force: true });
}

/** 지금 세션의 파일 편집 차단을 푼다. 이 세션이 tick이나 wait를 새로 부르면 되살아난다 */
export function allowEdits(ctx: Ctx, opts: JsonOption): CommandOutput {
  const sessionId = currentSessionId(ctx.env);
  if (!sessionId) {
    throw new Error(
      '이 세션의 id를 몰라요. 차단이 걸린 Claude Code 세션의 Bash 도구에서 불러 주세요',
    );
  }
  const dir = ctx.store.dir;
  const wasGuarded =
    existsSync(sessionDir(dir, sessionId)) &&
    !existsSync(handoffRecordPath(dir, sessionId)) &&
    !existsSync(supersededRecordPath(dir, sessionId));
  if (wasGuarded)
    writeFileSync(editsAllowedPath(dir, sessionId), new Date().toISOString(), 'utf-8');
  if (opts.json) return { json: { sessionId, wasGuarded } };
  return {
    lines: [
      wasGuarded
        ? '이 세션의 파일 편집 차단을 풀었어요. tick이나 wait를 새로 부르면 다시 막혀요'
        : `이 세션은 ${dir}에 컨덕터로 등록돼 있지 않거나, 인계했거나, 다른 세션이 넘겨받아서 원래 막혀 있지 않아요`,
    ],
  };
}
