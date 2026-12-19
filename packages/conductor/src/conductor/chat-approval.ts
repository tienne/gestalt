import { randomUUID } from 'node:crypto';
import {
  decisionTarget,
  decisionTargets,
  loadBotPolicy,
  matchBotGate,
  type BotGate,
} from './bot-approval.js';
import {
  applyBotDecision,
  approvalChannel,
  botDecisionStatus,
  botGateEvidence,
  trustedOrcaItem,
  waitForDecisionLock,
} from './bot-decision.js';
import { assertBotOwner, type BotOwner } from './bot-owner.js';
import { InputError } from './input-error.js';
import { itemBinding, readOrcaItem } from './orca-item-approval.js';
import { prUrlOfRef } from './pr-ref.js';
import type { Ctx } from './run-context.js';
import {
  approvalPolicy,
  chatApprovalCandidates,
  chatApprovalId,
  chatOfferProblem,
  requireTrustedChat,
  TRUSTED_CHAT_OFF,
  verifyChatOffer,
  type ChatOfferReason,
} from './trusted-chat-approval.js';
import type { ChatApprovalOffer, Gate } from './types.js';

type StoreCtx = Pick<Ctx, 'store'>;

/**
 * 이 게이트 하나로만 좁혀지는 ID만 안내한다. 게이트 ID는 늘 남는다.
 * 항목을 연결했으면 그 항목에 달 질문 재료(orcaItem)도 싣는다. binding은 안내 때 고정한 HEAD와 base로 만든다
 */
export function chatOfferView(ctx: StoreCtx, target: BotGate, offer: ChatApprovalOffer) {
  const { gate } = target;
  const gates = Object.values(ctx.store.snapshot.gates);
  const owner = { botId: offer.botId, chatId: offer.chatId };
  const ids = [
    gate.id,
    ...[gate.orderId, offer.item ? String(offer.item.number) : undefined].filter(
      (id): id is string => {
        if (!id) return false;
        const matches = chatApprovalCandidates(gates, id, owner);
        return matches.length === 1 && matches[0]!.id === gate.id;
      },
    ),
  ];
  return {
    gateId: gate.id,
    orderId: gate.orderId,
    ids,
    type: gate.type,
    ...(offer.prRef
      ? { pr: prUrlOfRef(offer.prRef), head: offer.head, base: offer.base }
      : { reason: gate.reason, refs: gate.refs }),
    offerId: offer.id,
    offeredAt: offer.offeredAt,
    commands: ids.map((id) => `${id} 승인해줘`),
    channel: approvalChannel('trusted-chat'),
    ...(offer.item
      ? {
          orcaItem: {
            item: offer.item.number,
            ...trustedOrcaItem(itemBinding(target, offer.target, offer.head, offer.base)),
          },
        }
      : { itemHint: itemHint(gate.id) }),
  };
}

/** 항목 없이 안내하면 Needs you 버튼과 한 줄 답을 못 쓰고 채팅 문구만 남는다 */
const itemHint = (gateId: string) =>
  `Orca 항목이 연결되지 않아 Needs you 버튼과 한 줄 답을 쓸 수 없어요. orca bot item add로 이 채팅의 항목을 만들고 chat-offer ${gateId} --refresh --item <번호>로 연결한 뒤 출력의 orcaItem으로 그 항목에 Needs you 질문을 달아 주세요. binding 줄은 맥락 글의 맨 끝 줄에 넣어요`;

export function assertOrcaItemInChat(
  show: Awaited<ReturnType<typeof readOrcaItem>>,
  caller: BotOwner,
  number: number,
  mismatch: string,
  uid?: { expected: string; message?: string },
) {
  if (
    show.item.number !== number ||
    show.item.botId !== caller.botId ||
    show.item.chatId !== caller.chatId
  )
    throw new InputError(mismatch);
  if (uid && show.item.uid !== uid.expected) throw new InputError(uid.message ?? mismatch);
}

