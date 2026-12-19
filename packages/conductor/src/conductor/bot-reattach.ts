import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { errorMessage } from '#core/core/errors.js';
import { isPlainObject } from '#core/core/json-file.js';
import { answerGateView, isAnswerGate } from './bot-answer.js';
import { botGateView, waitForDecisionLock } from './bot-decision.js';
import {
  attachGateItem,
  cleanupRecord,
  closeLinkedItem,
  gateItemLinks,
  isCleaned,
  priorAttempts,
  type DoneResult,
  type OrcaCli,
} from './bot-item-cleanup.js';
import { oneLine } from './bot-needs-you.js';
import { assertBotOwner, type BotOwner } from './bot-owner.js';
import { chatOffer } from './chat-approval.js';
import { detectOrca, execRunner, type CommandRunner } from './launcher.js';
import {
  ORCA_ITEM_BINDING,
  ORCA_ITEM_CALL_TIMEOUT_MS,
  ORCA_OPS_BINDING,
  parseOrcaEnvelope,
} from './orca-item-approval.js';
import type { Ctx } from './run-context.js';
import { DRAFT_VIEW_MAX } from './slack.js';
import {
  BOT_ANSWER_GATE_TYPES,
  BOT_GATE_TYPES,
  type Gate,
  type GateItemCleanup,
  type GateType,
} from './types.js';

const ASK_MAX = 139;
const STALE_REASON = '운영 채팅이 바뀌어 새 채팅 항목으로 질문을 옮겨요';
const OTHER_BOT_ITEM =
  '다른 봇의 항목이라 닫지 않았어요. 게이트가 닫히면 그 봇 채팅의 item-cleanup이 닫아요';

/** Needs you 질문 한 줄. Orca는 140자 안의 물음표로 끝나는 한 줄만 받는다 */
const ASKS: Partial<Record<GateType, string>> = {
  merge: '이 PR을 머지할까요?',
  'file-overlap': '같은 파일을 고치는 주문을 이어서 진행할까요?',
  'review-manual-switch': '답글만 달린 PR을 다시 리뷰할까요?',
  'deploy-request': '고정한 범위로 배포할까요?',
  'slack-post': '이 초안을 슬랙에 올릴까요?',
  'no-procedure': '이 자리를 어떻게 처리할까요?',
  interview: '인터뷰 질문에 어떻게 답할까요?',
};

/** 두 뷰(`botGateView`, `answerGateView`)에서 질문을 다는 데 쓰는 칸만 읽는다 */
interface QuestionView {
  channel?: { kind: string };
  approvalPolicy?: string;
  title?: string;
  pr?: string;
  reason?: string;
  refs?: string[];
  evidence?: { head?: string };
  draft?: { channel: string; text?: string; truncated?: boolean; file?: string; changed?: true };
  rejectOutcome?: string;
  stopBeforeApprove?: string;
  messages?: { approved: string; rejected: string };
  /** 서명 정책 레포 답 게이트의 선택지별 서명 문자열 */
  signing?: { messages: Record<string, string> };
  /** 서명 정책 레포인데 승인자가 없을 때 항목에 실을 이유와 등록 방법 */
  itemNotice?: { reason: string; register: string[]; policyPath: string };
  orcaItem?: {
    binding: string;
    options: string[];
    buttonApproval: { enabled: boolean };
    answer: string;
  };
}

type ItemSource = 'pr-link' | 'added';

export interface ReattachEntry {
  gateId: string;
  type: GateType;
  /** noticed는 질문 없이 승인자 등록 안내만 항목 맥락 글로 단 것이다. 게이트는 터미널에서 닫는다 */
  status: 'asked' | 'noticed' | 'planned' | 'skipped' | 'failed';
  item?: number;
  source?: ItemSource;
  channel?: string;
  detail?: string;
}

export interface StaleItem {
  gateId: string;
  item: number;
  chatId: string;
  detail: string;
}

export interface ReattachResult {
  gates: ReattachEntry[];
  /** 옛 채팅에서 닫은 항목 */
  closed: number[];
  /** 옛 채팅에서 닫지 못한 항목. 운영자가 Orca에서 직접 닫거나 그대로 둔다 */
  staleItems: StaleItem[];
  dryRun?: true;
}

const hereLink = (gate: Gate, caller: BotOwner) =>
  gateItemLinks(gate).some((l) => l.botId === caller.botId && l.chatId === caller.chatId);

