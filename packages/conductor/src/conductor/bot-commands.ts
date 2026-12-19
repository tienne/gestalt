import { requestDeploy, type DeployRequestOptions } from './deploy-request-command.js';
import { GhAccounts } from './adapters.js';
import { answerGateView, botItemAnswer, isAnswerGate } from './bot-answer.js';
import { readBotPolicy } from './bot-approval.js';
import { attachGateItem, cleanupGateItems, type ItemCleanupResult } from './bot-item-cleanup.js';
import {
  approvalPolicyKey,
  botDecide,
  botGateView,
  botItemDecide,
  requireBotOperator,
  setApprovalPolicy,
} from './bot-decision.js';
import { handleGithubOrder, readGithubOrder } from './bot-github.js';
import { InputError } from './input-error.js';
import { oneLine, readNeedsYou, type NeedsYouReport } from './bot-needs-you.js';
import { BOT_OPS_ACTIONS, botOps, type BotOpsAction, type BotOpsOptions } from './bot-ops.js';
import { reattachGateItems, type ReattachResult } from './bot-reattach.js';
import {
  handoffBot,
  handoffDeps,
  type BotHandoffOptions,
  type BotHandoffResult,
} from './bot-handoff.js';
import {
  assertBotOwner,
  changeBotOwner,
  currentBotOwner,
  readBotOwnership,
  targetBotOwner,
  type BotOwner,
} from './bot-owner.js';
import { type BotChatOfferOptions, chatDecide, chatOffer } from './chat-approval.js';
import { oneOf } from './command-options.js';
import { assertConductorSession } from './conductor-session.js';
import { acquireLock } from './engine.js';
import { orderAdd, type JsonOption, type OrderAddOptions } from './order-commands.js';
import { repoOfPrRef } from './pr-ref.js';
import type { CommandOutput, Ctx } from './run-context.js';
import { tickBotCaller } from './tick.js';
import type { ApprovalPolicy } from './trusted-chat-approval.js';

export interface BotBindOptions extends JsonOption {
  bot: string;
  chat: string;
  fromChat?: string;
}

/** `bot bind` — 운영자 터미널에서 봇 채팅에 운영권을 등록한다 */
export async function botBindCommand(ctx: Ctx, opts: BotBindOptions): Promise<CommandOutput> {
  assertConductorSession(ctx, 'bot bind');
  if (await tickBotCaller(ctx)) throw new Error('운영권은 운영자 터미널에서 등록해 주세요');
  const next = await targetBotOwner(opts.bot, opts.chat, ctx.env);
  changeBotOwner(ctx.store.dir, opts.fromChat, next);
  if (opts.json) return { json: next };
  return { lines: [`운영권을 ${next.name}의 채팅 ${next.chatId}에 등록했어요`] };
}

export interface BotReleaseOptions extends JsonOption {
  fromChat: string;
}

/** `bot release` — 운영자 터미널에서 봇의 운영권을 끝낸다 */
export async function botReleaseCommand(ctx: Ctx, opts: BotReleaseOptions): Promise<CommandOutput> {
  assertConductorSession(ctx, 'bot release');
  if (await tickBotCaller(ctx)) throw new Error('운영권은 운영자 터미널에서 종료해 주세요');
  changeBotOwner(ctx.store.dir, opts.fromChat);
  if (opts.json) return { json: { released: opts.fromChat } };
  return { lines: ['봇의 운영권을 종료했어요'] };
}

const HANDOFF_LABELS: Record<BotHandoffResult['status'], string> = {
  ready: '승인 가능',
  blocked: '인계 보류',
  partial: '인계 진행 중',
  completed: '인계 완료',
  cancelled: '로컬 인계 요청 취소',
};

