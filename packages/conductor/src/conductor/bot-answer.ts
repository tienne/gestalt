import { createHash } from 'node:crypto';
import {
  answerGateRepo,
  answerMode,
  answerTerminalGuidance,
  decisionTarget,
  loadBotPolicy,
  terminalAnswerCommand,
  terminalResolveCommand,
} from './bot-approval.js';
import {
  approvalChannel,
  botDecisionStatus,
  closeAndDeliver,
  waitForDecisionLock,
} from './bot-decision.js';
import { assertBotOwner, type BotOwner } from './bot-owner.js';
import { InputError } from './input-error.js';
import { ORCA_ITEM_BINDING, readItemAnswer, readOrcaItem } from './orca-item-approval.js';
import type { Ctx } from './run-context.js';
import { decisionOrderEffects, type ConductorStore } from './store.js';
import { approvalPolicy, defaultApprovalPolicy } from './trusted-chat-approval.js';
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
    throw new InputError(
      '항목 답으로는 처리 절차가 없는 게이트(no-procedure)와 인터뷰 질문(interview)만 닫을 수 있어요',
    );
  const order = gate.orderId ? store.order(gate.orderId) : undefined;
  return { gate, repo: answerGateRepo(store, gate), ...(order ? { title: order.title } : {}) };
}

/** 레포 정책이 채팅 승인이 아니면(서명이거나 정책 파일이 깨짐) 항목 답을 받지 않고 터미널 안내로 멈춘다 */
function requireAnswerPolicy(policy: Record<string, unknown> | undefined, target: AnswerGate) {
  const mode = target.repo ? approvalPolicy(policy, target.repo) : defaultApprovalPolicy(policy);
  if (mode !== 'trusted-chat') throw new InputError(answerTerminalGuidance(target.gate.id, mode));
}

const REJECT_CHOICE = '거절';

/** 거절하면 되돌리기 어려운 일이 생길 때 운영자가 누르기 전에 읽을 결과. 지금은 주문 취소만 해당한다 */
export interface RejectOutcome {
  /** 질문 맥락 글에 그대로 실을 한 줄 */
  text: string;
  /** 거절 버튼 글. 한 줄 답 `거절`과 같은 결정으로 읽는다 */
  option: string;
  cancelledOrders: string[];
}

/**
 * 이 게이트를 거절하면 생길 주문 변화를 터미널의 `gate resolve --reject`와 같은 계산(decisionOrderEffects)으로
 * 미리 본다. 게이트 유형과 payload kind, 주문 상태로 정하고 사유 문구는 보지 않는다.
 * 워커 없이 멈춘 주문은 취소되고 plan-child-failed면 같은 계획의 부모와 아직 안 뜬 형제도 같이 취소된다
 */
export function rejectOutcome(store: ConductorStore, gate: Gate): RejectOutcome | undefined {
  const s = store.snapshot;
  const closed: Gate = { ...gate, status: 'resolved' };
  const effects = decisionOrderEffects(
    { ...s, gates: { ...s.gates, [gate.id]: closed } },
    closed,
    'rejected',
  );
  if (effects?.status !== 'cancelled') return;
  const also = effects.alsoCancel?.orderIds ?? [];
  const cancelledOrders = [effects.orderId, ...also];
  return {
    text:
      also.length > 0
        ? `거절하면 이 주문(${effects.orderId})을 취소하고 같은 계획의 주문 ${also.length}개(${also.join(', ')})도 같이 취소해요`
        : `거절하면 이 주문(${effects.orderId})을 취소해요`,
    option: `${REJECT_CHOICE} (주문 ${cancelledOrders.length}개 취소)`,
    cancelledOrders,
  };
}

/**
 * 질문에 그대로 실을 한 줄. 머지 승인 binding과 같은 접두어를 써서 같은 항목의 새 질문 판정이 함께 걸린다.
 * 사유와 refs, 거절 결과의 해시를 넣는다. 선택지가 사유에서 나오므로 사유가 바뀌면 옛 질문의 답이 안 맞아야 한다.
 * 거절 결과가 바뀌면(다른 게이트가 닫혀 이제 거절이 주문을 취소하는 경우) 운영자가 본 안내가 틀리므로 옛 답을 받지 않는다.
 * 끝 값은 승인 대상 해시와 같은 범위(주문, 워커, payload)라 담당 워커가 바뀌어도 옛 답이 안 맞는다
 */
