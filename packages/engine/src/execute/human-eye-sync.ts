import { dirname } from 'node:path';
import type { ExecuteSession, HumanEyeCheckState } from '#core/core/types.js';
import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import { GIT_READ_CONFIG, tryGit } from '#core/utils/git.js';
import { resolveSessionOrigin } from '#core/utils/session-origin.js';
import { describeHumanEyeAcs } from './human-eye-checks.js';
import {
  answerHumanEyeCheck,
  closeHumanEyeCheck,
  expireHumanEyeCheck,
  getHumanEyeCheckBySession,
  humanEyeChecksPath,
  upsertHumanEyeCheck,
  type HumanEyeCheck,
  type HumanEyeCheckInput,
} from './human-eye-pending.js';

/**
 * 세션과 사람 확인 대기 목록을 맞춘다. 목록 파일을 못 쓰거나 못 읽어도 평가 결과는 저장해야 해서
 * 던지지 않고 사람에게 전할 경고를 warnings에 모은다.
 */

function attempt(warnings: string[], what: string, run: () => void): void {
  try {
    run();
  } catch (e) {
    const reason = errorMessage(e);
    log(`[human-eye] ${what}: ${reason}`);
    warnings.push(`사람 확인 대기 목록에 ${what}: ${reason} (${dirname(humanEyeChecksPath())})`);
  }
}

function toInput(
  session: ExecuteSession,
  check: Pick<HumanEyeCheckState, 'acIds' | 'requestedAt'>,
  root: string,
): HumanEyeCheckInput {
  const origin = resolveSessionOrigin(root);
  const branch = origin.branch ?? session.origin?.branch;
  return {
    sessionId: session.sessionId,
    repoRoot: origin.repoRoot ?? session.origin?.repoRoot ?? root,
    worktreePath: origin.worktreePath ?? root,
    ...(branch !== undefined ? { branch } : {}),
    acIds: check.acIds,
    criteria: describeHumanEyeAcs(session.spec, check.acIds).map((c) => c.criterion),
    requestedAt: check.requestedAt,
  };
}

/** 이 세션이 올린 항목. 못 읽으면 없는 것으로 보고 경고를 남긴다 */
export function readStoredCheck(sessionId: string, warnings: string[]): HumanEyeCheck | undefined {
  let found: HumanEyeCheck | undefined;
  attempt(warnings, '적힌 답을 읽지 못했어요', () => {
    found = getHumanEyeCheckBySession(sessionId);
  });
  return found;
}

export function storeWaitingCheck(
  session: ExecuteSession,
  check: Pick<HumanEyeCheckState, 'acIds' | 'requestedAt'>,
  root: string,
  warnings: string[],
): void {
  attempt(warnings, '올리지 못했어요. 컨덕터가 이 확인을 모르고 머지할 수 있어요', () => {
    upsertHumanEyeCheck(toInput(session, check, root));
  });
}

/** 세션에서 받은 거절을 목록에도 적는다. 새 평가에서 승인받을 때까지 컨덕터가 머지를 막는 근거다 */
export function storeRejectedCheck(
  session: ExecuteSession,
  check: Pick<HumanEyeCheckState, 'acIds' | 'requestedAt'>,
  at: { answeredAt: string; confirmedCommit?: string },
  root: string,
  warnings: string[],
): void {
  attempt(warnings, '거절을 적지 못했어요', () => {
    const item = upsertHumanEyeCheck(toInput(session, check, root));
    answerHumanEyeCheck(item.id, 'rejected', at);
  });
}

export function expireStoredCheck(sessionId: string, warnings: string[]): void {
  attempt(
    warnings,
    '앞 평가의 질문을 닫지 못했어요. 옛 질문에 승인하면 머지가 풀릴 수 있어요',
    () => {
      expireHumanEyeCheck(sessionId);
    },
  );
}

export function removeStoredCheck(sessionId: string, warnings: string[]): void {
  attempt(warnings, '남은 항목을 지우지 못했어요. 끝난 확인이 머지를 막을 수 있어요', () => {
    closeHumanEyeCheck(sessionId);
  });
}

/** 답한 때의 커밋. git 레포가 아니거나 못 읽으면 없다 */
export function headCommit(root: string): string | undefined {
  return tryGit(root, ['rev-parse', 'HEAD'], { config: GIT_READ_CONFIG })?.trim() || undefined;
}
