import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ownershipPath, readBotOwnership } from './bot-owner.js';
import { currentSessionId, handoffRecordPath, sessionDir } from './handoff.js';
import type { JsonOption } from './order-commands.js';
import type { CommandOutput, Ctx } from './run-context.js';
import { supersededRecordPath } from './session-owner.js';

/**
 * 컨덕터의 파일 편집 차단.
 *
 * 거절은 PreToolUse 훅(`plugin/write-guard/write-guard.sh`)이 한다. 훅은 등록된 세션 디렉토리에
 * 아래 표시 파일이 있으면 통과시킨다. 등록 디렉토리를 지워 풀면 컴팩트 횟수까지 잃으므로 표시를 따로 둔다.
 */
const EDITS_ALLOWED_FILE = 'edits-allowed';

/** 봇 채팅은 세션으로 등록하지 않아서 상태 저장소에 표시를 둔다 */
const BOT_EDITS_ALLOWED_FILE = 'bot-edits-allowed';

export function editsAllowedPath(stateDir: string, sessionId: string): string {
  return join(sessionDir(stateDir, sessionId), EDITS_ALLOWED_FILE);
}

/** 풀어 둔 봇 채팅의 id를 담는다. 훅이 지금 운영 채팅과 같을 때만 풀린 것으로 봐서 다음 채팅으로 안 넘어간다 */
export function botEditsAllowedPath(stateDir: string): string {
  return join(stateDir, BOT_EDITS_ALLOWED_FILE);
}

/** `allow-edits`로 풀어 둔 차단을 되살린다. 안 풀었으면 아무것도 안 한다 */
export function restoreEditGuard(stateDir: string, sessionId: string): void {
  rmSync(editsAllowedPath(stateDir, sessionId), { force: true });
}

export function restoreBotEditGuard(stateDir: string): void {
  rmSync(botEditsAllowedPath(stateDir), { force: true });
}

function isGuardedSession(dir: string, sessionId: string): boolean {
  return (
    existsSync(sessionDir(dir, sessionId)) &&
    !existsSync(handoffRecordPath(dir, sessionId)) &&
    !existsSync(supersededRecordPath(dir, sessionId))
  );
}

/** 지금 세션이나 봇 채팅의 파일 편집 차단을 푼다. 여기서 tick이나 wait를 새로 부르면 되살아난다 */
export function allowEdits(ctx: Ctx, opts: JsonOption): CommandOutput {
  const sessionId = currentSessionId(ctx.env);
  const chatId = ctx.env['ORCA_AGENT_SESSION_ID'];
  if (!sessionId && !chatId) {
    throw new Error(
      '이 세션의 id를 몰라요. 차단이 걸린 Claude Code 세션이나 컨덕터를 맡은 Orca 봇 채팅의 셸 도구에서 불러 주세요',
    );
  }
  const dir = ctx.store.dir;
  const guardedSession = sessionId && isGuardedSession(dir, sessionId) ? sessionId : undefined;
  if (guardedSession)
    writeFileSync(editsAllowedPath(dir, guardedSession), new Date().toISOString(), 'utf-8');
  let guardedChat: string | undefined;
  let unreadable: string | undefined;
  try {
    if (chatId && readBotOwnership(dir).active?.chatId === chatId) guardedChat = chatId;
  } catch (err) {
    unreadable = `${ownershipPath(dir)}을 못 읽어 이 채팅이 막혀 있는지 확인하지 못했어요: ${err instanceof Error ? err.message : String(err)}`;
    if (!guardedSession) throw new Error(unreadable, { cause: err });
  }
  if (guardedChat) writeFileSync(botEditsAllowedPath(dir), `${guardedChat}\n`, 'utf-8');
  const wasGuarded = guardedChat !== undefined || guardedSession !== undefined;
  if (opts.json) {
    return {
      json: {
        ...(sessionId ? { sessionId } : {}),
        ...(guardedChat ? { chatId: guardedChat } : {}),
        wasGuarded,
        ...(unreadable ? { warning: unreadable } : {}),
      },
    };
  }
  if (wasGuarded) {
    const here = guardedChat ? '이 봇 채팅' : '이 세션';
    return {
      lines: [
        `${here}의 파일 편집 차단을 풀었어요. tick이나 wait를 새로 부르면 다시 막혀요`,
        ...(unreadable ? [unreadable] : []),
      ],
    };
  }
  return {
    lines: [
      ...(sessionId
        ? [
            `이 세션은 ${dir}에 컨덕터로 등록돼 있지 않거나, 인계했거나, 다른 세션이 넘겨받아서 원래 막혀 있지 않아요`,
          ]
        : []),
      ...(chatId ? [`이 채팅은 ${dir}의 운영 채팅이 아니어서 원래 막혀 있지 않아요`] : []),
    ],
  };
}