export function handoffLines(result: BotHandoffResult): string[] {
  const lines = [
    `${HANDOFF_LABELS[result.status]} · 요청 ${result.requestId}`,
    `인계 채팅 ${result.fromChatId} → ${result.toChatId}`,
    `현재 책임 채팅: ${result.responsibleChatId ?? '등록 없음'} (리비전 ${result.ownerRevision})`,
  ];
  const automationLabel = result.replayed ? '종료 당시 자동화' : '자동화';
  lines.push(
    `${automationLabel} ${result.automationId}: ${result.automationChatId ?? '현재 대상 미확인'}`,
  );
  if (result.schedule) lines.push(`주기: ${result.schedule}`);
  if (result.orcaVerification === 'observed') lines.push('Orca의 채팅과 일정은 별도로 조회했어요');
  if (result.verifiedNextRunAt !== undefined)
    lines.push(`조회 당시 다음 정기 실행: ${new Date(result.verifiedNextRunAt).toISOString()}`);
  if (result.approval) lines.push(`인계 승인: 같은 명령에 --approve ${result.approval}`);
  if (result.retryStage) lines.push(`재개 단계: ${result.retryStage}`);
  if (result.editAttemptId) lines.push(`Orca 편집 시도 ID ${result.editAttemptId}`);
  if (result.editDispatchedAt) lines.push(`Orca 편집 요청 시각 ${result.editDispatchedAt}`);
  if (result.detail) lines.push(result.detail);
  return lines;
}

export interface BotHandoffCommandResult {
  output: CommandOutput;
  /** 인계 진행 상태. CLI는 blocked나 partial이면 출력 뒤 종료 코드를 1로 둔다 */
  status: BotHandoffResult['status'];
}

/** `bot handoff` — 운영자 터미널에서 봇 운영권과 Orca 자동화를 다른 채팅으로 넘긴다 */
export async function botHandoffCommand(
  ctx: Ctx,
  opts: BotHandoffOptions & JsonOption,
): Promise<BotHandoffCommandResult> {
  assertConductorSession(ctx, 'bot handoff');
  if (await tickBotCaller(ctx)) throw new Error('인계는 운영자 터미널에서 실행해 주세요');
  const result = await handoffBot(ctx.store.dir, opts, handoffDeps(ctx.env));
  return {
    output: opts.json ? { json: result } : { lines: handoffLines(result) },
    status: result.status,
  };
}

/**
 * `bot gate` — 운영 봇 채팅이 게이트 하나의 결정 상태를 본다.
 * answer는 답 게이트에서만 쓴다. 서명 정책 레포면 그 답 본문으로 승인자가 서명할 문자열을 함께 싣는다
 */
export async function botGateCommand(
  ctx: Ctx,
  gateId: string,
  opts: { answer?: string } = {},
): Promise<CommandOutput> {
  const caller = await requireBotOperator(ctx);
  if (isAnswerGate(ctx.store.snapshot.gates[gateId]))
    return { json: answerGateView(ctx, gateId, opts.answer) };
  if (opts.answer !== undefined)
    throw new InputError('--answer는 처리 절차가 없는 게이트와 인터뷰 질문에만 쓸 수 있어요');
  return { json: await botGateView(ctx, caller, gateId) };
}

export interface BotApprovalPolicyOptions {
  mode: string;
  default?: boolean;
}

/**
 * `bot approval-policy` — 레포나 기본값의 승인 방식을 바꾼다.
 * 운영 봇 채팅은 조이는 쪽만 바꾸고 푸는 쪽은 운영자 터미널에서 바꾼다
 */
export async function botApprovalPolicyCommand(
  ctx: Ctx,
  repo: string | undefined,
  opts: BotApprovalPolicyOptions,
): Promise<CommandOutput> {
  assertConductorSession(ctx, 'bot approval-policy');
  const caller = await tickBotCaller(ctx);
  const key = approvalPolicyKey(repo, opts.default);
  const mode = oneOf<ApprovalPolicy>(opts.mode, ['signed', 'trusted-chat'], '--mode');
  return { json: await setApprovalPolicy(ctx, caller, key, mode) };
}

