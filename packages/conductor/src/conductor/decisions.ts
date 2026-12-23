import type { Decision } from '#core/core/decision.js';
import { errorMessage, GestaltError } from '#core/core/errors.js';
import {
  listPendingCommands,
  pendingCommandDecision,
} from '#engine/execute/command-trust/pending.js';

/**
 * 주문에 묶이지 않는 결정. 지금은 평가가 믿지 못해 안 돌린 명령의 승인 하나다.
 *
 * `~/.gestalt` 대기 목록을 부를 때마다 읽고 컨덕터 저장소에는 옮겨 적지 않는다. 그래서
 * `gestalt commands`로 먼저 답한 항목은 다음 tick에서 저절로 빠진다.
 */

export interface OpenDecision {
  decision: Decision;
  /** 대기 목록에 올라온 시각 */
  createdAt: string;
}

/** 지금 답을 기다리는 결정. 목록을 못 읽어도 tick은 끝나야 해서 이유를 warning으로 돌려준다 */
export function readOpenDecisions(): { decisions: OpenDecision[]; warning?: string } {
  try {
    const decisions = listPendingCommands().map((item) => ({
      decision: pendingCommandDecision(item),
      createdAt: item.createdAt,
    }));
    return { decisions };
  } catch (e) {
    const hint = e instanceof GestaltError && e.recoveryHint ? `. ${e.recoveryHint}` : '';
    return {
      decisions: [],
      warning: `승인을 기다리는 명령 목록을 못 읽었어요: ${errorMessage(e)}${hint}`,
    };
  }
}

const SEEN_KEY_PREFIX = 'decision:';

/**
 * wait가 이미 보여 준 결정인지 가르는 값. 승인 기록을 지운 뒤 같은 명령이 다시 올라오면 id가 같아서
 * 올라온 시각을 함께 쓴다. updatedAt은 같은 항목을 평가할 때마다 바뀌어서 쓰지 않는다
 */
export function decisionSeenKey({ decision, createdAt }: OpenDecision): string {
  return `${SEEN_KEY_PREFIX}${decision.id}@${createdAt}`;
}

export function isDecisionSeenKey(line: string): boolean {
  return line.startsWith(SEEN_KEY_PREFIX);
}

/** 결정을 사람이 읽을 줄로 편다. seen에 있는 결정은 질문 없이 id만 한 줄에 모은다 */
export function decisionLines(
  decisions: readonly OpenDecision[],
  seen: ReadonlySet<string> = new Set(),
): string[] {
  const lines: string[] = [];
  const waiting: string[] = [];
  for (const d of decisions) {
    const { id, question } = d.decision;
    if (seen.has(decisionSeenKey(d))) waiting.push(id);
    else
      lines.push(
        `결정: ${id} ${question} (gestalt conductor decision resolve ${id} --approve 또는 --reject)`,
      );
  }
  if (waiting.length > 0) lines.push(`답을 기다리는 결정: ${waiting.join(', ')}`);
  return lines;
}
