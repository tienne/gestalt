import { loadBotPolicy } from './bot-approval.js';
import { approvalPolicyKey, setApprovalPolicy, trustedOrcaItem } from './bot-decision.js';
import { handoffBot, handoffDeps, type HandoffDeps } from './bot-handoff.js';
import { markItemDone, type DoneResult } from './bot-item-cleanup.js';
import { changeBotOwner, readBotOwnership, targetBotOwner, type BotOwner } from './bot-owner.js';
import { oneOf } from './command-options.js';
import { InputError } from './input-error.js';
import { detectOrca, execRunner, type CommandRunner } from './launcher.js';
import { ORCA_OPS_BINDING, readItemDecision, readOrcaItem } from './orca-item-approval.js';
import type { Ctx } from './run-context.js';
import { defaultApprovalPolicy, type ApprovalPolicy } from './trusted-chat-approval.js';

export const BOT_OPS_ACTIONS = ['transfer', 'release', 'handoff', 'approval-policy'] as const;
export type BotOpsAction = (typeof BOT_OPS_ACTIONS)[number];

export interface BotOpsOptions {
  bot?: string;
  chat?: string;
  automation?: string;
  request?: string;
  repo?: string;
  default?: boolean;
  mode?: string;
  item?: string;
  question?: string;
  answer?: string;
}

export interface BotOpsDeps {
  handoff?: HandoffDeps;
  run?: CommandRunner;
}

const DONE_REASON = '운영 작업 질문에 답을 받아 처리했어요';
const NOT_OPS_QUESTION =
  '지금 운영권 리비전과 같은 운영 작업을 묻는 질문이 아니에요. 운영권이 바뀌었으면 bot ops로 질문을 다시 달아 주세요';

/** 동작마다 binding에 실을 인자와 사람에게 보일 질문. 실행할 때 같은 인자로 다시 만들어 답과 맞춘다 */
interface Plan {
  args: string[];
  ask: string;
  summary: string;
  /** finished가 false면 동작이 덜 끝나 질문 항목을 닫지 않는다. 결과 모양은 동작마다 달라 판정도 계획이 한다 */
  run: () => Promise<{ result: unknown; finished: boolean }>;
}

function need(value: string | undefined, flag: string): string {
  if (!value) throw new InputError(`${flag}가 필요해요`);
  return value;
}

async function planFor(
  ctx: Ctx,
  caller: BotOwner,
  action: BotOpsAction,
  opts: BotOpsOptions,
  deps: BotOpsDeps,
  revision: number,
): Promise<Plan> {
  const dir = ctx.store.dir;
  if (action === 'approval-policy') {
    const key = approvalPolicyKey(opts.repo, opts.default);
    const mode = oneOf<ApprovalPolicy>(
      need(opts.mode, '--mode'),
      ['signed', 'trusted-chat'],
      '--mode',
    );
    if (mode !== 'signed')
      throw new Error(
        '항목으로는 서명 정책으로 조이는 것만 받아요. 푸는 일은 운영자 터미널에서 bot approval-policy로 해 주세요',
      );
    const target = key ?? '기본값';
    return {
      args: [key ?? '', mode],
      ask: `${target} 승인 정책을 서명으로 조일까요?`,
      summary: `${target} 승인 정책을 signed로 바꿔요`,
      run: async () => ({
        result: await setApprovalPolicy(ctx, caller, key, mode),
        finished: true,
      }),
    };
  }
  // 운영권을 옮기는 승인은 채팅 버튼 하나로 받는다. 기본 정책이 서명이면 채팅 답을 믿지 않는 운영이라 터미널로 넘긴다
  if (defaultApprovalPolicy(loadBotPolicy(dir)) === 'signed')
    throw new Error('기본 승인 정책이 signed라 운영권 작업은 운영자 터미널에서 해 주세요');
  if (action === 'release')
    return {
      args: [],
      ask: '이 채팅의 컨덕터 운영권을 끝낼까요?',
      summary: `채팅 ${caller.chatId}의 운영권을 끝내요`,
      run: async () => {
        changeBotOwner(dir, caller.chatId, undefined, undefined, revision);
        return { result: { released: caller.chatId }, finished: true };
      },
    };
  const chat = need(opts.chat, '--chat');
  if (chat === caller.chatId) throw new InputError('지금 운영 채팅과 다른 채팅을 적어 주세요');
  if (action === 'transfer') {
    const next = await targetBotOwner(need(opts.bot, '--bot'), chat, ctx.env);
    return {
      args: [next.botId, next.chatId],
      ask: `컨덕터 운영권을 ${next.name}의 채팅 ${next.chatId}로 옮길까요?`,
      summary: `운영권을 ${next.name}의 채팅 ${next.chatId}로 옮겨요`,
      run: async () => {
        changeBotOwner(dir, caller.chatId, next, undefined, revision);
        return { result: next, finished: true };
      },
    };
  }
  const handoff = {
    request: need(opts.request, '--request'),
    automation: need(opts.automation, '--automation'),
    bot: need(opts.bot, '--bot'),
    fromChat: caller.chatId,
    chat,
  };
  const handoffWith = deps.handoff ?? handoffDeps(ctx.env);
  const preview = await handoffBot(dir, handoff, handoffWith);
  if ((preview.status !== 'ready' && preview.status !== 'partial') || !preview.approval)
    throw new Error(
      `인계를 승인할 수 있는 상태가 아니에요(${preview.status})${preview.detail ? `: ${preview.detail}` : ''}`,
    );
  const approval = preview.approval;
  return {
    args: [handoff.request, handoff.automation, chat, approval],
    ask: `컨덕터 운영권과 정기 자동화를 채팅 ${chat}로 인계할까요?`,
    summary: `운영권과 자동화 ${handoff.automation}를 채팅 ${chat}로 인계해요`,
    run: async () => {
      const done = await handoffBot(dir, { ...handoff, approve: approval }, handoffWith);
      return { result: done, finished: done.status === 'completed' };
    },
  };
}