/** 이 채팅 밖에 남은 연결. 정리 기록이 이미 있으면 뺀다 */
const staleLinks = (gate: Gate, caller: BotOwner) =>
  gateItemLinks(gate).filter(
    (l) =>
      !(l.botId === caller.botId && l.chatId === caller.chatId) &&
      !isCleaned(gate.itemCleanup?.[`${l.botId}:${l.item}`]),
  );

const SHARED_ITEM =
  '다른 열린 게이트가 아직 이 항목을 쓰고 있어 남겼어요. 그 게이트는 이 채팅 항목으로 아직 옮기지 않은 상태예요. ' +
  '그 게이트가 옮겨 가거나 이 항목을 쓰는 게이트가 모두 닫히면 닫아요';

/**
 * 이 게이트 말고 같은 옛 항목을 쓰는 열린 게이트 가운데 아직 이 채팅 항목이 없는 것이 있는지.
 * 그 게이트의 질문과 연결이 그 항목에 남아 있어 닫으면 그 게이트의 승인 대기가 끊긴다. moved는 곧 옮길 게이트다
 */
function sharedWithUnmoved(
  snapshot: { gates: Record<string, Gate> },
  caller: BotOwner,
  gateId: string,
  key: string,
  moved: Set<string> = new Set(),
): boolean {
  return Object.values(snapshot.gates).some(
    (g) =>
      g.id !== gateId &&
      g.status === 'open' &&
      !moved.has(g.id) &&
      !hereLink(g, caller) &&
      gateItemLinks(g).some((l) => `${l.botId}:${l.item}` === key),
  );
}

/**
 * 닫기 직전에 잠금 안에서 다시 읽고 판정한다. 앞 항목의 show와 done을 기다리는 사이 다른 명령이
 * 이 옛 항목을 다른 게이트에 연결했을 수 있다. Orca 호출은 잠금 밖이라 그 뒤의 연결까지 막지는 못한다
 */
async function sharedNow(ctx: Ctx, caller: BotOwner, gateId: string, key: string) {
  const lock = await waitForDecisionLock(ctx);
  try {
    assertBotOwner(ctx.store.dir, caller);
    ctx.store.reload();
    return sharedWithUnmoved(ctx.store.snapshot, caller, gateId, key);
  } finally {
    lock.release();
  }
}

/** 운영 봇이 항목으로 닫을 수 있는 열린 게이트 가운데 아직 지금 채팅 항목이 없는 것 */
function reattachTargets(ctx: Ctx, caller: BotOwner): Gate[] {
  return Object.values(ctx.store.snapshot.gates).filter(
    (g) =>
      g.status === 'open' &&
      (BOT_GATE_TYPES.includes(g.type) || BOT_ANSWER_GATE_TYPES.includes(g.type)) &&
      !hereLink(g, caller),
  );
}

async function orcaJson(cli: OrcaCli, args: string[]): Promise<Record<string, unknown>> {
  const reply = parseOrcaEnvelope(
    await cli.run(cli.command, [...args, '--environment', 'local', '--json'], {
      timeoutMs: ORCA_ITEM_CALL_TIMEOUT_MS,
    }),
  );
  const what = args.slice(0, 3).join(' ');
  if (reply.kind === 'unreadable') throw new Error(`Orca 응답을 읽지 못했어요: ${what}`);
  if (reply.kind === 'error') {
    const message = reply.message ? oneLine(reply.message) : '';
    throw new Error(`Orca가 ${what}을 거절했어요${message ? `: ${message}` : ''}`);
  }
  return isPlainObject(reply.result) ? reply.result : {};
}

/** `item add` 응답에서 번호를 찾는다. 응답 모양을 실환경에서 확인하지 않아 두 자리를 다 본다 */
function addedNumber(result: Record<string, unknown>): number {
  const item = isPlainObject(result['item']) ? result['item'] : result;
  const n = item['number'];
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0)
    throw new Error('Orca가 만든 항목 번호를 읽지 못했어요');
  return n;
}

/**
 * 질문을 달 항목을 고른다. PR이 걸린 게이트는 이 채팅에서 그 PR을 다루는 열린 항목 가운데 가장 최근 것을 쓰고
 * 없으면 새로 만든다. 다른 열린 게이트가 이미 쓰는 항목은 고르지 않는다. 새 질문 묶음이 답하지 않은 앞 질문을 대신해서다
 */