/** `bot chat-offer` — 채팅 승인 문구를 낸다 */
export async function botChatOfferCommand(
  ctx: Ctx,
  gateId: string,
  opts: BotChatOfferOptions,
): Promise<CommandOutput> {
  const caller = await requireBotOperator(ctx);
  return { json: await chatOffer(ctx, caller, gateId, opts) };
}

/** `bot deploy-request` — 운영 채팅이 받은 dev, stage 배포 요청을 범위를 고정한 게이트로 열고 안내한다 */
export async function botDeployRequestCommand(
  ctx: Ctx,
  opts: DeployRequestOptions,
): Promise<CommandOutput> {
  const caller = await requireBotOperator(ctx);
  return { json: await requestDeploy(ctx, caller, opts) };
}

/** `bot chat-decide` — 채팅으로 받은 승인 답을 처리한다 */
export async function botChatDecideCommand(ctx: Ctx, message: string): Promise<CommandOutput> {
  const caller = await requireBotOperator(ctx);
  return { json: await chatDecide(ctx, caller, message) };
}

export interface BotDecideOptions {
  decision: string;
  signer: string;
  signature: string;
}

/** `bot decide` — 승인자 서명으로 게이트를 닫는다 */
export async function botDecideCommand(
  ctx: Ctx,
  gateId: string,
  opts: BotDecideOptions,
): Promise<CommandOutput> {
  const caller = await requireBotOperator(ctx);
  const decision = oneOf<'approved' | 'rejected'>(
    opts.decision,
    ['approved', 'rejected'],
    '--decision',
  );
  return {
    json: await botDecide(ctx, caller, gateId, {
      decision,
      signer: opts.signer,
      signature: opts.signature,
    }),
  };
}

export interface BotItemDecideOptions {
  item: string;
  question: string;
  answer: string;
}

/**
 * `bot item-decide` — Orca가 저장한 항목의 답을 확인하고 승인자 서명이나 공식 증빙으로 게이트를 닫는다.
 * 처리 절차가 없는 게이트는 승인 판정 대신 답 본문을 받아 워커에 전한다
 */
export async function botItemDecideCommand(
  ctx: Ctx,
  gateId: string,
  opts: BotItemDecideOptions,
): Promise<CommandOutput> {
  const caller = await requireBotOperator(ctx);
  const input = { item: opts.item, question: opts.question, answer: opts.answer };
  if (isAnswerGate(ctx.store.snapshot.gates[gateId]))
    return { json: await botItemAnswer(ctx, caller, gateId, input) };
  return { json: await botItemDecide(ctx, caller, gateId, input) };
}

const SKIP_LABELS: Record<NonNullable<NeedsYouReport['skipped']>, string> = {
  'not-bot-chat': '봇 채팅이 아니라 건너뛰었어요',
  'no-orca': 'Orca CLI가 없어 건너뛰었어요',
  'orca-failed': 'Orca 항목 목록을 못 읽어 건너뛰었어요',
};

export function needsYouLines(report: NeedsYouReport): string[] {
  if (report.skipped)
    return [SKIP_LABELS[report.skipped], ...(report.detail ? [oneLine(report.detail)] : [])];
  const truncated = report.truncated ? ['일부만 읽었어요. 남은 항목은 다음 점검에서 봐요'] : [];
  if (!report.items.length) return ['Needs you 항목이 없어요', ...truncated];
  return [
    ...report.items.map(
      (item) =>
        `#${item.number} ${oneLine(item.title, 120)}${item.waitingMinutes === undefined ? '' : ` · ${item.waitingMinutes}분째`}${item.stale ? ' · 오래 대기' : ''}`,
    ),
    ...truncated,
  ];
}

/**
 * `bot needs-you` — 봇 채팅이 자기 봇의 Needs you 항목을 읽는다. 읽기만 해서 운영권을 묻지 않는다.
 * Orca 호출이 최대 10초 걸릴 수 있어 tick 잠금이 그만큼 길어지지 않게 tick 밖 명령으로 둔다.
 * 닫힌 게이트에 쓴 항목도 빼야 해서 게이트를 상태와 상관없이 넘긴다
 */
