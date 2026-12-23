import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { writeJsonAtomic } from '#core/core/json-file.js';
import { log } from '#core/core/log.js';
import { GhAccounts } from './adapters.js';
import {
  approverGuidance,
  approverNotice,
  approverStatus,
  assertApproverReady,
  BOT_POLICY_FILE,
  decisionId,
  decisionReceipt,
  decisionTarget,
  decisionTargets,
  gateApprovalMessage,
  loadBotPolicy,
  matchBotGate,
  peekBotPolicy,
  readMergeEvidence,
  terminalResolveCommand,
  verifyGateApproval,
  type ApproverGap,
  type BotGate,
} from './bot-approval.js';
import { assertBotOwner, currentBotOwner, type BotOwner } from './bot-owner.js';
import { assertConductorSession } from './conductor-session.js';
import { assertHumanEyeClear } from './decisions.js';
import { acquireLock, deliverGateDecision, recordGateDelivery } from './engine.js';
import { resolveGate } from './gates.js';
import { InputError } from './input-error.js';
import { launchersFor } from './launcher-set.js';
import {
  officialOrcaApprovalIssuer,
  ORCA_APPROVAL_UNAVAILABLE,
  orcaApprovalTargetHash,
  verifyOrcaApproval,
  type OrcaApprovalIssuer,
} from './orca-approval-attestation.js';
import {
  itemBinding,
  ORCA_BINDING_PLACEMENT,
  OrcaContractError,
  readItemDecision,
  readOrcaItem,
} from './orca-item-approval.js';
import { prUrlOfRef } from './pr-ref.js';
import { slackDraftView } from './slack.js';
import type { Ctx } from './run-context.js';
import {
  approvalPolicy,
  chatApprovalCandidates,
  chatDecisionId,
  defaultApprovalPolicy,
  requireTrustedChat,
  trustedItemDecisionId,
  verifyChatOffer,
  type ApprovalPolicy,
} from './trusted-chat-approval.js';
import type { ChatApprovalOffer, DecisionVia, Gate, OrcaItemSource } from './types.js';
import { errorMessage } from '#core/core/errors.js';

type StoreCtx = Pick<Ctx, 'store'>;

export function acquireDecisionLock(ctx: StoreCtx) {
  const lock = acquireLock(ctx.store.dir);
  if (!lock.ok)
    throw new Error('컨덕터가 상태를 갱신 중이에요. 잠시 뒤 게이트를 다시 확인해 주세요');
  return lock;
}

export async function waitForDecisionLock(ctx: StoreCtx) {
  const deadline = Date.now() + 20_000;
  do {
    const lock = acquireLock(ctx.store.dir);
    if (lock.ok) return lock;
    await delay(100);
  } while (Date.now() < deadline);
  throw new InputError('컨덕터가 상태를 갱신 중이에요. 잠시 뒤 같은 결정을 다시 요청해 주세요');
}

export async function closeAndDeliver(
  ctx: Pick<Ctx, 'store' | 'config' | 'env'>,
  gateId: string,
  decision: 'approved' | 'rejected',
  options: {
    defer: boolean;
    answer?: string;
  } & Pick<
    NonNullable<Parameters<typeof resolveGate>[4]>,
    'decisionBy' | 'decisionSource' | 'decisionVia'
  >,
) {
  const { store } = ctx;
  const { defer, answer, ...record } = options;
  const closed = resolveGate(store, gateId, decision, answer, {
    deliveryPending: defer,
    ...record,
  });
  const delivered = await deliverGateDecision(store, closed, launchersFor(ctx, ctx.env), {
    defer,
  });
  if (delivered.outcome) recordGateDelivery(store, gateId, delivered.outcome);
  return { closed, delivered };
}

export async function requireBotOperator(ctx: Ctx): Promise<BotOwner> {
  assertConductorSession(ctx, 'bot 게이트');
  const caller = await currentBotOwner(ctx.env);
  if (!caller) throw new Error('Orca 운영 봇 채팅에서 실행해 주세요');
  assertBotOwner(ctx.store.dir, caller);
  return caller;
}

const DELIVERY_LABELS: Record<string, string> = {
  pending: '대기 중(다음 tick이 전해요)',
  delivered: '전달됨',
  failed: '실패',
  'host-action': '호스트 작업으로 넘김',
  'no-worker': '받을 워커 없음',
  unknown: '결과 확인 필요',
  superseded: '새 결정 필요',
};