async function pickItem(
  cli: OrcaCli,
  gate: Gate,
  view: QuestionView,
  taken: Set<number>,
): Promise<{ item: number; source: ItemSource }> {
  if (view.pr) {
    const listed = await orcaJson(cli, ['bot', 'item', 'list', '--here', '--link', view.pr]);
    const rows = Array.isArray(listed['items']) ? listed['items'] : [];
    for (const row of rows) {
      const n = isPlainObject(row) ? row['number'] : undefined;
      if (typeof n === 'number' && !taken.has(n)) return { item: n, source: 'pr-link' };
    }
  }
  const title = oneLine(`${ASKS[gate.type] ?? gate.type} ${view.title ?? gate.orderId}`, ASK_MAX);
  const added = await orcaJson(cli, [
    'bot',
    'item',
    'add',
    '--title',
    title,
    ...(view.pr ? ['--link', view.pr] : []),
  ]);
  return { item: addedNumber(added), source: 'added' };
}

function quotedView(view: QuestionView): QuestionView {
  return {
    ...view,
    ...(view.title ? { title: quoteBindings(view.title) } : {}),
    ...(view.reason ? { reason: quoteBindings(view.reason) } : {}),
    ...(view.refs ? { refs: view.refs.map(quoteBindings) } : {}),
    ...(view.draft?.text ? { draft: { ...view.draft, text: quoteBindings(view.draft.text) } } : {}),
  };
}

/** 워커나 외부 입력에서 온 글의 줄 가운데 binding처럼 보이는 줄을 인용으로 바꿔 질문 binding과 헷갈리지 않게 한다 */
function quoteBindings(text: string): string {
  return text
    .split('\n')
    .map((l) => (l.includes(ORCA_ITEM_BINDING) || l.includes(ORCA_OPS_BINDING) ? `> ${l}` : l))
    .join('\n');
}

/** 맥락 글. binding은 맨 끝 줄에 앞뒤 글자 없이 넣어야 항목 답을 받는다. 안내만 다는 글은 binding이 없다 */
function contextText(gate: Gate, rawView: QuestionView, binding?: string): string {
  const view = quotedView(rawView);
  const out = [`게이트 ${gate.id} (${gate.type}), 주문 ${gate.orderId}`];
  if (view.title) out.push(`제목: ${view.title}`);
  if (view.pr)
    out.push(`PR: ${view.pr}${view.evidence?.head ? ` (HEAD ${view.evidence.head})` : ''}`);
  if (view.reason) out.push('', view.reason);
  if (view.refs?.length) out.push('', ...view.refs.map((r) => `- ${r}`));
  if (view.draft) {
    out.push('', `슬랙 초안 (${view.draft.channel})`);
    if (view.draft.changed) out.push('초안 파일이 바뀌어 본문을 싣지 않았어요');
    // 승인하면 잘린 뒷부분까지 그대로 올라가서 운영자가 못 본 본문이 있다는 걸 본문보다 먼저 보인다
    else if (view.draft.truncated)
      out.push(
        `본문이 ${DRAFT_VIEW_MAX}자를 넘어 앞 ${DRAFT_VIEW_MAX}자만 실었어요. 뒷부분은 여기 보이지 않으니 초안 파일(${view.draft.file ?? '경로 없음'})을 읽은 뒤 답해 주세요`,
        view.draft.text ?? '',
        '(이하 생략)',
      );
    else out.push(view.draft.text ?? '');
  }
  if (view.rejectOutcome) out.push('', `거절하면: ${view.rejectOutcome}`);
  if (view.stopBeforeApprove) out.push(`승인하면 앞 워커를 먼저 멈춰요: ${view.stopBeforeApprove}`);
  if (view.messages)
    out.push(
      '',
      '서명할 문자열',
      `승인: ${view.messages.approved}`,
      `거절: ${view.messages.rejected}`,
    );
  if (view.signing)
    out.push(
      '',
      '서명할 문자열 (직접 쓴 답이나 이유를 붙인 거절은 bot gate --answer로 받아요)',
      ...Object.entries(view.signing.messages).map(([choice, m]) => `${choice}: ${m}`),
    );
  if (view.itemNotice)
    out.push(
      '',
      `봇에서는 이 게이트를 닫을 수 없어요. ${view.itemNotice.reason}`,
      '승인자 키 만들기',
      ...view.itemNotice.register.map((c) => `- ${c}`),
      `공개키 PEM을 넣을 자리: ${view.itemNotice.policyPath}`,
    );
  if (view.orcaItem) out.push('', `답하는 방법: ${view.orcaItem.answer}`);
  if (binding) out.push('', binding);
  return out.join('\n');
}

