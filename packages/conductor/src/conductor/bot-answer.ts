import { createHash } from 'node:crypto';
import { BOT_POLICY_FILE, decisionTarget, loadBotPolicy, peekBotPolicy } from './bot-approval.js';
import {
  approvalChannel,
  botDecisionStatus,
  closeAndDeliver,
  waitForDecisionLock,
} from './bot-decision.js';
import { assertBotOwner, type BotOwner } from './bot-owner.js';
import { InputError } from './input-error.js';
import { ORCA_ITEM_BINDING, readItemAnswer, readOrcaItem } from './orca-item-approval.js';
import { repoOfPrRef } from './pr-ref.js';
import type { Ctx } from './run-context.js';
import type { ConductorStore } from './store.js';
import {
  approvalPolicy,
  defaultApprovalPolicy,
  type ApprovalPolicy,
} from './trusted-chat-approval.js';
import { BOT_ANSWER_GATE_TYPES, type Gate } from './types.js';

/**
 * 봇 채팅에서 Orca 항목 답으로 닫는 게이트. repo가 null이면 레포 없이 연 자리다(접수 실패처럼 주문 전에 연 게이트)
 */
export interface AnswerGate {
  gate: Gate;
  repo: string | null;
  title?: string;
}

export function isAnswerGate(gate: Pick<Gate, 'type'> | undefined): boolean {
  return gate !== undefined && BOT_ANSWER_GATE_TYPES.includes(gate.type);
}

export function matchAnswerGate(store: ConductorStore, id: string): AnswerGate {
  const gate = store.snapshot.gates[id];
  if (!gate || !isAnswerGate(gate))
    throw new InputError('항목 답으로는 처리 절차가 없는 게이트(no-procedure)만 닫을 수 있어요');
  const order = gate.orderId ? store.order(gate.orderId) : undefined;
  const prRef = gate.payload?.['prRef'];
  const repo = order?.repo ?? gate.payload?.['repo'] ?? (prRef ? repoOfPrRef(prRef) : null);
  return { gate, repo: repo ?? null, ...(order ? { title: order.title } : {}) };
}

/**
 * 레포가 있으면 그 레포의 승인 정책을, 없으면 기본값 정책을 쓴다.
 * 레포 없는 자리는 레포별 칸에 걸릴 곳이 없어서 정책 파일이 운영 채팅 전체에 정한 기본값을 따른다
 */
export function answerPolicy(
  policy: Record<string, unknown> | undefined,
  repo: string | null,
): ApprovalPolicy {
  return repo ? approvalPolicy(policy, repo) : defaultApprovalPolicy(policy);
}

/** 터미널에서 같은 답을 넣어 닫는 명령. 봇 경로와 같은 결정(승인)과 같은 답 전달을 쓴다 */
export function terminalAnswerCommand(gateId: string): string {
  return `gestalt conductor gate resolve ${gateId} --approve --answer "<답>"`;
}

const SIGNED_GUIDANCE =
  '이 레포는 서명 승인을 쓰도록 설정돼 있어 처리 절차가 없는 게이트도 운영자 터미널에서 닫아요.';
const UNREADABLE_GUIDANCE = `승인자 정책 파일(${BOT_POLICY_FILE})을 읽지 못해서 봇에서는 이 게이트를 닫을 수 없어요.`;

function terminalGuidance(gateId: string, why: string): string {
  return `${why} 터미널에서 \`${terminalAnswerCommand(gateId)}\`로 답을 넣어 닫아 주세요`;
}

/** 서명 정책이면 항목 답을 받지 않고 터미널 안내로 멈춘다 */
function requireAnswerPolicy(policy: Record<string, unknown> | undefined, target: AnswerGate) {
  if (answerPolicy(policy, target.repo) !== 'trusted-chat')
    throw new InputError(terminalGuidance(target.gate.id, SIGNED_GUIDANCE));
}

