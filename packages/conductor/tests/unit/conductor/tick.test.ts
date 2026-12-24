import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeLastRun } from '#conductor/conductor/archive.js';
import { closeHandedOffTabs } from '#conductor/conductor/handoff-close.js';
import { registerSession } from '#conductor/conductor/handoff.js';
import { NestedSpawnRefused } from '#conductor/conductor/launcher.js';
import type { ShipReader } from '#conductor/conductor/resume.js';
import { saveSkillCheckpoint } from '#conductor/conductor/resume.js';
import type { Ctx } from '#conductor/conductor/run-context.js';
import { touchSessionTick } from '#conductor/conductor/session-owner.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { conductorTick, tickJson } from '#conductor/conductor/tick.js';
import { hasWaitCarry, saveWaitCarry, WAIT_REPORT_FILE } from '#conductor/conductor/wait.js';
import { conductorWait } from '#conductor/conductor/wait-run.js';
import { upsertHumanEyeCheck } from '#engine/execute/human-eye-pending.js';
import { runCtx } from './bot-fixtures.js';
import { cleanupStateDirs, order, tempStateDir, worker } from './fixtures.js';

vi.mock('#conductor/conductor/handoff-close.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#conductor/conductor/handoff-close.js')>();
  return { ...actual, closeHandedOffTabs: vi.fn(actual.closeHandedOffTabs) };
});

const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';
const QUIET = { prWatch: false, queue: false };

afterEach(() => {
  vi.mocked(closeHandedOffTabs).mockClear();
  cleanupStateDirs();
});

/** PATH를 비워 진짜 orca와 gh를 못 찾게 한 실행 환경. 첫 tick의 일일 보관 대기는 건너뛴다 */
function fakeCtx(env: NodeJS.ProcessEnv = {}, config: Partial<Ctx['config']> = {}): Ctx {
  const store = ConductorStore.open(tempStateDir());
  writeLastRun(store.dir, { at: new Date().toISOString() });
  const base = runCtx(store);
  return { ...base, config: { ...base.config, ...config }, env: { PATH: '', ...env } };
}

/** 이름 바꾸기를 stderr 한 줄과 exit 1로 거절하는 가짜 orca CLI */
function failingOrca(dir: string): string {
  const file = resolve(dir, 'fake-orca');
  writeFileSync(file, '#!/bin/sh\necho rename refused >&2\nexit 1\n');
  chmodSync(file, 0o755);
  return file;
}