/** 결정과 워커 전달을 따로 싣는다. 승인했어도 워커가 아직 못 받았을 수 있어서다 */
export function botDecisionStatus(gate: Gate) {
  const receipt = gate.receipt;
  const delivery = receipt
    ? (gate.deliveryOutcome ?? 'pending')
    : gate.deliveryPending
      ? 'pending'
      : (gate.deliveryOutcome ?? 'unknown');
  const nextAction = receipt ? approvalNextAction(gate) : undefined;
  const processing = gate.workerReport
    ? 'reported'
    : gate.deliveryOutcome === 'no-worker'
      ? 'no-worker'
      : gate.deliveryOutcome === 'delivered' ||
          gate.deliveryOutcome === 'unknown' ||
          (gate.deliveryOutcome === 'superseded' && gate.hostOfferedAt)
        ? 'unknown'
        : gate.deliveryOutcome === 'superseded'
          ? 'superseded'
          : 'pending';
  const source = gate.decisionSource;
  const decided =
    gate.decision === 'approved'
      ? '승인'
      : gate.decision === 'rejected'
        ? '거절'
        : gate.decision === 'superseded'
          ? '사람 답 없이 닫음'
          : gate.decision;
  const approvalLabel =
    gate.decisionVia?.kind === 'trusted-chat'
      ? '채팅 문구 승인'
      : gate.decisionVia?.kind === 'trusted-item'
        ? '운영 채팅의 항목 답'
        : source?.attestation
          ? 'Orca 증빙'
          : '서명';
  return {
    gateId: gate.id,
    type: gate.type,
    decision: gate.decision ?? 'open',
    ...(gate.decisionBy ? { signer: gate.decisionBy } : {}),
    ...(source ? { source } : {}),
    ...(gate.decisionVia ? { via: gate.decisionVia } : {}),
    delivery,
    ...(receipt
      ? {
          decisionId: receipt.id,
          deliveryId: receipt.deliveryId,
          receivedAt: gate.resolvedAt,
          gateApplication: 'applied',
          appliedAt: gate.resolvedAt,
          target: {
            repo: receipt.repo,
            prRef: receipt.prRef,
            head: receipt.head,
            base: receipt.base,
          },
          deliveryPending: gate.deliveryPending === true,
          processing,
          ...(gate.hostOfferedAt ? { hostOfferedAt: gate.hostOfferedAt } : {}),
          ...(gate.workerReport ? { workerReport: gate.workerReport } : {}),
          nextAction,
        }
      : {}),
    ...(gate.deliveryAttempts
      ? {
          ...(receipt ? { deliveryAttempts: gate.deliveryAttempts } : {}),
          ...(delivery !== 'delivered' ? { failedAttempts: gate.deliveryAttempts } : {}),
        }
      : {}),
    ...(gate.deliveryDetail ? { deliveryDetail: gate.deliveryDetail } : {}),
    ...(gate.decision
      ? {
          itemReport: [
            `판단: ${decided}${gate.decisionBy ? ` (${approvalLabel} ${gate.decisionBy})` : ''}${source ? `, Orca 항목 ${source.item}의 답 ${source.answer}` : ''}`,
            ...(receipt ? [`결정 접수 및 게이트 반영: ${gate.resolvedAt}`] : []),
            `워커 전달: ${DELIVERY_LABELS[delivery] ?? delivery}${gate.deliveryAttempts ? `, 시도 ${gate.deliveryAttempts}번` : ''}`,
            ...(gate.workerReport ? [`워커 처리 보고: ${gate.workerReport.ref}`] : []),
            ...(gate.deliveryDetail ? [gate.deliveryDetail] : []),
            ...(nextAction ? [nextAction] : []),
          ].join('\n'),
        }
      : {}),
  };
}

export function approvalNextAction(gate: Gate): string | undefined {
  switch (gate.deliveryOutcome) {
    case 'superseded':
      return '변경된 대상에 대해 새 결정을 접수해 주세요.';
    case 'host-action':
      return gate.hostOfferedAt
        ? '같은 전달 ID로 처리 결과를 대조한 뒤 워커가 결과 참조를 남깁니다.'
        : '호스트가 워커에 전달하고 워커가 전달 ID로 조회합니다.';
    case 'unknown':
      return gate.deliveryPending
        ? '다음 tick이 같은 전달 ID로 Orca의 결과를 확인합니다.'
        : '마지막 전달은 워커의 보고와 대조해 주세요.';
    case 'failed':
      return '다음 tick이 같은 결정으로 다시 시도합니다.';
    case 'delivered':
      return gate.workerReport ? undefined : '워커의 실제 처리 결과는 워커 보고에서 확인해 주세요.';
    case 'no-worker':
      return undefined;
    default:
      return '다음 tick이 전달 대상을 확인합니다.';
  }
}

