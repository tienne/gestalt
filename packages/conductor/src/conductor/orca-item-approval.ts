import { isPlainObject } from '#core/core/json-file.js';
import { reviewApprovalScope, type BotGate } from './bot-approval.js';
import type { BotOwner } from './bot-owner.js';
import { detectOrca, execRunner, type CommandRunner } from './launcher.js';
import { ORCA_APPROVAL_UNAVAILABLE } from './orca-approval-attestation.js';
import type { OrcaItemSource } from './types.js';

export const ORCA_ITEM_BINDING = 'gestalt/orca-item/v1';
/** 운영권 작업을 묻는 질문의 binding 머리. 게이트 질문과 같은 항목에 달려도 더 새 질문으로 센다 */
export const ORCA_OPS_BINDING = 'gestalt/orca-ops/v1';
/** 질문 재료에 함께 싣는 binding 자리 안내. 답을 읽을 때 맥락 글의 마지막 줄만 binding으로 보므로 질문을 다는 쪽이 이걸 지켜야 한다 */
export const ORCA_BINDING_PLACEMENT =
  'binding 줄은 맥락 글의 맨 끝 줄에 앞뒤 글자 없이 그대로 넣어요. 그 뒤에 줄을 더 달면 질문으로 받지 않아요';

/**
 * 질문에 그대로 실을 한 줄. 게이트를 다시 열거나 PR HEAD가 바뀌면 값이 달라져 옛 질문의 답이 안 맞는다.
 * scope는 decisionTarget 해시다. 질문 뒤 워커나 주문 범위, payload가 바뀌어도 옛 질문의 답이 안 맞게 한다
 */
export function itemBinding(
  target: BotGate,
  scope: string,
  head: string | undefined,
  base?: string,
): string {
  const { gate, repo, ref } = target;
  const review =
    gate.type === 'review-manual-switch' ? reviewApprovalScope(ref, head, base) : undefined;
  return JSON.stringify([
    ORCA_ITEM_BINDING,
    gate.id,
    gate.type,
    gate.openedAt,
    repo.toLowerCase(),
    ...(review
      ? [review.ref, review.head, review.base]
      : gate.type === 'merge'
        ? [ref ?? '', head ?? '']
        : []),
    scope,
  ]);
}

export interface OrcaItemEvent {
  id: string;
  kind: string;
  actor: Record<string, unknown>;
  data: Record<string, unknown>;
}

export interface OrcaItemShow {
  item: { uid: string; number: number; botId: string; chatId: string };
  events: OrcaItemEvent[];
}

export function parseItemShow(value: unknown): OrcaItemShow {
  const fail = () => new Error('Orca 항목을 읽을 수 없어요');
  if (!isPlainObject(value) || !isPlainObject(value['item']) || !Array.isArray(value['events']))
    throw fail();
  const item = value['item'];
  const owner = item['owner'];
  const chat = item['chat'];
  if (
    typeof item['uid'] !== 'string' ||
    typeof item['number'] !== 'number' ||
    !isPlainObject(owner) ||
    typeof owner['botId'] !== 'string' ||
    !isPlainObject(chat) ||
    typeof chat['id'] !== 'string'
  )
    throw fail();
  const events = value['events'].flatMap((row: unknown): OrcaItemEvent[] =>
    isPlainObject(row) &&
    typeof row['id'] === 'string' &&
    typeof row['kind'] === 'string' &&
    isPlainObject(row['actor']) &&
    isPlainObject(row['data'])
      ? [{ id: row['id'], kind: row['kind'], actor: row['actor'], data: row['data'] }]
      : [],
  );
  return {
    item: { uid: item['uid'], number: item['number'], botId: owner['botId'], chatId: chat['id'] },
    events,
  };
}

/** 항목을 만들고 바꾸고 닫는 Orca 호출 하나의 시간 상한 */
export const ORCA_ITEM_CALL_TIMEOUT_MS = 10_000;

