import { errorMessage } from '#core/core/errors.js';
import { waitForDecisionLock } from './bot-decision.js';
import { assertBotOwner, type BotOwner } from './bot-owner.js';
import { InputError } from './input-error.js';
import { detectOrca, execRunner, type CommandRunner } from './launcher.js';
import {
  ORCA_ITEM_CALL_TIMEOUT_MS,
  parseItemShow,
  parseOrcaEnvelope,
  readOrcaItem,
  type OrcaItemShow,
} from './orca-item-approval.js';
import type { Ctx } from './run-context.js';
import { BOT_ANSWER_GATE_TYPES, BOT_GATE_TYPES, type Gate, type GateItemCleanup } from './types.js';

/** 게이트가 가리키는 운영 봇 항목 하나 */
interface ItemLink {
  botId: string;
  chatId: string;
  item: number;
  uid?: string;
}

export interface ItemCleanupEntry extends ItemLink {
  /** 이 항목을 쓴 게이트. 모두 닫혔다 */
  gateIds: string[];
}

const itemKey = (botId: string, item: number) => `${botId}:${item}`;

/**
 * 게이트가 쓴 항목을 모은다. 채팅 안내(chat-offer)와 항목 답(decisionSource), 질문만 단 연결(items)이 다 들어간다.
 * 어느 경로로 닫혔는지와 상관없이 닫힌 게이트의 항목을 찾으려면 이 셋을 다 봐야 한다
 */