const GATE_REQUESTS: Partial<Record<Gate['type'], string>> = {
  merge: '머지 승인 또는 거절',
  'file-overlap': '같은 파일을 고치는 주문을 이어서 진행할지',
  'review-manual-switch': '답글만 달린 PR을 다시 리뷰할지',
  'deploy-request': '머지된 주문을 고정한 범위로 dev나 stage에 배포할지',
  'slack-post': '이 초안을 슬랙에 올릴지',
};

export async function botGateEvidence(ctx: Pick<Ctx, 'config'>, target: BotGate) {
  return target.ref
    ? readMergeEvidence(target.ref, new GhAccounts(ctx.config.accounts))
    : undefined;
}

/** `bot gate`가 봇에 보여 줄 게이트 상태와 승인 경로. 승인 경로는 정책과 승인자 등록 상태에 따라 갈린다 */
export async function botGateView(ctx: Ctx, caller: BotOwner, gateId: string) {
  const resolved = ctx.store.snapshot.gates[gateId];
  if (resolved?.receipt) {
    const { repo, prRef } = resolved.receipt;
    return {
      ...botDecisionStatus(resolved),
      type: resolved.type,
      repo: repo || null,
      ...(prRef ? { pr: prUrlOfRef(prRef) } : {}),
      request: GATE_REQUESTS[resolved.type],
      reason: resolved.reason,
      refs: resolved.refs,
    };
  }
  const target = matchBotGate(ctx.store, gateId);
  const { gate } = target;
  const base = {
    ...botDecisionStatus(gate),
    type: gate.type,
    repo: target.repo || null,
    ...(target.title ? { title: target.title } : {}),
    ...(target.url ? { pr: target.url } : {}),
    request: GATE_REQUESTS[gate.type],
    reason: gate.reason,
    refs: gate.refs,
  };
  if (gate.status === 'resolved') return base;
  const draft = slackDraftView(gate);
  if (draft) Object.assign(base, { draft });
  // 승인자가 없으면 서명을 요구할 이유가 없다. 봇이 터미널 안내로 바로 가게 서명 재료를 싣지 않는다
  const read = peekBotPolicy(ctx.store.dir);
  const policy = 'policy' in read ? read.policy : undefined;
  // 정책 파일이 깨졌으면 기본값인 채팅 승인으로 열지 않는다
  const trusted =
    'policy' in read && approvalPolicy(policy, target.repo) === 'trusted-chat'
      ? {
          approvalPolicy: 'trusted-chat' as const,
          chatApproval: gate.chatApprovalOffer,
          guidance: `chat-offer ${gate.id}로 ${target.ref ? 'PR과 HEAD를' : '게이트를'} 안내하고 <ID> 승인해줘 요청을 chat-decide로 처리해 주세요`,
        }
      : undefined;
  // trusted-chat 레포에서 approverReady는 서명 경로를 함께 쓸 수 있는지만 뜻한다. 없어도 터미널로 보내지 않는다
  if (trusted && !approverStatus(policy, gate.type, target.repo).ready) {
    const view = {
      ...base,
      approverReady: false,
      ...trusted,
      channel: approvalChannel(
        approvalChannelKind({ trustedChat: true, approverReady: false, issuer: false }),
      ),
    };
    let evidence: Awaited<ReturnType<typeof botGateEvidence>>;
    try {
      evidence = await botGateEvidence(ctx, target);
    } catch (e) {
      return evidenceUnavailableView(view, e);
    }
    const binding = itemBinding(
      target,
      decisionTarget(ctx.store, target),
      evidence?.head,
      evidence?.base,
    );
    return {
      ...view,
      ...(evidence ? { evidence } : {}),
      orcaItem: trustedOrcaItem(binding),
    };
  }
  const gap: ApproverGap | undefined =
    'unreadable' in read ? 'unreadable' : approverStatus(policy, gate.type, target.repo).gap;
  if (gap) {
    const guidance = approverGuidance(gate, target.repo, gap);
    return {
      ...base,
      approverReady: false,
      approverGap: gap,
      guidance,
      // 승인자 키가 없어 항목으로는 못 닫는다. 봇이 항목 맥락 글에 이유와 등록 방법을 실어 운영자가 바로 보게 한다
      ...(gap === 'unreadable'
        ? {}
        : { itemNotice: approverNotice(gate.type, target.repo, guidance) }),
      terminal: {
        approved: terminalResolveCommand(gate.id, 'approved'),
        rejected: terminalResolveCommand(gate.id, 'rejected'),
      },
      channel: approvalChannel(
        approvalChannelKind({ trustedChat: false, approverReady: false, issuer: false }),
      ),
    };
  }
  let evidence: Awaited<ReturnType<typeof botGateEvidence>>;
  try {
    evidence = await botGateEvidence(ctx, target);
  } catch (e) {
    // 서명 정책 레포는 HEAD 없이 서명 문자열을 못 만들어서 그대로 던진다
    if (!trusted) throw e;
    return evidenceUnavailableView({ ...base, approverReady: true, ...trusted }, e);
  }
  const issuer = await officialOrcaApprovalIssuer(caller);
  const scope = decisionTarget(ctx.store, target);
  return {
    ...base,
    approverReady: true,
    ...trusted,
    channel: approvalChannel(
      approvalChannelKind({ trustedChat: !!trusted, approverReady: true, issuer: !!issuer }),
    ),
    ...(evidence ? { evidence } : {}),
    messages: {
      approved: gateApprovalMessage(target, evidence?.head, 'approved', evidence?.base),
      rejected: gateApprovalMessage(target, evidence?.head, 'rejected', evidence?.base),
    },
    orcaItem: approverOrcaItem(itemBinding(target, scope, evidence?.head, evidence?.base), {
      trusted: !!trusted,
      issuerHash: issuer ? orcaApprovalTargetHash(scope, evidence) : undefined,
    }),
  };
}

