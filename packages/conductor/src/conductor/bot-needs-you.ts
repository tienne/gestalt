import { isPlainObject } from '#core/core/json-file.js';
import { detectOrca, execRunner, type CommandRunner } from './launcher.js';
import { ORCA_ITEM_BINDING } from './orca-item-approval.js';
import type { Gate } from './types.js';

/** 이보다 오래 답이 없으면 다시 알릴 후보로 표시한다 */
export const NEEDS_YOU_STALE_MINUTES = 60;

/** 한 번에 넘겨 볼 페이지 수. 넘치면 truncated로 알린다 */
const MAX_PAGES = 5;

export interface NeedsYouItem {
  number: number;
  uid: string;
  title: string;
  chatId?: string;
  question?: string;
  /** 마지막 활동 시각(ISO). Orca가 안 주면 비운다 */
  since?: string;
  waitingMinutes?: number;
  stale: boolean;
}

export type NeedsYouSkip = 'not-bot-chat' | 'no-orca' | 'orca-failed';

export interface NeedsYouReport {
  /** 건너뛰었으면 그 이유. 이때 items는 비어 있다 */
  skipped?: NeedsYouSkip;
  detail?: string;
  bot?: { id: string; name: string };
  items: NeedsYouItem[];
  /** 게이트 승인용이라 bot gate 안내와 겹쳐서 뺀 항목 번호 */
  gateItems: number[];
  truncated?: boolean;
}

interface OrcaCli {
  command: string;
  run: CommandRunner;
}

const NOT_BOT_CHAT = 'Name the bot with --bot, or run this from the bot’s chat.';

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (isPlainObject(value)) return Object.values(value).flatMap(strings);
  return [];
}

function toMillis(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  // Orca는 밀리초와 초를 섞어 준다(closedAt은 초). 1e12 아래면 초로 본다
  return value < 1e12 ? value * 1000 : value;
}

/** 게이트 안내나 결정에 쓴 Orca 항목 번호. 같은 봇의 것만 센다 */
function gateItemNumbers(gates: Gate[], botId: string): Set<number> {
  const numbers = new Set<number>();
  for (const gate of gates) {
    const offer = gate.chatApprovalOffer;
    if (offer?.item && offer.botId === botId) numbers.add(offer.item.number);
    const source = gate.decisionSource;
    if (source && source.botId === botId) numbers.add(source.item);
  }
  return numbers;
}

class NotBotChat extends Error {}

async function listPage(
  cli: OrcaCli,
  cursor: string | undefined,
): Promise<Record<string, unknown>> {
  const args = ['bot', 'item', 'list', '--status', 'needs-you'];
  if (cursor) args.push('--cursor', cursor);
  args.push('--environment', 'local', '--json');
  const result = await cli.run(cli.command, args, { timeoutMs: 5000 });
  let body: unknown;
  try {
    body = JSON.parse(result.stdout);
  } catch {
    throw new Error('Orca 항목 목록을 읽을 수 없어요');
  }
  if (!isPlainObject(body)) throw new Error('Orca 항목 목록을 읽을 수 없어요');
  const error = body['error'];
  if (isPlainObject(error) && error['message'] === NOT_BOT_CHAT) throw new NotBotChat();
  if (result.code !== 0 || body['ok'] !== true || !isPlainObject(body['result']))
    throw new Error('Orca 항목 목록을 가져오지 못했어요');
  return body['result'];
}

function parseItem(row: unknown, now: number, staleMs: number): NeedsYouItem | undefined {
  if (!isPlainObject(row) || typeof row['number'] !== 'number' || typeof row['uid'] !== 'string')
    return undefined;
  const chat = row['chat'];
  const question = strings(row['question']).join('\n').trim();
  const at = toMillis(row['lastActivityAt']) ?? toMillis(row['updatedAt']);
  const waited = at === undefined ? undefined : Math.max(0, now - at);
  return {
    number: row['number'],
    uid: row['uid'],
    title: typeof row['title'] === 'string' ? row['title'] : '',
    ...(isPlainObject(chat) && typeof chat['id'] === 'string' ? { chatId: chat['id'] } : {}),
    ...(question ? { question } : {}),
    ...(at === undefined ? {} : { since: new Date(at).toISOString() }),
    ...(waited === undefined ? {} : { waitingMinutes: Math.floor(waited / 60_000) }),
    stale: waited !== undefined && waited >= staleMs,
  };
}

/**
 * 지금 봇 채팅의 봇 항목 중 Needs you 상태를 읽는다. 읽기만 하고 아무것도 쓰지 않는다.
 * 봇 채팅이 아니거나 Orca CLI가 없거나 호출이 실패하면 던지지 않고 skipped로 돌려준다.
 * 게이트 승인 질문에 쓴 항목은 bot gate 안내와 겹치므로 뺀다.
 */
export async function readNeedsYou(input: {
  env: NodeJS.ProcessEnv;
  gates: Gate[];
  now?: number;
  staleMinutes?: number;
  cli?: OrcaCli | undefined;
}): Promise<NeedsYouReport> {
  const { env, gates } = input;
  if (!env['ORCA_AGENT_SESSION_ID'] && !env['ORCA_AGENT_SESSION_TOOL_TOKEN'])
    return { skipped: 'not-bot-chat', items: [], gateItems: [] };
  const cli = 'cli' in input ? input.cli : orcaCli(env);
  if (!cli) return { skipped: 'no-orca', items: [], gateItems: [] };
  const now = input.now ?? Date.now();
  const staleMs = (input.staleMinutes ?? NEEDS_YOU_STALE_MINUTES) * 60_000;

  const rows: unknown[] = [];
  let bot: NeedsYouReport['bot'];
  let cursor: string | undefined;
  let truncated = false;
  try {
    for (let page = 0; ; page++) {
      const result = await listPage(cli, cursor);
      if (!bot && typeof result['botId'] === 'string')
        bot = {
          id: result['botId'],
          name: typeof result['botName'] === 'string' ? result['botName'] : '',
        };
      if (Array.isArray(result['items'])) rows.push(...result['items']);
      const next = result['nextCursor'];
      if (typeof next !== 'string' || !next) break;
      if (page + 1 >= MAX_PAGES) {
        truncated = true;
        break;
      }
      cursor = next;
    }
  } catch (error) {
    if (error instanceof NotBotChat) return { skipped: 'not-bot-chat', items: [], gateItems: [] };
    return {
      skipped: 'orca-failed',
      detail: error instanceof Error ? error.message : String(error),
      items: [],
      gateItems: [],
    };
  }

  const fromGates = bot ? gateItemNumbers(gates, bot.id) : new Set<number>();
  const items: NeedsYouItem[] = [];
  const gateItems: number[] = [];
  for (const row of rows) {
    const item = parseItem(row, now, staleMs);
    if (!item) continue;
    if (fromGates.has(item.number) || item.question?.includes(ORCA_ITEM_BINDING)) {
      gateItems.push(item.number);
      continue;
    }
    items.push(item);
  }
  return {
    ...(bot ? { bot } : {}),
    items,
    gateItems,
    ...(truncated ? { truncated } : {}),
  };
}

function orcaCli(env: NodeJS.ProcessEnv): OrcaCli | undefined {
  const command = detectOrca(env);
  return command ? { command, run: execRunner } : undefined;
}