export function openTrustedGate(ctx: StoreCtx, gateId: string) {
  const target = matchBotGate(ctx.store, gateId);
  if (target.gate.status !== 'open') throw new InputError('열린 게이트만 안내할 수 있어요');
  if (target.gate.type === 'merge' && !target.ref)
    throw new InputError('PR이 연결된 머지 게이트만 안내할 수 있어요');
  requireTrustedChat(loadBotPolicy(ctx.store.dir), target.repo);
  return {
    target,
    ref: target.ref,
    decision: decisionTarget(ctx.store, target),
    targets: decisionTargets(ctx.store, target),
  };
}

export interface BotChatOfferOptions {
  item?: string;
  refresh?: boolean;
}

/** `bot chat-offer`: 이 채팅에 게이트를 안내하고 승인 문구로 쓸 ID를 돌려준다. 안내가 살아 있으면 다시 쓴다 */
export async function chatOffer(
  ctx: Ctx,
  caller: BotOwner,
  gateId: string,
  opts: BotChatOfferOptions,
) {
  assertBotOwner(ctx.store.dir, caller);
  const before = openTrustedGate(ctx, gateId);
  const existing = before.target.gate.chatApprovalOffer;
  if (existing && !opts.refresh) {
    verifyChatOffer(existing, caller, before.targets);
    if (opts.item !== undefined && String(existing.item?.number) !== opts.item)
      throw new InputError('항목 연결을 바꾸려면 --refresh로 다시 안내해 주세요');
    return { ...chatOfferView(ctx, before.target, existing), reused: true };
  }
  // 인계 전 채팅의 항목은 새 채팅 소유가 아니라서 같은 채팅의 안내일 때만 연결을 이어받는다
  const inherited =
    existing?.item && existing.botId === caller.botId && existing.chatId === caller.chatId
      ? existing.item
      : undefined;
  const itemNumber = opts.item ?? (inherited ? String(inherited.number) : undefined);
  let number: number | undefined;
  if (itemNumber !== undefined) {
    number = Number(itemNumber);
    if (!Number.isSafeInteger(number) || number <= 0 || String(number) !== itemNumber)
      throw new InputError('--item은 Orca 항목 번호예요');
  }
  // 외부 CLI와 gh 호출은 서로 기다릴 이유가 없고 결정 잠금을 쥔 채 기다리지 않는다
  const [show, evidence] = await Promise.all([
    number === undefined ? undefined : readOrcaItem(number, ctx.env),
    botGateEvidence(ctx, before.target),
  ]);
  let item: ChatApprovalOffer['item'];
  if (show && number !== undefined) {
    assertOrcaItemInChat(
      show,
      caller,
      number,
      '현재 운영 봇 채팅의 Orca 항목이 아니에요',
      inherited?.number === number
        ? {
            expected: inherited.uid,
            message: '연결한 Orca 항목의 UID가 바뀌었어요. 다른 항목을 확인해 연결해 주세요',
          }
        : undefined,
    );
    item = { number, uid: show.item.uid };
  }
  // PR이 걸린 게이트는 HEAD를 고정해 안내한다. 머지는 draft를 빼고 재리뷰 전환은 열린 PR이면 된다
  if (before.ref) {
    if (!evidence || evidence.state !== 'OPEN')
      throw new InputError('열린 PR만 승인 안내를 할 수 있어요');
    if (before.target.gate.type === 'merge' && evidence.draft)
      throw new InputError('리뷰 준비가 끝난 열린 PR만 머지 승인 안내를 할 수 있어요');
  }
  const lock = await waitForDecisionLock(ctx);
  try {
    assertBotOwner(ctx.store.dir, caller);
    ctx.store.reload();
    const now = openTrustedGate(ctx, gateId);
    if (now.decision !== before.decision || now.target.gate.chatApprovalOffer?.id !== existing?.id)
      throw new InputError('안내 대상이 바뀌었어요. 다시 안내해 주세요');
    const offer: ChatApprovalOffer = {
      id: randomUUID(),
      botId: caller.botId,
      chatId: caller.chatId,
      target: now.decision,
      ...(now.ref && evidence ? { prRef: now.ref, head: evidence.head, base: evidence.base } : {}),
      offeredAt: ctx.store.timestamp(),
      ...(item ? { item } : {}),
      shown: { reason: now.target.gate.reason, refs: [...now.target.gate.refs] },
    };
    ctx.store.append({ type: 'gate-chat-offered', gateId, at: offer.offeredAt, offer });
    return chatOfferView(ctx, now.target, offer);
  } finally {
    lock.release();
  }
}

