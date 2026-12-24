import { errorMessage } from '#core/core/errors.js';
import type { BlockedTaskChoice } from '#core/core/types.js';
import {
  answerBlockedTask,
  BLOCKED_TASK_CHOICES,
  BlockedTaskNotFoundError,
  blockedTaskChoiceLabel,
  discardBlockedTask,
  isBlockedTaskChoice,
  isBlockedTaskId,
} from '#engine/execute/blocked-task-pending.js';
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
  discardHumanEyeCheck,
  HumanEyeCheckNotFoundError,
  isHumanEyeCheckId,
  listHumanEyeChecks,
} from '#engine/execute/human-eye-pending.js';
import { headCommit } from '#engine/execute/human-eye-sync.js';
import { assertHumanApprover, assertHumanEyeApprover } from './approval-caller.js';
import { type DecisionPlace, orderOfDecision, workerPlaces } from './decisions.js';
import { sendToOrderWorker } from './engine.js';
import type { HostAction } from './launcher.js';
import { launchersFor } from './launcher-set.js';
import type { JsonOption } from './order-commands.js';
import type { CommandOutput, Ctx } from './run-context.js';

export interface DecisionResolveOptions extends JsonOption {
  approve?: boolean;
  reject?: boolean;
  /** 사람 확인과 막힌 태스크만. 다시 안 부를 세션의 항목을 지운다 */
  discard?: boolean;
  /** 막힌 태스크만. retry, manual, skip, abort 중 하나 */
  choose?: string;
}

const CHOICE_LIST = BLOCKED_TASK_CHOICES.join(', ');

/** 저장소를 보기 전에 답 플래그 조합을 확인한다 */
export function assertDecisionChoice(opts: DecisionResolveOptions): void {
  const given = [opts.approve, opts.reject, opts.discard, opts.choose !== undefined];
  if (given.filter(Boolean).length !== 1)
    throw new Error('--approve, --reject, --choose, --discard 중 하나만 주세요');
  if (opts.choose !== undefined && !isBlockedTaskChoice(opts.choose))
    throw new Error(`--choose에는 ${CHOICE_LIST} 중 하나를 주세요`);
}

/** 결정 종류에 없는 답이면 던진다. 승인 하나로 네 선택지 중 무엇을 고른 건지 짐작하지 않는다 */
function assertAnswerFitsKind(id: string, opts: DecisionResolveOptions): void {
  if (isBlockedTaskId(id)) {
    if (opts.approve || opts.reject)
      throw new Error(`막힌 태스크에는 --choose로 답해 주세요. ${CHOICE_LIST} 중 하나예요`);
    return;
  }
  if (opts.choose !== undefined) throw new Error('--choose는 막힌 태스크(block-)에만 써요');
  if (opts.discard && !isHumanEyeCheckId(id))
    throw new Error('--discard는 사람 확인(eye-)과 막힌 태스크(block-)에만 써요');
}

function answerFlag(opts: DecisionResolveOptions): string {
  if (opts.choose !== undefined) return `--choose ${opts.choose}`;
  return `--${(['approve', 'reject', 'discard'] as const).find((name) => opts[name])}`;
}

function notPending(id: string, opts: DecisionResolveOptions): CommandOutput {
  if (opts.json) return { json: { id, outcome: 'not-pending' } };
  return {
    lines: [
      `${printableCommand(id)}는 대기 목록에 없어요. 이미 처리된 결정이거나 id가 달라요. 이번 답은 반영하지 않았어요`,
    ],
  };
}

/**
 * 답이 적혔다고 그 주문의 워커에 알린다. 워커가 기다리며 멈춰 있어 알리지 않으면 답을 반영할 때를 모른다.
 * 못 알려도 적은 답은 그대로 둔다. 전하다 실패하면 `errors`에 이유를 싣고 전할 워커가 없으면 `delivered: false`만 돌려준다
 */
async function notifyWorker(
  ctx: Ctx,
  item: DecisionPlace,
  text: string,
): Promise<{ hostActions: HostAction[]; errors: string[]; delivered: boolean }> {
  try {
    const orderId = orderOfDecision(item, workerPlaces(ctx.store, ctx.config.repoPaths));
    if (orderId === null) return { hostActions: [], errors: [], delivered: false };
    const { launchers } = launchersFor(ctx, ctx.env);
    const sent = await sendToOrderWorker(ctx.store, orderId, text, { launchers });
    const { hostActions, errors } = sent;
    return { hostActions, errors, delivered: sent.outcome === 'delivered' };
  } catch (e) {
    return { hostActions: [], errors: [errorMessage(e)], delivered: false };
  }
}

