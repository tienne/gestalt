import { createHash } from 'node:crypto';
import { errorMessage } from '#core/core/errors.js';
import {
  answerApproval,
  answerApprovalMessage,
  answerGateRepo,
  answerTerminalGuidance,
  approverNotice,
  decisionTarget,
  terminalAnswerCommand,
  terminalResolveCommand,
  verifyAnswerSignature,
  type AnswerApproval,
} from './bot-approval.js';
import {
  approvalChannel,
  approvalChannelKind,
  botDecisionStatus,
  closeAndDeliver,
  waitForDecisionLock,
} from './bot-decision.js';
import { assertBotOwner, type BotOwner } from './bot-owner.js';
import { InputError } from './input-error.js';
import { launchersFor } from './launcher-set.js';
import {
  detectOrca,
  execRunner,
  failMessage,
  ORCA_TIMEOUT_MS,
  stopCommandFor,
  type CommandRunner,
} from './launcher.js';
import { canTakeOver, takeOver } from './ownership.js';
import {
  ORCA_BINDING_PLACEMENT,
  ORCA_ITEM_BINDING,
  readItemAnswer,
  readOrcaItem,
} from './orca-item-approval.js';
import type { Ctx } from './run-context.js';
import { decisionOrderEffects, type ConductorStore } from './store.js';
import { BOT_ANSWER_GATE_TYPES, type Gate, type Worker } from './types.js';
import { SAFE_HANDLE } from './worker-completion.js';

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

/** 답 게이트를 닫는 채널. 정책 파일을 못 읽었으면 승인자 표도 못 읽으니 터미널로 둔다 */
function answerChannelKind(approval: AnswerApproval) {
  return approvalChannelKind({
    answer: true,
    trustedChat: approval.mode === 'trusted-chat',
    approverReady: approval.mode === 'signed' && approval.ready,
    issuer: false,
  });
}

/**
 * 항목 답을 받을 정책을 읽는다. 채팅 승인 레포면 trusted, 승인자가 준비된 서명 정책 레포면 signed다.
 * 정책 파일이 깨졌거나 서명 승인자가 없으면 항목으로 풀 수 없어 터미널 안내로 멈춘다
 */
function requireAnswerChannel(
  dir: string,
  target: AnswerGate,
): { kind: 'trusted' } | { kind: 'signed'; policy: Record<string, unknown> } {
  const approval = answerApproval(dir, target.gate.type, target.repo);
  if (approval.mode === 'trusted-chat') return { kind: 'trusted' };
  const blocked = answerTerminalGuidance(target.gate, target.repo, approval);
  if (blocked !== undefined || approval.mode !== 'signed') throw new InputError(blocked ?? '');
  return { kind: 'signed', policy: approval.policy ?? {} };
}

const REJECT_CHOICE = '거절';
/** 터미널의 `gate resolve --take-over`와 같은 답. 첫 줄이 이 글이면 넘겨받기로 읽는다 */
export const TAKE_OVER_CHOICE = '넘겨받기';

/** 주문을 사람이 넘겨받을 수 있는 게이트인지. 주문이 없거나 끝난 주문이면 선택지에 안 싣는다 */
function takeOverAvailable(store: ConductorStore, gate: Gate): boolean {
  const order = gate.orderId ? store.order(gate.orderId) : undefined;
  return order !== undefined && canTakeOver(order);
}

function isTakeOverAnswer(text: string | undefined): boolean {
  return text?.split('\n')[0]?.trim() === TAKE_OVER_CHOICE;
}

/** 세션 한도(rate-limit)와 재개 불가(resume) 게이트. 승인하면 새 워커를 띄우므로 앞 워커 터미널을 먼저 멈춘다 */
const RESUME_KINDS: ReadonlySet<string> = new Set(['rate-limit', 'resume']);

/**
 * 승인 전에 멈춰야 할 앞 워커. 오르카 워커이고 아직 거두지 않았을 때만 돌려준다.
 * 다른 런처의 워커는 멈출 터미널이 없고 거둔 워커는 이미 터미널이 닫혀 있다.
 * 앞선 답이 이 dispatch를 이미 멈췄으면 다시 부르지 않는다
 */
