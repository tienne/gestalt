import { isPlainObject } from '#core/core/json-file.js';
import { waitForDecisionLock } from './bot-decision.js';
import { assertBotOwner, type BotOwner } from './bot-owner.js';
import { InputError } from './input-error.js';
import { detectOrca, execRunner, type CommandRunner } from './launcher.js';
import { readOrcaItem } from './orca-item-approval.js';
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

/**
 * 닫을 차례인 항목. 이 봇의 항목이고 그 항목을 쓴 게이트가 모두 닫혔고 아직 정리 기록이 없는 것만 고른다.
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
      if (gate.itemCleanup?.[key]) entry.cleaned = true;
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
const ITEM_DONE_TIMEOUT_MS = 10_000;

export type DoneResult =
  | { kind: 'done' }
  | { kind: 'refused'; detail: string }
  | { kind: 'retry'; detail: string };

/**
 * `bot item done --force`를 부른다. 게이트가 닫혔다는 게 항목이 끝났다는 뜻이라 열린 PR이나 살아 있는 워커가 걸려 있어도
 * 이유를 남기고 닫는다. Orca가 ok:false로 답하면 거절로 보고 다시 시도하지 않는다. 응답이 없거나 JSON이 아니면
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
  const r = await run(orca, args, { timeoutMs: ITEM_DONE_TIMEOUT_MS });
  let body: unknown;
  try {
    body = JSON.parse(r.stdout);
  } catch {
    return { kind: 'retry', detail: `Orca 응답을 읽지 못했어요(종료 코드 ${r.code ?? '없음'})` };
  }
  if (r.code === 0 && isPlainObject(body) && body['ok'] === true) return { kind: 'done' };
  const error = isPlainObject(body) && isPlainObject(body['error']) ? body['error'] : {};
  const code = typeof error['code'] === 'string' ? error['code'] : undefined;
  const message = typeof error['message'] === 'string' ? error['message'] : undefined;
  return { kind: 'refused', detail: [code, message].filter(Boolean).join(': ') || '거절됨' };
}

export interface ItemCleanupResult {
  done: number[];
  refused: { item: number; detail: string }[];
  retry: { item: number; detail: string }[];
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
  const run = opts.run ?? execRunner;
  const outcomes: { entry: ItemCleanupEntry; result: DoneResult }[] = [];
  for (const entry of pending)
    outcomes.push({ entry, result: await markItemDone(orca, entry.item, run) });
  const out: ItemCleanupResult = { done: [], refused: [], retry: [] };
  const lock = await waitForDecisionLock(ctx);
  try {
    assertBotOwner(ctx.store.dir, caller);
    ctx.store.reload();
    for (const { entry, result } of outcomes) {
      if (result.kind === 'retry') {
        out.retry.push({ item: entry.item, detail: result.detail });
        continue;
      }
      const cleanup: GateItemCleanup = {
        at: ctx.store.timestamp(),
        outcome: result.kind,
        ...(result.kind === 'refused' ? { detail: result.detail } : {}),
      };
      // 닫은 뒤 게이트가 기록에서 빠졌으면 남길 자리가 없다. 정리 자체는 끝났으니 그대로 둔다
      const gateId = entry.gateIds.find(
        (id) => ctx.store.snapshot.gates[id]?.status === 'resolved',
      );
      if (gateId)
        ctx.store.append({
          type: 'gate-item-cleaned',
          at: cleanup.at,
          gateId,
          botId: caller.botId,
          item: entry.item,
          cleanup,
        });
      if (result.kind === 'done') out.done.push(entry.item);
      else out.refused.push({ item: entry.item, detail: result.detail });
    }
  } finally {
    lock.release();
  }
  return out;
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
