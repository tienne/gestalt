import { dirname } from 'node:path';
import type { ExecuteSession, HumanEyeCheckState } from '#core/core/types.js';
import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import { GIT_READ_CONFIG, tryGit } from '#core/utils/git.js';
import { resolveSessionOrigin } from '#core/utils/session-origin.js';
import { describeHumanEyeAcs, humanEyeAcIds } from './human-eye-checks.js';
import {
  answerHumanEyeCheck,
  closeApprovedHumanEyeCheck,
  closeHumanEyeCheck,
  expireHumanEyeCheck,
  getHumanEyeCheckBySession,
  humanEyeChecksPath,
  rejectedAcIdsOf,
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
    warnings.push(`사람 확인 대기 목록: ${what} (${reason}, ${dirname(humanEyeChecksPath())})`);
  }
}

type CheckPlace = Pick<HumanEyeCheckInput, 'repoRoot' | 'worktreePath' | 'branch'>;

function currentPlace(session: ExecuteSession, root: string): CheckPlace {
  const origin = resolveSessionOrigin(root);
  const branch = origin.branch ?? session.origin?.branch;
  return {
    repoRoot: origin.repoRoot ?? session.origin?.repoRoot ?? root,
    worktreePath: origin.worktreePath ?? root,
    ...(branch !== undefined ? { branch } : {}),
  };
}

function toInput(
  session: ExecuteSession,
  check: Pick<HumanEyeCheckState, 'acIds' | 'requestedAt'>,
  place: CheckPlace,
): HumanEyeCheckInput {
  const { repoRoot, worktreePath, branch } = place;
  return {
    sessionId: session.sessionId,
    repoRoot,
    worktreePath,
    ...(branch !== undefined ? { branch } : {}),
    acIds: check.acIds,
    criteria: describeHumanEyeAcs(session.spec, check.acIds).map((c) => c.criterion),
    requestedAt: check.requestedAt,
  };
}

/** 사람 확인과 상관없는 세션의 평가에는 목록이 깨졌다는 경고를 싣지 않는다. 로그에는 남는다 */
function warningsFor(session: ExecuteSession, warnings: string[]): string[] {
  const concerned =
    humanEyeAcIds(session.spec).length > 0 ||
    session.humanEyeCheck !== undefined ||
    session.rejectedHumanEyeAcIds !== undefined;
  return concerned ? warnings : [];
}

/** 이 세션이 올린 항목. 못 읽으면 없는 것으로 보고 경고를 남긴다 */
export function readStoredCheck(
  session: ExecuteSession,
  warnings: string[],
): HumanEyeCheck | undefined {
  let found: HumanEyeCheck | undefined;
  attempt(warningsFor(session, warnings), '적힌 답을 읽지 못했어요', () => {
    found = getHumanEyeCheckBySession(session.sessionId);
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
    upsertHumanEyeCheck(toInput(session, check, currentPlace(session, root)));
  });
}

/**
 * 세션에서 받은 거절을 목록에도 적는다. 새 평가에서 승인받을 때까지 컨덕터가 머지를 막는 근거다.
 * 물은 뒤 브랜치를 바꿨을 수 있어 stored가 있으면 물었던 자리를 그대로 쓴다
 */
export function storeRejectedCheck(
  session: ExecuteSession,
  check: Pick<HumanEyeCheckState, 'acIds' | 'requestedAt'>,
  at: { answeredAt: string; confirmedCommit?: string },
  root: string,
  warnings: string[],
  stored?: HumanEyeCheck,
): void {
  attempt(warnings, '거절을 적지 못했어요', () => {
    const place = stored ?? currentPlace(session, root);
    const item = upsertHumanEyeCheck(toInput(session, check, place));
    answerHumanEyeCheck(item.id, 'rejected', at);
  });
}

/** 세션에서 바로 받은 승인을 목록에 반영한다. stored를 쓰는 이유는 거절과 같다 */
export function storeApprovedCheck(
  session: ExecuteSession,
  check: Pick<HumanEyeCheckState, 'acIds' | 'requestedAt'>,
  root: string,
  warnings: string[],
  stored?: HumanEyeCheck,
): void {
  attempt(warnings, '승인을 반영하지 못했어요. 끝난 확인이 머지를 막을 수 있어요', () => {
    const place = stored ?? currentPlace(session, root);
    closeApprovedHumanEyeCheck(toInput(session, check, place));
  });
}

/** 거절한 뒤 아직 승인받지 못한 AC. 목록을 못 읽어도 세션에 남은 거절은 돌려준다 */
export function pendingRejections(
  session: ExecuteSession,
  stored: HumanEyeCheck | undefined,
): string[] {
  const inSession = session.rejectedHumanEyeAcIds ?? [];
  return [...new Set([...inSession, ...(stored ? rejectedAcIdsOf(stored) : [])])];
}

export function expireStoredCheck(session: ExecuteSession, warnings: string[]): void {
  attempt(
    warningsFor(session, warnings),
    '앞 평가의 질문을 무효로 하지 못했어요. 옛 질문에 승인하면 머지가 풀릴 수 있어요',
    () => {
      expireHumanEyeCheck(session.sessionId);
    },
  );
}

export function removeStoredCheck(session: ExecuteSession, warnings: string[]): void {
  attempt(
    warningsFor(session, warnings),
    '남은 항목을 지우지 못했어요. 끝난 확인이 머지를 막을 수 있어요',
    () => {
      closeHumanEyeCheck(session.sessionId);
    },
  );
}

/** 답한 때의 커밋. git 레포가 아니거나 못 읽으면 없다 */
export function headCommit(root: string): string | undefined {
  return tryGit(root, ['rev-parse', 'HEAD'], { config: GIT_READ_CONFIG })?.trim() || undefined;
}