/**
 * 승인자가 없는 서명 정책 게이트의 항목에 이유와 등록 방법만 단다. 질문(--ask)을 달지 않아 답으로 닫히지 않는다.
 * Orca는 질문 없는 needs-you를 받는다(`bot item set --help`)
 */
async function noticeOnItem(
  cli: OrcaCli,
  dir: string,
  gate: Gate,
  item: number,
  view: QuestionView,
) {
  const file = join(dir, `${gate.id}.md`);
  writeFileSync(file, contextText(gate, view));
  await orcaJson(cli, [
    'bot',
    'item',
    'set',
    String(item),
    '--status',
    'needs-you',
    '--comment-file',
    file,
  ]);
}

async function askOnItem(
  cli: OrcaCli,
  dir: string,
  gate: Gate,
  item: number,
  view: QuestionView,
  orcaItem: NonNullable<QuestionView['orcaItem']>,
) {
  const file = join(dir, `${gate.id}.md`);
  writeFileSync(file, contextText(gate, view, orcaItem.binding));
  const options = orcaItem.buttonApproval.enabled ? orcaItem.options : [];
  await orcaJson(cli, [
    'bot',
    'item',
    'set',
    String(item),
    '--status',
    'needs-you',
    '--comment-file',
    file,
    '--ask',
    ASKS[gate.type] ?? '어떻게 할까요?',
    ...options.flatMap((o) => ['--option', o]),
  ]);
}

async function gateView(ctx: Ctx, caller: BotOwner, gate: Gate): Promise<QuestionView> {
  if (isAnswerGate(gate)) return answerGateView(ctx, gate.id);
  return await botGateView(ctx, caller, gate.id);
}

const SKIP_CHANNELS = new Set(['terminal', 'unavailable']);

/** 질문이나 등록 안내를 달 게이트인지. 미리보기와 실제 실행이 같은 판정을 쓴다 */
function isReattachable(view: QuestionView): boolean {
  const kind = view.channel?.kind;
  return (!!kind && !SKIP_CHANNELS.has(kind) && !!view.orcaItem) || !!view.itemNotice;
}

function staleDetail(
  ctx: Ctx,
  caller: BotOwner,
  gate: Gate,
  link: { botId: string; item: number },
  moved: Set<string>,
): string {
  if (link.botId !== caller.botId) return OTHER_BOT_ITEM;
  return sharedWithUnmoved(ctx.store.snapshot, caller, gate.id, `${link.botId}:${link.item}`, moved)
    ? SHARED_ITEM
    : '닫을 예정';
}

/**
 * 인계를 받은 운영 채팅에서 부른다. 봇이 항목으로 닫는 열린 게이트마다 이 채팅의 항목을 고르고 연결한 뒤
 * Needs you 질문을 다시 단다. 질문을 단 뒤 옛 채팅 항목을 닫는다. 질문을 못 달면 옛 항목을 그대로 둔다
 */