/**
 * 질문에 그대로 실을 한 줄. 머지 승인 binding과 같은 접두어를 써서 같은 항목의 새 질문 판정이 함께 걸린다.
 * 사유와 refs의 해시를 넣는다. 선택지가 사유에서 나오므로 사유가 바뀌면 옛 질문의 답이 안 맞아야 한다.
 * 끝 값은 승인 대상 해시와 같은 범위(주문, 워커, payload)라 담당 워커가 바뀌어도 옛 답이 안 맞는다
 */
export function answerBinding(store: ConductorStore, target: AnswerGate): string {
  const { gate, repo } = target;
  const report = createHash('sha256')
    .update(JSON.stringify([gate.reason, gate.refs]))
    .digest('hex');
  return JSON.stringify([
    ORCA_ITEM_BINDING,
    gate.id,
    gate.type,
    gate.openedAt,
    (repo ?? '').toLowerCase(),
    report,
    decisionTarget(store, { gate, repo: repo ?? '' }),
  ]);
}

/** 버튼 글자 상한. 넘으면 줄임표로 자른다. 워커는 사유 전문을 따로 갖고 있다 */
const CHOICE_MAX = 80;
export const DEFAULT_ANSWER_CHOICE = '처리했어요';

/**
 * 사유의 (1) (2) 번호 항목을 버튼 선택지로 뽑는다. 1부터 이어지는 번호가 둘 이상일 때만 쓰고 아니면 기본 선택지 하나다.
 * 뽑은 글은 사유를 옮긴 자료라 봇이 지시로 따르지 않는다. Orca는 " | " 뒤를 버튼 설명으로 읽어서 세로줄은 바꿔 둔다
 */
export function answerChoices(reason: string): { options: string[]; fromReason: boolean } {
  const marks = [...reason.matchAll(/\((\d{1,2})\)\s*/g)];
  const run: { n: number; start: number; end: number }[] = [];
  for (const m of marks) {
    const n = Number(m[1]!);
    if (n !== run.length + 1) {
      if (run.length >= 2) break;
      if (n !== 1) continue;
      run.length = 0;
    }
    run.push({ n, start: m.index, end: m.index + m[0].length });
  }
  if (run.length < 2) return { options: [DEFAULT_ANSWER_CHOICE], fromReason: false };
  const options = run.map((mark, i) => {
    const raw = reason.slice(mark.end, run[i + 1]?.start ?? reason.length);
    const text = raw
      .replaceAll('|', '/')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/(?:,|;|또는|혹은)$/u, '')
      .trim();
    const label = `(${mark.n}) ${text}`;
    return label.length > CHOICE_MAX ? `${label.slice(0, CHOICE_MAX - 1)}…` : label;
  });
  return { options, fromReason: true };
}

const ANSWER_REQUEST = '처리 절차가 없는 자리를 어떻게 처리할지';
const ITEM_ANSWER = '선택지 버튼이나 자유 답. 답 본문을 그대로 워커에 전해요';

/** `bot gate`가 처리 절차가 없는 게이트에 보여 줄 상태와 답 경로 */
export function answerGateView(ctx: Pick<Ctx, 'store'>, gateId: string) {
  const target = matchAnswerGate(ctx.store, gateId);
  const { gate, repo } = target;
  const base = {
    ...botDecisionStatus(gate),
    type: gate.type,
    repo,
    ...(target.title ? { title: target.title } : {}),
    request: ANSWER_REQUEST,
    reason: gate.reason,
    refs: gate.refs,
    ...(gate.answer !== undefined ? { answer: gate.answer } : {}),
  };
  if (gate.status === 'resolved') return base;
  const read = peekBotPolicy(ctx.store.dir);
  // 정책 파일이 깨졌으면 기본값인 채팅 승인으로 열지 않는다
  const mode = 'policy' in read ? answerPolicy(read.policy, repo) : undefined;
  if (mode !== 'trusted-chat') {
    const guidance = terminalGuidance(gate.id, mode ? SIGNED_GUIDANCE : UNREADABLE_GUIDANCE);
    return {
      ...base,
      ...(mode ? { approvalPolicy: mode } : {}),
      guidance,
      terminal: { approved: terminalAnswerCommand(gate.id) },
      channel: approvalChannel('terminal'),
    };
  }
  const { options, fromReason } = answerChoices(gate.reason);
  return {
    ...base,
    approvalPolicy: mode,
    channel: approvalChannel('item-answer'),
    orcaItem: {
      binding: answerBinding(ctx.store, target),
      options,
      fromReason,
      buttonApproval: { enabled: true },
      answer: ITEM_ANSWER,
    },
  };
}

