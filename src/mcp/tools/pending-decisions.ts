import type { Decision } from '#core/core/decision.js';
import type { AcCheckRun } from '#core/core/types.js';
import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import {
  listPendingCommands,
  pendingCommandDecision,
} from '#engine/execute/command-trust/pending.js';

/** 응답 하나에 싣는 결정 수. 넘치는 것은 `gestalt commands pending`으로 본다 */
const MAX_DECISIONS = 5;

export interface PendingDecisionFields {
  decisions?: Decision[];
  /** 상한에 걸려 안 실은 결정 수 */
  decisionsOmitted?: number;
}

/**
 * 그 레포에서 승인을 기다리는 명령을 응답에 실을 결정 칸으로 만든다. 최근 평가에 나온 것부터 싣는다.
 * 기다리는 게 없으면 칸을 안 만든다. 목록을 못 읽어도 하던 응답은 그대로 나가게 로그만 남긴다
 */
export function pendingDecisionFields(repoRoot: string = process.cwd()): PendingDecisionFields {
  try {
    const items = listPendingCommands({ repoRoot }).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
    if (items.length === 0) return {};
    const omitted = Math.max(0, items.length - MAX_DECISIONS);
    return {
      decisions: items.slice(0, MAX_DECISIONS).map(pendingCommandDecision),
      ...(omitted > 0 ? { decisionsOmitted: omitted } : {}),
    };
  } catch (e) {
    log(`[decisions] could not read the pending command list: ${errorMessage(e)}`);
    return {};
  }
}

/** 끝 응답에 싣는 AC 검사 결과. 출력은 호스트가 이미 갖고 있어 뺀다 */
export function acCheckRunFields(runs: readonly AcCheckRun[] | undefined): {
  acCheckRuns?: Omit<AcCheckRun, 'output'>[];
} {
  if (!runs || runs.length === 0) return {};
  return { acCheckRuns: runs.map(({ output: _output, ...run }) => run) };
}
