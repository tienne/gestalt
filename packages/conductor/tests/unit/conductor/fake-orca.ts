import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 받은 인자를 로그 파일에 한 줄씩 적는 가짜 Orca CLI.
 * replies의 키는 앞 두 인자("bot chats" 같은)이고 값은 그대로 stdout에 찍은 뒤 0으로 끝낸다.
 * 키에 없는 호출은 not_found로 답하고 1로 끝낸다.
 */
export function fakeOrca(
  dir: string,
  name: string,
  replies: Record<string, unknown> = {},
): { path: string; log: string } {
  const path = resolve(dir, name);
  const log = resolve(dir, `${name}.log`);
  writeFileSync(
    path,
    [
      '#!/bin/sh',
      `echo "$*" >> '${log}'`,
      ...Object.entries(replies).map(
        ([key, reply]) =>
          `if [ "$1 $2" = "${key}" ]; then echo '${JSON.stringify(reply)}'; exit 0; fi`,
      ),
      `echo '{"ok":false,"error":{"code":"not_found"}}'`,
      'exit 1',
      '',
    ].join('\n'),
  );
  chmodSync(path, 0o755);
  return { path, log };
}

/** 가짜 Orca CLI가 받은 호출을 줄마다 돌려준다. 한 번도 안 불렸으면 빈 배열 */
export function calls(log: string): string[] {
  return existsSync(log) ? readFileSync(log, 'utf-8').trim().split('\n') : [];
}

/** 봇 채팅에서 부른 것으로 보이는 환경 */
export function botChatEnv(dir: string) {
  const chatId = randomUUID();
  const orca = fakeOrca(dir, 'orca', {
    'bot chats': {
      ok: true,
      result: { bot: 'Conductor', chats: [{ id: chatId, closed: false, self: true }] },
    },
    'bot list': {
      ok: true,
      result: { bots: [{ id: 'ops-bot', name: 'Conductor', paused: false }] },
    },
  });
  return { ORCA_AGENT_SESSION_ID: chatId, ORCA_CLI_COMMAND: orca.path };
}