export function answerBinding(store: ConductorStore, target: AnswerGate): string {
  const { gate, repo } = target;
  const report = createHash('sha256')
    .update(JSON.stringify([gate.reason, gate.refs, rejectOutcome(store, gate)?.text ?? '']))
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

const ANSWER_REQUESTS: Partial<Record<Gate['type'], string>> = {
  'no-procedure': '처리 절차가 없는 자리를 어떻게 처리할지',
  interview: '인터뷰 질문에 어떻게 답할지',
};

/**
 * 질문에 달 선택지. 인터뷰 답은 자유 글이라 사유에 번호 선택지가 없으면 기본 선택지 `처리했어요`를 싣지 않는다.
 * 그때 운영자는 직접 쓴 답이나 거절 버튼으로 답한다
 */
function gateChoices(gate: Gate): { options: string[]; fromReason: boolean } {
  const choices = answerChoices(gate.reason);
  if (gate.type === 'interview' && !choices.fromReason) return { options: [], fromReason: false };
  return choices;
}
const ITEM_ANSWER =
  '선택지 버튼이나 자유 답은 답 본문을 그대로 워커에 전해요. 거절 버튼이나 첫 줄 "거절" 한 단어는 게이트를 거절로 닫고 다음 줄부터는 거절 이유로 남겨요';

/** `bot gate`가 처리 절차가 없는 게이트에 보여 줄 상태와 답 경로 */
export function answerGateView(ctx: Pick<Ctx, 'store'>, gateId: string) {
  const target = matchAnswerGate(ctx.store, gateId);
  const { gate, repo } = target;
  const base = {
    ...botDecisionStatus(gate),
    type: gate.type,
    repo,
    ...(target.title ? { title: target.title } : {}),
    request: ANSWER_REQUESTS[gate.type],
    reason: gate.reason,
    refs: gate.refs,
    ...(gate.answer !== undefined ? { answer: gate.answer } : {}),
  };
  if (gate.status === 'resolved') return base;
  const outcome = rejectOutcome(ctx.store, gate);
  const open = { ...base, ...(outcome ? { rejectOutcome: outcome.text } : {}) };
  const mode = answerMode(ctx.store.dir, repo);
  if (mode !== 'trusted-chat') {
    return {
      ...open,
      ...(mode === 'unreadable' ? {} : { approvalPolicy: mode }),
      guidance: answerTerminalGuidance(gate.id, mode),
      terminal: {
        approved: terminalAnswerCommand(gate.id),
        rejected: `${terminalResolveCommand(gate.id, 'rejected')} --answer "<이유>"`,
      },
      channel: approvalChannel('terminal'),
    };
  }
  const { options, fromReason } = gateChoices(gate);
  const rejectOption = outcome?.option ?? REJECT_CHOICE;
  return {
    ...open,
    approvalPolicy: mode,
    channel: approvalChannel('item-answer'),
    orcaItem: {
      binding: answerBinding(ctx.store, target),
      options: [...options, rejectOption],
      fromReason,
      rejectOption,
      ...(outcome ? { rejectOutcome: outcome.text } : {}),
      buttonApproval: { enabled: true },
      answer: ITEM_ANSWER,
    },
  };
}

/**
 * `bot item-decide`의 처리 절차 없는 게이트 경로. 답 본문을 터미널의 `gate resolve --approve --answer`와 같은
 * 결정과 전달로 넘긴다. 거절 답은 `gate resolve --reject --answer`와 같은 결정과 전달이라 워커 없는 주문 취소나
 * plan-child-failed의 계획 주문 취소도 터미널 거절과 똑같이 일어난다. 운영자는 질문에 실린 거절 결과를 보고 고른다.
 * 승인 대상 영수증을 만들지 않아 전달 전 PR 재확인 같은 머지 승인 규칙이 섞이지 않는다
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
  const rejectOption = rejectOutcome(ctx.store, target.gate)?.option ?? REJECT_CHOICE;
  const read = readItemAnswer({
    show: await readOrcaItem(item, ctx.env),
    owner: caller,
    item,
    question: input.question,
    answer: input.answer,
    binding,
    rejectOption,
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
    const cancelled =
      read.decision === 'rejected' ? rejectOutcome(ctx.store, current.gate)?.cancelledOrders : [];
    const { closed, delivered } = await closeAndDeliver(ctx, gateId, read.decision, {
      defer: true,
      ...(read.text !== undefined ? { answer: read.text } : {}),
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
    return {
      ...botDecisionStatus(gate),
      ...(read.text !== undefined ? { answer: read.text } : {}),
      ...(cancelled?.length ? { cancelledOrders: cancelled } : {}),
      errors: delivered.errors,
    };
  } finally {
    lock.release();
  }
}
