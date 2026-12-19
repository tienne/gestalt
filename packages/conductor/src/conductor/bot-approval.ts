import { createHash, createPublicKey, randomUUID, verify, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { approvalPolicy, defaultApprovalPolicy } from './trusted-chat-approval.js';
import { join } from 'node:path';
import { isPlainObject } from '#core/core/json-file.js';
import { GhAccounts } from './adapters.js';
import { InputError } from './input-error.js';
import { execRunner, type CommandRunner } from './launcher.js';
import { normalizePrRef, repoOfPrRef } from './pr-ref.js';
import type { ConductorStore } from './store.js';
import {
  BOT_ANSWER_GATE_TYPES,
  BOT_GATE_TYPES,
  type DecisionReceipt,
  type Gate,
  type GateType,
} from './types.js';

export const BOT_POLICY_FILE = 'bot-policy.json';

const isMissing = (error: unknown) =>
  error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT';

/** 정책 파일이 없으면 undefined. 승인자 미등록 안내처럼 없는 것 자체를 판단에 쓰는 자리용이다 */
export function loadBotPolicy(dir: string): Record<string, unknown> | undefined {
  let raw: string;
  try {
    raw = readFileSync(join(dir, BOT_POLICY_FILE), 'utf8');
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
  let policy: unknown;
  try {
    policy = JSON.parse(raw);
  } catch {
    throw new Error(
      `봇 정책 파일(${join(dir, BOT_POLICY_FILE)})을 JSON으로 읽지 못했어요. 파일을 고친 뒤 다시 시도해 주세요`,
    );
  }
  if (!isPlainObject(policy)) throw new Error('봇 정책 파일이 JSON 객체여야 해요');
  return policy;
}

/** 안내용으로 정책을 읽는다. 깨진 파일은 에러 대신 unreadable로 돌려줘 터미널 안내로 이어지게 한다 */
export function peekBotPolicy(
  dir: string,
): { policy: Record<string, unknown> | undefined } | { unreadable: true } {
  try {
    return { policy: loadBotPolicy(dir) };
  } catch {
    return { unreadable: true };
  }
}

export function readBotPolicy(dir: string): Record<string, unknown> {
  const policy = loadBotPolicy(dir);
  if (!policy)
    throw new Error(
      `봇 정책 파일(${BOT_POLICY_FILE})이 상태 저장소에 없어요. 컨덕터 상태 디렉토리에 ${BOT_POLICY_FILE}을 만들어 주세요`,
    );
  return policy;
}

export type ApproverGap = 'no-policy' | 'unreadable' | 'no-repo' | 'no-type-approvers';

export interface ApproverStatus {
  ready: boolean;
  gap?: ApproverGap;
  /** 이 레포와 유형에 등록된 승인자 수 */
  count: number;
}

/** 머지 게이트는 mergeApprovers, 나머지 게이트는 gateApprovers 칸을 쓴다 */
export const approverField = (type: GateType | 'gate') =>
  type === 'merge' ? ('mergeApprovers' as const) : ('gateApprovers' as const);

/**
 * 레포 없이 연 게이트(주문 없이 쓴 슬랙 게시, 접수 전 게이트)의 승인자 표 키. 레포 키는 owner/name 꼴이라 겹치지 않는다
 */
export const DEFAULT_APPROVER_KEY = '*';

/** 정책 한 칸에서 레포의 승인자 표를 꺼낸다. 키는 소문자 레포 이름이고 빈 레포는 기본 키다 */
export function repoApprovers(
  policy: Record<string, unknown>,
  field: 'mergeApprovers' | 'gateApprovers',
  repo: string,
): Record<string, unknown> | undefined {
  const table = policy[field];
  const key = repo ? repo.toLowerCase() : DEFAULT_APPROVER_KEY;
  if (!isPlainObject(table) || !Object.hasOwn(table, key)) return undefined;
  const row = table[key];
  return isPlainObject(row) ? row : undefined;
}

/**
 * 봇 경로로 이 레포와 유형의 게이트를 닫을 수 있는지 본다. 레포가 어느 승인자 칸에도 없으면 no-repo,
 * 다른 유형 칸에만 있으면 no-type-approvers다
 */
export function approverStatus(
  policy: Record<string, unknown> | undefined,
  type: GateType,
  repo: string,
): ApproverStatus {
  if (!policy) return { ready: false, gap: 'no-policy', count: 0 };
  const usable = (row: Record<string, unknown> | undefined) =>
    row ? Object.values(row).filter(usableApprover).length : 0;
  const count = usable(repoApprovers(policy, approverField(type), repo));
  if (count > 0) return { ready: true, count };
  const other = usable(
    repoApprovers(
      policy,
      approverField(type) === 'mergeApprovers' ? 'gateApprovers' : 'mergeApprovers',
      repo,
    ),
  );
  return { ready: false, gap: other > 0 ? 'no-type-approvers' : 'no-repo', count: 0 };
}

function usableApprover(value: unknown): boolean {
  try {
    return typeof value === 'string' && createPublicKey(value).asymmetricKeyType === 'ed25519';
  } catch {
    return false;
  }
}

const GATE_TYPE_LABELS: Partial<Record<GateType, string>> = {
  merge: '머지',
  'file-overlap': '파일 겹침',
  'review-manual-switch': '리뷰 수동 전환',
  'slack-post': '슬랙 게시',
  'no-procedure': '처리 절차가 없는',
  interview: '인터뷰',
};

/** 봇 경로로 못 닫는 게이트를 터미널에서 닫는 명령 */
export function terminalResolveCommand(gateId: string, decision: Decision = 'approved'): string {
  return `gestalt conductor gate resolve ${gateId} ${decision === 'approved' ? '--approve' : '--reject'}`;
}

function approverGapReason(type: GateType, repo: string, gap: ApproverGap): string {
  const label = GATE_TYPE_LABELS[type] ?? type;
  if (gap === 'no-policy')
    return `승인자 정책 파일(${BOT_POLICY_FILE})이 없어서 봇에서는 게이트를 닫을 수 없어요.`;
  if (gap === 'unreadable')
    return `승인자 정책 파일(${BOT_POLICY_FILE})을 읽지 못해서 봇에서는 게이트를 닫을 수 없어요.`;
  if (!repo) return `레포 없는 ${label} 게이트를 닫을 승인자가 등록되지 않았어요.`;
  if (gap === 'no-repo') return `${repo} 레포에는 게이트를 닫을 승인자가 등록되지 않았어요.`;
  return `${repo} 레포에는 ${label} 게이트를 닫을 승인자가 등록되지 않았어요.`;
}

export function approverGuidance(gate: Pick<Gate, 'id' | 'type'>, repo: string, gap: ApproverGap) {
  const why = approverGapReason(gate.type, repo, gap);
  const close = BOT_ANSWER_GATE_TYPES.includes(gate.type)
    ? `터미널에서 \`${terminalAnswerCommand(gate.id)}\`로 답을 넣어 닫아 주세요.`
    : `터미널에서 \`${terminalResolveCommand(gate.id)}\`(거절은 --reject)로 닫아 주세요.`;
  if (gap === 'unreadable') return `${why} ${close}`;
  return `${why} ${close} 서명 승인자는 ${BOT_POLICY_FILE}의 ${approverField(gate.type)}에 ${repo ? '레포별' : `기본 키 "${DEFAULT_APPROVER_KEY}" 아래`} Ed25519 공개키 PEM으로 등록해 주세요`;
}

/** 승인자가 없으면 서명 검사 전에 할 일을 알려주는 에러로 멈춘다 */
export function assertApproverReady(
  policy: Record<string, unknown> | undefined,
  gate: Pick<Gate, 'id' | 'type'>,
  repo: string,
): Record<string, unknown> {
  const status = approverStatus(policy, gate.type, repo);
  if (!status.ready || !policy) throw new InputError(approverGuidance(gate, repo, status.gap!));
  return policy;
}

export function matchMergeGate(store: ConductorStore, id: string) {
  const gate = store.snapshot.gates[id];
  const order = gate?.orderId ? store.order(gate.orderId) : undefined;
  const ref = order?.prRef ? normalizePrRef(order.prRef) : undefined;
  if (
    !gate ||
    gate.type !== 'merge' ||
    !order ||
    !ref ||
    repoOfPrRef(ref)?.toLowerCase() !== order.repo.toLowerCase()
  )
    throw new InputError('대상 레포의 PR이 연결된 머지 승인 게이트만 봇에서 처리할 수 있어요');
  const url = `https://github.com/${ref.replace('#', '/pull/')}`;
  return { gate, order, ref, url };
}

export interface BotGate {
  gate: Gate;
  repo: string;
  title?: string;
  /** 머지 승인은 늘, 리뷰 수동 전환은 PR이 연결됐을 때만 있다. 파일 중첩은 없다 */
  ref?: string;
  url?: string;
}

/**
 * 처리 절차가 없는 게이트의 레포. 주문, payload의 레포, payload의 PR 순으로 본다.
 * null이면 접수 실패처럼 주문 전에 레포 없이 연 자리다
 */
export function answerGateRepo(store: ConductorStore, gate: Gate): string | null {
  const order = gate.orderId ? store.order(gate.orderId) : undefined;
  const prRef = gate.payload?.['prRef'];
  return order?.repo ?? gate.payload?.['repo'] ?? (prRef ? repoOfPrRef(prRef) : null);
}

export type AnswerApproval =
  | { mode: 'unreadable' }
  | { mode: 'trusted-chat'; policy: Record<string, unknown> | undefined }
  | {
      mode: 'signed';
      policy: Record<string, unknown> | undefined;
      ready: boolean;
      gap?: ApproverGap;
    };

/**
 * 답 게이트(처리 절차 없음, 인터뷰)를 봇이 항목 답으로 받을 정책과 서명 승인자 상태. 레포가 있으면 그 레포의 승인 정책을,
 * 없으면 정책 파일이 운영 채팅 전체에 정한 기본값과 기본 키(*)의 승인자를 쓴다.
 * 정책 파일이 깨졌으면 기본값인 채팅 승인으로 열지 않도록 unreadable을 돌려준다
 */
export function answerApproval(dir: string, type: GateType, repo: string | null): AnswerApproval {
  const read = peekBotPolicy(dir);
  if (!('policy' in read)) return { mode: 'unreadable' };
  const { policy } = read;
  const mode = repo ? approvalPolicy(policy, repo) : defaultApprovalPolicy(policy);
  if (mode === 'trusted-chat') return { mode, policy };
  const status = approverStatus(policy, type, repo ?? '');
  return { mode, policy, ready: status.ready, ...(status.gap ? { gap: status.gap } : {}) };
}

/** 터미널에서 같은 답을 넣어 닫는 명령. 봇의 항목 답과 같은 결정(승인)과 같은 답 전달을 쓴다 */
export function terminalAnswerCommand(gateId: string): string {
  return `gestalt conductor gate resolve ${gateId} --approve --answer "<답>"`;
}

/**
 * 항목 답을 못 받는 답 게이트의 안내. 정책 파일을 못 읽었거나 서명 정책인데 승인자가 없을 때만 쓴다.
 * 둘 다 항목으로 풀 수 없는 일이라 터미널 명령을 함께 싣는다
 */
export function answerTerminalGuidance(
  gate: Pick<Gate, 'id' | 'type'>,
  repo: string | null,
  approval: AnswerApproval,
): string | undefined {
  if (approval.mode === 'unreadable')
    return `승인자 정책 파일(${BOT_POLICY_FILE})을 읽지 못해서 봇에서는 이 게이트를 닫을 수 없어요. 터미널에서 \`${terminalAnswerCommand(gate.id)}\`로 답을 넣어 닫아 주세요`;
  if (approval.mode === 'signed' && !approval.ready)
    return approverGuidance(gate, repo ?? '', approval.gap ?? 'no-repo');
  return undefined;
}

const NOT_BOT_GATE =
  '봇 채팅에서 머지 승인, 파일 중첩, 리뷰 수동 전환, 배포 요청, 슬랙 게시 게이트는 승인을 받아 닫고 처리 절차가 없는 게이트와 인터뷰 질문은 Needs you 항목 답으로 닫아요. 그 밖의 게이트는 운영자 터미널이나 패널에서 처리해 주세요';

/**
 * 처리 절차가 없는 게이트가 승인 경로(서명, 채팅 문구, 승인 안내)로 들어왔을 때의 거절.
 * 항목 답 경로를 알려 주고 정책 파일을 못 읽었거나 승인자가 없으면 그 이유와 터미널 명령을 알려 준다
 */
function answerGateRejection(store: ConductorStore, gate: Gate): string {
  const repo = answerGateRepo(store, gate);
  const approval = answerApproval(store.dir, gate.type, repo);
  const blocked = answerTerminalGuidance(gate, repo, approval);
  if (blocked) return blocked;
  const route = `처리 절차가 없는 게이트와 인터뷰 질문은 승인이 아니라 Needs you 항목 답으로 닫아요. \`gestalt conductor bot gate ${gate.id}\`로 선택지와 binding을 받아 항목에 질문을 달고 답이 오면 \`bot item-decide\`로 닫아 주세요`;
  if (approval.mode !== 'signed') return route;
  return `${route}. 서명 정책 레포라 답 본문 아래 마지막 줄에 "서명 <승인자-ID> <base64>"를 붙여야 받아요`;
}

/**
 * 레포를 못 찾은 게이트의 거절. 주문 없이 쓴 슬랙 게시만 기본 정책으로 받고 나머지는 레포별 승인자가 있어야 해서
 * 봇에서 닫지 않는다. 주문이 지워졌거나 payload가 깨진 경우라 터미널에서 닫게 안내한다
 */
function unknownRepoRejection(gate: Pick<Gate, 'id' | 'type'>): string {
  const label = GATE_TYPE_LABELS[gate.type] ?? gate.type;
  return `레포를 알 수 없는 ${label} 게이트라 봇에서 닫을 수 없어요. 레포 없이 봇에서 닫히는 건 주문 없이 쓴 슬랙 게시뿐이에요. 터미널에서 \`${terminalResolveCommand(gate.id)}\`(거절은 --reject)로 닫아 주세요`;
}

/**
 * 서명 정책 레포인데 승인자가 없을 때 항목 맥락 글에 실을 안내. 채널은 터미널 그대로다.
 * 등록은 정책 파일을 직접 고치는 일이라 키를 만드는 명령과 넣을 자리만 알려 준다. 레포가 없으면 기본 키(*) 자리다
 */
export function approverNotice(type: GateType, repo: string | null, reason: string) {
  const key = repo ? repo.toLowerCase() : DEFAULT_APPROVER_KEY;
  return {
    reason,
    register: [
      'openssl genpkey -algorithm Ed25519 -out approver.key',
      'openssl pkey -in approver.key -pubout',
    ],
    policyPath: `${BOT_POLICY_FILE}의 ${approverField(type)}["${key}"]["<승인자-ID>"]`,
  };
}

export function matchBotGate(store: ConductorStore, id: string): BotGate {
  const gate = store.snapshot.gates[id];
  if (gate && BOT_ANSWER_GATE_TYPES.includes(gate.type))
    throw new InputError(answerGateRejection(store, gate));
  if (!gate || !BOT_GATE_TYPES.includes(gate.type)) throw new InputError(NOT_BOT_GATE);
  if (gate.type === 'merge') {
    const { order, ref, url } = matchMergeGate(store, id);
    return { gate, repo: order.repo, title: order.title, ref, url };
  }
  // 배포 요청은 주문 없이 열고 머지 PR과 커밋을 payload로 고정한다. HEAD로 다시 맞출 PR이 없다
  if (gate.type === 'deploy-request') {
    const repo = gate.payload?.['repo'];
    if (!repo) throw new InputError(unknownRepoRejection(gate));
    return { gate, repo };
  }
  const order = gate.orderId ? store.order(gate.orderId) : undefined;
  const prRef = gate.payload?.['prRef'];
  const repo = order?.repo ?? (prRef ? repoOfPrRef(prRef) : null);
  // 주문 없이 쓴 슬랙 게시 초안은 레포가 없다. 승인 정책은 기본값을, 서명 승인자는 기본 키(*)를 본다
  if (!repo && gate.type === 'slack-post' && !gate.orderId && !prRef) return { gate, repo: '' };
  if (!repo) throw new InputError(unknownRepoRejection(gate));
  const ref =
    gate.type === 'review-manual-switch' ? normalizePrRef(prRef ?? order?.prRef ?? '') : undefined;
  if (ref && repoOfPrRef(ref)?.toLowerCase() !== repo.toLowerCase())
    throw new InputError('승인 대상 레포의 PR인지 확인해 주세요');
  return {
    gate,
    repo,
    ...(order ? { title: order.title } : {}),
    ...(ref ? { ref, url: `https://github.com/${ref.replace('#', '/pull/')}` } : {}),
  };
}

const APPROVAL_SCOPE = 'gestalt/approval-scope/v2';
/** 사람이 읽는 설명이라 바뀌어도 승인 대상은 그대로다 */
const DISPLAY_PAYLOAD_KEYS = new Set(['reapprovalReason']);

/** 두 해시가 공통으로 끝에 붙이는 범위 값. 순서를 바꾸면 옛 해시가 안 맞는다 */
function scopeParts(store: ConductorStore, target: BotGate) {
  const { gate, repo } = target;
  const order = gate.orderId ? store.order(gate.orderId) : undefined;
  const worker = order?.workerId ? store.worker(order.workerId) : undefined;
  const tail = [
    repo.toLowerCase(),
    order?.scope,
    order?.prRef ? normalizePrRef(order.prRef)?.toLowerCase() : undefined,
    worker?.id,
    worker?.kind,
    worker?.handle,
  ];
  return { gate, tail };
}

/**
 * 승인 대상 해시. 게이트와 유형, 레포, 주문 범위, PR, 담당 워커와 payload의 범위 값만 넣는다.
 * 워커가 같은 요청을 다시 보고하면 게이트 사유와 refs(보고 파일)가 바뀌는데, 그건 표시 문구라 안내를 만료시키지 않는다.
 * PR HEAD와 base는 결정할 때 GitHub에서 다시 읽어 따로 맞춘다.
 */
export function decisionTarget(store: ConductorStore, target: BotGate): string {
  const { gate, tail } = scopeParts(store, target);
  return createHash('sha256')
    .update(
      JSON.stringify([
        APPROVAL_SCOPE,
        gate.id,
        gate.openedAt,
        gate.type,
        gate.orderId,
        Object.entries(gate.payload ?? {})
          .filter(([key]) => !DISPLAY_PAYLOAD_KEYS.has(key))
          .sort(([a], [b]) => a.localeCompare(b)),
        ...tail,
      ]),
    )
    .digest('hex');
}

/** 업그레이드 전에 저장한 안내와 영수증의 해시. 사유와 refs까지 넣어서 이 값이 맞으면 새 해시도 맞는다 */
function legacyDecisionTarget(store: ConductorStore, target: BotGate): string {
  const { gate, tail } = scopeParts(store, target);
  return createHash('sha256')
    .update(
      JSON.stringify([
        gate.id,
        gate.openedAt,
        gate.type,
        gate.orderId,
        gate.reason,
        gate.refs,
        Object.entries(gate.payload ?? {}).sort(([a], [b]) => a.localeCompare(b)),
        ...tail,
      ]),
    )
    .digest('hex');
}

/** 저장한 안내나 영수증의 대상과 지금 대상을 맞춘다. 첫 값이 지금 기록할 해시다 */
export function decisionTargets(store: ConductorStore, target: BotGate): readonly string[] {
  return [decisionTarget(store, target), legacyDecisionTarget(store, target)];
}

export function decisionId(signer: string, signature: string): string {
  return createHash('sha256')
    .update(signer)
    .update('\0')
    .update(Buffer.from(signature, 'base64'))
    .digest('hex');
}

export function decisionReceipt(
  store: ConductorStore,
  target: BotGate,
  id: string,
  evidence?: { head: string; base?: string },
): DecisionReceipt {
  const rawRef = target.ref ?? target.gate.payload?.prRef;
  const prRef = rawRef ? normalizePrRef(rawRef) : undefined;
  const workerId = target.gate.orderId ? store.order(target.gate.orderId)?.workerId : undefined;
  return {
    id,
    deliveryId: randomUUID(),
    target: decisionTarget(store, target),
    repo: target.repo,
    ...(workerId ? { workerId } : {}),
    ...(prRef ? { prRef } : {}),
    ...(evidence ? { head: evidence.head } : {}),
    ...(evidence?.base ? { base: evidence.base } : {}),
  };
}

export type ReadApprovalEvidence = (ref: string) => Promise<{
  head: string;
  base?: string;
  state: string;
  draft: boolean;
}>;

export interface ReviewApprovalScope {
  ref: string;
  head: string;
  base: string;
}

export function reviewApprovalScope(
  ref: string | undefined,
  head: string | undefined,
  base: string | undefined,
): ReviewApprovalScope {
  if (!ref || !head || !base)
    throw new Error('재리뷰 게이트는 PR, HEAD와 base 브랜치가 있어야 서명을 확인할 수 있어요');
  return { ref, head, base };
}

export async function changedApprovalTarget(
  store: ConductorStore,
  gate: Gate,
  readEvidence?: ReadApprovalEvidence,
): Promise<{ reason: string; reviewScope?: ReviewApprovalScope } | undefined> {
  const receipt = gate.receipt;
  if (!receipt) return;
  let target: BotGate;
  try {
    target = matchBotGate(store, gate.id);
  } catch {
    return { reason: '승인 대상 레포 또는 PR 연결이 바뀌었어요' };
  }
  const order = gate.orderId ? store.order(gate.orderId) : undefined;
  const ref = target.ref;
  const review = gate.type === 'review-manual-switch';
  const scopeChanged = !decisionTargets(store, target).includes(receipt.target);
  const scopeReason = '승인 범위, PR 또는 담당 워커가 바뀌었어요';
  if (scopeChanged && !(review && !gate.orderId && ref)) return { reason: scopeReason };
  if (
    order &&
    store
      .openGates(order.id)
      .some(
        (g) =>
          g.type === gate.type &&
          (gate.type !== 'file-overlap' || g.payload?.overlapWith === gate.payload?.overlapWith),
      )
  )
    return { reason: '같은 유형의 새 게이트가 열렸어요' };

  const head = receipt.head;
  if (!ref || (!head && !review)) return;
  if (!readEvidence) throw new Error('GitHub에서 승인 대상을 다시 읽을 수 없어요');
  const current = await readEvidence(ref);
  const reviewScope = review ? reviewApprovalScope(ref, current.head, current.base) : undefined;
  const change = (reason: string) => ({ reason, ...(reviewScope ? { reviewScope } : {}) });
  if (scopeChanged) return change(scopeReason);
  if (review && (!receipt.head || !receipt.base))
    return change('재리뷰 승인 당시의 HEAD 또는 base 브랜치 기록이 없어 새 결정이 필요해요');
  if (current.head !== head) return change('승인 대상 PR HEAD가 바뀌었어요');
  if (receipt.base && current.base !== receipt.base)
    return change('승인 대상 PR의 base 브랜치가 바뀌었어요');
  if (
    gate.type === 'merge' &&
    gate.decision === 'approved' &&
    (current.state !== 'OPEN' || current.draft)
  )
    return change('승인 대상 PR 상태가 바뀌었어요');
}

export async function readMergeEvidence(
  ref: string,
  accounts: GhAccounts,
  run: CommandRunner = execRunner,
) {
  const [repo, number] = ref.split('#') as [string, string];
  const env = await accounts.envFor(repo);
  const result = await run(
    'gh',
    [
      'pr',
      'view',
      number,
      '--repo',
      repo,
      '--json',
      'headRefOid,baseRefName,state,isDraft,statusCheckRollup',
    ],
    { ...(env ? { env } : {}), timeoutMs: 15_000 },
  );
  if (result.code !== 0) {
    console.error(
      `gh pr view ${ref} 실패(code ${result.code}): ${result.stderr.trim().slice(0, 500)}`,
    );
    throw new InputError('GitHub에서 검증 결과를 읽지 못했어요');
  }
  let value: unknown;
  try {
    value = JSON.parse(result.stdout);
  } catch {
    console.error(`gh pr view ${ref} 응답이 JSON이 아니에요: ${result.stdout.slice(0, 200)}`);
    throw new InputError('GitHub의 PR 검증 결과를 읽을 수 없어요');
  }
  if (
    !isPlainObject(value) ||
    typeof value['headRefOid'] !== 'string' ||
    !/^[a-f0-9]{40}$/.test(value['headRefOid']) ||
    typeof value['baseRefName'] !== 'string' ||
    value['baseRefName'].length === 0 ||
    typeof value['state'] !== 'string' ||
    typeof value['isDraft'] !== 'boolean' ||
    !Array.isArray(value['statusCheckRollup'])
  ) {
    console.error(`gh pr view ${ref} 응답 형식이 달라요: ${result.stdout.slice(0, 200)}`);
    throw new InputError('GitHub의 PR 검증 결과를 읽을 수 없어요');
  }
  const checks = value['statusCheckRollup'].flatMap((row: unknown) => {
    if (!isPlainObject(row)) return [];
    const name = row['name'] ?? row['context'];
    const result = row['conclusion'] || row['status'] || row['state'];
    return typeof name === 'string' && typeof result === 'string' ? [{ name, result }] : [];
  });
  return {
    head: value['headRefOid'],
    base: value['baseRefName'],
    state: value['state'],
    draft: value['isDraft'],
    checks,
  };
}

type Decision = 'approved' | 'rejected';

const gateDetails = (gate: Gate) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        gate.reason,
        gate.refs,
        ...(gate.type === 'file-overlap' && gate.payload?.overlapDigest
          ? [gate.payload.overlapDigest]
          : []),
        ...(gate.type === 'deploy-request' && gate.payload?.['scopeKey']
          ? [gate.payload['scopeKey']]
          : []),
      ]),
    )
    .digest('hex');

