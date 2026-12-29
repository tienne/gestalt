import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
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
import { workerPlaces } from '#conductor/conductor/decisions.js';
import type { Ctx } from '#conductor/conductor/run-context.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { waitOutput } from '#conductor/conductor/tick-output.js';
import { conductorTick } from '#conductor/conductor/tick.js';
import {
  claimWaitOwner,
  consumeWaitCarry,
  hasWaitCarry,
  mergeWaitCarry,
  saveWaitCarry,
} from '#conductor/conductor/wait.js';
import { conductorWait } from '#conductor/conductor/wait-run.js';
import { runCtx } from './bot-fixtures.js';
import { cleanupStateDirs, order, tempStateDir, worker } from './fixtures.js';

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
    return addAll([command])[0]!;
  }

  function addAll(commands: string[]): string[] {
    const add = commands.map((command) => ({
      command,
      acId: 'AC-1',
      sessionId: 's1',
      segments: [command],
      riskPatterns: [],
    }));
    return syncPendingCommands(repoRoot, { add, settled: [] }).map((item) => item.id);
  }

  const smokes = (count: number) => Array.from({ length: count }, (_, i) => `./smoke-${i}.sh`);

  /** 시각을 손으로 미는 wait. onSleep은 tick 사이에, onTick은 tick 직전에 끼어드는 일을 흉내 낸다 */
  function runWait(onSleep: () => void = () => {}, onTick: () => void = () => {}) {
    return conductorWait(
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
      onTick,
    );
  }

  async function wait(onSleep?: () => void) {
    const report = await runWait(onSleep);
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
    addPending();
    let taken = false;
    // 결정이 실린 tick이 도는 중에 뺏어야 본 목록에 잘못 남기는지 알 수 있다
    const { result: first } = await runWait(undefined, () => {
      if (!taken) claimWaitOwner(ctx.store.dir);
      taken = true;
    });
    expect(first.reason).toBe('superseded');
    expect(first.last?.decisions).toHaveLength(1);
    expect(await wait()).toMatchObject({ reason: 'attention', reasons: ['decisions'] });
  });

  it('넘겨받은 결과와 합쳐도 이번 tick의 결정은 남는다', async () => {
    addPending();
    const { result } = await runWait();
    saveWaitCarry(ctx.store.dir, result.last!, ['warnings'], new Set());
    const merged = consumeWaitCarry(ctx.store.dir, (carried) => {
      expect(carried).toHaveLength(1);
      return mergeWaitCarry(result, carried);
    });
    expect(merged.last?.decisions).toEqual(result.last!.decisions);
  });

  it.each([
    [0, 0],
    [1, 0],
    [200, 0],
    [201, 0],
    [200, 1],
  ])('결정 %i개와 새 경고 %i개를 한 번 보여 준 뒤에는 다시 안 깨운다', async (count, warnings) => {
    addAll(smokes(count));
    // 옛 설정 키가 있으면 tick마다 경고가 하나 실린다
    if (warnings > 0) ctx = { ...ctx, config: { ...ctx.config, maxConcurrentWorkers: 3 } };
    const first = await wait();
    expect(first.reason).toBe(count + warnings > 0 ? 'attention' : 'timeout');
    for (let i = 0; i < 3; i++) expect((await wait()).reason).toBe('timeout');
  });

  it('이미 보여 준 결정은 id만 실어 할 일 하나인 결과가 파일로 밀리지 않는다', async () => {
    const old = addAll(smokes(20));
    const first = await runWait();
    expect(first.inline).toBe(false);

    const fresh = addPending('./new.sh');
    const report = await runWait();
    expect(report.inline).toBe(true);
    const { json } = waitOutput({ json: true }, report) as { json: Record<string, unknown> };
    expect(json['tick']).toMatchObject({ decisions: [{ id: fresh }], decisionsWaiting: old });
    expect(json['reportFile']).toBe(report.reportFile);
    // 파일에는 이미 보여 준 결정의 질문도 그대로 있고 어느 것이 이미 보여 준 것인지도 있다
    const file = JSON.parse(readFileSync(report.reportFile, 'utf-8')) as {
      decisions: { id: string; question: string }[];
      decisionsWaiting: string[];
    };
    expect(file.decisions.map((d) => d.id)).toEqual([...old, fresh]);
    expect(file.decisionsWaiting).toEqual(old);

    const { lines } = waitOutput({}, report) as { lines: string[] };
    expect(lines.filter((l) => l.startsWith('결정: '))).toEqual([
      expect.stringContaining(`결정: ${fresh} `),
    ]);
    expect(lines).toContain(`답을 기다리는 결정: ${old.join(', ')}`);
  });

  it('긴 결과의 파일에서도 같은 id로 새로 올라온 결정을 이미 보여 준 결정과 가른다', async () => {
    const kept = addPending('./kept.sh');
    const again = addAll(smokes(20));
    await runWait();
    advance(MINUTE);
    for (const id of again) approvePendingCommand(id);
    rmSync(commandRecordsPath());
    addAll(smokes(20));

    const report = await runWait();
    expect(report.inline).toBe(false);
    const file = JSON.parse(readFileSync(report.reportFile, 'utf-8')) as {
      decisions: { id: string }[];
      decisionsWaiting: string[];
    };
    expect(file.decisions.map((d) => d.id).sort()).toEqual([kept, ...again].sort());
    expect(file.decisionsWaiting).toEqual([kept]);
  });
});

describe('워커 자리의 레포 경로', () => {
  afterEach(cleanupStateDirs);

  it('repoPaths 키와 대소문자만 달라도 경로를 싣고 주문의 repo 철자는 그대로 둔다', () => {
    const store = ConductorStore.open(tempStateDir());
    const o = order();
    store.addOrder(o);
    store.startWorker(worker(o.id));
    expect(workerPlaces(store, { 'Acme/App': '/repos/app' })).toEqual([
      expect.objectContaining({ orderId: o.id, repo: 'acme/app', repoPath: '/repos/app' }),
    ]);
    expect(workerPlaces(store, { 'Acme/app': '/a', 'ACME/app': '/b' })[0]).not.toHaveProperty(
      'repoPath',
    );
  });
});
