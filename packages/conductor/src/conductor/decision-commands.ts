import {
  approvePendingCommand,
  PendingCommandNotFoundError,
  printableCommand,
  rejectPendingCommand,
} from '#engine/execute/command-trust/pending.js';
import { assertConductorSession } from './conductor-session.js';
import type { JsonOption } from './order-commands.js';
import type { CommandOutput, Ctx } from './run-context.js';
import { tickBotCaller } from './tick.js';

export interface DecisionResolveOptions extends JsonOption {
  approve?: boolean;
  reject?: boolean;
}

/** 저장소를 보기 전에 답 플래그 조합을 확인한다 */
export function assertDecisionChoice(opts: DecisionResolveOptions): void {
  if (Boolean(opts.approve) === Boolean(opts.reject))
    throw new Error('--approve, --reject 중 하나만 주세요');
}

/**
 * 결정에 답한다. `gestalt commands approve`, `reject`와 같은 함수를 부른다.
 * 그사이 CLI가 먼저 답한 결정이면 실패로 끝내지 않고 답을 반영하지 않았다고 알린다
 */
export async function decisionResolve(
  ctx: Ctx,
  id: string,
  opts: DecisionResolveOptions,
): Promise<CommandOutput> {
  assertDecisionChoice(opts);
  assertConductorSession(ctx, 'decision resolve');
  if (await tickBotCaller(ctx))
    throw new Error(
      '봇 채팅에서는 명령 승인을 못 받아요. 운영자 터미널에서 gestalt commands pending으로 확인하고 답해 주세요',
    );
  if (ctx.store.snapshot.gates[id])
    throw new Error(`${id}는 게이트예요. gestalt conductor gate resolve로 답해 주세요`);
  try {
    if (opts.approve) {
      const { pending, record } = approvePendingCommand(id);
      const { repo, command } = pending;
      if (opts.json)
        return { json: { id, outcome: 'approved', repo, command, exact: record.exact } };
      const range = record.exact ? '글자까지 똑같은 명령만' : '이 명령으로 시작하는 명령도 같이';
      return {
        lines: [
          `${id}를 승인했어요: ${printableCommand(command)} (${repo}). 이 레포에서 ${range} 믿어요`,
        ],
      };
    }
    const { repo, command } = rejectPendingCommand(id).pending;
    if (opts.json) return { json: { id, outcome: 'rejected', repo, command } };
    return { lines: [`${id}를 거절했어요: ${printableCommand(command)} (${repo})`] };
  } catch (e) {
    if (!(e instanceof PendingCommandNotFoundError)) throw e;
    if (opts.json) return { json: { id, outcome: 'not-pending' } };
    return {
      lines: [
        `${printableCommand(id)}는 대기 목록에 없어요. 이미 처리된 결정이거나 id가 달라요. 이번 답은 반영하지 않았어요`,
      ],
    };
  }
}