/**
 * Orca `--json` 응답 봉투. 읽지 못한 응답(unreadable)과 Orca가 ok:false로 답한 응답(error)을 가른다.
 * 앞쪽은 응답이 없거나 끊긴 것이라 다시 부를 수 있고 뒤쪽은 Orca가 판단한 결과다
 */
export type OrcaEnvelope =
  | { kind: 'ok'; result: unknown }
  | { kind: 'unreadable' }
  | { kind: 'error'; code?: string; message?: string };

export function parseOrcaEnvelope(r: { code: number; stdout: string }): OrcaEnvelope {
  let body: unknown;
  try {
    body = JSON.parse(r.stdout);
  } catch {
    return { kind: 'unreadable' };
  }
  if (r.code === 0 && isPlainObject(body) && body['ok'] === true)
    return { kind: 'ok', result: body['result'] };
  const error = isPlainObject(body) && isPlainObject(body['error']) ? body['error'] : {};
  return {
    kind: 'error',
    ...(typeof error['code'] === 'string' ? { code: error['code'] } : {}),
    ...(typeof error['message'] === 'string' ? { message: error['message'] } : {}),
  };
}

/** 봇 채팅의 말 대신 Orca가 저장한 항목을 직접 읽는다 */
export async function readOrcaItem(
  item: number,
  env: NodeJS.ProcessEnv,
  cli: { command: string; run: CommandRunner } | undefined = orcaCli(env),
): Promise<OrcaItemShow> {
  if (!cli) throw new Error('Orca CLI에서 항목을 확인해야 해요');
  const reply = parseOrcaEnvelope(
    await cli.run(
      cli.command,
      ['bot', 'item', 'show', String(item), '--environment', 'local', '--json'],
      { timeoutMs: 5000 },
    ),
  );
  if (reply.kind === 'unreadable') throw new Error('Orca 항목을 읽을 수 없어요');
  if (reply.kind === 'error') throw new Error(`Orca 항목 ${item}을 찾지 못했어요`);
  return parseItemShow(reply.result);
}

function orcaCli(env: NodeJS.ProcessEnv) {
  const command = detectOrca(env);
  return command ? { command, run: execRunner } : undefined;
}

export class OrcaContractError extends Error {
  constructor() {
    super(`Orca 답에 승인자 서명이 없어요. ${ORCA_APPROVAL_UNAVAILABLE}`);
  }
}

/** `data.ask`는 있는데 아는 모양이 아니다. binding을 읽을 자리를 모르므로 질문으로도, 질문이 아닌 댓글로도 보지 않는다 */
const ASK_UNREADABLE = Symbol('ask-unreadable');

/**
 * binding을 찾을 맥락 글. Orca 1.4.324는 `data.text` 끝에 질문 문구와 선택지를 덧붙이고 맥락 글은 `data.ask.context`에
 * 따로 둔다. 맥락 없이 질문만 달면 `context` 칸이 없다. `ask`가 없는 옛 모양은 `data.text`가 맥락 글이다
 */
function questionContext(e: OrcaItemEvent): string | undefined | typeof ASK_UNREADABLE {
  if (!Object.hasOwn(e.data, 'ask')) {
    const text = e.data['text'];
    return typeof text === 'string' ? text : undefined;
  }
  const ask = e.data['ask'];
  if (!isPlainObject(ask)) return ASK_UNREADABLE;
  const questions = ask['questions'];
  if (
    !Array.isArray(questions) ||
    questions.length === 0 ||
    !questions.every((q) => isPlainObject(q) && typeof q['prompt'] === 'string')
  )
    return ASK_UNREADABLE;
  if (!Object.hasOwn(ask, 'context')) return undefined;
  return typeof ask['context'] === 'string' ? ask['context'] : ASK_UNREADABLE;
}

