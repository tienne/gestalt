import { isPlainObject } from '#core/core/json-file.js';
import { detectOrca, execRunner, type CommandRunner } from './launcher.js';
import { ORCA_ITEM_BINDING } from './orca-item-approval.js';
import type { Gate } from './types.js';

/** 이보다 오래 답이 없으면 다시 알릴 후보로 표시한다 */
export const NEEDS_YOU_STALE_MINUTES = 60;

/** 한 번에 넘겨 볼 페이지 수. 넘치면 truncated로 알린다 */
const MAX_PAGES = 5;

/** 페이지 하나를 기다리는 시간 */
const PAGE_TIMEOUT_MS = 5000;

/** 전체 읽기에 쓰는 시간. 페이지마다 따로 기다리면 다섯 페이지에 25초까지 늘어나서 한 번에 묶는다 */
export const NEEDS_YOU_DEADLINE_MS = 10_000;

/** 남은 시간이 이보다 짧으면 다음 페이지를 부르지 않는다. 불러 봐야 시간 초과로 끝난다 */
const MIN_PAGE_MS = 1000;

/** orca-failed detail 길이 상한 */
const DETAIL_MAX = 200;

/** JSON 출력에 싣는 제목과 질문 길이 상한 */
const TITLE_MAX = 200;
const QUESTION_MAX = 500;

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
  /** 페이지 상한이나 시간 상한에 걸려 일부만 읽었다 */
  truncated?: boolean;
}

interface OrcaCli {
  command: string;
  run: CommandRunner;
}

/** 봇 채팅이 아니라는 Orca 답인지. 문구가 조금 바뀌어도 맞게 code와 `--bot` 안내로 본다 */
function isNotBotChat(error: unknown): boolean {
  return (
    isPlainObject(error) &&
    error['code'] === 'invalid_argument' &&
    typeof error['message'] === 'string' &&
    error['message'].includes('--bot')
  );
}

/** 바깥에서 온 글을 한 줄로 접는다. 제어 문자는 공백으로 바꾸고 길면 자른다 */
export function oneLine(text: string, max = DETAIL_MAX): string {
  let out = '';
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    const control =
      c < 0x20 || c === 0x7f || (c >= 0x80 && c < 0xa0) || c === 0x2028 || c === 0x2029;
    out += control ? ' ' : ch;
  }
  const folded = out.replace(/\s+/g, ' ').trim();
  return folded.length > max ? `${folded.slice(0, max - 1)}…` : folded;
}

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

/** 게이트 하나가 안내나 결정에 쓴 Orca 항목 번호. 같은 봇의 것만 센다 */
function itemNumbersOf(gate: Gate, botId: string): number[] {
  const numbers: number[] = [];
  const offer = gate.chatApprovalOffer;
  if (offer?.item && offer.botId === botId) numbers.push(offer.item.number);
  const source = gate.decisionSource;
  if (source && source.botId === botId) numbers.push(source.item);
  return numbers;
}

/** 게이트 안내나 결정에 쓴 Orca 항목 번호. 닫힌 게이트도 센다 */
function gateItemNumbers(gates: Gate[], botId: string): Set<number> {
  return new Set(gates.flatMap((gate) => itemNumbersOf(gate, botId)));
}

/**
 * 질문의 바인딩 줄이 가리키는 게이트. 줄 하나가 통째로 itemBinding 배열이고
 * 게이트 id와 종류, 연 시각이 저장소의 게이트와 같을 때만 돌려준다.
 * 게이트 id는 순번이라 짐작할 수 있어서 id만으로는 남이 쓴 질문을 걸러내지 못한다
 */
function boundGate(question: string | undefined, gates: Map<string, Gate>): Gate | undefined {
  if (!question) return undefined;
  for (const line of question.split('\n')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line.trim());
    } catch {
      continue;
    }
    if (!Array.isArray(parsed) || parsed[0] !== ORCA_ITEM_BINDING) continue;
    const gate = typeof parsed[1] === 'string' ? gates.get(parsed[1]) : undefined;
    if (gate && parsed[2] === gate.type && parsed[3] === gate.openedAt) return gate;
  }
  return undefined;
}