function opsBinding(action: BotOpsAction, args: string[], revision: number, caller: BotOwner) {
  return JSON.stringify([ORCA_OPS_BINDING, action, ...args, revision, caller.botId, caller.chatId]);
}

export interface BotOpsQuestion {
  action: BotOpsAction;
  summary: string;
  ownerRevision: number;
  ask: string;
  orcaItem: ReturnType<typeof trustedOrcaItem>;
  next: string;
}

export interface BotOpsApplied {
  action: BotOpsAction;
  decision: 'approved' | 'rejected';
  summary: string;
  ownerRevision: number;
  result?: unknown;
  item: { number: number; done: DoneResult['kind'] | 'kept'; detail?: string };
}

/**
 * `bot ops`: 운영 채팅이 운영권 작업을 항목으로 묻고 사람이 승인한 답을 받아 실행한다.
 * 상태를 따로 저장하지 않는다. 같은 인자와 지금 운영권 리비전으로 binding을 다시 만들어 답과 맞춘다
 */
export async function botOps(
  ctx: Ctx,
  caller: BotOwner,
  action: BotOpsAction,
  opts: BotOpsOptions,
  deps: BotOpsDeps = {},
): Promise<BotOpsQuestion | BotOpsApplied> {
  const revision = readBotOwnership(ctx.store.dir).revision;
  const plan = await planFor(ctx, caller, action, opts, deps, revision);
  const binding = opsBinding(action, plan.args, revision, caller);
  if (opts.item === undefined)
    return {
      action,
      summary: plan.summary,
      ownerRevision: revision,
      ask: plan.ask,
      orcaItem: trustedOrcaItem(binding),
      next:
        '항목에 질문을 다세요. binding 줄은 맥락 글의 맨 끝 줄에 앞뒤 글자 없이 넣어요. ' +
        '사람이 답하면 같은 인자에 --item --question --answer를 붙여 다시 실행하세요',
    };
  const item = Number(opts.item);
  if (!Number.isSafeInteger(item) || item <= 0) throw new InputError('--item은 Orca 항목 번호예요');
  const read = readItemDecision({
    show: await readOrcaItem(item, ctx.env),
    owner: caller,
    item,
    question: need(opts.question, '--question'),
    answer: need(opts.answer, '--answer'),
    binding,
    notQuestion: NOT_OPS_QUESTION,
  });
  if (read.kind === 'signed')
    throw new Error('운영 작업은 서명 두 줄 답을 받지 않아요. 승인이나 거절 한 줄로 답해 주세요');
  const base = { action, decision: read.decision, summary: plan.summary, ownerRevision: revision };
  // 운영권을 바꾸는 동작은 잠금 안에서 리비전을 다시 맞춘다. 인계는 승인 스냅샷에 리비전이 들어 있다
  const ran = read.decision === 'approved' ? await plan.run() : undefined;
  return {
    ...base,
    ...(ran ? { result: ran.result } : {}),
    item:
      ran?.finished !== false ? await closeItem(ctx, item, deps) : { number: item, done: 'kept' },
  };
}

async function closeItem(ctx: Ctx, item: number, deps: BotOpsDeps): Promise<BotOpsApplied['item']> {
  const orca = detectOrca(ctx.env);
  if (!orca) return { number: item, done: 'retry', detail: 'Orca CLI를 찾지 못했어요' };
  const done = await markItemDone(orca, item, deps.run ?? execRunner, DONE_REASON);
  return {
    number: item,
    done: done.kind,
    ...(done.kind === 'done' ? {} : { detail: done.detail }),
  };
}