export function approvalMessage(gate: Gate, ref: string, head: string, decision: Decision): string {
  return JSON.stringify([
    'gestalt/merge-approval/v1',
    gate.id,
    gate.openedAt,
    ref,
    head,
    decision,
    gateDetails(gate),
  ]);
}

/** 머지는 기존 서명 문자열을 그대로 쓴다. 다른 게이트는 유형과 레포를 넣어 다른 게이트 서명을 못 옮겨 쓰게 한다 */
export function gateApprovalMessage(
  target: BotGate,
  head: string | undefined,
  decision: Decision,
  base?: string,
): string {
  const { gate, repo, ref } = target;
  if (gate.type === 'merge') {
    if (!ref || !head) throw new Error('머지 게이트는 PR과 HEAD가 있어야 서명을 확인할 수 있어요');
    return approvalMessage(gate, ref, head, decision);
  }
  if (gate.type === 'review-manual-switch') {
    const scope = reviewApprovalScope(ref, head, base);
    return JSON.stringify([
      'gestalt/review-approval/v1',
      gate.id,
      gate.openedAt,
      repo.toLowerCase(),
      scope.ref,
      scope.head,
      scope.base,
      decision,
      gateDetails(gate),
    ]);
  }
  return JSON.stringify([
    'gestalt/gate-approval/v1',
    gate.id,
    gate.type,
    gate.openedAt,
    repo.toLowerCase(),
    decision,
    gateDetails(gate),
  ]);
}