describe('conductorTick', () => {
  it('세션 없는 tick은 warn 없이 보고서를 돌려준다', async () => {
    const ctx = fakeCtx();
    const onClose = vi.fn();
    const outcome = await conductorTick(
      ctx,
      { readShip: vi.fn() },
      { ...QUIET, force: true },
      onClose,
    );
    expect(outcome.report.skipped).toBeFalsy();
    expect(outcome.report.counts).toMatchObject({ queued: 0, running: 0, openGates: 0 });
    expect(outcome.handoff).toBeUndefined();
    expect(outcome.handoffClose).toEqual([]);
    expect(onClose).toHaveBeenCalledWith([]);
    expect(ctx.warn).not.toHaveBeenCalled();
  });

  it('답을 기다리는 사람 확인을 그 워커의 주문과 함께 decisions에 싣는다', async () => {
    const home = mkdtempSync(join(tmpdir(), 'conductor-tick-'));
    vi.stubEnv('GESTALT_HOME', home);
    try {
      const ctx = fakeCtx();
      ctx.store.addOrder(order({ id: 'ord-1', status: 'running', workerId: 'wrk-1' }));
      ctx.store.startWorker(worker('ord-1', { id: 'wrk-1', kind: 'git-worktree', handle: home }));
      const { id } = upsertHumanEyeCheck({
        sessionId: 's1',
        repoRoot: home,
        worktreePath: home,
        acIds: ['AC-2'],
        criteria: ['버튼 색이 시안과 같다'],
        requestedAt: '2026-11-01T00:00:00.000Z',
      });
      const outcome = await conductorTick(ctx, { readShip: vi.fn() }, { ...QUIET, force: true });
      expect(tickJson(outcome)).toMatchObject({
        decisions: [{ id, kind: 'human-eye-check', owner: 'ord-1' }],
      });
    } finally {
      vi.unstubAllEnvs();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('재개를 판정할 때 넘겨받은 ShipReader로 ship 체크포인트를 읽는다', async () => {
    const ctx = fakeCtx();
    ctx.store.addOrder(order({ id: 'ord-1', status: 'running', workerId: 'wrk-1' }));
    ctx.store.startWorker(worker('ord-1', { id: 'wrk-1', kind: 'git-worktree', handle: '/wt/1' }));
    const atSave: ShipReader = () => ({ status: 'none' });
    saveSkillCheckpoint(
      ctx.store,
      { workerId: 'wrk-1', skill: 'ship', next: '라운드 2', completedSkills: [], shipDir: '.ship' },
      atSave,
    );
    ctx.store.updateWorker('wrk-1', { status: 'stopped' });
    const readShip = vi.fn<ShipReader>(() => ({
      status: 'mismatch',
      observed: {} as never,
      mismatches: [{ detail: '가짜 ship 체크포인트를 못 읽었어요' } as never],
    }));
    const outcome = await conductorTick(ctx, { readShip }, { ...QUIET, force: true });
    expect(readShip).toHaveBeenCalledWith('.ship');
    expect(outcome.report.escalated).toHaveLength(1);
    const gate = ctx.store.snapshot.gates[outcome.report.escalated[0]!];
    expect(gate?.reason).toContain('가짜 ship 체크포인트를 못 읽었어요');
  });

  it('예전 전체 상한이 설정에 있으면 tick 경고에 싣는다', async () => {
    const ctx = fakeCtx({}, { maxConcurrentWorkers: 3 });
    const outcome = await conductorTick(ctx, { readShip: vi.fn() }, { ...QUIET, force: true });
    expect(outcome.report.warnings).toContainEqual(
      expect.stringContaining('conductor.maxConcurrentWorkers(3)는 이제 안 써요'),
    );
  });

  it('중간 출력은 넘겨받기, 탭 이름 실패, 이전 탭 닫기 실패 순서로 warn에 올린다', async () => {
    const dir = tempStateDir();
    const ctx = fakeCtx({
      CLAUDE_CODE_SESSION_ID: S1,
      ORCA_TERMINAL_HANDLE: 'term_1',
      ORCA_CLI_COMMAND: failingOrca(dir),
    });
    const now = new Date();
    registerSession(ctx.store.dir, S2, ctx.cwd, now);
    touchSessionTick(ctx.store.dir, S2, now);
    vi.mocked(closeHandedOffTabs).mockRejectedValueOnce(new Error('sessions 읽기 실패'));
    const onClose = vi.fn();

    const outcome = await conductorTick(
      ctx,
      { readShip: vi.fn() },
      { ...QUIET, force: true, takeOver: true },
      onClose,
    );

    expect(vi.mocked(ctx.warn).mock.calls.map(([line]) => line)).toEqual([
      `컨덕터 세션 ${S2}를 넘겨받았어요. 그 세션의 tick은 이제 거절돼요`,
      '오르카 terminal rename 실패(1): rename refused',
      '경고: 이전 지휘자 탭을 닫지 못했어요: sessions 읽기 실패',
    ]);
    expect(onClose).toHaveBeenCalledWith([]);
    expect(outcome.handoffClose).toEqual([]);
    expect(outcome.handoff?.sessionId).toBe(S1);
  });

  it('다른 세션이 최근에 tick을 돌렸으면 새 세션 등록을 거절하고 warn은 남기지 않는다', async () => {
    const ctx = fakeCtx({ CLAUDE_CODE_SESSION_ID: S1 });
    const now = new Date();
    registerSession(ctx.store.dir, S2, ctx.cwd, now);
    touchSessionTick(ctx.store.dir, S2, now);
    await expect(
      conductorTick(ctx, { readShip: vi.fn() }, { ...QUIET, force: true }),
    ).rejects.toThrow('다른 컨덕터 세션이 돌고 있어요');
    expect(ctx.warn).not.toHaveBeenCalled();
  });

  it('워커 세션이면 tick을 돌리기 전에 거절한다', async () => {
    const ctx = fakeCtx({ GESTALT_CONDUCTOR_WORKER_ID: 'wrk-9' });
    const readShip = vi.fn<ShipReader>();
    await expect(conductorTick(ctx, { readShip }, QUIET)).rejects.toThrow(
      new NestedSpawnRefused('wrk-9'),
    );
    expect(readShip).not.toHaveBeenCalled();
  });
});

describe('conductorWait', () => {
  /** 손으로 돌리는 시계. sleep이 그만큼 시간을 민다 */
  function clock() {
    let t = Date.now();
    return {
      now: () => t,
      sleep: async (ms: number) => {
        t += ms;
      },
    };
  }

  it('할 일 없이 상한이 지나면 timeout으로 끝나고 보고서 파일을 쓰지 않는다', async () => {
    const ctx = fakeCtx();
    const onClose = vi.fn();
    const report = await conductorWait(
      ctx,
      { readShip: vi.fn(), ...clock() },
      { ...QUIET, maxWaitSec: 120 },
      onClose,
    );
    expect(report.result.reason).toBe('timeout');
    expect(report.result.ticks).toBeGreaterThan(1);
    expect(report.full).toBeUndefined();
    expect(report.inline).toBe(false);
    expect(report.reportFile).toBe(join(ctx.store.dir, WAIT_REPORT_FILE));
    expect(existsSync(report.reportFile)).toBe(false);
    // tick마다 앞 tick의 닫기 결과를 비우고 새 결과를 넘긴다
    expect(onClose.mock.calls.length).toBe(report.result.ticks * 2);
    expect(ctx.warn).not.toHaveBeenCalled();
  });

  it('할 일이 생기면 tick 결과를 보고서 파일에 쓰고 짧으면 그대로 싣는다', async () => {
    const ctx = fakeCtx({}, { maxConcurrentWorkers: 3 });
    const onReport = vi.fn();
    const report = await conductorWait(
      ctx,
      { readShip: vi.fn(), ...clock() },
      { ...QUIET, maxWaitSec: 120 },
      undefined,
      onReport,
    );
    expect(onReport).toHaveBeenCalledOnce();
    expect(onReport).toHaveBeenCalledWith(report);
    expect(report.result.reason).toBe('attention');
    expect(report.result.reasons).toEqual(['warnings']);
    expect(report.inline).toBe(true);
    expect(report.full).toEqual(tickJson(report.result.last!));
    expect(report.reportFile).toBe(join(ctx.store.dir, WAIT_REPORT_FILE));
    expect(JSON.parse(readFileSync(report.reportFile, 'utf-8'))).toEqual(report.full);
  });

  it('보고서 출력이 던지면 가져간 넘김 결과를 되돌려 다음 wait가 다시 싣는다', async () => {
    const ctx = fakeCtx({}, { maxConcurrentWorkers: 3 });
    const outcome = await conductorTick(ctx, { readShip: vi.fn() }, { ...QUIET, force: true });
    saveWaitCarry(ctx.store.dir, outcome, ['warnings'], new Set());
    const onReport = vi.fn(() => {
      throw new Error('stdout 닫힘');
    });
    await expect(
      conductorWait(
        ctx,
        { readShip: vi.fn(), ...clock() },
        { ...QUIET, maxWaitSec: 120 },
        undefined,
        onReport,
      ),
    ).rejects.toThrow('stdout 닫힘');
    expect(onReport).toHaveBeenCalledOnce();
    expect(hasWaitCarry(ctx.store.dir)).toBe(true);

    const next = await conductorWait(
      ctx,
      { readShip: vi.fn(), ...clock() },
      { ...QUIET, maxWaitSec: 120 },
    );
    // tick 없이 끝나야 reasons가 새 tick이 아니라 되돌린 넘김 결과에서 왔다고 볼 수 있다
    expect(next.result.ticks).toBe(0);
    expect(next.result.reasons).toEqual(['warnings']);
    expect(hasWaitCarry(ctx.store.dir)).toBe(false);
  });

  it('--max-wait-sec가 범위 밖이면 tick을 돌리지 않고 던진다', async () => {
    const ctx = fakeCtx();
    const readShip = vi.fn<ShipReader>();
    await expect(
      conductorWait(ctx, { readShip, ...clock() }, { ...QUIET, maxWaitSec: 0 }),
    ).rejects.toThrow('--max-wait-sec는 1~');
    expect(existsSync(join(ctx.store.dir, WAIT_REPORT_FILE))).toBe(false);
  });
});