/**
 * 맥락 글의 마지막 비지 않은 줄. binding은 이 줄에서만 읽는다. 맥락 글 중간에는 워커가 쓴 사유와 초안 본문이 실려서
 * 거기 심은 binding 줄을 질문으로 받으면 다른 게이트나 운영권 작업의 승인으로 쓰일 수 있다
 */
function bindingLine(e: OrcaItemEvent): string | undefined {
  const context = questionContext(e);
  if (typeof context !== 'string') return undefined;
  return context
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1);
}

/** 답을 받을 질문 뒤에 달린 댓글이 다른 질문인지. 모양을 못 읽는 질문도 더 새 질문으로 세야 옛 질문의 답이 승인으로 쓰이지 않는다 */
function asksAgain(e: OrcaItemEvent): boolean {
  if (questionContext(e) === ASK_UNREADABLE) return true;
  const last = bindingLine(e);
  return (
    last !== undefined && (last.includes(ORCA_ITEM_BINDING) || last.includes(ORCA_OPS_BINDING))
  );
}

const QUESTION_TEXT_MISSING =
  '질문 이벤트에 data.text가 없어요. Orca 응답 모양이 바뀌었을 수 있어요. 운영자 터미널에서 닫아 주세요';
const QUESTION_ASK_UNREADABLE =
  '질문 이벤트의 data.ask를 읽을 수 없어요. Orca 응답 모양이 바뀌었을 수 있어요. 운영자 터미널에서 닫아 주세요';

const DECISIONS: Record<string, 'approved' | 'rejected'> = {
  승인: 'approved',
  approved: 'approved',
  거절: 'rejected',
  rejected: 'rejected',
};

interface ItemDecision {
  decision: 'approved' | 'rejected';
  source: OrcaItemSource;
}

interface MatchedItemAnswer {
  question: OrcaItemEvent;
  answer: OrcaItemEvent;
  text: string;
  source: OrcaItemSource;
}

/**
 * 답이 운영 봇의 항목에서 binding 줄을 단 마지막 질문 뒤에 사람이 단 댓글인지 본다. 본문 해석은 부르는 쪽이 한다
 */
function matchItemAnswer(
  input: {
    show: OrcaItemShow;
    owner: BotOwner;
    item: number;
    question: string;
    answer: string;
    binding: string;
  },
  notQuestion: string,
): MatchedItemAnswer {
  const { show, owner, binding } = input;
  if (show.item.number !== input.item) throw new Error('요청한 Orca 항목이 아니에요');
  if (show.item.botId !== owner.botId || show.item.chatId !== owner.chatId)
    throw new Error('운영 봇 채팅이 만든 Orca 항목이 아니에요');
  const qi = show.events.findIndex((e) => e.id === input.question);
  const ai = show.events.findIndex((e) => e.id === input.answer);
  if (qi < 0 || ai < 0) throw new Error('질문이나 답 이벤트를 Orca 항목에서 찾지 못했어요');
  const question = show.events[qi]!;
  const answer = show.events[ai]!;
  // 지정한 질문이 이 봇의 댓글인데 글이나 ask를 못 읽으면 binding 불일치가 아니라 Orca 응답 모양이 어긋난 것이라 따로 알린다.
  // 질문과 답 사이를 훑는 자리는 글 없는 댓글을 그냥 넘겨야 해서 여기서만 본다
  if (
    question.kind === 'commented' &&
    question.actor['kind'] === 'bot' &&
    question.actor['botId'] === owner.botId
  ) {
    if (typeof question.data['text'] !== 'string') throw new Error(QUESTION_TEXT_MISSING);
    if (questionContext(question) === ASK_UNREADABLE) throw new Error(QUESTION_ASK_UNREADABLE);
  }
  if (
    question.kind !== 'commented' ||
    question.actor['kind'] !== 'bot' ||
    question.actor['botId'] !== owner.botId ||
    question.actor['chatId'] !== owner.chatId ||
    bindingLine(question) !== binding
  )
    throw new Error(notQuestion);
  if (ai <= qi) throw new Error('질문보다 먼저 남은 답이에요');
  if (
    show.events
      .slice(qi + 1, ai)
      .some((e) => e.kind === 'commented' && e.actor['kind'] !== 'owner' && asksAgain(e))
  )
    throw new Error('더 새 질문이 있어요. 마지막 질문에 단 답만 받아요');
  if (answer.kind !== 'commented' || answer.actor['kind'] !== 'owner')
    throw new Error('사람이 Orca 화면에서 단 답이 아니에요');
  return {
    question,
    answer,
    text: typeof answer.data['text'] === 'string' ? answer.data['text'] : '',
    source: {
      kind: 'orca-item',
      botId: owner.botId,
      chatId: owner.chatId,
      item: show.item.number,
      itemUid: show.item.uid,
      question: question.id,
      answer: answer.id,
    },
  };
}