function resumeWorkerToStop(store: ConductorStore, gate: Gate): Worker | undefined {
  const kind = gate.payload?.kind;
  const workerId = gate.payload?.workerId;
  if (typeof kind !== 'string' || !RESUME_KINDS.has(kind) || typeof workerId !== 'string') return;
  const worker = store.worker(workerId);
  if (!worker || worker.kind !== 'orca-worktree' || worker.status === 'released') return;
  if (gate.stoppedWorker?.workerId === worker.id && gate.stoppedWorker.dispatch === worker.handle)
    return;
  return worker;
}

/**
 * 앞 워커의 오르카 dispatch를 멈춘다. 종료 코드가 0이 아니면(stop_unknown 포함) 오류로 끝나 게이트를 열어 둔다.
 * 멈췄는지 모르는 채로 승인하면 한도가 풀린 앞 워커와 새 워커가 같은 주문을 함께 진행할 수 있어서다
 */
async function stopResumeWorker(
  worker: Worker,
  gateId: string,
  env: NodeJS.ProcessEnv,
  run: CommandRunner = execRunner,
): Promise<StoppedWorker> {
  const handle = worker.handle;
  if (!handle || !SAFE_HANDLE.test(handle))
    throw new InputError(
      `${worker.id}의 오르카 dispatch를 알 수 없어 봇에서 멈출 수 없어요. ${stopCommandFor(worker)} 운영자 터미널에서 ${terminalAnswerCommand(gateId)}로 닫아 주세요`,
    );
  const orca = detectOrca(env);
  if (!orca) throw new Error('Orca CLI를 찾지 못해 앞 워커를 멈출 수 없어요');
  const args = ['orchestration', 'worker-stop', `--dispatch=${handle}`, '--json'];
  const r = await run(orca, args, { timeoutMs: ORCA_TIMEOUT_MS });
  if (r.code !== 0)
    throw new Error(`앞 워커를 멈추지 못해 게이트를 열어 뒀어요. ${failMessage(orca, args, r)}`);
  return { workerId: worker.id, dispatch: handle };
}

interface StoppedWorker {
  workerId: string;
  dispatch: string;
}

/**
 * 재개 게이트의 승인 답이면 앞 워커를 먼저 멈춘다. worker-stop은 외부 호출이라 잠금 밖에서 부른다.
 * 부르기 직전에 잠금 안에서 다시 맞춰 운영권을 잃었거나 게이트가 닫혔거나 바뀌었으면 멈추지 않는다.
 * 멈출 워커도 지금 기록으로 다시 고른다
 */
async function stopBeforeApprove(
  ctx: Ctx,
  gateId: string,
  recheck: () => { closed: Gate } | { current: { gate: Gate } },
): Promise<{ closed: Gate } | { stopped?: StoppedWorker }> {
  let toStop: Worker | undefined;
  const pre = await waitForDecisionLock(ctx);
  try {
    const checked = recheck();
    if ('closed' in checked) return { closed: checked.closed };
    toStop = resumeWorkerToStop(ctx.store, checked.current.gate);
  } finally {
    pre.release();
  }
  return toStop ? { stopped: await stopResumeWorker(toStop, gateId, ctx.env) } : {};
}

/**
 * 앞 워커를 멈춘 뒤 닫지 못한 오류에 멈춘 워커를 덧붙인다. 잡은 오류를 고치지 않고 cause로 감싼다.
 * InputError만 InputError로 감싸야 승인 서버가 그대로 보여도 되는 실패라는 약속이 유지된다
 */
function withStoppedWorker(e: unknown, stopped: StoppedWorker): Error {
  const message = `${errorMessage(e)}. 앞 워커 ${stopped.workerId}(dispatch ${stopped.dispatch})는 이미 멈췄어요`;
  return e instanceof InputError
    ? new InputError(message, { cause: e })
    : new Error(message, { cause: e });
}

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
  '선택지 버튼이나 자유 답은 답 본문을 그대로 워커에 전해요. 거절 버튼이나 첫 줄 "거절" 한 단어는 게이트를 거절로 닫고 다음 줄부터는 거절 이유로 남겨요. 넘겨받기 버튼이나 첫 줄 "넘겨받기"는 워커를 거두고 주문을 사람에게 넘겨요';
const SIGNED_ANSWER =
  '답 본문(선택지 글, 직접 쓴 답, 첫 줄 "거절"과 다음 줄 이유, 또는 "넘겨받기") 아래 마지막 줄에 "서명 <승인자-ID> <base64>"를 붙여 주세요. 서명할 문자열은 bot gate의 signing.messages나 --answer로 받은 signing.message예요. 답을 한 글자라도 바꾸면 서명이 안 맞아요';