/** 서명 정책 레포의 항목 답 서명 대상 접두어. 승인 게이트의 서명 문자열과 섞이지 않게 따로 둔다 */
const ANSWER_APPROVAL_PREFIX = 'gestalt/answer-approval/v1';

/**
 * 항목 답에 서명할 문자열. 질문 binding과 답 본문(서명 줄을 뺀 전문, 앞뒤 공백 제거)의 sha256을 함께 넣는다.
 * binding만 서명하면 같은 질문에 다른 답을 달아도 서명이 맞으므로 본문 다이제스트로 답까지 묶는다
 */
export function answerApprovalMessage(binding: string, body: string): string {
  const digest = createHash('sha256').update(body.trim()).digest('hex');
  return JSON.stringify([ANSWER_APPROVAL_PREFIX, binding, digest]);
}

/** 항목 답 서명을 레포(없으면 기본 키 *)의 gateApprovers 공개키로 확인한다 */
export function verifyAnswerSignature(
  policy: Record<string, unknown>,
  gate: Pick<Gate, 'type'>,
  repo: string | null,
  binding: string,
  signed: { body: string; signer: string; signature: string },
): void {
  const key = requireGateApprover(policy, gate.type, repo ?? '', signed.signer);
  if (!verifyEd25519(key, answerApprovalMessage(binding, signed.body), signed.signature))
    throw new Error(
      '질문과 답 본문에 대한 서명을 확인하지 못했어요. 답을 바꿨으면 바뀐 답으로 다시 서명해 주세요',
    );
}

