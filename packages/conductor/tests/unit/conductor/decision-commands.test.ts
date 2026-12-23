import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gestaltHome } from '#core/core/home.js';
import { commandRecordsPath } from '#engine/execute/command-trust/approvals.js';
import { listPendingCommands, syncPendingCommands } from '#engine/execute/command-trust/pending.js';
import { changeBotOwner } from '#conductor/conductor/bot-owner.js';
import { decisionResolve } from '#conductor/conductor/decision-commands.js';
import { openOrReuse } from '#conductor/conductor/gates.js';
import type { Ctx } from '#conductor/conductor/run-context.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { owner, runCtx } from './bot-fixtures.js';
import { fakeOrca } from './fake-orca.js';
import { cleanupStateDirs, order, tempStateDir, worker } from './fixtures.js';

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
    const inWorker = { ...ctx, env: { ...ctx.env, GESTALT_CONDUCTOR_WORKER_ID: 'wrk-9' } };
    await expect(decisionResolve(inWorker, id, { approve: true })).rejects.toThrow(
      `gestalt conductor decision resolve ${id} --approve`,
    );
  });

  describe('빈 저장소를 --state-dir로 줬을 때', () => {
    // ctx의 저장소는 비어 있고 진짜 기록은 플래그 없이 정해지는 자리에 있다
    const defaultStore = () => ConductorStore.open(join(gestaltHome(), 'conductor'));

    it('오르카 워커의 워크트리면 기본 저장소의 기록으로 알아보고 거절한다', async () => {
      const store = defaultStore();
      store.addOrder(order({ id: 'ord-1' }));
      store.startWorker(worker('ord-1', { id: 'wrk-o', kind: 'orca-worktree', attempt: 1 }));
      const cwd = join(root, 'workspaces', 'ord-1-1');
      mkdirSync(cwd, { recursive: true });
      for (const answer of [{ approve: true }, { reject: true }])
        await expect(decisionResolve({ ...ctx, cwd }, id, answer)).rejects.toThrow(
          '여기는 워커 wrk-o의 세션',
        );
    });

    it('Orca로 확인하지 못했는데 기본 저장소에 운영 봇이 있으면 거절한다', async () => {
      const store = defaultStore();
      changeBotOwner(store.dir, undefined, owner);
      const env = { PATH: '', ORCA_AGENT_SESSION_ID: randomUUID() };
      await expect(decisionResolve({ ...ctx, env }, id, { approve: true })).rejects.toThrow(
        'Orca CLI에서 현재 세션을 확인해야 해요',
      );
    });
  });

  describe('--state-dir로 고른 저장소에만 기록이 있을 때', () => {
    it('오르카 워커의 워크트리면 거절한다', async () => {
      ctx.store.addOrder(order({ id: 'ord-1' }));
      ctx.store.startWorker(worker('ord-1', { id: 'wrk-s', kind: 'orca-worktree', attempt: 1 }));
      const cwd = join(root, 'workspaces', 'ord-1-1');
      mkdirSync(cwd, { recursive: true });
      await expect(decisionResolve({ ...ctx, cwd }, id, { approve: true })).rejects.toThrow(
        '여기는 워커 wrk-s의 세션',
      );
    });

    it('Orca로 확인하지 못했는데 운영 봇이 있으면 거절한다', async () => {
      changeBotOwner(ctx.store.dir, undefined, owner);
      const env = { PATH: '', ORCA_AGENT_SESSION_ID: randomUUID() };
      await expect(decisionResolve({ ...ctx, env }, id, { approve: true })).rejects.toThrow(
        'Orca CLI에서 현재 세션을 확인해야 해요',
      );
    });
  });

  it('승인 기록을 못 읽으면 이미 처리된 결정이라고 하지 않고 그 오류로 끝낸다', async () => {
    mkdirSync(commandRecordsPath(), { recursive: true });
    await expect(decisionResolve(ctx, id, { approve: true, json: true })).rejects.toThrow(/EISDIR/);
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
