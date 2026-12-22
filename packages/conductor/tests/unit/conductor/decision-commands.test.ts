import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gestaltHome } from '#core/core/home.js';
import { listPendingCommands, syncPendingCommands } from '#engine/execute/command-trust/pending.js';
import { decisionResolve } from '#conductor/conductor/decision-commands.js';
import { openOrReuse } from '#conductor/conductor/gates.js';
import { NestedSpawnRefused } from '#conductor/conductor/launcher.js';
import type { Ctx } from '#conductor/conductor/run-context.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { runCtx } from './bot-fixtures.js';
import { fakeOrca } from './fake-orca.js';
import { cleanupStateDirs, order, tempStateDir } from './fixtures.js';

describe('명령 승인을 받을 수 없는 자리', () => {
  let ctx: Ctx;
  let root: string;
  let id: string;
  let previousHome: string | undefined;

  beforeEach(() => {
    previousHome = process.env['GESTALT_HOME'];
    // GESTALT_HOME은 상대경로면 무시되고 진짜 홈으로 돌아간다. tempStateDir()은 상대경로라 못 쓴다
    root = realpathSync(mkdtempSync(join(tmpdir(), 'conductor-decisions-')));
    process.env['GESTALT_HOME'] = root;
    expect(gestaltHome()).toBe(join(root, '.gestalt'));
    ctx = { ...runCtx(ConductorStore.open(tempStateDir())), env: { PATH: '' } };
    const command = './smoke.sh';
    const [item] = syncPendingCommands(root, {
      add: [{ command, acId: 'AC-1', sessionId: 's1', segments: [command], riskPatterns: [] }],
      settled: [],
    });
    id = item!.id;
  });

  afterEach(() => {
    // 거절한 답은 대기 항목을 그대로 둔다
    const left = listPendingCommands().map((p) => p.id);
    cleanupStateDirs();
    rmSync(root, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env['GESTALT_HOME'];
    else process.env['GESTALT_HOME'] = previousHome;
    expect(left).toEqual([id]);
  });

  it('워커 세션이면 거절한다', async () => {
    const worker = { ...ctx, env: { ...ctx.env, GESTALT_CONDUCTOR_WORKER_ID: 'wrk-9' } };
    await expect(decisionResolve(worker, id, { approve: true })).rejects.toThrow(
      NestedSpawnRefused,
    );
  });

  it('봇 채팅이면 거절하고 운영자 터미널로 안내한다', async () => {
    const chatId = randomUUID();
    const orca = fakeOrca(ctx.store.dir, 'orca', {
      'bot chats': {
        ok: true,
        result: { bot: 'Conductor', chats: [{ id: chatId, closed: false, self: true }] },
      },
      'bot list': {
        ok: true,
        result: { bots: [{ id: 'ops-bot', name: 'Conductor', paused: false }] },
      },
    });
    const bot = { ...ctx, env: { ORCA_AGENT_SESSION_ID: chatId, ORCA_CLI_COMMAND: orca.path } };
    await expect(decisionResolve(bot, id, { approve: true })).rejects.toThrow(
      '운영자 터미널에서 gestalt commands pending',
    );
  });

  it('게이트 id면 gate resolve로 안내한다', async () => {
    const o = order();
    ctx.store.addOrder(o);
    const { gate } = openOrReuse(ctx.store, { type: 'merge', orderId: o.id, reason: '머지' });
    await expect(decisionResolve(ctx, gate.id, { approve: true })).rejects.toThrow(
      'gestalt conductor gate resolve',
    );
  });
});
