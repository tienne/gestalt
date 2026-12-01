import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handoffDeps } from '#conductor/conductor/bot-handoff.js';
import { targetBotOwner } from '#conductor/conductor/bot-owner.js';
import { showScheduledBotAutomation } from '#conductor/conductor/orca-automation.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { gateResolve } from '#conductor/conductor/worker-commands.js';
import { runCtx } from './bot-fixtures.js';
import { cleanupStateDirs, tempStateDir } from './fixtures.js';

const chatId = randomUUID();

/**
 * 받은 인자를 로그 파일에 적고 봇 채팅 하나와 활성 봇 하나를 돌려주는 가짜 Orca CLI.
 * 자동화 조회는 실패로 답해서 어느 CLI가 불렸는지만 로그로 본다.
 */
function fakeOrca(dir: string, name: string): { path: string; log: string } {
  const path = resolve(dir, name);
  const log = resolve(dir, `${name}.log`);
  const chats = JSON.stringify({
    ok: true,
    result: { bot: 'Conductor', chats: [{ id: chatId, closed: false, self: true }] },
  });
  const bots = JSON.stringify({
    ok: true,
    result: { bots: [{ id: 'ops-bot', name: 'Conductor', paused: false }] },
  });
  writeFileSync(
    path,
    [
      '#!/bin/sh',
      `echo "$*" >> '${log}'`,
      `if [ "$1 $2" = "bot chats" ]; then echo '${chats}'; exit 0; fi`,
      `if [ "$1 $2" = "bot list" ]; then echo '${bots}'; exit 0; fi`,
      `echo '{"ok":false,"error":{"code":"not_found"}}'`,
      'exit 1',
      '',
    ].join('\n'),
  );
  chmodSync(path, 0o755);
  return { path, log };
}

function calls(log: string): string[] {
  return existsSync(log) ? readFileSync(log, 'utf-8').trim().split('\n') : [];
}

afterEach(() => {
  vi.unstubAllEnvs();
  cleanupStateDirs();
});

describe('봇 Orca CLI는 넘겨받은 env로만 찾는다', () => {
  it('targetBotOwner가 env의 ORCA_CLI_COMMAND를 쓰고 process.env의 값은 안 본다', async () => {
    const dir = tempStateDir();
    const injected = fakeOrca(dir, 'injected');
    const ambient = fakeOrca(dir, 'ambient');
    vi.stubEnv('ORCA_CLI_COMMAND', ambient.path);

    const owner = await targetBotOwner('Conductor', chatId, { ORCA_CLI_COMMAND: injected.path });

    expect(owner).toEqual({ botId: 'ops-bot', name: 'Conductor', chatId });
    expect(calls(injected.log)[0]).toMatch(/^bot chats --bot Conductor/);
    expect(calls(ambient.log)).toEqual([]);
  });

  it('env의 PATH에서 orca를 찾는다', async () => {
    const dir = resolve(tempStateDir());
    const injected = fakeOrca(dir, 'orca');

    await targetBotOwner('Conductor', chatId, { PATH: dir });

    expect(calls(injected.log).length).toBe(2);
  });

  it('env에 Orca가 없으면 process.env에 있어도 CLI가 없다고 거절한다', async () => {
    const ambient = fakeOrca(tempStateDir(), 'ambient');
    vi.stubEnv('ORCA_CLI_COMMAND', ambient.path);

    await expect(targetBotOwner('Conductor', chatId, {})).rejects.toThrow('Orca CLI가 필요해요');
    expect(calls(ambient.log)).toEqual([]);
  });

  it('handoffDeps(env)의 chat과 show가 같은 env의 CLI를 부른다', async () => {
    const dir = tempStateDir();
    const injected = fakeOrca(dir, 'injected');
    const ambient = fakeOrca(dir, 'ambient');
    vi.stubEnv('ORCA_CLI_COMMAND', ambient.path);
    const deps = handoffDeps({ ORCA_CLI_COMMAND: injected.path });

    await expect(deps.chat('Conductor', chatId)).resolves.toMatchObject({ chatId });
    await expect(deps.show('auto-1')).rejects.toThrow('Orca 자동화 show 실패 (not_found)');

    expect(calls(injected.log).at(-1)).toMatch(/^automations show --id auto-1/);
    expect(calls(ambient.log)).toEqual([]);
  });

  it('showScheduledBotAutomation이 env 없이는 CLI를 못 찾는다', async () => {
    const ambient = fakeOrca(tempStateDir(), 'ambient');
    vi.stubEnv('ORCA_CLI_COMMAND', ambient.path);

    await expect(showScheduledBotAutomation('auto-1', {})).rejects.toThrow('Orca CLI가 필요해요');
    expect(calls(ambient.log)).toEqual([]);
  });

  it('gateResolve가 Ctx.env의 Orca 세션으로 봇 채팅을 알아보고 거절한다', async () => {
    const store = ConductorStore.open(tempStateDir());
    const injected = fakeOrca(store.dir, 'injected');
    const ctx = {
      ...runCtx(store),
      env: { ORCA_AGENT_SESSION_ID: chatId, ORCA_CLI_COMMAND: injected.path },
    };

    await expect(gateResolve(ctx, 'gate-1', { approve: true })).rejects.toThrow(
      '봇 채팅에서는 서명한 결정만 bot decide로 접수해요',
    );
    expect(calls(injected.log)[0]).toMatch(/^bot chats --environment/);
  });
});