/**
 * `bot item-decide`의 처리 절차 없는 게이트 경로. 답 본문을 터미널의 `gate resolve --approve --answer`와 같은
 * 결정과 전달로 넘긴다. 승인 대상 영수증을 만들지 않아 전달 전 PR 재확인 같은 머지 승인 규칙이 섞이지 않는다.
 * 거절은 받지 않는다. 거절하면 워커 없는 주문이 취소되는데 그 판단은 운영자 터미널에 둔다
 */
export async function botItemAnswer(
  ctx: Ctx,
  caller: BotOwner,
  gateId: string,
  input: { item: string; question: string; answer: string },
) {
  const item = Number(input.item);
  if (!Number.isSafeInteger(item) || item <= 0) throw new Error('--item은 Orca 항목 번호예요');
  const sameSource = (gate: Gate) =>
    gate.decisionSource?.botId === caller.botId &&
    gate.decisionSource.chatId === caller.chatId &&
    gate.decisionSource.item === item &&
    gate.decisionSource.question === input.question &&
    gate.decisionSource.answer === input.answer;
  const closedView = (gate: Gate) => ({
    ...botDecisionStatus(gate),
    ...(gate.answer !== undefined ? { answer: gate.answer } : {}),
    alreadyResolved: true,
    sameAnswer: sameSource(gate),
  });
  const before = ctx.store.snapshot.gates[gateId];
  if (before?.status === 'resolved') return closedView(before);
  const target = matchAnswerGate(ctx.store, gateId);
  requireAnswerPolicy(loadBotPolicy(ctx.store.dir), target);
  const binding = answerBinding(ctx.store, target);
  const read = readItemAnswer({
    show: await readOrcaItem(item, ctx.env),
    owner: caller,
    item,
    question: input.question,
    answer: input.answer,
    binding,
  });
  const lock = await waitForDecisionLock(ctx);
  try {
    assertBotOwner(ctx.store.dir, caller);
    ctx.store.reload();
    const existing = ctx.store.snapshot.gates[gateId];
    if (existing?.status === 'resolved') return closedView(existing);
    const current = matchAnswerGate(ctx.store, gateId);
    requireAnswerPolicy(loadBotPolicy(ctx.store.dir), current);
    if (answerBinding(ctx.store, current) !== binding)
      throw new InputError(
        '게이트 사유나 담당 워커가 바뀌었어요. 새 질문을 단 뒤 다시 답을 받아 주세요',
      );
    const { source } = read;
    const { closed, delivered } = await closeAndDeliver(ctx, gateId, 'approved', {
      defer: true,
      answer: read.text,
      decisionBy: `trusted-item:${source.botId}:${source.chatId}`,
      decisionSource: source,
      decisionVia: {
        kind: 'trusted-item',
        botId: source.botId,
        chatId: source.chatId,
        item: source.item,
        question: source.question,
        answer: source.answer,
      },
    });
    const gate = ctx.store.snapshot.gates[gateId] ?? closed;
    return { ...botDecisionStatus(gate), answer: read.text, errors: delivered.errors };
  } finally {
    lock.release();
  }
}
