import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gestaltHome } from '#core/core/home.js';
import { commandRecordsPath } from '#engine/execute/command-trust/approvals.js';
import {
  listPendingCommands,
  pendingCommandsPath,
  syncPendingCommands,
} from '#engine/execute/command-trust/pending.js';
import { listBlockedTasks, replaceBlockedTasks } from '#engine/execute/blocked-task-pending.js';
import {
  humanEyeChecksPath,
  listHumanEyeChecks,
  upsertHumanEyeCheck,
} from '#engine/execute/human-eye-pending.js';
import { updateWorkerInfo } from '#conductor/conductor/activity.js';
import { changeBotOwner } from '#conductor/conductor/bot-owner.js';
import { decisionResolve } from '#conductor/conductor/decision-commands.js';
import { openOrReuse } from '#conductor/conductor/gates.js';
import type { Ctx } from '#conductor/conductor/run-context.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { owner, runCtx } from './bot-fixtures.js';
import { botChatEnv, calls, fakeOrca } from './fake-orca.js';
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

  function botCtx(): Ctx {
    return { ...ctx, env: botChatEnv(ctx.store.dir) };
  }

  it('봇 채팅이면 거절하고 운영자 터미널로 안내한다', async () => {
    await expect(decisionResolve(botCtx(), id, { approve: true })).rejects.toThrow(
      '운영자 터미널에서 gestalt commands pending',
    );
  });

  describe('사람 확인', () => {
    let eyeId: string;
    let commandsBefore: string;

    beforeEach(() => {
      eyeId = upsertHumanEyeCheck({
        sessionId: 's1',
        repoRoot: root,
        worktreePath: root,
        acIds: ['AC-2', 'AC-3'],
        criteria: ['버튼 색이 시안과 같다', '모달이 부드럽게 열린다'],
        requestedAt: '2026-11-01T00:00:00.000Z',
      }).id;
      commandsBefore = readFileSync(pendingCommandsPath(), 'utf-8');
    });

    afterEach(() => {
      expect(readFileSync(pendingCommandsPath(), 'utf-8')).toBe(commandsBefore);
    });

    it.each([
      ['approve', 'approved'],
      ['reject', 'rejected'],
    ] as const)('--%s는 답과 시각을 남긴다', async (flag, outcome) => {
      const out = await decisionResolve(ctx, eyeId, { [flag]: true, json: true });
      expect(out).toEqual({
        json: {
          id: eyeId,
          outcome,
          sessionId: 's1',
          acIds: ['AC-2', 'AC-3'],
          delivered: false,
          hostActions: [],
          errors: [],
        },
      });
      const [item] = listHumanEyeChecks();
      expect(item).toMatchObject({ id: eyeId, answer: outcome });
      expect(Date.parse(item!.answeredAt!)).not.toBeNaN();
      // git 레포가 아닌 폴더라 커밋은 못 읽는다
      expect(item).not.toHaveProperty('confirmedCommit');
    });

    it('답한 뒤에는 세션에 반영하는 방법을 알린다', async () => {
      const { lines } = (await decisionResolve(ctx, eyeId, { approve: true })) as {
        lines: string[];
      };
      expect(lines.join('\n')).toContain('AC-2');
      expect(lines.join('\n')).toContain('evaluate');
      expect(lines.join('\n')).toContain('s1');
    });

    describe('주문의 워커가 살아 있으면', () => {
      const runWorker = (over: Parameters<typeof worker>[1]): void => {
        ctx.store.addOrder(order({ id: 'ord-1', status: 'running', workerId: 'wrk-1' }));
        ctx.store.startWorker(worker('ord-1', { id: 'wrk-1', ...over }));
        updateWorkerInfo(ctx.store.dir, 'wrk-1', { worktreePath: root });
      };

      it.each(['approve', 'reject'] as const)('--%s한 답을 반영하라고 전한다', async (flag) => {
        runWorker({ kind: 'orca-worktree', handle: 'dispatch-1' });
        const orca = fakeOrca(ctx.store.dir, 'orca', { 'orchestration send': { ok: true } });
        const env = { PATH: '/usr/bin:/bin', ORCA_CLI_COMMAND: orca.path };
        const out = await decisionResolve({ ...ctx, env }, eyeId, { [flag]: true, json: true });
        expect(out).toMatchObject({ json: { delivered: true, errors: [] } });
        const [sent] = calls(orca.log).filter((c) => c.startsWith('orchestration send'));
        expect(sent).toContain('dispatch:dispatch-1');
        expect(sent).toContain('sessionId s1와 빈 humanVerdicts');
      });

      it('호스트만 전할 수 있으면 할 일로 돌려준다', async () => {
        runWorker({ kind: 'git-worktree', handle: root });
        const out = await decisionResolve(ctx, eyeId, { approve: true, json: true });
        expect(out).toMatchObject({
          json: { delivered: false, hostActions: [{ type: 'send', workerId: 'wrk-1' }] },
        });
      });

      it('못 전해도 답은 남고 이유를 알린다', async () => {
        runWorker({ kind: 'orca-worktree', handle: 'dispatch-1' });
        const orca = fakeOrca(ctx.store.dir, 'orca');
        const env = { PATH: '/usr/bin:/bin', ORCA_CLI_COMMAND: orca.path };
        const out = (await decisionResolve({ ...ctx, env }, eyeId, { approve: true })) as {
          lines: string[];
        };
        expect(out.lines.join('\n')).toContain('답은 적었지만 워커에 못 알렸어요');
        expect(listHumanEyeChecks()[0]).toMatchObject({ answer: 'approved' });
      });
    });

    it('--discard는 거절한 항목도 지운다', async () => {
      await decisionResolve(ctx, eyeId, { reject: true });
      expect(await decisionResolve(ctx, eyeId, { discard: true, json: true })).toEqual({
        json: { id: eyeId, outcome: 'discarded', sessionId: 's1', acIds: ['AC-2', 'AC-3'] },
      });
      expect(listHumanEyeChecks()).toEqual([]);
      expect(await decisionResolve(ctx, eyeId, { discard: true, json: true })).toEqual({
        json: { id: eyeId, outcome: 'not-pending' },
      });
    });

    it('이미 답했거나 없는 id면 답을 안 바꾸고 대기 목록에 없다고 알린다', async () => {
      await decisionResolve(ctx, eyeId, { reject: true });
      for (const late of [eyeId, 'eye-000000000000'])
        expect(await decisionResolve(ctx, late, { approve: true, json: true })).toEqual({
          json: { id: late, outcome: 'not-pending' },
        });
      expect(listHumanEyeChecks().map((i) => i.answer)).toEqual(['rejected']);
    });

    it('워커 세션이 답하면 거절하고 항목에 답을 안 남긴다', async () => {
      const inWorker = { ...ctx, env: { ...ctx.env, GESTALT_CONDUCTOR_WORKER_ID: 'wrk-9' } };
      for (const answer of [{ approve: true }, { reject: true }, { discard: true }])
        await expect(decisionResolve(inWorker, eyeId, answer)).rejects.toThrow('wrk-9');
      expect(listHumanEyeChecks()[0]).not.toHaveProperty('answer');
    });

    it('봇 채팅이 답하면 거절하고 항목에 답을 안 남긴다', async () => {
      for (const flag of ['approve', 'reject', 'discard']) {
        const refused = decisionResolve(botCtx(), eyeId, { [flag]: true });
        await expect(refused).rejects.toThrow(
          `운영자 터미널에서 \`gestalt conductor decision resolve ${eyeId} --${flag}\``,
        );
        await expect(refused).rejects.not.toThrow('commands pending');
      }
      expect(listHumanEyeChecks()[0]).not.toHaveProperty('answer');
    });

    it('목록이 깨졌으면 파일을 그대로 두고 그 오류로 끝낸다', async () => {
      writeFileSync(humanEyeChecksPath(), '{ 깨짐');
      await expect(decisionResolve(ctx, eyeId, { approve: true })).rejects.toThrow('읽지 못했어요');
      expect(readFileSync(humanEyeChecksPath(), 'utf-8')).toBe('{ 깨짐');
    });
  });

  it('봇 채팅이 막힌 태스크에 답하면 거절하고 답을 안 남긴다', async () => {
    const blockId = 'block-000000000001';
    replaceBlockedTasks('s1', [
      {
        id: blockId,
        sessionId: 's1',
        repoRoot: root,
        worktreePath: root,
        taskId: 'task-0',
        title: '로그인 화면',
        failures: 3,
        reason: '사유',
        blockedAt: '2026-12-01T00:00:00.000Z',
      },
    ]);
    for (const answer of [{ choose: 'skip' }, { discard: true }])
      await expect(decisionResolve(botCtx(), blockId, answer)).rejects.toThrow('봇 채팅에서는');
    expect(listBlockedTasks({ unansweredOnly: true }).map((i) => i.id)).toEqual([blockId]);
  });

  it('명령 승인에는 --discard를 못 쓴다', async () => {
    await expect(decisionResolve(ctx, id, { discard: true })).rejects.toThrow('사람 확인(eye-)');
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