/** 사람 확인의 답을 대기 목록에 적고 그 주문의 워커에 알린다. 세션에는 워커가 evaluate를 불러 반영한다 */
async function resolveHumanEyeCheck(
  ctx: Ctx,
  id: string,
  opts: DecisionResolveOptions,
): Promise<CommandOutput> {
  const waiting = listHumanEyeChecks({ unansweredOnly: true }).find((item) => item.id === id);
  if (!waiting) return notPending(id, opts);
  const outcome = opts.approve ? 'approved' : 'rejected';
  const confirmedCommit = headCommit(waiting.worktreePath);
  try {
    const answered = answerHumanEyeCheck(id, outcome, {
      answeredAt: new Date().toISOString(),
      ...(confirmedCommit !== undefined ? { confirmedCommit } : {}),
    });
    const { sessionId, acIds } = answered;
    const label = opts.approve ? '승인' : '거절';
    const { delivered, hostActions, errors } = await notifyWorker(
      ctx,
      answered,
      `사람이 ${id}(${acIds.join(', ')}) 확인을 ${label}했어요. ges_execute evaluate를 sessionId ${sessionId}와 빈 humanVerdicts로 불러 답을 반영하고 이어서 진행하세요`,
    );
    if (opts.json)
      return { json: { id, outcome, sessionId, acIds, delivered, hostActions, errors } };
    const lines = [`${id}를 ${label}했어요: ${acIds.join(', ')}`];
    if (delivered) lines.push('워커에 답을 반영하라고 전했어요');
    else
      lines.push(
        `세션 ${sessionId}에서 ges_execute evaluate를 sessionId와 빈 humanVerdicts로 불러야 답이 평가에 반영돼요`,
      );
    if (opts.reject) lines.push('고친 뒤 다시 평가해서 승인받을 때까지 머지는 막혀요');
    for (const a of hostActions) lines.push(`할 일: ${JSON.stringify(a)}`);
    for (const e of errors) lines.push(`답은 적었지만 워커에 못 알렸어요: ${e}`);
    return { lines };
  } catch (e) {
    if (e instanceof HumanEyeCheckNotFoundError) return notPending(id, opts);
    throw e;
  }
}

/** 버린 평가 세션의 사람 확인을 지운다. 거절한 항목도 지워서 그 주문의 머지가 풀린다 */
function discardHumanEye(id: string, opts: DecisionResolveOptions): CommandOutput {
  try {
    const { sessionId, acIds } = discardHumanEyeCheck(id);
    if (opts.json) return { json: { id, outcome: 'discarded', sessionId, acIds } };
    return {
      lines: [
        `${id}를 지웠어요: ${acIds.join(', ')}`,
        `이 확인은 더는 머지를 막지 않아요. 세션 ${sessionId}를 다시 평가하면 새로 물어요`,
      ],
    };
  } catch (e) {
    if (e instanceof HumanEyeCheckNotFoundError) return notPending(id, opts);
    throw e;
  }
}

/** 막힌 태스크의 답을 대기 목록에 적고 그 주문의 워커에 알린다. 세션은 다음 ges_execute 호출 때 읽는다 */
async function resolveBlockedTask(
  ctx: Ctx,
  id: string,
  choice: BlockedTaskChoice,
  opts: DecisionResolveOptions,
): Promise<CommandOutput> {
  try {
    const answered = answerBlockedTask(id, choice, {
      answeredAt: new Date().toISOString(),
      answeredFrom: process.cwd(),
    });
    const { sessionId, taskId } = answered;
    const label = blockedTaskChoiceLabel(choice);
    const { delivered, hostActions, errors } = await notifyWorker(
      ctx,
      answered,
      `사람이 막힌 태스크 ${printableCommand(taskId)}(${id})에 "${label}"로 답했어요. ges_execute resume을 sessionId ${sessionId}로 불러 답을 반영하고 응답이 안내하는 대로 이어서 진행하세요`,
    );
    if (opts.json)
      return {
        json: {
          id,
          outcome: 'answered',
          choice,
          sessionId,
          taskId,
          delivered,
          hostActions,
          errors,
        },
      };
    const lines = [
      `${id}에 답했어요: 태스크 ${printableCommand(taskId)} ${label}`,
      delivered
        ? '워커에 답을 반영하라고 전했어요'
        : `세션 ${sessionId}에서 ges_execute resume을 불러야 답이 반영돼요`,
    ];
    for (const a of hostActions) lines.push(`할 일: ${JSON.stringify(a)}`);
    for (const e of errors) lines.push(`답은 적었지만 워커에 못 알렸어요: ${e}`);
    return { lines };
  } catch (e) {
    if (e instanceof BlockedTaskNotFoundError) return notPending(id, opts);
    throw e;
  }
}

function discardBlocked(id: string, opts: DecisionResolveOptions): CommandOutput {
  try {
    const { sessionId, taskId } = discardBlockedTask(id);
    if (opts.json) return { json: { id, outcome: 'discarded', sessionId, taskId } };
    return {
      lines: [
        `${id}를 지웠어요: 태스크 ${printableCommand(taskId)}`,
        `태스크는 막힌 그대로예요. 세션 ${sessionId}를 다시 부르면 새로 물어요`,
      ],
    };
  } catch (e) {
    if (e instanceof BlockedTaskNotFoundError) return notPending(id, opts);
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
  const asksPerson = isHumanEyeCheckId(id) || isBlockedTaskId(id);
  const assertApprover = asksPerson ? assertHumanEyeApprover : assertHumanApprover;
  await assertApprover(
    { ...ctx, stateDir: ctx.store.dir },
    `gestalt conductor decision resolve ${id} ${answerFlag(opts)}`,
  );
  if (ctx.store.snapshot.gates[id])
    throw new Error(`${id}는 게이트예요. gestalt conductor gate resolve로 답해 주세요`);
  assertAnswerFitsKind(id, opts);
  if (isBlockedTaskId(id))
    return isBlockedTaskChoice(opts.choose)
      ? resolveBlockedTask(ctx, id, opts.choose, opts)
      : discardBlocked(id, opts);
  if (isHumanEyeCheckId(id))
    return opts.discard ? discardHumanEye(id, opts) : resolveHumanEyeCheck(ctx, id, opts);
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
