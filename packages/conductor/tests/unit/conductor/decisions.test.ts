import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gestaltHome } from '#core/core/home.js';
import { commandRecordsPath } from '#engine/execute/command-trust/approvals.js';
import {
  approvePendingCommand,
  syncPendingCommands,
} from '#engine/execute/command-trust/pending.js';
import { writeLastRun } from '#conductor/conductor/archive.js';
import type { Ctx } from '#conductor/conductor/run-context.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { conductorTick } from '#conductor/conductor/tick.js';
import {
  claimWaitOwner,
  consumeWaitCarry,
  hasWaitCarry,
  saveWaitCarry,
} from '#conductor/conductor/wait.js';
import { conductorWait } from '#conductor/conductor/wait-run.js';
import { runCtx } from './bot-fixtures.js';
import { cleanupStateDirs, tempStateDir } from './fixtures.js';

const QUIET = { prWatch: false, queue: false };
const MINUTE = 60_000;

describe('주문에 묶이지 않는 결정', () => {
  let ctx: Ctx;
  let root: string;
  let repoRoot: string;
  let previousHome: string | undefined;
  let time: number;

  beforeEach(() => {
    previousHome = process.env['GESTALT_HOME'];
    // GESTALT_HOME은 상대경로면 무시되고 진짜 홈으로 돌아간다. tempStateDir()은 상대경로라 못 쓴다
    root = realpathSync(mkdtempSync(join(tmpdir(), 'conductor-decisions-')));
    process.env['GESTALT_HOME'] = root;
    expect(gestaltHome()).toBe(join(root, '.gestalt'));
    repoRoot = root;
    time = Date.parse('2026-12-01T00:00:00Z');
    vi.useFakeTimers({ toFake: ['Date'], now: time });
    const store = ConductorStore.open(tempStateDir());
    writeLastRun(store.dir, { at: new Date().toISOString() });
    ctx = { ...runCtx(store), env: { PATH: '' } };
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanupStateDirs();
    rmSync(root, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env['GESTALT_HOME'];
    else process.env['GESTALT_HOME'] = previousHome;
  });

  function advance(ms: number): void {
    time += ms;
    vi.setSystemTime(time);
  }

  function addPending(command = './smoke.sh'): string {
    const [item] = syncPendingCommands(repoRoot, {
      add: [{ command, acId: 'AC-1', sessionId: 's1', segments: [command], riskPatterns: [] }],
      settled: [],
    });
    return item!.id;
  }

  /** 시각을 손으로 미는 wait. onSleep은 tick 사이에 끼어드는 일을 흉내 낸다 */
  async function wait(onSleep: () => void = () => {}) {
    const report = await conductorWait(
      ctx,
      {
        readShip: vi.fn(),
        now: () => time,
        sleep: async (ms) => {
          advance(ms);
          onSleep();
        },
      },
      { ...QUIET, maxWaitSec: 300 },
    );
    return { reason: report.result.reason, reasons: report.result.reasons, full: report.full };
  }

  it('wait는 처음 보는 결정에서만 깨우고 답이 없는 동안 다시 안 깨운다', async () => {
    const id = addPending();
    expect(await wait()).toMatchObject({
      reason: 'attention',
      reasons: ['decisions'],
      full: { decisions: [{ id }] },
    });
    // 같은 항목을 다시 평가해 updatedAt이 바뀌어도 새 결정이 아니다
    expect(await wait(() => addPending())).toMatchObject({ reason: 'timeout' });
  });

  it('wait가 도는 중에 올라온 결정으로 깨운다', async () => {
    let added = false;
    const r = await wait(() => {
      if (!added) addPending();
      added = true;
    });
    expect(r).toMatchObject({ reason: 'attention', reasons: ['decisions'] });
  });

  it('승인 기록을 지운 뒤 같은 id로 다시 올라온 결정은 새로 깨운다', async () => {
    const id = addPending();
    await wait();
    advance(MINUTE);
    approvePendingCommand(id);
    rmSync(commandRecordsPath());
    expect(addPending()).toBe(id);
    expect(await wait()).toMatchObject({ reason: 'attention', reasons: ['decisions'] });
  });

  it('못 전한 wait 결과에는 결정을 안 싣는다. 다음 tick이 대기 목록을 다시 읽는다', async () => {
    addPending();
    const outcome = await conductorTick(ctx, { readShip: vi.fn() }, { ...QUIET, force: true });
    expect(outcome.decisions).toHaveLength(1);
    saveWaitCarry(ctx.store.dir, outcome, ['decisions'], new Set());
    expect(hasWaitCarry(ctx.store.dir)).toBe(false);

    saveWaitCarry(ctx.store.dir, outcome, ['hostActions', 'decisions'], new Set());
    consumeWaitCarry(ctx.store.dir, ([carried]) => {
      expect(carried!.reasons).toEqual(['hostActions']);
      expect(carried!.outcome).not.toHaveProperty('decisions');
    });
  });

  it('다른 wait에 넘어간 결정은 본 것으로 치지 않아 이어받은 wait가 깨운다', async () => {
    let taken = false;
    const first = await wait(() => {
      if (taken) return;
      taken = true;
      addPending();
      claimWaitOwner(ctx.store.dir);
    });
    expect(first.reason).toBe('superseded');
    expect(await wait()).toMatchObject({ reason: 'attention', reasons: ['decisions'] });
  });
});