const EVIDENCE_UNAVAILABLE = 'GitHub에서 PR을 읽지 못했어요';

/** 계정 이름과 gh stderr가 운영 채팅에 나가지 않게 원문은 stderr에만 남긴다 */
function evidenceErrorMessage(e: unknown): string {
  if (e instanceof InputError) return e.message;
  log(`[conductor] bot gate GitHub 조회 실패: ${errorMessage(e)}`);
  return EVIDENCE_UNAVAILABLE;
}

/**
 * PR이 걸린 게이트인데 GitHub를 못 읽은 채팅 승인 레포의 응답. chat-offer와 항목 답도 같은 조회에 막히므로
 * 승인 안내 없이 이유만 싣는다. HEAD 없는 binding으로 질문을 달게 하지 않으려고 orcaItem과 messages는 뺀다
 */
function evidenceUnavailableView<T extends object>(view: T, e: unknown) {
  const channel = approvalChannel('unavailable');
  return {
    ...view,
    guidance: channel.instruction,
    channel,
    evidenceError: evidenceErrorMessage(e),
  };
}

const SIGNED_ITEM_ANSWER = '첫 줄에 승인 또는 거절, 둘째 줄에 서명 <승인자-ID> <base64>';
const TRUSTED_ITEM_ANSWER = '승인 또는 거절 한 줄(선택지 버튼 포함)';

/**
 * 채팅 승인 레포에서 봇이 Orca 항목에 달 질문 재료. 서명이나 증빙 없이 한 줄 답과 버튼 답을 받는다.
 * signedAnswer는 승인자가 등록돼 서명 두 줄 답도 받는 레포에서 켠다. targetHash는 공식 증빙이 있을 때 버튼에 싣는다
 */
export function trustedOrcaItem(
  binding: string,
  opts: { signedAnswer?: boolean; targetHash?: string } = {},
) {
  return {
    binding,
    bindingPlacement: ORCA_BINDING_PLACEMENT,
    options: ['승인', '거절'],
    buttonApproval:
      opts.targetHash !== undefined
        ? { enabled: true, targetHash: opts.targetHash }
        : { enabled: true },
    answer: opts.signedAnswer
      ? `${TRUSTED_ITEM_ANSWER}. 서명 두 줄 답(${SIGNED_ITEM_ANSWER})도 받아요`
      : TRUSTED_ITEM_ANSWER,
  };
}