export async function botNeedsYouCommand(ctx: Ctx, opts: JsonOption): Promise<CommandOutput> {
  const report = await readNeedsYou({ env: ctx.env, gates: ctx.store.gates() });
  return opts.json ? { json: report } : { lines: needsYouLines(report) };
}

/** `bot item-attach` — 질문을 단 항목을 게이트에 남겨 게이트가 닫힐 때 정리할 수 있게 한다 */
export async function botItemAttachCommand(
  ctx: Ctx,
  gateId: string,
  opts: { item: string },
): Promise<CommandOutput> {
  const caller = await requireBotOperator(ctx);
  return { json: await attachGateItem(ctx, caller, gateId, opts.item) };
}

export function itemCleanupLines(result: ItemCleanupResult): string[] {
  if (result.dryRun) {
    const pending = result.pending ?? [];
    if (!pending.length) return ['정리할 항목이 없어요'];
    return pending.map((e) => `#${e.item} 정리 예정 (게이트 ${e.gateIds.join(', ')})`);
  }
  const lines = [
    ...result.done.map((n) => `#${n} 닫았어요`),
    ...result.refused.map((r) => `#${r.item} Orca가 거절했어요: ${r.detail}. 다시 시도하지 않아요`),
    ...result.retry.map((r) => `#${r.item} 다음에 다시 시도해요: ${r.detail}`),
    ...(result.reused ?? []).map(
      (r) =>
        `#${r.item} 닫는 사이 열린 게이트(${r.gateIds.join(', ')})가 이 항목을 연결했어요. bot gate를 다시 읽고 새 항목에 질문을 다세요`,
    ),
  ];
  return lines.length ? lines : ['정리할 항목이 없어요'];
}

/** `bot item-cleanup` — 닫힌 게이트의 운영 봇 항목을 Orca에서 닫는다 */
export async function botItemCleanupCommand(
  ctx: Ctx,
  opts: JsonOption & { dryRun?: boolean },
): Promise<CommandOutput> {
  const caller = await requireBotOperator(ctx);
  const result = await cleanupGateItems(ctx, caller, { dryRun: opts.dryRun === true });
  return opts.json ? { json: result } : { lines: itemCleanupLines(result) };
}

const REATTACH_STATUS: Record<ReattachResult['gates'][number]['status'], string> = {
  asked: '질문을 다시 달았어요',
  noticed: '승인자가 없어 등록 안내만 달았어요. 터미널에서 닫아 주세요',
  planned: '질문을 다시 달 예정이에요',
  skipped: '항목으로 닫지 않는 채널이라 건너뛰어요',
  failed: '다시 달지 못했어요',
};