export async function reattachGateItems(
  ctx: Ctx,
  caller: BotOwner,
  opts: { dryRun?: boolean; run?: CommandRunner } = {},
): Promise<ReattachResult> {
  assertBotOwner(ctx.store.dir, caller);
  const targets = reattachTargets(ctx, caller);
  const result: ReattachResult = { gates: [], closed: [], staleItems: [] };
  if (opts.dryRun) {
    result.dryRun = true;
    const plannedGates: Gate[] = [];
    for (const gate of targets) {
      let v: QuestionView;
      try {
        v = await gateView(ctx, caller, gate);
      } catch (e) {
        result.gates.push({
          gateId: gate.id,
          type: gate.type,
          status: 'failed',
          detail: oneLine(errorMessage(e)),
        });
        continue;
      }
      const kind = v.channel?.kind;
      const planned = isReattachable(v);
      result.gates.push({
        gateId: gate.id,
        type: gate.type,
        status: planned ? 'planned' : 'skipped',
        ...(kind ? { channel: kind } : {}),
      });
      // 실제 실행도 질문을 단 게이트의 옛 항목만 닫는다
      if (planned) plannedGates.push(gate);
    }
    const moved = new Set(plannedGates.map((g) => g.id));
    for (const gate of plannedGates)
      for (const l of staleLinks(gate, caller))
        result.staleItems.push({
          gateId: gate.id,
          item: l.item,
          chatId: l.chatId,
          detail: staleDetail(ctx, caller, gate, l, moved),
        });
    return result;
  }
  if (!targets.length) return result;
  const command = detectOrca(ctx.env);
  if (!command) throw new Error('Orca CLI를 찾지 못해 항목을 다시 달 수 없어요');
  const cli: OrcaCli = { command, run: opts.run ?? execRunner };
  // 이 채팅의 열린 게이트가 이미 쓰는 항목. 새 질문이 앞 질문을 대신하지 않게 고르지 않는다
  const taken = new Set(
    Object.values(ctx.store.snapshot.gates)
      .filter((g) => g.status === 'open')
      .flatMap((g) => gateItemLinks(g))
      .filter((l) => l.botId === caller.botId && l.chatId === caller.chatId)
      .map((l) => l.item),
  );
  const dir = mkdtempSync(join(tmpdir(), 'gestalt-reattach-'));
  const closed: { gateId: string; botId: string; item: number; cleanup: GateItemCleanup }[] = [];
  // 옛 항목 하나를 게이트 여럿이 같이 쓰면 Orca는 한 번만 부르고 기록은 게이트마다 남긴다
  const attempted = new Map<string, DoneResult>();
  // 도중에 멈춰도 이미 닫은 항목은 기록해야 item-cleanup이 같은 번호에 done을 다시 부르지 않는다
  let aborted: unknown;
  try {
    for (const gate of targets) {
      const entry = await reattachOne(ctx, caller, cli, dir, gate, taken);
      result.gates.push(entry);
      if (entry.status !== 'asked' && entry.status !== 'noticed') continue;
      for (const l of staleLinks(gate, caller)) {
        // 다른 봇의 연결은 기록도 남기지 않는다. 그 봇 채팅의 item-cleanup이 게이트가 닫힌 뒤 닫는다
        if (l.botId !== caller.botId) {
          result.staleItems.push({
            gateId: gate.id,
            item: l.item,
            chatId: l.chatId,
            detail: OTHER_BOT_ITEM,
          });
          continue;
        }
        const key = `${l.botId}:${l.item}`;
        if (await sharedNow(ctx, caller, gate.id, key)) {
          result.staleItems.push({
            gateId: gate.id,
            item: l.item,
            chatId: l.chatId,
            detail: SHARED_ITEM,
          });
          continue;
        }
        const seen = attempted.get(key);
        const done = seen ?? (await closeLinkedItem(cli, l, caller.botId, STALE_REASON));
        attempted.set(key, done);
        if (done.kind === 'done') {
          if (!seen) result.closed.push(l.item);
        } else if (!seen)
          result.staleItems.push({
            gateId: gate.id,
            item: l.item,
            chatId: l.chatId,
            detail: done.detail,
          });
        const cleanup = cleanupRecord(priorAttempts([gate], key), done, ctx.store.timestamp());
        if (cleanup) closed.push({ gateId: gate.id, botId: l.botId, item: l.item, cleanup });
      }
    }
  } catch (e) {
    aborted = e;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (closed.length) await recordClosedOrReport(ctx, caller, closed, aborted);
  if (aborted) throw aborted;
  // 앞 게이트에서 남긴 항목도 뒤 게이트가 옮겨 간 뒤 닫았으면 남은 목록에서 뺀다
  result.staleItems = result.staleItems.filter(
    (s) => s.detail !== SHARED_ITEM || attempted.get(`${caller.botId}:${s.item}`)?.kind !== 'done',
  );
  return result;
}

/**
 * 운영권을 잃었으면 기록도 같은 이유로 막힌다. 그때는 Orca에서 이미 닫은 번호를 오류에 실어 운영자가 알게 한다
 */
async function recordClosedOrReport(
  ctx: Ctx,
  caller: BotOwner,
  closed: { gateId: string; botId: string; item: number; cleanup: GateItemCleanup }[],
  aborted: unknown,
) {
  try {
    await recordClosed(ctx, caller, closed);
  } catch (e) {
    const done = [
      ...new Set(closed.filter((c) => c.cleanup.outcome === 'done').map((c) => c.item)),
    ];
    if (!done.length) throw aborted ?? e;
    throw new Error(
      `옛 항목(${done.join(', ')})은 Orca에서 닫았지만 정리 기록을 남기지 못했어요. ` +
        `게이트가 닫히면 item-cleanup이 이 번호를 다시 닫으려 할 수 있어요: ${errorMessage(e)}`,
      { cause: e },
    );
  }
}

const LINKED_WITHOUT_QUESTION =
  '이 채팅 연결이 남아 다음 reattach에서 빠져요. bot gate를 다시 읽고 같은 항목에 질문을 직접 다세요';

async function attachAfterPost(ctx: Ctx, caller: BotOwner, gateId: string, item: number) {
  try {
    await attachGateItem(ctx, caller, gateId, String(item));
  } catch (e) {
    throw new Error(
      `항목 ${item}에 글은 달았지만 게이트에 연결하지 못했어요: ${errorMessage(e)}. 다음 reattach가 다시 달아요`,
      { cause: e },
    );
  }
}

async function reattachOne(
  ctx: Ctx,
  caller: BotOwner,
  cli: OrcaCli,
  dir: string,
  gate: Gate,
  taken: Set<number>,
): Promise<ReattachEntry> {
  const head = { gateId: gate.id, type: gate.type };
  let item: number | undefined;
  let source: ItemSource | undefined;
  try {
    const view = await gateView(ctx, caller, gate);
    const kind = view.channel?.kind;
    const notice = view.itemNotice;
    if (!isReattachable(view))
      return { ...head, status: 'skipped', ...(kind ? { channel: kind } : {}) };
    ({ item, source } = await pickItem(cli, gate, view, taken));
    taken.add(item);
    // 연결은 글을 단 뒤에 남긴다. 먼저 남기면 글을 못 달아도 이 채팅 연결이 생겨 다음 reattach 대상에서 빠진다
    if (notice) {
      await noticeOnItem(cli, dir, gate, item, view);
      await attachAfterPost(ctx, caller, gate.id, item);
      return { ...head, status: 'noticed', item, source, ...(kind ? { channel: kind } : {}) };
    }
    if (!view.orcaItem) throw new Error('항목 질문 재료가 없어요');
    // 채팅 승인 레포의 승인 게이트는 chat-offer가 HEAD를 다시 고정하고 항목 연결도 남긴다.
    // binding을 chat-offer가 주므로 연결이 질문보다 먼저 생긴다
    if (BOT_GATE_TYPES.includes(gate.type) && view.approvalPolicy === 'trusted-chat') {
      const offered = await chatOffer(ctx, caller, gate.id, { refresh: true, item: String(item) });
      if (!('orcaItem' in offered)) throw new Error('chat-offer가 항목 질문 재료를 주지 않았어요');
      try {
        await askOnItem(cli, dir, gate, item, view, offered.orcaItem);
      } catch (e) {
        throw new Error(`${errorMessage(e)}. ${LINKED_WITHOUT_QUESTION}`, { cause: e });
      }
      return { ...head, status: 'asked', item, source, channel: kind };
    }
    await askOnItem(cli, dir, gate, item, view, view.orcaItem);
    await attachAfterPost(ctx, caller, gate.id, item);
    return { ...head, status: 'asked', item, source, channel: kind };
  } catch (e) {
    return {
      ...head,
      status: 'failed',
      ...(item !== undefined ? { item } : {}),
      ...(source ? { source } : {}),
      detail: oneLine(errorMessage(e)),
    };
  }
}

/** 옛 채팅 항목을 닫은 결과를 남긴다. 게이트가 닫힐 때 정리가 같은 항목을 다시 부르지 않게 한다 */
async function recordClosed(
  ctx: Ctx,
  caller: BotOwner,
  closed: { gateId: string; botId: string; item: number; cleanup: GateItemCleanup }[],
) {
  const lock = await waitForDecisionLock(ctx);
  try {
    assertBotOwner(ctx.store.dir, caller);
    ctx.store.reload();
    for (const c of closed) {
      if (!ctx.store.snapshot.gates[c.gateId]) continue;
      ctx.store.append({
        type: 'gate-item-cleaned',
        at: c.cleanup.at,
        gateId: c.gateId,
        botId: c.botId,
        item: c.item,
        cleanup: c.cleanup,
      });
    }
  } finally {
    lock.release();
  }
}