/** 승인자가 준비된 레포의 질문 재료. 공식 증빙이 있으면 버튼에 증빙 대상 해시를 싣는다 */
function approverOrcaItem(
  binding: string,
  { trusted, issuerHash }: { trusted: boolean; issuerHash: string | undefined },
) {
  if (trusted) return trustedOrcaItem(binding, { signedAnswer: true, targetHash: issuerHash });
  if (issuerHash !== undefined)
    return {
      binding,
      bindingPlacement: ORCA_BINDING_PLACEMENT,
      options: ['승인', '거절'],
      buttonApproval: { enabled: true, targetHash: issuerHash },
      answer: SIGNED_ITEM_ANSWER,
    };
  return {
    binding,
    bindingPlacement: ORCA_BINDING_PLACEMENT,
    options: [],
    buttonApproval: { enabled: false, diagnostic: ORCA_APPROVAL_UNAVAILABLE },
    answer: SIGNED_ITEM_ANSWER,
  };
}

export type ApprovalChannelKind =
  | 'orca-item'
  | 'trusted-chat'
  | 'signed'
  | 'terminal'
  | 'unavailable'
  | 'item-answer'
  | 'signed-answer';

const CHANNEL_INSTRUCTIONS: Record<ApprovalChannelKind, string> = {
  'orca-item': 'Orca 항목의 Needs you 질문에 승인이나 거절 버튼으로 답해 주세요',
  'trusted-chat':
    'Orca 항목의 Needs you 질문에 승인이나 거절 버튼 또는 한 줄 답으로 답해 주세요. 항목에 답하기 어려우면 운영 채팅에 chat-offer가 준 "<ID> 승인해줘" 문구를 보내도 승인돼요',
  signed:
    'Orca 항목 질문에 첫 줄 승인 또는 거절, 둘째 줄 "서명 <승인자-ID> <base64>"로 답해 주세요. 버튼이나 한 줄 답은 승인으로 받지 않아요',
  terminal: '운영자 터미널에서 terminal 명령으로 결정해 주세요',
  unavailable:
    'GitHub에서 PR을 읽지 못해 지금은 승인을 받을 수 없어요. 잠시 뒤 다시 확인해 안내할게요',
  'item-answer':
    'Orca 항목의 Needs you 질문에 선택지 버튼이나 직접 쓴 답으로 답해 주세요. 답 본문을 그대로 워커에 전해요. 거절 버튼이나 첫 줄 "거절"은 게이트를 거절로 닫고 질문에 적힌 거절 결과가 그대로 일어나요',
  'signed-answer':
    'Orca 항목의 Needs you 질문에 첫 줄은 선택지 글이나 직접 쓴 답, "거절", "넘겨받기" 중 하나로, 마지막 줄은 "서명 <승인자-ID> <base64>"로 답해 주세요. 서명은 질문의 binding과 답 본문으로 만든 문자열에 해요. 버튼이나 서명 없는 답은 받지 않아요',
};

/**
 * 지금 정책과 환경에서 실제로 게이트를 닫는 채널 하나. 봇은 이 채널만 처음부터 한 번 안내한다.
 * itemApproval은 Orca 항목의 버튼이나 한 줄 답이 승인으로 받아들여지는지다.
 * 공식 Orca 증빙이 있거나 운영 채팅을 신뢰하는 레포일 때 true다. item-answer와 signed-answer는 답 게이트(처리 절차 없음, 인터뷰)의
 * 답 본문을 받는 채널이고 signed-answer는 서명 줄이 붙은 답만 받는다
 */
export function approvalChannel(kind: ApprovalChannelKind) {
  return {
    kind,
    itemApproval: kind === 'orca-item' || kind === 'trusted-chat' || kind === 'item-answer',
    instruction: CHANNEL_INSTRUCTIONS[kind],
  };
}

/**
 * 게이트를 실제로 닫는 채널을 고른다. 봇 안내와 항목 답 처리가 같은 판정을 쓴다.
 * 공식 Orca 증빙이 있고 승인자가 준비됐으면 증빙으로 받는다. 그 밖의 채팅 승인 레포는 항목 답과 채팅 문구를 운영 채팅의 신뢰로 받는다
 */
export function approvalChannelKind(c: {
  trustedChat: boolean;
  approverReady: boolean;
  issuer: boolean;
  /** 답 게이트(처리 절차 없음, 인터뷰)면 true. 승인이 아니라 답 본문을 받으므로 증빙 버튼 채널을 쓰지 않는다 */
  answer?: boolean;
}): ApprovalChannelKind {
  if (c.answer) {
    if (c.trustedChat) return 'item-answer';
    return c.approverReady ? 'signed-answer' : 'terminal';
  }
  if (c.issuer && c.approverReady) return 'orca-item';
  if (c.trustedChat) return 'trusted-chat';
  return c.approverReady ? 'signed' : 'terminal';
}