const SIGNED_ANSWER_BUTTON =
  '서명 정책 레포라 버튼 답은 받지 않아요. 답 본문 아래 마지막 줄에 승인자 서명을 붙여 직접 답해 주세요';

/**
 * 서명 정책 레포에서 승인자가 서명할 문자열. 선택지마다 미리 만들어 두고 직접 쓴 답은 `--answer`로 받은 본문으로 만든다.
 * 거절은 `거절` 한 단어 답의 문자열이다. 이유를 붙이려면 이유까지 넣은 본문을 `--answer`로 넘겨 받는다
 */
function signingView(binding: string, choices: string[], answer: string | undefined) {
  return {
    format: '서명 <승인자-ID> <base64>',
    digest: 'sha256(답 본문, 앞뒤 공백 제거)',
    messages: Object.fromEntries(choices.map((c) => [c, answerApprovalMessage(binding, c)])),
    ...(answer !== undefined && answer.trim()
      ? { answer: answer.trim(), message: answerApprovalMessage(binding, answer) }
      : {}),
  };
}

/** `bot gate`가 처리 절차가 없는 게이트에 보여 줄 상태와 답 경로. answer를 주면 서명 정책 레포에서 그 답의 서명 문자열을 싣는다 */
export function answerGateView(ctx: Pick<Ctx, 'store'>, gateId: string, answer?: string) {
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
  const approval = answerApproval(ctx.store.dir, gate.type, repo);
  const kind = answerChannelKind(approval);
  const policyField = approval.mode === 'unreadable' ? {} : { approvalPolicy: approval.mode };
  if (kind === 'terminal') {
    const guidance = answerTerminalGuidance(gate, repo, approval)!;
    return {
      ...open,
      ...policyField,
      ...(approval.mode === 'signed' ? { approverReady: false, approverGap: approval.gap } : {}),
      guidance,
      ...(approval.mode === 'signed'
        ? { itemNotice: approverNotice(gate.type, repo, guidance) }
        : {}),
      terminal: {
        approved: terminalAnswerCommand(gate.id),
        rejected: `${terminalResolveCommand(gate.id, 'rejected')} --answer "<이유>"`,
      },
      channel: approvalChannel('terminal'),
    };
  }
  const { options, fromReason } = gateChoices(gate);
  const rejectOption = outcome?.option ?? REJECT_CHOICE;
  const takeOverOption = takeOverAvailable(ctx.store, gate) ? [TAKE_OVER_CHOICE] : [];
  const stop = resumeWorkerToStop(ctx.store, gate);
  const binding = answerBinding(ctx.store, target);
  const signed = kind === 'signed-answer';
  return {
    ...open,
    ...policyField,
    ...(signed ? { approverReady: true } : {}),
    channel: approvalChannel(kind),
    ...(stop ? { stopBeforeApprove: stopCommandFor(stop) } : {}),
    orcaItem: {
      binding,
      bindingPlacement: ORCA_BINDING_PLACEMENT,
      options: [...options, ...takeOverOption, rejectOption],
      fromReason,
      rejectOption,
      ...(takeOverOption.length ? { takeOverOption: TAKE_OVER_CHOICE } : {}),
      ...(outcome ? { rejectOutcome: outcome.text } : {}),
      buttonApproval: signed
        ? { enabled: false, diagnostic: SIGNED_ANSWER_BUTTON }
        : { enabled: true },
      answer: signed ? SIGNED_ANSWER : ITEM_ANSWER,
    },
    ...(signed
      ? {
          signing: signingView(binding, [...options, ...takeOverOption, REJECT_CHOICE], answer),
        }
      : {}),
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
  const channel = requireAnswerChannel(ctx.store.dir, target);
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
    signed: channel.kind === 'signed',
  });
  // 앞 워커를 멈추기 전에 서명부터 본다. 서명이 틀린 답으로 워커를 멈추면 게이트는 열린 채 워커만 서 버린다
  if (channel.kind === 'signed')
    verifyAnswerSignature(channel.policy, target.gate, target.repo, binding, read.signed!);
  const takingOver = read.decision === 'approved' && isTakeOverAnswer(read.text);
  if (takingOver && !takeOverAvailable(ctx.store, target.gate))
    throw new InputError('이 게이트의 주문은 넘겨받을 수 없는 상태예요');
  /** 잠금 안에서 운영권과 게이트, 정책, binding, 서명을 다시 맞춘다. 닫혔으면 닫힌 게이트를 돌려준다 */
  const recheck = () => {
    assertBotOwner(ctx.store.dir, caller);
    ctx.store.reload();
    const existing = ctx.store.snapshot.gates[gateId];
    if (existing?.status === 'resolved') return { closed: existing };
    const current = matchAnswerGate(ctx.store, gateId);
    const now = requireAnswerChannel(ctx.store.dir, current);
    if (now.kind !== channel.kind)
      throw new InputError(
        '답을 읽는 사이 레포의 승인 정책이 바뀌었어요. 새 질문을 단 뒤 다시 답을 받아 주세요',
      );
    if (answerBinding(ctx.store, current) !== binding)
      throw new InputError(
        '게이트 사유나 담당 워커가 바뀌었어요. 새 질문을 단 뒤 다시 답을 받아 주세요',
      );
    // 그사이 승인자 표에서 빠졌으면 닫지 않는다
    if (now.kind === 'signed')
      verifyAnswerSignature(now.policy, current.gate, current.repo, binding, read.signed!);
    return { current };
  };
  let stopped: StoppedWorker | undefined;
  if (read.decision === 'approved' && !takingOver && resumeWorkerToStop(ctx.store, target.gate)) {
    const pre = await stopBeforeApprove(ctx, gateId, recheck);
    if ('closed' in pre) return closedView(pre.closed);
    stopped = pre.stopped;
  }
  const lock = await waitForDecisionLock(ctx);
  try {
    // 멈춘 사실은 아래 확인보다 먼저 남긴다. 닫지 못해도 다음 답이 같은 dispatch를 다시 멈추지 않는다
    if (stopped) {
      ctx.store.reload();
      if (ctx.store.snapshot.gates[gateId])
        ctx.store.append({
          type: 'gate-worker-stopped',
          at: ctx.store.timestamp(),
          gateId,
          stopped: { ...stopped, at: ctx.store.timestamp() },
        });
    }
    let checked: ReturnType<typeof recheck>;
    try {
      checked = recheck();
    } catch (e) {
      throw stopped ? withStoppedWorker(e, stopped) : e;
    }
    if (checked.closed)
      return {
        ...closedView(checked.closed),
        ...(stopped ? { stoppedWorker: stopped } : {}),
      };
    const current = checked.current;
    const { source } = read;
    const record = read.signed
      ? { decisionBy: read.signed.signer, decisionSource: source }
      : {
          decisionBy: `trusted-item:${source.botId}:${source.chatId}`,
          decisionSource: source,
          decisionVia: {
            kind: 'trusted-item' as const,
            botId: source.botId,
            chatId: source.chatId,
            item: source.item,
            question: source.question,
            answer: source.answer,
          },
        };
    if (takingOver) {
      const taken = await takeOver(
        ctx.store,
        current.gate.orderId!,
        launchersFor(ctx, ctx.env).launchers,
        { gateId, ...(read.text ? { answer: read.text } : {}), record },
      );
      const gate = ctx.store.snapshot.gates[gateId]!;
      return {
        ...botDecisionStatus(gate),
        ...(gate.answer !== undefined ? { answer: gate.answer } : {}),
        takenOver: taken.order.id,
        closedGates: taken.closedGates.map((g) => g.id),
        warnings: taken.warnings,
        errors: taken.errors,
      };
    }
    const cancelled =
      read.decision === 'rejected' ? rejectOutcome(ctx.store, current.gate)?.cancelledOrders : [];
    const { closed, delivered } = await closeAndDeliver(ctx, gateId, read.decision, {
      defer: true,
      ...(read.text !== undefined ? { answer: read.text } : {}),
      ...record,
    });
    const gate = ctx.store.snapshot.gates[gateId] ?? closed;
    return {
      ...botDecisionStatus(gate),
      ...(read.text !== undefined ? { answer: read.text } : {}),
      ...(cancelled?.length ? { cancelledOrders: cancelled } : {}),
      ...(stopped ? { stoppedWorker: stopped } : {}),
      errors: delivered.errors,
    };
  } finally {
    lock.release();
  }
}