export type ChatOfferStatus =
  | { ready: true; offer: ChatApprovalOffer; target: BotGate }
  | { ready: false; reason: ChatOfferReason; message: string; target?: BotGate };

/**
 * 이 채팅에서 안내한 열린 게이트이고 안내 뒤 대상이 그대로일 때만 바로 승인할 수 있다.
 * matchBotGate의 InputError(봇이 닫을 수 없거나 레포, PR 연결이 맞지 않는 게이트)는 unavailable로 돌리고
 * 정책 파일 오류는 단일 후보 경로처럼 그대로 던진다.
 */
export function chatOfferStatus(
  ctx: StoreCtx,
  gate: Gate,
  caller: BotOwner,
  policy: ReturnType<typeof loadBotPolicy>,
): ChatOfferStatus {
  if (gate.status !== 'open')
    return { ready: false, reason: 'closed', message: '이미 결정한 게이트예요' };
  let target: BotGate;
  try {
    target = matchBotGate(ctx.store, gate.id);
  } catch (error) {
    if (error instanceof InputError)
      return { ready: false, reason: 'unavailable', message: error.message };
    throw error;
  }
  if (approvalPolicy(policy, target.repo) !== 'trusted-chat')
    return { ready: false, reason: 'policy-off', message: TRUSTED_CHAT_OFF, target };
  const offer = gate.chatApprovalOffer;
  const problem = chatOfferProblem(offer, caller, decisionTargets(ctx.store, target));
  if (problem) return { ready: false, ...problem, target };
  return { ready: true, offer: offer!, target };
}

const REFRESH_GUIDANCE =
  '안내 뒤 대상이 바뀌었거나 다른 채팅에서 안내한 게이트예요. 변경을 확인하고 chat-offer --refresh로 다시 안내해 주세요';

const AMBIGUOUS_GUIDANCE: Record<ChatOfferReason, string> = {
  closed: '이미 닫힌 게이트만 남았어요. 후보마다 결정 상태를 확인해 주세요',
  unavailable:
    '레포를 알 수 없거나 PR이 연결되지 않았거나 PR이 주문 레포와 다른 게이트예요. 주문의 레포와 PR 연결을 확인해 주세요',
  'policy-off':
    '이 레포는 서명 승인을 쓰도록 설정돼 있어요. bot gate를 다시 읽어 응답의 channel 하나로 안내해 주세요',
  'no-offer': '열린 게이트가 있지만 이 채팅에서 안내하지 않았어요. 먼저 chat-offer로 안내해 주세요',
  'other-chat': REFRESH_GUIDANCE,
  stale: REFRESH_GUIDANCE,
};

export function ambiguousGuidance(statuses: ChatOfferStatus[]): string {
  if (!statuses.length) return '해당 ID로 채팅 승인할 수 있는 게이트가 없어요';
  if (statuses.some((status) => status.ready))
    return '여러 게이트가 후보예요. 어느 게이트인지 확인하고 command 문구로 다시 요청해 주세요';
  const reasons = new Set(statuses.flatMap((status) => (status.ready ? [] : [status.reason])));
  const open = [...reasons].filter((reason) => reason !== 'closed');
  if (!open.length) return AMBIGUOUS_GUIDANCE.closed;
  const guidance = new Set(open.map((reason) => AMBIGUOUS_GUIDANCE[reason]));
  if (guidance.size === 1) return [...guidance][0]!;
  return '후보마다 막힌 이유가 달라요. 후보의 reason을 보고 확인할 게이트를 하나 골라 주세요';
}

