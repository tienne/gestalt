import {
  approvalScopeNote,
  approvePendingCommand,
  PendingCommandNotFoundError,
  printableCommand,
  rejectionScopeNote,
  rejectPendingCommand,
} from '#engine/execute/command-trust/pending.js';
import {
  answerHumanEyeCheck,
  HumanEyeCheckNotFoundError,
  isHumanEyeCheckId,
  listHumanEyeChecks,
} from '#engine/execute/human-eye-pending.js';
import { headCommit } from '#engine/execute/human-eye-sync.js';
import { assertHumanApprover } from './approval-caller.js';
import type { JsonOption } from './order-commands.js';
import type { CommandOutput, Ctx } from './run-context.js';

export interface DecisionResolveOptions extends JsonOption {
  approve?: boolean;
  reject?: boolean;
}

/** 저장소를 보기 전에 답 플래그 조합을 확인한다 */
export function assertDecisionChoice(opts: DecisionResolveOptions): void {
  if (Boolean(opts.approve) === Boolean(opts.reject))
    throw new Error('--approve, --reject 중 하나만 주세요');
}

function notPending(id: string, opts: DecisionResolveOptions): CommandOutput {
  if (opts.json) return { json: { id, outcome: 'not-pending' } };
  return {
    lines: [
      `${printableCommand(id)}는 대기 목록에 없어요. 이미 처리된 결정이거나 id가 달라요. 이번 답은 반영하지 않았어요`,
    ],
  };
}

/** 사람 확인의 답을 대기 목록에 적는다. 세션에는 워커가 evaluate를 불러 반영한다 */
function resolveHumanEyeCheck(id: string, opts: DecisionResolveOptions): CommandOutput {
  // 쓰는 함수는 깨진 파일을 옮긴다. 먼저 읽어 봐야 목록을 그대로 두고 오류로 끝난다
  const waiting = listHumanEyeChecks({ unansweredOnly: true }).find((item) => item.id === id);
  if (!waiting) return notPending(id, opts);
  const outcome = opts.approve ? 'approved' : 'rejected';
  const confirmedCommit = headCommit(waiting.worktreePath);
  try {
    const { sessionId, acIds } = answerHumanEyeCheck(id, outcome, {
      answeredAt: new Date().toISOString(),
      ...(confirmedCommit !== undefined ? { confirmedCommit } : {}),
    });
    if (opts.json) return { json: { id, outcome, sessionId, acIds } };
    const apply = `세션 ${sessionId}에서 ges_execute evaluate를 sessionId와 빈 humanVerdicts로 불러야 답이 평가에 반영돼요`;
    return {
      lines: [
        `${id}를 ${opts.approve ? '승인' : '거절'}했어요: ${acIds.join(', ')}`,
        opts.approve ? apply : `${apply}. 고친 뒤 다시 평가해서 승인받을 때까지 머지는 막혀요`,
      ],
    };
  } catch (e) {
    if (e instanceof HumanEyeCheckNotFoundError) return notPending(id, opts);
    throw e;
  }
}

/**
 * 결정에 답한다. 명령 승인은 `gestalt commands approve`, `reject`와 같은 함수를 부른다.
 * 그사이 다른 자리에서 먼저 답한 결정이면 실패로 끝내지 않고 답을 반영하지 않았다고 알린다
 */
export async function decisionResolve(
  ctx: Ctx,
  id: string,
  opts: DecisionResolveOptions,
): Promise<CommandOutput> {
  assertDecisionChoice(opts);
  await assertHumanApprover(
    { ...ctx, stateDir: ctx.store.dir },
    `gestalt conductor decision resolve ${id} --${opts.approve ? 'approve' : 'reject'}`,
  );
  if (ctx.store.snapshot.gates[id])
    throw new Error(`${id}는 게이트예요. gestalt conductor gate resolve로 답해 주세요`);
  if (isHumanEyeCheckId(id)) return resolveHumanEyeCheck(id, opts);
  try {
    if (opts.approve) {
      const { pending, record } = approvePendingCommand(id);
      const { repo, command } = pending;
      if (opts.json)
        return { json: { id, outcome: 'approved', repo, command, exact: record.exact } };
      return {
        lines: [
          `${id}를 승인했어요: ${printableCommand(command)} (${printableCommand(repo)})`,
          approvalScopeNote(record.command, record.exact),
        ],
      };
    }
    const { repo, command } = rejectPendingCommand(id).pending;
    if (opts.json) return { json: { id, outcome: 'rejected', repo, command } };
    return {
      lines: [
        `${id}를 거절했어요: ${printableCommand(command)} (${printableCommand(repo)})`,
        rejectionScopeNote(command),
      ],
    };
  } catch (e) {
    if (!(e instanceof PendingCommandNotFoundError)) throw e;
    return notPending(id, opts);
  }
}