export type BotDecision = { decision: 'approved' | 'rejected' } & (
  | { signer: string; signature: string; source?: Gate['decisionSource'] }
  | { issuer: OrcaApprovalIssuer; proof: unknown; source: NonNullable<Gate['decisionSource']> }
  | { chatOffer: ChatApprovalOffer; inputId: string }
  | { trustedItem: OrcaItemSource }
);

export type DecisionCall = { caller: BotOwner; request: BotDecision };

export function verifyBotDecision(
  policy: Record<string, unknown> | undefined,
  target: BotGate,
  receiptTarget: string,
  evidence: { head: string; base?: string } | undefined,
  { caller, request }: DecisionCall,
  targets: readonly string[] = [receiptTarget],
): {
  id: string;
  signer: string;
  source?: Gate['decisionSource'];
  via?: Extract<DecisionVia, { kind: 'trusted-chat' | 'trusted-item' }>;
  expiresAt?: number;
} {
  if ('trustedItem' in request) {
    requireTrustedChat(policy, target.repo);
    const { trustedItem: source, decision } = request;
    if (source.botId !== caller.botId || source.chatId !== caller.chatId)
      throw new InputError('운영 봇 채팅이 만든 Orca 항목이 아니에요');
    return {
      id: trustedItemDecisionId(source, decision),
      signer: `trusted-item:${source.botId}:${source.chatId}`,
      source,
      via: {
        kind: 'trusted-item',
        botId: source.botId,
        chatId: source.chatId,
        item: source.item,
        question: source.question,
        answer: source.answer,
      },
    };
  }
  if ('chatOffer' in request) {
    requireTrustedChat(policy, target.repo);
    if (request.decision !== 'approved')
      throw new InputError('운영 채팅 문구를 신뢰하는 경로는 승인만 처리해요');
    const offer = verifyChatOffer(target.gate.chatApprovalOffer, caller, targets);
    if (
      offer.id !== request.chatOffer.id ||
      offer.head !== evidence?.head ||
      offer.base !== evidence?.base
    )
      throw new InputError('승인 안내가 바뀌었어요. 새 안내를 확인한 뒤 승인해 주세요');
    return {
      id: chatDecisionId(offer),
      signer: `trusted-chat:${offer.botId}:${offer.chatId}`,
      via: { kind: 'trusted-chat', offerId: offer.id, botId: offer.botId, chatId: offer.chatId },
    };
  }
  const ready = assertApproverReady(policy, target.gate, target.repo);
  if ('issuer' in request) {
    const { issuer, proof, decision, source } = request;
    const targetHash = orcaApprovalTargetHash(receiptTarget, evidence);
    return verifyOrcaApproval(issuer, proof, { source, decision, target, targetHash }, ready);
  }
  verifyGateApproval(
    ready,
    target.gate.type,
    target.repo,
    request.signer,
    gateApprovalMessage(target, evidence?.head, request.decision, evidence?.base),
    request.signature,
  );
  return { ...request, id: decisionId(request.signer, request.signature) };
}

/**
 * 잠금 안에서 게이트와 승인 근거를 확인한다. 머지 결정은 GitHub HEAD까지 다시 읽어 승인 대상과 맞춘다.
 */