export function reattachLines(result: ReattachResult): string[] {
  const lines = result.gates.map((g) => {
    const item = g.item !== undefined ? ` #${g.item}` : '';
    const channel = g.channel ? ` (${g.channel})` : '';
    const detail = g.detail ? `: ${g.detail}` : '';
    return `${g.gateId}${item}${channel} ${REATTACH_STATUS[g.status]}${detail}`;
  });
  if (result.closed.length)
    lines.push(`옛 채팅 항목 ${result.closed.map((n) => `#${n}`).join(', ')}을 닫았어요`);
  for (const s of result.staleItems)
    lines.push(
      result.dryRun
        ? `옛 채팅 항목 #${s.item}을 닫을 예정이에요 (게이트 ${s.gateId})`
        : `옛 채팅 항목 #${s.item}을 닫지 못했어요 (게이트 ${s.gateId}): ${s.detail}`,
    );
  return lines.length ? lines : ['다시 달 게이트가 없어요'];
}

/** `bot reattach` — 인계받은 운영 채팅이 열린 게이트의 항목과 질문을 다시 단다 */
export async function botReattachCommand(
  ctx: Ctx,
  opts: JsonOption & { dryRun?: boolean },
): Promise<CommandOutput> {
  const caller = await requireBotOperator(ctx);
  const result = await reattachGateItems(ctx, caller, { dryRun: opts.dryRun === true });
  return opts.json ? { json: result } : { lines: reattachLines(result) };
}

/**
 * `bot ops` — 운영 채팅이 운영권 작업(이전, 종료, 인계, 승인 정책 조이기)을 항목 질문으로 묻고
 * 사람이 승인한 답을 받아 실행한다
 */
export async function botOpsCommand(
  ctx: Ctx,
  action: string,
  opts: BotOpsOptions,
): Promise<CommandOutput> {
  const caller = await requireBotOperator(ctx);
  const which = oneOf<BotOpsAction>(action, BOT_OPS_ACTIONS, '동작');
  return { json: await botOps(ctx, caller, which, opts) };
}

/** `bot github` — 팀 주문 접수 봇 채팅이 GitHub 링크로 주문을 넣는다 */
export async function botGithubCommand(ctx: Ctx, link: string): Promise<CommandOutput> {
  assertConductorSession(ctx, 'bot github');
  const caller = await currentBotOwner(ctx.env);
  const policy = readBotPolicy(ctx.store.dir);
  if (
    !caller ||
    caller.botId !== policy['githubIntakeBotId'] ||
    caller.botId === readBotOwnership(ctx.store.dir).active?.botId
  )
    throw new Error('등록된 팀 주문 접수 봇 채팅에서 실행해 주세요');
  const request = await readGithubOrder(link, policy, new GhAccounts(ctx.config.accounts));
  return { json: handleGithubOrder(ctx.store, request) };
}

/**
 * 봇 채팅에서 부른 변경 명령을 거른다. 봇 채팅이 아니면 그대로 통과한다.
 * 봇 채팅에서 접수할 주문은 승인 범위로 고정한다. 리뷰 주문은 저장 직전 운영권 재확인에 쓸 호출자를 돌려준다.
 */
export async function checkBotMutation(
  ctx: Ctx,
  command: string,
  opts: Partial<OrderAddOptions>,
): Promise<BotOwner | undefined> {
  const caller = await tickBotCaller(ctx);
  if (!caller) return;
  if (command === 'order add') {
    assertBotOwner(ctx.store.dir, caller);
    if (!opts.deploys?.length && (opts.scope === undefined || opts.scope === 'approval')) {
      if (opts.skills === undefined || opts.skills === 'solve,ship') {
        opts.scope = 'approval';
        opts.skills = 'solve,ship';
        return;
      }
      if (isBotReviewOrder(opts)) {
        opts.scope = 'approval';
        return caller;
      }
    }
  }
  throw new Error('이 변경은 운영자 터미널에서 실행해 주세요');
}

function isBotReviewOrder(opts: Partial<OrderAddOptions>): boolean {
  const repo = opts.pr ? repoOfPrRef(opts.pr) : null;
  return (
    (opts.skills === 'review' || opts.skills === 'review-loop') &&
    (opts.workClass === undefined || opts.workClass === 'review') &&
    repo !== null &&
    repo.toLowerCase() === opts.repo?.toLowerCase()
  );
}

/** 운영 홈의 리뷰 전용 주문은 운영권과 출처를 같은 잠금 아래 다시 확인하고 접수한다. */
export async function checkedOrderAdd(ctx: Ctx, opts: OrderAddOptions): Promise<CommandOutput> {
  assertConductorSession(ctx, 'order add');
  const caller = await checkBotMutation(ctx, 'order add', opts);
  if (!caller) return orderAdd(ctx, opts);

  const lock = acquireLock(ctx.store.dir);
  if (!lock.ok) throw new Error('컨덕터가 처리 중이에요. 같은 주문으로 접수를 다시 시도해 주세요');
  try {
    assertBotOwner(ctx.store.dir, caller);
    ctx.store.reload();
    return orderAdd(ctx, opts);
  } finally {
    lock.release();
  }
}
