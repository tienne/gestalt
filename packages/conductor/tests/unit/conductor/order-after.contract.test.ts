import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inboxDirOf, tick, writeReport, type EngineDeps } from '#conductor/conductor/engine.js';
import { intakeOrder } from '#conductor/conductor/intake.js';
import type { Launcher, LaunchSpec } from '#conductor/conductor/launcher.js';
import { cancelOrder } from '#conductor/conductor/ownership.js';
import type { ConductorConfig } from '#conductor/conductor/scheduler.js';
import type { ConductorStore } from '#conductor/conductor/store.js';
import { cleanupStateDirs, clockedStore, noShip, order, tempStateDir } from './fixtures.js';

/**
 * `order add --after`로 넣은 주문 시리즈를 접수부터 tick으로 돌린다.
 * 뒤 주문은 앞 주문이 머지되거나 done이 될 때까지 워커를 안 받는다. 앞 주문이 머지 없이 끝나면 같이 취소된다.
 * 워커를 한 번 띄운 뒤 재개로 queued에 돌아온 주문은 앞 주문을 더 기다리지 않아서 취소하지 않는다
 */

beforeEach(() => vi.stubEnv('GESTALT_HOME', resolve(tempStateDir())));
afterEach(() => {
  vi.unstubAllEnvs();
  cleanupStateDirs();
});

const config: ConductorConfig = {
  workerLimits: { lookup: 2, review: 2, work: 4 },
  pollIntervalSec: 60,
  maxResumeAttempts: 3,
  staleAfterSec: 900,
  rateLimitEscalateAfterSec: 21600,
  waitingEscalateAfterSec: 21600,
  deployWaitMaxSec: 86400,
  orcaReleaseRetryMaxSec: 7200,
  defaultScope: 'approval',
  resultMaxChars: 2000,
  accounts: {},
  repoPaths: {},
  defaultAgent: 'claude',
  repoAgents: {},
  humanOwnedPollSec: 900,
  humanOwnedParkAfterSec: 86400,
};

function setup() {
  const { store, advance } = clockedStore();
  const started: LaunchSpec[] = [];
  const launcher: Launcher = {
    kind: 'git-worktree',
    start: async (spec) => {
      started.push(spec);
      return { handle: `h-${spec.worker.id}` };
    },
    send: async () => undefined,
    release: async () => undefined,
  };
  const d: EngineDeps = {
    readShip: noShip,
    config,
    launchers: { 'git-worktree': launcher },
    orcaAvailable: false,
    env: {},
    prState: { state: async () => ({ state: 'OPEN' }) },
  };
  // 시계를 돌려 createdAt이 겹치지 않게 한다. 대기열은 먼저 들어온 순서로 돈다
  const add = (title: string, after?: string[]) => {
    advance(1000);
    const out = intakeOrder(
      store,
      {
        source: 'spoken',
        repo: 'acme/app',
        title,
        skillChain: ['solve', 'ship'],
        ...(after ? { after } : {}),
      },
      config,
      { trusted: true },
    );
    if (!('order' in out)) throw new Error('주문이 없어요');
    return out.order.id;
  };
  return { store, d, started, add };
}

async function launchedBy(store: ConductorStore, d: EngineDeps): Promise<string[]> {
  return (await tick(store, d, { force: true })).launched.map((l) => l.orderId);
}