export async function applyBotDecision(
  ctx: Pick<Ctx, 'store' | 'config' | 'warn'>,
  { caller, request }: DecisionCall,
  gateId: string,
  beforeTarget: string | undefined,
  evidence: { head: string; base?: string } | undefined,
  sameSource?: (gate: Gate) => boolean,
) {
  const lock = await waitForDecisionLock(ctx);
  try {
    assertBotOwner(ctx.store.dir, caller);
    ctx.store.reload();
    if ('chatOffer' in request) {
      const matches = chatApprovalCandidates(
        Object.values(ctx.store.snapshot.gates),
        request.inputId,
        caller,
      );
      if (matches.length !== 1 || matches[0]?.id !== gateId)
        throw new InputError('승인 ID의 대상이 바뀌었어요. 어느 게이트인지 다시 확인해 주세요');
    }
    const existing = ctx.store.snapshot.gates[gateId];
    if (existing?.status === 'resolved')
      return {
        ...botDecisionStatus(existing),
        alreadyResolved: true,
        ...(existing.receipt && 'signature' in request
          ? {
              sameDecision:
                existing.decision === request.decision &&
                existing.receipt.id === decisionId(request.signer, request.signature),
            }
          : {}),
        ...(sameSource ? { sameAnswer: sameSource(existing) } : {}),
      };
    const current = matchBotGate(ctx.store, gateId);
    const receiptTarget = decisionTarget(ctx.store, current);
    if (receiptTarget !== beforeTarget)
      throw new InputError('게이트나 PR이 바뀌었어요. 다시 확인해 주세요');
    const head = evidence?.head;
    const { decision } = request;
    assertHumanEyeClear(ctx, current.gate, decision);
    const approval = verifyBotDecision(
      loadBotPolicy(ctx.store.dir),
      current,
      receiptTarget,
      evidence,
      { caller, request },
      decisionTargets(ctx.store, current),
    );
    let checked: typeof evidence;
    if (current.ref) {
      const now = await botGateEvidence(ctx, current);
      if (!now || !head || now.head !== head)
        throw new InputError('PR HEAD가 바뀌었어요. 새 HEAD로 다시 승인받아 주세요');
      if (evidence?.base !== now.base)
        throw new InputError('PR의 base 브랜치가 바뀌었어요. 다시 확인해 주세요');
      if (
        current.gate.type === 'merge' &&
        decision === 'approved' &&
        (now.state !== 'OPEN' || now.draft)
      )
        throw new InputError('리뷰 준비가 끝난 열린 PR만 머지 승인할 수 있어요');
      checked = now;
    }
    if (approval.expiresAt !== undefined && approval.expiresAt <= Date.now())
      throw new InputError('Orca 승인 증빙의 유효기간을 벗어났어요');
    const answer =
      current.gate.type === 'merge' && checked && decision === 'approved'
        ? `승인된 PR HEAD는 ${checked.head}입니다. 머지는 반드시 --match-head-commit ${checked.head}로 제한하세요. HEAD가 바뀌면 새 승인을 요청하세요.`
        : undefined;
    const closed = resolveGate(ctx.store, gateId, decision, answer, {
      deliveryPending: true,
      decisionBy: approval.signer,
      receipt: decisionReceipt(ctx.store, current, approval.id, checked),
      ...(approval.source ? { decisionSource: approval.source } : {}),
      ...(approval.via ? { decisionVia: approval.via } : {}),
    });
    return { ...botDecisionStatus(closed), errors: [] };
  } finally {
    lock.release();
  }
}

/** `bot decide`: 승인자 서명으로 게이트를 닫는다 */
export async function botDecide(
  ctx: Ctx,
  caller: BotOwner,
  gateId: string,
  input: { decision: 'approved' | 'rejected'; signer: string; signature: string },
) {
  const target = ctx.store.snapshot.gates[gateId]?.receipt
    ? undefined
    : matchBotGate(ctx.store, gateId);
  const beforeTarget = target ? decisionTarget(ctx.store, target) : undefined;
  // 승인자가 없으면 GitHub를 읽기 전에 터미널 안내로 멈춘다. 잠금 안에서 한 번 더 본다
  if (target?.gate.status === 'open')
    assertApproverReady(loadBotPolicy(ctx.store.dir), target.gate, target.repo);
  const evidence = target?.gate.status === 'open' ? await botGateEvidence(ctx, target) : undefined;
  return applyBotDecision(
    ctx,
    {
      caller,
      request: { decision: input.decision, signer: input.signer, signature: input.signature },
    },
    gateId,
    beforeTarget,
    evidence,
  );
}

/**
 * `bot item-decide`: Orca가 저장한 항목의 답을 확인해 게이트를 닫는다.
 * 서명 정책 레포는 승인자 서명이나 공식 증빙이 있어야 하고 채팅 승인 레포는 한 줄 답과 버튼 답도 받는다.
 */