export function verifyMergeApproval(
  policy: Record<string, unknown>,
  repo: string,
  signer: string,
  message: string,
  signature: string,
): void {
  verifyGateApproval(policy, 'merge', repo, signer, message, signature);
}

/** 머지 승인자는 mergeApprovers, 나머지 게이트 승인자는 gateApprovers에서 레포별로 찾는다 */
export function verifyGateApproval(
  policy: Record<string, unknown>,
  type: GateType,
  repo: string,
  signer: string,
  message: string,
  signature: string,
): void {
  const key = requireGateApprover(policy, type, repo, signer);
  if (!verifyEd25519(key, message, signature))
    throw new Error('게이트와 결정에 대한 서명을 확인하지 못했어요');
}

/** 레포 승인자 ID를 확인하고 수동 서명 승인에 쓸 공개키를 반환한다 */
export function requireGateApprover(
  policy: Record<string, unknown>,
  type: GateType,
  repo: string,
  signer: string,
): KeyObject {
  const allowed = repoApprovers(policy, approverField(type), repo);
  const pem = allowed && Object.hasOwn(allowed, signer) ? allowed[signer] : undefined;
  if (typeof pem !== 'string')
    throw new Error(
      `이 레포의 ${type === 'merge' ? '머지' : '게이트'} 승인 권한이 없는 서명자예요`,
    );
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ed25519')
    throw new Error('게이트와 결정에 대한 서명을 확인하지 못했어요');
  return key;
}