/**
 * 바인딩 줄로 게이트 항목인지 본다. 바인딩 줄은 승인 질문과 gate list에 그대로 보여서
 * 다른 항목에 복사해 붙일 수 있다. 게이트가 항목 번호를 기록했으면 그 번호와 같을 때만 인정한다
 */
function isBoundGateItem(item: NeedsYouItem, gates: Map<string, Gate>, botId?: string): boolean {
  const gate = boundGate(item.question, gates);
  if (!gate) return false;
  const numbers = botId ? itemNumbersOf(gate, botId) : [];
  return numbers.length === 0 || numbers.includes(item.number);
}

class NotBotChat extends Error {}

function failure(message: string, result: { code: number; stderr: string }): Error {
  const stderr = result.stderr.split('\n').find((l) => l.trim()) ?? '';
  return new Error(`${message} (code ${result.code}${stderr ? `, ${oneLine(stderr, 120)}` : ''})`);
}

async function listPage(
  cli: OrcaCli,
  cursor: string | undefined,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  const args = ['bot', 'item', 'list', '--status', 'needs-you'];
  if (cursor) args.push('--cursor', cursor);
  args.push('--environment', 'local', '--json');
  const result = await cli.run(cli.command, args, { timeoutMs });
  let body: unknown;
  try {
    body = JSON.parse(result.stdout);
  } catch {
    throw failure('Orca 항목 목록을 읽을 수 없어요', result);
  }
  if (!isPlainObject(body)) throw failure('Orca 항목 목록을 읽을 수 없어요', result);
  if (isNotBotChat(body['error'])) throw new NotBotChat();
  if (result.code !== 0 || body['ok'] !== true || !isPlainObject(body['result']))
    throw failure('Orca 항목 목록을 가져오지 못했어요', result);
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
 * 게이트 승인 질문에 쓴 항목은 bot gate 안내와 겹치므로 뺀다. `gates`에는 닫힌 게이트까지 넘긴다.
 * 제목과 질문은 Orca 항목에서 온 글이라 제어 문자를 걷어내고 한 줄로 접어 싣는다.
 */
export async function readNeedsYou(input: {
  env: NodeJS.ProcessEnv;
  gates: Gate[];
  now?: number;
  staleMinutes?: number;
  deadlineMs?: number;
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
  const deadline = Date.now() + (input.deadlineMs ?? NEEDS_YOU_DEADLINE_MS);
  try {
    for (let page = 0; ; page++) {
      const left = deadline - Date.now();
      if (page > 0 && left < MIN_PAGE_MS) {
        truncated = true;
        break;
      }
      let result: Record<string, unknown>;
      try {
        result = await listPage(cli, cursor, Math.max(1, Math.min(PAGE_TIMEOUT_MS, left)));
      } catch (error) {
        // 앞 페이지를 이미 읽었으면 그 항목은 살리고 일부만 읽은 것으로 끝낸다
        if (page === 0) throw error;
        truncated = true;
        break;
      }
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
      detail: oneLine(error instanceof Error ? error.message : String(error)),
      items: [],
      gateItems: [],
    };
  }

  const fromGates = bot ? gateItemNumbers(gates, bot.id) : new Set<number>();
  const byId = new Map(gates.map((g) => [g.id, g]));
  const items: NeedsYouItem[] = [];
  const gateItems: number[] = [];
  for (const row of rows) {
    const item = parseItem(row, now, staleMs);
    if (!item) continue;
    if (fromGates.has(item.number) || isBoundGateItem(item, byId, bot?.id)) {
      gateItems.push(item.number);
      continue;
    }
    // 바인딩 판정은 줄 단위라 원문으로 하고 내보낼 때만 한 줄로 접는다
    items.push({
      ...item,
      title: oneLine(item.title, TITLE_MAX),
      ...(item.question ? { question: oneLine(item.question, QUESTION_MAX) } : {}),
    });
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