export async function botItemDecide(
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
  const resolved = ctx.store.snapshot.gates[gateId];
  const target = resolved?.receipt ? undefined : matchBotGate(ctx.store, gateId);
  if (resolved?.status === 'resolved')
    return {
      ...botDecisionStatus(resolved),
      alreadyResolved: true,
      sameAnswer: sameSource(resolved),
    };
  if (!target) throw new Error('결정할 게이트를 찾을 수 없어요');
  const beforeTarget = decisionTarget(ctx.store, target);
  const policy = loadBotPolicy(ctx.store.dir);
  const chatChannel = approvalPolicy(policy, target.repo) === 'trusted-chat';
  const approverReady = approverStatus(policy, target.gate.type, target.repo).ready;
  // 채팅 승인 레포는 승인자 없이도 항목 답을 받는다. 서명 정책은 GitHub를 읽기 전에 승인자부터 본다
  if (!chatChannel) assertApproverReady(policy, target.gate, target.repo);
  const evidence = await botGateEvidence(ctx, target);
  const read = readItemDecision({
    show: await readOrcaItem(item, ctx.env),
    owner: caller,
    item,
    question: input.question,
    answer: input.answer,
    binding: itemBinding(target, beforeTarget, evidence?.head, evidence?.base),
  });
  const apply = (request: BotDecision) =>
    applyBotDecision(ctx, { caller, request }, gateId, beforeTarget, evidence, sameSource);
  if (read.kind === 'signed') {
    // 채팅 승인 레포라도 서명 두 줄 답은 승인자 서명으로만 확인한다
    if (chatChannel) assertApproverReady(policy, target.gate, target.repo);
    return apply(read);
  }
  const issuer = approverReady ? await officialOrcaApprovalIssuer(caller) : undefined;
  const channel = approvalChannelKind({
    trustedChat: chatChannel,
    approverReady,
    issuer: !!issuer,
  });
  if (channel === 'trusted-chat')
    return apply({ decision: read.decision, trustedItem: read.source });
  // trusted-chat 채널은 앞에서 반환했으므로 여기서 증빙이 없으면 서명 정책 레포의 한 줄 답이다
  if (!issuer) throw new OrcaContractError();
  return apply({ ...read, issuer, proof: await issuer.read(read.source) });
}

/** `bot approval-policy`의 레포 인자를 정책 키로 바꾼다. 기본값을 바꿀 때는 undefined다 */
export function approvalPolicyKey(
  repo: string | undefined,
  isDefault: boolean | undefined,
): string | undefined {
  if (isDefault ? repo !== undefined : repo === undefined)
    throw new InputError('레포(owner/name)와 --default 중 하나만 주세요');
  if (repo !== undefined && !/^[\w.-]+\/[\w.-]+$/.test(repo))
    throw new InputError('레포는 owner/name 형식이어야 해요');
  return repo?.toLowerCase();
}

/**
 * 레포나 기본 승인 정책을 바꾸고 바뀐 내용을 돌려준다. caller가 없으면 운영자 터미널이 부른 것이다.
 * 봇 채팅은 서명 정책을 채팅 승인으로 풀 수 없다. 채팅 하나가 스스로 승인 문턱을 낮추지 못하게 한다
 */
export async function setApprovalPolicy(
  ctx: Pick<Ctx, 'store'>,
  caller: BotOwner | undefined,
  key: string | undefined,
  mode: ApprovalPolicy,
) {
  const lock = await waitForDecisionLock(ctx);
  try {
    if (caller) assertBotOwner(ctx.store.dir, caller);
    const policy = loadBotPolicy(ctx.store.dir) ?? {};
    const previous = key ? approvalPolicy(policy, key) : defaultApprovalPolicy(policy);
    if (caller && previous === 'signed' && mode === 'trusted-chat')
      throw new Error(
        '서명 정책을 채팅 승인으로 푸는 일은 운영자 터미널에서 bot approval-policy로 해 주세요',
      );
    const table = policy['approvalPolicy'] as Record<string, unknown> | undefined;
    const legacy = policy['mergeApprovalPolicy'] as Record<string, unknown> | undefined;
    // 예전 칸에 남은 같은 레포 값은 새 칸이 덮으므로 지워서 읽는 사람이 헷갈리지 않게 한다
    const rest =
      legacy && key && Object.hasOwn(legacy, key)
        ? Object.fromEntries(Object.entries(legacy).filter(([k]) => k !== key))
        : legacy;
    const others = { ...policy };
    delete others['mergeApprovalPolicy'];
    writeJsonAtomic(
      join(ctx.store.dir, BOT_POLICY_FILE),
      {
        ...others,
        ...(rest && Object.keys(rest).length ? { mergeApprovalPolicy: rest } : {}),
        ...(key ? { approvalPolicy: { ...table, [key]: mode } } : { defaultApprovalPolicy: mode }),
      },
      { mode: 0o600 },
    );
    return {
      ...(key ? { repo: key } : { default: true }),
      previous,
      mode,
      changedBy: caller ? `${caller.botId}:${caller.chatId}` : 'terminal',
      trust:
        mode === 'trusted-chat'
          ? '운영 채팅 에이전트가 전달한 문구를 신뢰하고, 사람의 신원은 확인하지 않아요'
          : '레포 승인자의 서명이나 Orca 증빙이 있어야 게이트를 닫아요',
    };
  } finally {
    lock.release();
  }
}