/**
 * 답이 운영 봇의 항목에서 이 게이트를 묻는 마지막 질문에 사람이 단 것인지 본다.
 * 호출한 쪽에서 승인 근거를 정한다. 서명 정책 레포에서는 button 결과만으로 승인하지 않는다(owner 행은 같은 OS 사용자가 쓸 수 있다).
 * 채팅 승인 레포는 운영 채팅을 믿는 범위를 항목 답까지 넓혀 button 결과로도 닫는다.
 */
export function readItemDecision(input: {
  show: OrcaItemShow;
  owner: BotOwner;
  item: number;
  question: string;
  answer: string;
  binding: string;
  /** binding이 안 맞을 때 낼 말. 기본은 게이트 질문용이다 */
  notQuestion?: string;
}): ItemDecision & ({ kind: 'signed'; signer: string; signature: string } | { kind: 'button' }) {
  const { question, answer, text, source } = matchItemAnswer(
    input,
    input.notQuestion ?? '지금 게이트와 PR HEAD를 묻는 운영 봇의 질문이 아니에요',
  );
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const decision =
    lines[0] !== undefined && Object.hasOwn(DECISIONS, lines[0]) ? DECISIONS[lines[0]] : undefined;
  if (!decision || lines.length > 2) throw new Error('승인이나 거절로 읽을 수 없는 답이에요');
  const reply: ItemDecision = { decision, source };
  // answers는 Orca가 답을 저장할 때 Needs you 질문으로 채운다. 버튼과 직접 답이 같은 모양으로 저장된다
  const answers = answer.data['answers'];
  if (answers !== undefined && answers !== question.id)
    throw new Error('Orca에 기록된 답의 질문이 달라요');
  if (lines.length === 1) {
    if (answers !== question.id)
      throw new Error('Orca가 이 질문의 답으로 기록하지 않았어요. Needs you 질문에 답해 주세요');
    return { ...reply, kind: 'button' };
  }
  const signed = /^(?:서명\s+)?(\S+)\s+([A-Za-z0-9+/]{86}==)$/.exec(lines[1]!);
  if (!signed) throw new Error('서명 줄은 "서명 <승인자-ID> <base64>" 꼴이어야 해요');
  return {
    ...reply,
    kind: 'signed',
    signer: signed[1]!,
    signature: signed[2]!,
  };
}

/** 항목 답 본문의 최대 길이. 워커에 그대로 전하는 글이라 긴 답은 운영자 터미널로 넘긴다 */
export const ITEM_ANSWER_MAX = 2000;

