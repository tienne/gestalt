import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { handoffBot, type BotHandoffOptions } from '#conductor/conductor/bot-handoff.js';
import { automationCoordinationDir } from '#conductor/conductor/bot-handoff-coordination.js';
import { launchAutomationEdit } from '#conductor/conductor/bot-handoff-edit.js';
import { changeBotOwner, writeBotOwnership } from '#conductor/conductor/bot-owner.js';
import { readScheduledBotAutomation } from '#conductor/conductor/orca-automation.js';

export interface RunInput {
  dir: string;
  shared: string;
  schedule: string;
  editing: string;
  options: BotHandoffOptions;
  phase?: string;
  source: { botId: string; name: string; chatId: string };
}

// 이 단계들은 실행 중인 프로세스를 SIGKILL로 끊는다. 테스트 프로세스 안에서 돌리면 워커가 죽는다
export const KILL_PHASES = new Set([
  'before-claim',
  'after-claim',
  'before-edit',
  'shared-only',
  'during-edit',
  'before-clear',
  'after-clear',
]);

export async function runHandoff(input: RunInput): Promise<unknown> {
  const { dir, shared, schedule, editing, options, phase, source } = input;
  const killSelf = () => {
    if (!KILL_PHASES.has(phase ?? '')) throw new Error(`${phase}는 하위 프로세스에서만 끊는다`);
    process.kill(process.pid, 'SIGKILL');
  };
  if (phase === 'owner-release' || phase === 'owner-bind') {
    try {
      changeBotOwner(
        dir,
        source.chatId,
        phase === 'owner-bind' ? { ...source, chatId: options.chat } : undefined,
        shared,
      );
      return { status: 'owner-changed' };
    } catch (error) {
      return { status: 'blocked', detail: (error as Error).message };
    }
  }
  let reads = 0;
  let chats = 0;
  let closed = false;
  let clock: number | undefined;
  return handoffBot(dir, options, {
    coordinationRoot: () => shared,
    now: () => clock ?? Date.now(),
    chat: async (name, chatId) => {
      if (phase === 'no-orca-reads') throw new Error('Orca를 조회하면 안 된다');
      ++chats;
      if (closed || (phase === 'cancel-source-closes' && chats === 2))
        throw new Error('기존 채팅 닫힘');
      if (
        chats === 2 &&
        ['cancel-last-chat-moves', 'cancel-last-chat-expires'].includes(phase ?? '')
      ) {
        const automation = JSON.parse(readFileSync(schedule, 'utf8'));
        if (phase === 'cancel-last-chat-moves') {
          automation.bot.chat.sessionId = options.chat;
          writeFileSync(schedule, JSON.stringify(automation));
        } else {
          clock = automation.nextRunAt + 1;
          automation.nextRunAt = clock! + 1_000;
          writeFileSync(schedule, JSON.stringify(automation));
        }
      }
      return { name, chatId, botId: source.botId };
    },
    show: async () => {
      if (phase === 'no-orca-reads') throw new Error('Orca를 조회하면 안 된다');
      const automation = JSON.parse(readFileSync(schedule, 'utf8'));
      ++reads;
      if (phase === 'cancel-late-move' && reads === 2) {
        automation.bot.chat.sessionId = options.chat;
        writeFileSync(schedule, JSON.stringify(automation));
      }
      if (phase === 'cancel-last-show-closes-source' && reads === 2) closed = true;
      if (phase === 'cancel-third-show-closes-source' && reads === 3) closed = true;
      if (phase === 'cancel-claim-changes' && reads === 2)
        writeFileSync(
          join(automationCoordinationDir(shared, options.automation), 'claim.json'),
          JSON.stringify({ store: join(dir, 'another-store'), request: 'another-owner' }),
        );
      const record = readScheduledBotAutomation({ automation });
      if (phase === 'shared-only') {
        const intent = {
          id: options.request,
          approval: options.approve,
          automationId: options.automation,
          from: options.fromChat,
          to: options.chat,
          botId: source.botId,
          settings: record.settings,
          revision: 0,
        };
        writeFileSync(
          join(automationCoordinationDir(shared, options.automation), 'claim.json'),
          JSON.stringify({ store: dir, request: options.request, intent }),
        );
        killSelf();
      }
      return record;
    },
    write: (target, value) => {
      if (phase === 'after-claim' && value.handoffs.some((record) => record.editAttempt))
        killSelf();
      if (
        phase === 'after-clear' &&
        value.handoffs.some((record) => record.outcome === 'cancelled')
      )
        killSelf();
      writeBotOwnership(target, value);
      if (phase === 'before-claim') killSelf();
      if (phase === 'before-clear' && value.handoffs.some((record) => record.cancelPending))
        killSelf();
    },
    launchEdit: async (job) => {
      if (phase === 'before-edit') killSelf();
      const launched = launchAutomationEdit(job, process.env);
      if (phase === 'during-edit') {
        while (!existsSync(editing)) await delay(10);
        killSelf();
      }
      await launched;
    },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = JSON.parse(process.argv[2]!) as RunInput;
  console.log(JSON.stringify(await runHandoff(input)));
}