export function gateItemLinks(gate: Gate): ItemLink[] {
  const links: ItemLink[] = [];
  const offer = gate.chatApprovalOffer;
  if (offer?.item)
    links.push({
      botId: offer.botId,
      chatId: offer.chatId,
      item: offer.item.number,
      uid: offer.item.uid,
    });
  const source = gate.decisionSource;
  if (source)
    links.push({
      botId: source.botId,
      chatId: source.chatId,
      item: source.item,
      uid: source.itemUid,
    });
  for (const r of gate.items ?? [])
    links.push({
      botId: r.botId,
      chatId: r.chatId,
      item: r.item,
      ...(r.uid ? { uid: r.uid } : {}),
    });
  const seen = new Set<string>();
  return links.filter((l) => {
    const key = itemKey(l.botId, l.item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** 정리가 끝난 기록인지. retry는 Orca가 거절했지만 횟수가 남아 다음에 다시 부를 항목이다 */
export const isCleaned = (record: GateItemCleanup | undefined) =>
  !!record && record.outcome !== 'retry';

/**
 * 닫을 차례인 항목. 이 봇의 항목이고 그 항목을 쓴 게이트가 모두 닫혔고 아직 끝난 정리 기록이 없는 것만 고른다.
 * 한 PR의 게이트 여럿이 항목 하나를 함께 쓰면 열린 게이트가 하나라도 남은 동안은 닫지 않는다
 */
export function pendingItemCleanup(
  snapshot: { gates: Record<string, Gate> },
  botId: string,
): ItemCleanupEntry[] {
  const byKey = new Map<string, ItemCleanupEntry & { open: boolean; cleaned: boolean }>();
  for (const gate of Object.values(snapshot.gates)) {
    for (const link of gateItemLinks(gate)) {
      if (link.botId !== botId) continue;
      const key = itemKey(link.botId, link.item);
      const entry = byKey.get(key) ?? { ...link, gateIds: [], open: false, cleaned: false };
      entry.gateIds.push(gate.id);
      if (gate.status === 'open') entry.open = true;
      if (isCleaned(gate.itemCleanup?.[key])) entry.cleaned = true;
      // 같은 번호라도 더 최근 게이트의 채팅과 uid를 쓴다
      entry.chatId = link.chatId;
      if (link.uid) entry.uid = link.uid;
      byKey.set(key, entry);
    }
  }
  return [...byKey.values()]
    .filter((e) => !e.open && !e.cleaned)
    .map(({ open: _open, cleaned: _cleaned, ...entry }) => entry)
    .sort((a, b) => a.item - b.item);
}

const CLEANUP_REASON = '컨덕터 게이트가 닫혀 운영 봇이 항목을 정리해요';

/**
 * refused는 Orca가 ok:false로 답한 것이고 permanent면 다시 부를 일이 없는 거절이다(같은 번호가 다른 항목을 가리킴).
 * retry는 응답이 없거나 JSON이 아니라 기록 없이 다음에 다시 부른다
 */
export type DoneResult =
  | { kind: 'done' }
  | { kind: 'refused'; detail: string; permanent?: true }
  | { kind: 'retry'; detail: string };

/**
 * Orca가 거절한 항목을 다시 부르는 상한. 거절 코드 모양을 실환경에서 확인하지 않아 일시 오류와 영구 거절을 코드로 못 가른다.
 * 일시 오류 한 번으로 정리가 굳지 않게 몇 번 더 부른다. 이미 닫힌 항목을 매번 부르지도 않게 횟수로 끊는다
 */
export const ITEM_DONE_MAX_ATTEMPTS = 3;

/** 게이트들에 남은 이 항목의 retry 기록 가운데 가장 큰 시도 횟수 */
export function priorAttempts(gates: (Gate | undefined)[], key: string): number {
  let n = 0;
  for (const g of gates) {
    const r = g?.itemCleanup?.[key];
    if (r?.outcome === 'retry') n = Math.max(n, r.attempts ?? 1);
  }
  return n;
}

/** 정리 결과를 기록으로 바꾼다. 응답을 못 읽은 retry는 기록하지 않는다 */
export function cleanupRecord(
  prior: number,
  result: DoneResult,
  at: string,
): GateItemCleanup | undefined {
  if (result.kind === 'retry') return undefined;
  if (result.kind === 'done') return { at, outcome: 'done' };
  if (result.permanent) return { at, outcome: 'refused', detail: result.detail };
  const attempts = prior + 1;
  return {
    at,
    outcome: attempts >= ITEM_DONE_MAX_ATTEMPTS ? 'refused' : 'retry',
    detail: result.detail,
    attempts,
  };
}

/**
 * `bot item done --force`를 부른다. 게이트가 닫혔다는 게 항목이 끝났다는 뜻이라 열린 PR이나 살아 있는 워커가 걸려 있어도
 * 이유를 남기고 닫는다. Orca가 ok:false로 답하면 거절로 돌려주고 부르는 쪽이 횟수를 센다. 응답이 없거나 JSON이 아니면
 * 다음에 다시 시도한다
 */
export async function markItemDone(
  orca: string,
  item: number,
  run: CommandRunner,
  reason = CLEANUP_REASON,
): Promise<DoneResult> {
  const args = [
    'bot',
    'item',
    'done',
    String(item),
    '--force',
    '--reason',
    reason,
    '--environment',
    'local',
    '--json',
  ];
  const r = await run(orca, args, { timeoutMs: ORCA_ITEM_CALL_TIMEOUT_MS });
  const reply = parseOrcaEnvelope(r);
  if (reply.kind === 'unreadable')
    return { kind: 'retry', detail: `Orca 응답을 읽지 못했어요(종료 코드 ${r.code})` };
  if (reply.kind === 'ok') return { kind: 'done' };
  return {
    kind: 'refused',
    detail: [reply.code, reply.message].filter(Boolean).join(': ') || '거절됨',
  };
}

export interface OrcaCli {
  command: string;
  run: CommandRunner;
}

const NO_UID =
  'uid 없는 옛 연결이라 같은 항목인지 맞출 수 없어 닫지 않았어요. Orca에서 직접 닫아 주세요';
const REUSED_NUMBER = '같은 번호가 다른 항목을 가리켜 닫지 않았어요';

/**
 * `done --force` 직전에 번호가 아직 연결한 그 항목을 가리키는지 Orca에서 다시 읽어 맞춘다.
 * Orca는 부른 채팅의 봇으로 번호를 풀어서 번호만 넘기면 정리 뒤 재사용된 번호나 다른 채팅의 항목을 닫을 수 있다.
 * 맞으면 undefined를 돌려준다. ok:false는 지워진 항목일 수 있어 횟수를 세는 거절로 돌려 상한에서 굳게 한다
 */
export async function verifyItemBeforeDone(
  cli: OrcaCli,
  link: { item: number; chatId: string; uid?: string },
  botId: string,
): Promise<DoneResult | undefined> {
  if (!link.uid) return { kind: 'refused', detail: NO_UID, permanent: true };
  const r = await cli.run(
    cli.command,
    ['bot', 'item', 'show', String(link.item), '--environment', 'local', '--json'],
    { timeoutMs: ORCA_ITEM_CALL_TIMEOUT_MS },
  );
  const reply = parseOrcaEnvelope(r);
  if (reply.kind === 'unreadable')
    return { kind: 'retry', detail: `항목을 다시 읽지 못했어요(종료 코드 ${r.code})` };
  if (reply.kind === 'error')
    return {
      kind: 'refused',
      detail: `항목을 다시 읽지 못했어요: ${[reply.code, reply.message].filter(Boolean).join(': ') || '거절됨'}`,
    };
  let shown: OrcaItemShow;
  try {
    shown = parseItemShow(reply.result);
  } catch (e) {
    return { kind: 'refused', detail: `항목 응답 모양이 달라요: ${errorMessage(e)}` };
  }
  if (
    shown.item.uid !== link.uid ||
    shown.item.botId !== botId ||
    shown.item.chatId !== link.chatId
  )
    return { kind: 'refused', detail: REUSED_NUMBER, permanent: true };
  return undefined;
}

/** 같은 항목인지 맞춘 뒤에만 닫는다. item-cleanup과 reattach가 같은 확인을 거친다 */
export async function closeLinkedItem(
  cli: OrcaCli,
  link: { item: number; chatId: string; uid?: string },
  botId: string,
  reason?: string,
): Promise<DoneResult> {
  return (
    (await verifyItemBeforeDone(cli, link, botId)) ??
    (await markItemDone(cli.command, link.item, cli.run, reason))
  );
}

export interface ItemCleanupResult {
  done: number[];
  refused: { item: number; detail: string }[];
  retry: { item: number; detail: string }[];
  /** 닫는 사이 열린 게이트가 이 항목을 연결했다. 그 게이트는 닫힌 항목에 질문이 남는다 */
  reused?: { item: number; gateIds: string[] }[];
  dryRun?: true;
  pending?: ItemCleanupEntry[];
}

/**
 * 닫힌 게이트의 운영 봇 항목을 Orca에서 닫는다. tick이 아니라 운영 봇 채팅에서 부른다.
 * 항목 명령은 그 봇 채팅의 Orca 세션으로만 돌아서 컨덕터 세션의 tick에서는 부를 수 없다
 */
export async function cleanupGateItems(
  ctx: Ctx,
  caller: BotOwner,
  opts: { dryRun?: boolean; run?: CommandRunner } = {},
): Promise<ItemCleanupResult> {
  const pending = pendingItemCleanup(ctx.store.snapshot, caller.botId);
  if (opts.dryRun) return { done: [], refused: [], retry: [], dryRun: true, pending };
  if (!pending.length) return { done: [], refused: [], retry: [] };
  const orca = detectOrca(ctx.env);
  if (!orca) throw new Error('Orca CLI를 찾지 못해 항목을 정리할 수 없어요');
  const cli: OrcaCli = { command: orca, run: opts.run ?? execRunner };
  const outcomes: { entry: ItemCleanupEntry; result: DoneResult }[] = [];
  for (const planned of pending) {
    // 항목마다 done 직전에 잠금을 잠깐 잡고 아직 닫을 차례인지 다시 본다. 정리 도중 새 게이트가 이 항목을 연결했으면
    // 닫지 않는다. Orca 호출은 잠금 밖이라 그사이 연결되는 경우는 기록 단계에서 reused로 알린다
    const entry = await stillPending(ctx, caller, planned.item);
    if (!entry) continue;
    outcomes.push({ entry, result: await closeLinkedItem(cli, entry, caller.botId) });
  }
  const out: ItemCleanupResult = { done: [], refused: [], retry: [] };
  const lock = await waitForDecisionLock(ctx);
  try {
    assertBotOwner(ctx.store.dir, caller);
    ctx.store.reload();
    const gates = ctx.store.snapshot.gates;
    for (const { entry, result } of outcomes) {
      const key = itemKey(caller.botId, entry.item);
      const cleanup = cleanupRecord(
        priorAttempts(
          entry.gateIds.map((id) => gates[id]),
          key,
        ),
        result,
        ctx.store.timestamp(),
      );
      // 닫은 뒤 게이트가 기록에서 빠졌으면 남길 자리가 없다. 정리 자체는 끝났으니 그대로 둔다
      const gateId = entry.gateIds.find((id) => gates[id]?.status === 'resolved');
      if (cleanup && gateId)
        ctx.store.append({
          type: 'gate-item-cleaned',
          at: cleanup.at,
          gateId,
          botId: caller.botId,
          item: entry.item,
          cleanup,
        });
      if (result.kind === 'done') out.done.push(entry.item);
      else if (cleanup?.outcome === 'refused')
        out.refused.push({ item: entry.item, detail: result.detail });
      else
        out.retry.push({
          item: entry.item,
          detail: cleanup?.attempts
            ? `${result.detail} (거절 ${cleanup.attempts}/${ITEM_DONE_MAX_ATTEMPTS}번째)`
            : result.detail,
        });
      if (result.kind !== 'done') continue;
      const reusing = Object.values(gates)
        .filter(
          (g) =>
            g.status === 'open' && gateItemLinks(g).some((l) => itemKey(l.botId, l.item) === key),
        )
        .map((g) => g.id);
      if (reusing.length) (out.reused ??= []).push({ item: entry.item, gateIds: reusing });
    }
  } finally {
    lock.release();
  }
  return out;
}

/** 잠금 안에서 다시 읽어 이 항목이 아직 닫을 차례면 지금 기록 기준의 항목을 돌려준다 */
async function stillPending(
  ctx: Ctx,
  caller: BotOwner,
  item: number,
): Promise<ItemCleanupEntry | undefined> {
  const lock = await waitForDecisionLock(ctx);
  try {
    assertBotOwner(ctx.store.dir, caller);
    ctx.store.reload();
    return pendingItemCleanup(ctx.store.snapshot, caller.botId).find((e) => e.item === item);
  } finally {
    lock.release();
  }
}

/**
 * 운영 봇이 질문을 단 항목을 게이트에 남긴다. 채팅 안내가 없는 게이트(항목 답 게이트, 서명 정책 게이트)도
 * 게이트가 닫힐 때 이 항목을 정리할 수 있게 하려는 것이다. 항목이 이 봇과 지금 채팅의 것인지 Orca에서 다시 읽어 맞춘다
 */
export async function attachGateItem(
  ctx: Ctx,
  caller: BotOwner,
  gateId: string,
  itemInput: string,
): Promise<{ gateId: string; item: number; chatId: string; alreadyAttached?: true }> {
  const item = Number(itemInput);
  if (!Number.isSafeInteger(item) || item <= 0) throw new InputError('--item은 Orca 항목 번호예요');
  const gate = ctx.store.snapshot.gates[gateId];
  if (!gate) throw new InputError(`모르는 게이트예요: ${gateId}`);
  if (!BOT_GATE_TYPES.includes(gate.type) && !BOT_ANSWER_GATE_TYPES.includes(gate.type))
    throw new InputError('봇이 닫는 게이트에만 Orca 항목을 연결할 수 있어요');
  const shown = await readOrcaItem(item, ctx.env);
  if (shown.item.botId !== caller.botId || shown.item.chatId !== caller.chatId)
    throw new InputError('지금 운영 봇 채팅의 Orca 항목이 아니에요');
  const lock = await waitForDecisionLock(ctx);
  try {
    assertBotOwner(ctx.store.dir, caller);
    ctx.store.reload();
    const current = ctx.store.snapshot.gates[gateId];
    if (current?.status !== 'open') throw new InputError(`이미 종료된 게이트예요: ${gateId}`);
    const existing = current.items?.find((r) => r.botId === caller.botId && r.item === item);
    if (existing?.chatId === caller.chatId)
      return { gateId, item, chatId: caller.chatId, alreadyAttached: true };
    ctx.store.append({
      type: 'gate-item-attached',
      at: ctx.store.timestamp(),
      gateId,
      ref: {
        botId: caller.botId,
        chatId: caller.chatId,
        item,
        uid: shown.item.uid,
        at: ctx.store.timestamp(),
      },
    });
    return { gateId, item, chatId: caller.chatId };
  } finally {
    lock.release();
  }
}