export function verifyEd25519(key: KeyObject, message: string, signature: string): boolean {
  return (
    key.asymmetricKeyType === 'ed25519' &&
    /^[A-Za-z0-9+/]{86}==$/.test(signature) &&
    verify(null, Buffer.from(message), key, Buffer.from(signature, 'base64'))
  );
}

export interface ApproverRegistry {
  policy: 'present' | 'missing' | 'unreadable';
  repos: { repo: string; merge: number; gate: number; approvalPolicy: 'signed' | 'trusted-chat' }[];
}

/** status 화면용. 레포마다 머지와 나머지 게이트 승인자가 몇 명 등록됐는지 센다. 정책이 깨져도 status는 멈추지 않는다 */
export function approverRegistry(dir: string, repos: Iterable<string>): ApproverRegistry {
  let policy: Record<string, unknown> | undefined;
  try {
    policy = loadBotPolicy(dir);
    approvalPolicy(policy, '');
  } catch {
    return { policy: 'unreadable', repos: [] };
  }
  const names = new Set([...repos].map((r) => r.toLowerCase()));
  for (const field of [
    'mergeApprovers',
    'gateApprovers',
    'approvalPolicy',
    'mergeApprovalPolicy',
  ] as const) {
    const table = policy?.[field];
    if (isPlainObject(table)) for (const repo of Object.keys(table)) names.add(repo);
  }
  const count = (type: GateType, repo: string) => approverStatus(policy, type, repo).count;
  return {
    policy: policy ? 'present' : 'missing',
    repos: [...names].sort().map((repo) => ({
      repo,
      merge: count('merge', repo),
      gate: count('file-overlap', repo),
      approvalPolicy: approvalPolicy(policy, repo),
    })),
  };
}