export function ambiguousCandidate(gate: Gate, status: ChatOfferStatus, caller: BotOwner) {
  const offer = gate.chatApprovalOffer;
  const ownOffer = offer?.botId === caller.botId && offer.chatId === caller.chatId;
  const offeredPr = offer?.prRef && ownOffer ? prUrlOfRef(offer.prRef) : undefined;
  const pr = status.target?.url;
  return {
    gateId: gate.id,
    orderId: gate.orderId,
    type: gate.type,
    status: gate.status,
    ...(pr ? { pr } : {}),
    ...(offeredPr && offeredPr !== pr ? { offeredPr } : {}),
    ...(status.ready ? { command: `${gate.id} 승인해줘` } : { reason: status.reason }),
  };
}

/**
 * `bot chat-decide`: 운영 채팅의 "<ID> 승인해줘" 문구를 게이트 하나로 좁혀 승인한다.
 * 후보가 하나가 아니면 결정하지 않고 후보와 안내를 돌려준다.
 */
export async function chatDecide(ctx: Ctx, caller: BotOwner, message: string) {
  const id = chatApprovalId(message);
  const candidates = chatApprovalCandidates(Object.values(ctx.store.snapshot.gates), id, caller);
  if (candidates.length !== 1) {
    const policy = loadBotPolicy(ctx.store.dir);
    const statuses = candidates.map((gate) => chatOfferStatus(ctx, gate, caller, policy));
    return {
      status: candidates.length ? 'ambiguous' : 'not-found',
      guidance: ambiguousGuidance(statuses),
      candidates: candidates.map((gate, i) => ambiguousCandidate(gate, statuses[i]!, caller)),
    };
  }
  const gate = candidates[0]!;
  if (gate.status === 'resolved') return { ...botDecisionStatus(gate), alreadyResolved: true };
  const status = chatOfferStatus(ctx, gate, caller, loadBotPolicy(ctx.store.dir));
  if (!status.ready) throw new InputError(status.message);
  const { offer } = status;
  if (offer.item && id === String(offer.item.number)) {
    assertOrcaItemInChat(
      await readOrcaItem(offer.item.number, ctx.env),
      caller,
      offer.item.number,
      '안내한 Orca 항목이 바뀌었어요. 다시 확인해 주세요',
      { expected: offer.item.uid },
    );
  }
  const result = await applyBotDecision(
    ctx,
    { caller, request: { decision: 'approved', chatOffer: offer, inputId: id } },
    gate.id,
    offer.target,
    offer.head ? { head: offer.head, base: offer.base } : undefined,
  );
  // 잠금 전에 읽은 gate는 그 사이 재보고를 놓칠 수 있어서 결정을 적은 뒤의 게이트와 비교한다
  return { ...result, ...shownTextChange(ctx.store.snapshot.gates[gate.id] ?? gate, offer) };
}

/**
 * PR 없는 게이트는 HEAD로 대상을 못 묶어서 사람이 본 문구가 판단 근거다.
 * 재보고로 문구가 바뀌어도 막지 않고 안내 때 문구와 승인 시점의 문구를 함께 돌려준다
 */
export function shownTextChange(gate: Gate, offer: ChatApprovalOffer) {
  const { shown } = offer;
  if (offer.prRef || !shown) return {};
  const same =
    shown.reason === gate.reason &&
    shown.refs.length === gate.refs.length &&
    shown.refs.every((ref, i) => ref === gate.refs[i]);
  if (same) return {};
  return { shownReason: shown.reason, shownRefs: shown.refs, reason: gate.reason, refs: gate.refs };
}