/** 거절로 읽는 한 줄 답. 버튼의 거절 선택지는 부르는 쪽이 따로 넘긴다 */
const REJECT_WORDS = new Set(['거절', 'rejected']);
/** 첫 줄이 거절로 시작하지만 거절 한 단어가 아닌 답. 거절인지 거절이라는 말을 담은 답인지 갈리지 않는다 */
const REJECT_LIKE = /^(?:거절|rejected)(?:[\s:：,.(]|$)/iu;

/** 서명 정책 레포의 항목 답 끝 줄. 자유 답의 끝 줄과 헷갈리지 않게 `서명` 접두어를 꼭 받는다 */
const ANSWER_SIGNATURE_LINE = /^서명\s+(\S+)\s+([A-Za-z0-9+/]{86}==)$/;

/** 서명한 항목 답의 본문과 서명. body는 서명 줄을 뺀 답 전문이라 서명 대상 다이제스트를 여기서 만든다 */
export interface ItemAnswerSignature {
  body: string;
  signer: string;
  signature: string;
}

export type ItemAnswerRead = (
  | { decision: 'approved'; text: string; source: OrcaItemSource }
  | { decision: 'rejected'; text?: string; source: OrcaItemSource }
) & { signed?: ItemAnswerSignature };

/**
 * 처리 절차가 없는 게이트의 질문에 사람이 단 답 본문을 읽는다. 첫 줄이 거절 버튼 글이나 `거절`, `rejected` 한 단어면
 * 거절이고 다음 줄부터는 거절 이유다. 그 밖의 답은 승인이며 본문을 그대로 돌려준다. 사유의 번호 선택지는 `(1)`로 시작해서
 * 글에 거절이 들어 있어도 승인 답이다.
 * Orca가 이 질문의 답으로 기록한 댓글만 받는다. 같은 항목의 다른 댓글이나 다른 질문에 단 답은 받지 않는다
 */
export function readItemAnswer(input: {
  show: OrcaItemShow;
  owner: BotOwner;
  item: number;
  question: string;
  answer: string;
  binding: string;
  rejectOption: string;
  /** 서명 정책 레포면 true. 끝 줄의 `서명 <승인자-ID> <base64>`를 떼어 돌려주고 나머지를 답 본문으로 읽는다 */
  signed?: boolean;
}): ItemAnswerRead {
  const { question, answer, text, source } = matchItemAnswer(
    input,
    '지금 게이트의 사유를 묻는 운영 봇의 질문이 아니에요',
  );
  if (answer.data['answers'] !== question.id)
    throw new Error('Orca가 이 질문의 답으로 기록하지 않았어요. Needs you 질문에 답해 주세요');
  let body = text.trim();
  let signed: ItemAnswerSignature | undefined;
  if (input.signed) {
    const lines = body.split('\n');
    const sig = ANSWER_SIGNATURE_LINE.exec(lines.at(-1)!.trim());
    if (!sig)
      throw new Error(
        '서명 정책 레포의 답은 첫 줄에 답, 마지막 줄에 "서명 <승인자-ID> <base64>"를 적어야 해요',
      );
    body = lines.slice(0, -1).join('\n').trim();
    signed = { body, signer: sig[1]!, signature: sig[2]! };
  }
  if (!body) throw new Error('답 본문이 비어 있어요');
  if (body.length > ITEM_ANSWER_MAX)
    throw new Error(
      `답 본문은 ${ITEM_ANSWER_MAX}자 안이어야 해요. 긴 답은 운영자 터미널의 gate resolve --answer로 넘겨 주세요`,
    );
  const [first = '', ...rest] = body.split('\n');
  const head = first.trim();
  if (REJECT_WORDS.has(head) || head === input.rejectOption) {
    const why = rest.join('\n').trim();
    return {
      decision: 'rejected',
      ...(why ? { text: why } : {}),
      source,
      ...(signed ? { signed } : {}),
    };
  }
  if (REJECT_LIKE.test(head))
    throw new Error(
      '거절하려면 거절 버튼을 누르거나 첫 줄에 거절만 쓰고 이유는 다음 줄부터 써 주세요. 거절 없이 답을 전하려면 첫 줄을 거절로 시작하지 말아 주세요',
    );
  return { decision: 'approved', text: body, source, ...(signed ? { signed } : {}) };
}