describe('--after 주문 시리즈', () => {
  it('앞 주문이 머지되기 전에는 뒤 주문에 워커를 안 붙이고 머지되면 다음 tick에 띄운다', async () => {
    const { store, d, started, add } = setup();
    const first = add('PR 1');
    const second = add('PR 2', [first]);
    const third = add('PR 3', [second]);

    expect(await launchedBy(store, d)).toEqual([first]);
    expect(await launchedBy(store, d)).toEqual([]);
    expect(store.order(second)!.workerId).toBeUndefined();

    // 사람이 앞 PR을 머지하면 merged가 되고 배포 신호를 기다려도 뒤 주문은 풀린다
    store.updateOrder(first, {
      status: 'merged',
      mergedAt: store.timestamp(),
      prRef: 'acme/app#255',
    });
    expect(await launchedBy(store, d)).toEqual([second]);
    expect(store.order(third)!.status).toBe('queued');

    const prompt = started.find((s) => s.order.id === second)!.prompt;
    expect(prompt).toContain(`- ${first}: PR 1 (PR acme/app#255)`);
  });

  it('앞 주문이 실패로 끝나면 다음 tick이 뒤 주문을 줄줄이 취소한다', async () => {
    const { store, d, add } = setup();
    const first = add('PR 1');
    const second = add('PR 2', [first]);
    const third = add('PR 3', [second]);
    expect(await launchedBy(store, d)).toEqual([first]);

    writeReport(
      inboxDirOf(store, d),
      {
        workerId: store.order(first)!.workerId!,
        status: 'failed',
        summary: '테스트가 깨졌어요',
        refs: [],
      },
      config.resultMaxChars,
    );
    await tick(store, d, { force: true });
    expect(store.order(first)!.status).toBe('failed');
    const report = await tick(store, d, { force: true });

    expect(report.launched).toEqual([]);
    expect([second, third].map((id) => store.order(id)!.status)).toEqual([
      'cancelled',
      'cancelled',
    ]);
    expect(store.order(second)!.cancelReason).toBe(
      `앞 주문(${first})이 머지 없이 failed로 끝나서 같이 취소`,
    );
    expect(store.order(third)!.cancelReason).toBe(
      `앞 주문(${second})이 머지 없이 cancelled로 끝나서 같이 취소`,
    );
  });

  it('워커를 한 번 띄운 뒤 재개로 queued에 돌아온 주문은 앞 주문이 실패해도 취소하지 않고 다시 띄운다', async () => {
    const { store, d, add } = setup();
    const first = add('PR 1');
    const second = add('PR 2', [first]);
    store.updateOrder(first, { status: 'failed' });
    store.updateOrder(second, { workerId: 'wrk-old' });
    const report = await tick(store, d, { force: true });

    expect(report.launched.map((l) => l.orderId)).toEqual([second]);
    expect(store.order(second)!.status).not.toBe('cancelled');
    expect(store.order(second)!.cancelReason).toBeUndefined();
    expect(report.warnings.some((w) => w.includes(second))).toBe(false);
  });

  it('앞 주문을 손으로 취소하면 다음 tick이 뒤 주문도 취소한다', async () => {
    const { store, d, add } = setup();
    const first = add('PR 1');
    const second = add('PR 2', [first]);
    expect(await launchedBy(store, d)).toEqual([first]);

    await cancelOrder(store, first, d.launchers, '방향을 바꿀게요');
    const report = await tick(store, d, { force: true });

    expect(store.order(second)!.status).toBe('cancelled');
    expect(report.warnings).toContain(
      `${second}: 앞 주문(${first})이 머지 없이 cancelled로 끝나서 --after로 기다리던 이 주문도 취소했어요`,
    );
  });

  it('계획 자식이면서 --after도 건 주문은 계획 쪽 사유로 한 번만 취소한다', async () => {
    const { store, d } = setup();
    store.addOrder(order({ id: 'ord-prev', status: 'failed' }));
    store.addOrder(order({ id: 'ord-sib', status: 'failed' }));
    store.addOrder(
      order({
        id: 'ord-kid',
        parentOrderId: 'ord-parent',
        after: ['ord-prev'],
        planUnit: {
          index: 1,
          taskIds: [],
          sharedBranch: 'plan/x',
          dependsOn: ['ord-sib'],
          retries: 0,
        },
      }),
    );
    const report = await tick(store, d, { force: true });

    expect(store.order('ord-kid')!.cancelReason).toBe(
      '계획 부모 주문(ord-parent)이 저장소에 없어서 같이 취소',
    );
    expect(report.warnings.filter((w) => w.startsWith('ord-kid:'))).toHaveLength(1);
  });

  it('parked 앞 주문 때문에 취소하면 경고에 mark-merged 안내를 붙인다', async () => {
    const { store, d, add } = setup();
    const first = add('PR 1');
    const second = add('PR 2', [first]);
    store.updateOrder(first, { status: 'parked' });
    const report = await tick(store, d, { force: true });

    expect(report.warnings).toContain(
      `${second}: 앞 주문(${first})이 머지 없이 parked로 끝나서 --after로 기다리던 이 주문도 취소했어요. 사람이 ${first}를 머지했으면 order mark-merged ${first} 뒤 --after 없이 다시 넣어 주세요`,
    );
    expect(store.order(second)!.cancelReason).toBe(
      `앞 주문(${first})이 머지 없이 parked로 끝나서 같이 취소. 사람이 ${first}를 머지했으면 order mark-merged ${first} 뒤 --after 없이 다시 넣어 주세요`,
    );
  });

  it('안내를 정하다 던져도 줄줄이 취소한 주문에는 기본 이유가 남는다', async () => {
    const { store, d, add } = setup();
    const first = add('PR 1');
    const second = add('PR 2', [first]);
    store.updateOrder(first, { status: 'parked' });
    const real = store.updateOrder.bind(store);
    vi.spyOn(store, 'updateOrder').mockImplementation((id, patch) => {
      if (!('status' in patch) && patch.cancelReason !== undefined)
        throw new Error('안내 쓰기 실패');
      return real(id, patch);
    });
    const report = await tick(store, d, { force: true });

    expect(report.errors).toContain('안내 쓰기 실패');
    expect(store.order(second)).toMatchObject({
      status: 'cancelled',
      cancelReason: `앞 주문(${first})이 머지 없이 parked로 끝나서 같이 취소`,
    });
  });

  it('parked 앞 주문 때문에 줄줄이 취소된 주문에는 새로 넣은 앞 주문에 --after를 걸라고 안내한다', async () => {
    const { store, d, add } = setup();
    const first = add('PR 1');
    const second = add('PR 2', [first]);
    const third = add('PR 3', [second]);
    const fourth = add('PR 4', [third]);
    store.updateOrder(first, { status: 'parked' });
    const report = await tick(store, d, { force: true });

    const chained = (prev: string) =>
      `사람이 ${first}를 머지했으면 먼저 ${prev}를 다시 넣어 주세요. 그때 받은 새 id를 --after에 걸어 이 주문을 넣으면 됩니다`;
    expect(report.warnings).toContain(
      `${third}: 앞 주문(${second})이 머지 없이 cancelled로 끝나서 --after로 기다리던 이 주문도 취소했어요. ${chained(second)}`,
    );
    expect(store.order(fourth)!.cancelReason).toBe(
      `앞 주문(${third})이 머지 없이 cancelled로 끝나서 같이 취소. ${chained(third)}`,
    );
    expect(report.warnings.find((w) => w.startsWith(`${third}:`))).not.toContain('--after 없이');
  });

  it('줄줄이 취소된 주문이 다른 앞 주문도 기다리면 다시 넣는 안내를 붙이지 않는다', async () => {
    const { store, d, add } = setup();
    const parked = add('PR 1');
    const chained = add('PR 2', [parked]);
    const other = add('PR 3');
    const last = add('PR 4', [chained, other]);
    store.updateOrder(parked, { status: 'parked' });
    const report = await tick(store, d, { force: true });

    expect(store.order(last)!.cancelReason).toBe(
      `앞 주문(${chained})이 머지 없이 cancelled로 끝나서 같이 취소`,
    );
    expect(report.warnings.find((w) => w.startsWith(`${last}:`))).not.toContain('다시 넣어');
  });

  it('줄줄이 취소된 주문의 다른 앞 주문이 이미 풀렸으면 새로 넣은 앞 주문에 --after를 걸라고 안내한다', async () => {
    const { store, d, add } = setup();
    const parked = add('PR 1');
    const chained = add('PR 2', [parked]);
    const doneOne = add('PR 3');
    const last = add('PR 4', [chained, doneOne]);
    store.updateOrder(parked, { status: 'parked' });
    store.updateOrder(doneOne, { status: 'done' });
    const report = await tick(store, d, { force: true });

    const reason = `앞 주문(${chained})이 머지 없이 cancelled로 끝나서`;
    const hint = `사람이 ${parked}를 머지했으면 먼저 ${chained}를 다시 넣어 주세요. 그때 받은 새 id를 --after에 걸어 이 주문을 넣으면 됩니다`;
    expect(store.order(last)!.cancelReason).toBe(`${reason} 같이 취소. ${hint}`);
    expect(report.warnings).toContain(
      `${last}: ${reason} --after로 기다리던 이 주문도 취소했어요. ${hint}`,
    );
  });

  it('parked 말고 아직 안 끝난 앞 주문이 있으면 그 주문만 --after에 걸라고 안내한다', async () => {
    const { store, d, add } = setup();
    const parked = add('PR 1');
    const running = add('PR 2');
    const next = add('PR 3', [parked, running]);
    store.updateOrder(parked, { status: 'parked' });
    store.updateOrder(running, { status: 'running' });
    const report = await tick(store, d, { force: true });

    const reason = `앞 주문(${parked})이 머지 없이 parked로 끝나서`;
    const hint = `사람이 ${parked}를 머지했으면 order mark-merged ${parked} 뒤 남은 앞 주문 ${running}만 --after에 걸어 다시 넣어 주세요`;
    expect(store.order(next)!.cancelReason).toBe(`${reason} 같이 취소. ${hint}`);
    expect(report.warnings).toContain(
      `${next}: ${reason} --after로 기다리던 이 주문도 취소했어요. ${hint}`,
    );
  });

  it('같은 tick에 취소될 앞 주문은 남은 앞 주문으로 안내하지 않는다', async () => {
    const { store, d, add } = setup();
    const first = add('PR 1');
    const otherParked = add('PR 2');
    const second = add('PR 3', [first]);
    const third = add('PR 4', [second, otherParked]);
    store.updateOrder(first, { status: 'parked' });
    store.updateOrder(otherParked, { status: 'parked' });
    await tick(store, d, { force: true });

    expect(store.order(second)!.status).toBe('cancelled');
    expect(store.order(third)!.cancelReason).toBe(
      `앞 주문(${second})이 머지 없이 cancelled로 끝나서 같이 취소`,
    );
  });

  it('parked 앞 주문이 둘이면 mark-merged 안내를 붙이지 않는다', async () => {
    const { store, d, add } = setup();
    const a = add('PR 1');
    const b = add('PR 2');
    const next = add('PR 3', [a, b]);
    store.updateOrder(a, { status: 'parked' });
    store.updateOrder(b, { status: 'parked' });
    await tick(store, d, { force: true });

    expect(store.order(next)!.cancelReason).toBe(
      `앞 주문(${a})이 머지 없이 parked로 끝나서 같이 취소`,
    );
  });

  it('parked가 아닌 앞 주문 때문에 줄줄이 취소되면 다시 넣는 안내를 붙이지 않는다', async () => {
    const { store, d, add } = setup();
    const first = add('PR 1');
    const second = add('PR 2', [first]);
    const third = add('PR 3', [second]);
    store.updateOrder(first, { status: 'failed' });
    await tick(store, d, { force: true });

    expect(store.order(third)!.cancelReason).toBe(
      `앞 주문(${second})이 머지 없이 cancelled로 끝나서 같이 취소`,
    );
  });
});
