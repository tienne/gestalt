import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { orderActivity } from '#conductor/conductor/activity.js';
import { rateLimitLine } from '#conductor/conductor/engine.js';
import { readRecentEvents } from '#conductor/conductor/recent-events.js';
import type { Ctx } from '#conductor/conductor/run-context.js';
import {
  buildStatusReport,
  type StatusJson,
  type StatusReportOptions,
} from '#conductor/conductor/status-report.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { runCtx } from './bot-fixtures.js';
import { cleanupStateDirs, order, tempStateDir, worker } from './fixtures.js';
import { humanEyeHome } from './human-eye-fixtures.js';

// 두 함수 다 파일을 못 읽어도 예외를 안 내서 파일을 깨뜨리는 방식으로는 실패 경로와 텍스트 모드의 미호출을 확인할 수 없다
vi.mock('#conductor/conductor/recent-events.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#conductor/conductor/recent-events.js')>();
  return { ...actual, readRecentEvents: vi.fn(actual.readRecentEvents) };
});
vi.mock('#conductor/conductor/activity.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#conductor/conductor/activity.js')>();
  return { ...actual, orderActivity: vi.fn(actual.orderActivity) };
});

const NOW = '2026-11-01T03:00:00.000Z';
const AT = '2026-11-01T00:30:00.000Z';

// status가 대기 목록도 읽어서 다른 테스트가 공용 홈에 남긴 결정이 섞이지 않게 한다
let home: ReturnType<typeof humanEyeHome>;

beforeEach(() => {
  home = humanEyeHome();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  home.cleanup();
  vi.useRealTimers();
  vi.mocked(readRecentEvents).mockClear();
  vi.mocked(orderActivity).mockClear();
  cleanupStateDirs();
});

/** 0단계 status-json 계약 테스트처럼 진행 중, 하위, 사람 담당, 끝난 주문과 bypass, 게이트를 한 저장소에 고루 넣는다 */
function seededCtx(): Ctx {
  const store = ConductorStore.open(tempStateDir());
  const base = runCtx(store);
  const ctx = { ...base, config: { ...base.config, repoPaths: { 'acme/web': '/repos/web' } } };
  store.append({ type: 'tick', at: '2026-11-01T00:00:00.000Z' });

  store.addOrder(order({ id: 'ord-queued', title: '배너 고치기', prRef: 'acme/app#7' }));
  store.addOrder(
    order({
      id: 'ord-running',
      title: '표 고치기',
      status: 'running',
      parentWorktree: '/w/feat',
      baseBranch: 'feat/table',
    }),
  );
  const running = worker('ord-running', {
    id: 'wrk-running',
    kind: 'orca-worktree',
    attempt: 2,
    handle: 'ctx_1',
    account: 'work',
    waiting: { reason: 'CI 대기', since: AT },
  });
  store.startWorker(running);
  store.updateOrder('ord-running', { workerId: running.id });
  store.saveCheckpoint({
    orderId: 'ord-running',
    workerId: running.id,
    skill: 'ship',
    phase: 'copilot',
    round: 2,
    next: 'Copilot 코멘트 3개 반영',
    completedSkills: ['interview', 'spec'],
    shipDir: '/tmp/ship',
    refs: ['/tmp/plan.md'],
    savedAt: '2026-11-01T00:20:00.000Z',
  });
  store.addOrder(order({ id: 'ord-child', title: '타입 정리', parentOrderId: 'ord-running' }));
  store.addOrder(
    order({
      id: 'ord-human',
      title: '사람이 가져간 일',
      status: 'human-owned',
      humanOwnedAt: '2026-11-01T02:00:00.000Z',
      prRef: 'acme/app#9',
    }),
  );

  store.addOrder(order({ id: 'ord-done', title: '끝난 일', repo: 'acme/web', status: 'running' }));
  const done = worker('ord-done', { id: 'wrk-done' });
  store.startWorker(done);
  store.updateOrder('ord-done', { workerId: done.id });
  store.append({
    type: 'report-applied',
    at: AT,
    name: 'r1.json',
    report: { workerId: done.id, status: 'done', summary: '끝냈어요\n둘째 줄', refs: [] },
  });
  store.updateOrder('ord-done', { status: 'done' });

  store.append({
    type: 'bypass',
    at: AT,
    record: { orderId: 'ord-queued', need: 'cleanup', action: '워크트리를 지웠어요', at: AT },
  });
  store.append({
    type: 'bypass',
    at: AT,
    record: { need: 'account-switch', action: 'work 계정으로 바꿨어요', at: AT },
  });
  store.openGate({
    id: 'gate-done',
    orderId: 'ord-done',
    type: 'no-procedure',
    status: 'open',
    reason: '끝난 주문의 게이트',
    refs: [],
    openedAt: '2026-11-01T00:33:00.000Z',
  });
  store.openGate({
    id: 'gate-free',
    type: 'no-procedure',
    status: 'open',
    reason: '절차 없음',
    refs: [],
    openedAt: '2026-11-01T00:34:00.000Z',
  });
  return ctx;
}

/** 계획을 줄기 둘로 쪼갠 부모와 자식 사이에 상관없는 주문을 끼워 넣는다. 자식 둘째는 한 번 다시 띄웠다 */
function splitCtx(parentStatus: 'running' | 'done' = 'running'): Ctx {
  const store = ConductorStore.open(tempStateDir());
  const ctx = runCtx(store);
  const sharedBranch = 'feat/plan-abcd1234';
  store.addOrder(
    order({
      id: 'ord-parent',
      title: '계획 실행',
      status: parentStatus,
      planSplit: { unit: 'stream', sharedBranch, children: 2 },
    }),
  );
  store.addOrder(order({ id: 'ord-other', title: '다른 일' }));
  const unit = (index: number, retries: number) => ({
    index,
    taskIds: [`task-${index}`],
    sharedBranch,
    dependsOn: [],
    retries,
  });
  store.addOrder(
    order({
      id: 'ord-u2',
      title: '단위 2',
      status: 'running',
      parentOrderId: 'ord-parent',
      planUnit: unit(1, 1),
    }),
  );
  store.addOrder(
    order({
      id: 'ord-u1',
      title: '단위 1',
      status: 'done',
      parentOrderId: 'ord-parent',
      planUnit: unit(0, 0),
    }),
  );
  return ctx;
}

function jsonOf(ctx: Ctx, opts: StatusReportOptions = {}): StatusJson {
  const report = buildStatusReport(ctx, { ...opts, json: true });
  if (!('json' in report)) throw new Error('JSON 보고서가 아니에요');
  return report.json;
}

function linesOf(ctx: Ctx, opts: StatusReportOptions = {}): string[] {
  const report = buildStatusReport(ctx, opts);
  if (!('lines' in report)) throw new Error('텍스트 보고서가 아니에요');
  return report.lines;
}

describe('buildStatusReport JSON', () => {
  it('빈 저장소는 계약 테스트와 같은 최상위 키를 같은 순서로 싣는다', () => {
    const ctx = runCtx(ConductorStore.open(tempStateDir()));
    const body = jsonOf(ctx);
    expect(Object.keys(body)).toEqual([
      'stateDir',
      'lastTickAt',
      'lastSuccessfulTickAt',
      'orders',
      'unassignedBypasses',
      'gates',
      'decisions',
      'conductor',
      'approvers',
      'recentEvents',
    ]);
    expect(body).toMatchObject({
      stateDir: ctx.store.dir,
      lastTickAt: null,
      lastSuccessfulTickAt: null,
      orders: [],
      unassignedBypasses: [],
      gates: [],
      approvers: { policy: 'missing', repos: [] },
      recentEvents: [],
    });
    expect(Object.keys(body.conductor).sort()).toEqual([
      'activeWorkers',
      'disconnectedWorkers',
      'maxWorkers',
      'pollIntervalSec',
      'prWatchRepos',
      'queuedOrders',
      'workerSlots',
    ]);
    expect(body.conductor).toMatchObject({
      maxWorkers: 6,
      workerSlots: {
        lookup: { active: 0, limit: 2 },
        review: { active: 0, limit: 2 },
        work: { active: 0, limit: 2 },
      },
    });
  });

  it('요청한 모델은 정한 주문에만 JSON과 텍스트로 싣는다', () => {
    const ctx = runCtx(ConductorStore.open(tempStateDir()));
    const modelRequest = {
      model: 'opus',
      effort: 'high',
      source: 'recommended',
      reason: '여러 레포를 고쳐요',
    } as const;
    ctx.store.addOrder(order({ id: 'ord-a', modelRequest }));
    ctx.store.addOrder(order({ id: 'ord-b' }));
    const [a, b] = jsonOf(ctx).orders;
    expect(a!['modelRequest']).toEqual(modelRequest);
    expect(b).not.toHaveProperty('modelRequest');
    expect(linesOf(ctx).filter((l) => l.includes('요청한 모델'))).toEqual([
      expect.stringContaining('opus(effort high), 컨덕터 추천. 여러 레포를 고쳐요'),
    ]);
  });

  it('주문 칸과 게이트, bypass, 승인자를 계약과 같은 이름으로 싣는다', () => {
    const body = jsonOf(seededCtx());
    expect(body.orders.map((o) => o['id'])).toEqual([
      'ord-queued',
      'ord-running',
      'ord-child',
      'ord-human',
    ]);
    const [queued, running, child, human] = body.orders;
    expect(queued).toMatchObject({
      pr: 'acme/app#7',
      workClass: 'work',
      awaitingDeploy: false,
      bypasses: [{ need: 'cleanup', action: '워크트리를 지웠어요', at: AT }],
    });
    expect(Object.keys(running!).sort()).toEqual([
      'account',
      'awaitingDeploy',
      'baseBranch',
      'bypasses',
      'checkpoint',
      'id',
      'parentWorktree',
      'repo',
      'scope',
      'skillChain',
      'status',
      'title',
      'updatedAt',
      'waiting',
      'workClass',
      'worker',
      'workerHandle',
      'workerKind',
      'workerStatus',
      'worktreeName',
    ]);
    expect(running).toMatchObject({
      worker: 'wrk-running',
      workerKind: 'orca-worktree',
      workerHandle: 'ctx_1',
      worktreeName: 'ord-running-2',
      // 재개에만 쓰는 refs와 shipDir는 빠진다
      checkpoint: {
        skill: 'ship',
        phase: 'copilot',
        round: 2,
        next: 'Copilot 코멘트 3개 반영',
        completedSkills: ['interview', 'spec'],
        savedAt: '2026-11-01T00:20:00.000Z',
      },
    });
    expect(running!['checkpoint']).not.toHaveProperty('refs');
    expect(child).toMatchObject({ parentOrderId: 'ord-running' });
    expect(human).toMatchObject({ humanOwnedAt: '2026-11-01T02:00:00.000Z', pr: 'acme/app#9' });

    expect(body.unassignedBypasses).toEqual([
      { need: 'account-switch', action: 'work 계정으로 바꿨어요', at: AT },
    ]);
    // orders에서 빠진 done 주문의 게이트도 주문 제목과 상태를 싣는다
    expect(body.gates).toEqual([
      {
        id: 'gate-done',
        type: 'no-procedure',
        orderId: 'ord-done',
        reason: '끝난 주문의 게이트',
        openedAt: '2026-11-01T00:33:00.000Z',
        orderTitle: '끝난 일',
        orderStatus: 'done',
      },
      {
        id: 'gate-free',
        type: 'no-procedure',
        orderId: null,
        reason: '절차 없음',
        openedAt: '2026-11-01T00:34:00.000Z',
      },
    ]);
    expect(body.approvers.repos.map((r) => r.repo)).toEqual(['acme/app', 'acme/web']);
    expect(body.recentEvents.length).toBeGreaterThan(0);
  });

  it('계획을 쪼갠 부모에는 planSplit, 자식에는 planUnit을 싣는다', () => {
    const orders = jsonOf(splitCtx(), { all: true }).orders;
    const byId = new Map(orders.map((o) => [o['id'], o]));
    expect(byId.get('ord-parent')?.['planSplit']).toEqual({
      unit: 'stream',
      sharedBranch: 'feat/plan-abcd1234',
      children: 2,
    });
    expect(byId.get('ord-u2')).toMatchObject({
      parentOrderId: 'ord-parent',
      planUnit: { index: 1, taskIds: ['task-1'], retries: 1 },
    });
    expect(byId.get('ord-other')).not.toHaveProperty('planSplit');
    expect(byId.get('ord-other')).not.toHaveProperty('planUnit');
  });

  it('all이면 끝난 주문과 마지막 요약을 싣는다', () => {
    const body = jsonOf(seededCtx(), { all: true });
    expect(body.orders.map((o) => [o['id'], o['lastSummary']])).toEqual([
      ['ord-queued', undefined],
      ['ord-running', undefined],
      ['ord-child', undefined],
      ['ord-human', undefined],
      ['ord-done', '끝냈어요\n둘째 줄'],
    ]);
  });

  it('최근 이벤트를 읽다 던져도 보고서는 만들고 오류를 마지막 칸에 싣는다', () => {
    const ctx = seededCtx();
    vi.mocked(readRecentEvents).mockImplementationOnce(() => {
      throw new Error('이벤트 로그를 못 읽어요');
    });
    const body = jsonOf(ctx);
    expect(body.recentEvents).toEqual([]);
    expect(body.recentEventsError).toBe('이벤트 로그를 못 읽어요');
    expect(Object.keys(body).at(-1)).toBe('recentEventsError');
  });

  it('withActivity면 주문마다 작업 내용 칸을 싣는다', () => {
    const body = jsonOf(seededCtx(), { withActivity: true });
    expect(body.orders).toHaveLength(4);
    for (const o of body.orders) {
      expect(o).toHaveProperty('activity');
      expect(o).toHaveProperty('changedFiles');
    }
    expect(orderActivity).toHaveBeenCalledTimes(4);
  });
});

describe('buildStatusReport 텍스트', () => {
  it('계약 테스트가 고정한 줄과 순서로 돌려준다', () => {
    expect(linesOf(seededCtx(), { all: true })).toEqual([
      '마지막 tick: 2026-11-01T00:00:00.000Z',
      '슬롯: 조회 0/2 · 리뷰 0/2 · 작업 2/2',
      '경고: 마지막 tick(2026-11-01T00:00:00.000Z) 뒤로 3시간 지났어요. 반복을 걸어 둔 컨덕터 세션이 닫혔거나 반복이 끊겼을 수 있어요',
      'ord-queued  queued  merge-through  acme/app  배너 고치기  [작업]',
      '  bypass 2026-11-01T00:30:00.000Z  cleanup  워크트리를 지웠어요',
      'ord-running  running  merge-through  acme/app  표 고치기  [작업]',
      'ord-child  queued  merge-through  acme/app  타입 정리  [작업]',
      'ord-human  human-owned  merge-through  acme/app  사람이 가져간 일  [작업]',
      '  사람 담당: 2026-11-01T02:00:00.000Z부터, PR acme/app#9',
      'ord-done  done  merge-through  acme/web  끝난 일  [작업]  끝냈어요 둘째 줄',
      'bypass 2026-11-01T00:30:00.000Z  account-switch  work 계정으로 바꿨어요',
      '승인자 acme/app  채팅 문구 승인',
      '승인자 acme/web  채팅 문구 승인',
      '게이트 gate-done  no-procedure  끝난 주문의 게이트',
      '게이트 gate-free  no-procedure  절차 없음',
    ]);
  });

  it('JSON 전용 칸인 봇 운영권 파일이 깨져도 텍스트 보고서는 만든다', () => {
    const ctx = seededCtx();
    writeFileSync(join(ctx.store.dir, 'bot-owner.json'), '{');
    expect(() => buildStatusReport(ctx, { json: true })).toThrow();
    expect(linesOf(ctx)[0]).toBe('마지막 tick: 2026-11-01T00:00:00.000Z');
  });

  it('주문 아래에 한도 대기 줄과 parked 주문의 사람 담당 줄을 붙인다', () => {
    const store = ConductorStore.open(tempStateDir());
    const ctx = runCtx(store);
    store.addOrder(order({ id: 'ord-limited', title: '한도 걸린 일', status: 'running' }));
    const limited = worker('ord-limited', {
      id: 'wrk-limited',
      kind: 'orca-worktree',
      status: 'stopped',
      stopReason: 'rate-limit',
      rateLimitedAt: AT,
      rateLimitResetsAt: '2026-11-01T05:00:00.000Z',
    });
    store.startWorker(limited);
    store.updateOrder('ord-limited', { workerId: limited.id });
    store.addOrder(
      order({
        id: 'ord-parked',
        title: '멈춘 일',
        status: 'parked',
        humanOwnedAt: '2026-11-01T02:00:00.000Z',
        prRef: 'acme/app#11',
      }),
    );

    const lines = linesOf(ctx);
    const at = (prefix: string) => lines.findIndex((l) => l.startsWith(prefix));
    const limitedAt = at('ord-limited  ');
    expect(lines.slice(limitedAt, limitedAt + 2)).toEqual([
      'ord-limited  running  merge-through  acme/app  한도 걸린 일  [작업]',
      `  한도 대기: wrk-limited ${AT}부터, 풀리는 시각 2026-11-01T05:00:00.000Z`,
    ]);
    const parkedAt = at('ord-parked  ');
    expect(lines.slice(parkedAt, parkedAt + 2)).toEqual([
      'ord-parked  parked  merge-through  acme/app  멈춘 일  [작업]',
      '  사람 담당: 2026-11-01T02:00:00.000Z부터, PR acme/app#11 (tick이 더 안 봐요. 머지했으면 order mark-merged)',
    ]);
  });

  it('계획 자식은 부모 줄 아래에 단위 순서로 들여 찍는다', () => {
    const lines = linesOf(splitCtx(), { all: true }).filter(
      (l) => l.startsWith('ord-') || l.startsWith('  └'),
    );
    expect(lines).toEqual([
      'ord-parent  running  merge-through  acme/app  계획 실행  [작업]  줄기 단위로 쪼갬, 1/2 끝',
      '  └ ord-u1  done  merge-through  acme/app  단위 1  [작업]  단위 1  재실행 0',
      '  └ ord-u2  running  merge-through  acme/app  단위 2  [작업]  단위 2  재실행 1',
      'ord-other  queued  merge-through  acme/app  다른 일  [작업]',
    ]);
  });

  it('부모가 목록에서 빠지면 계획 자식을 평평하게 찍는다', () => {
    const lines = linesOf(splitCtx('done')).filter(
      (l) => l.startsWith('ord-') || l.startsWith('  └'),
    );
    expect(lines).toEqual([
      'ord-other  queued  merge-through  acme/app  다른 일  [작업]',
      'ord-u2  running  merge-through  acme/app  단위 2  [작업]  단위 2  재실행 1',
    ]);
  });

  it('운영 상태 확인 기록을 환경별로 싣는다', () => {
    const ctx = seededCtx();
    const record = {
      holdsOrder: true,
      signalAt: AT,
      startedAt: AT,
      commit: 'a'.repeat(40),
      ref: 'run-1',
    };
    ctx.store.addOrder(
      order({
        id: 'ord-watching',
        status: 'merged',
        issueKey: 'APP-1',
        issueType: 'bug',
        mergedAt: AT,
        deployedAt: AT,
        postDeploy: {
          dev: { ...record, state: 'watching', checks: 3, consecutiveFailures: 1 },
          stage: {
            ...record,
            state: 'not-checked',
            checks: 0,
            consecutiveFailures: 0,
            reason: '명령 승인 대기',
          },
        },
      }),
    );
    const { orders } = jsonOf(ctx);
    expect(orders.find((o) => o['id'] === 'ord-watching')).toMatchObject({
      status: 'merged',
      awaitingDeploy: false,
    });
    expect(orders.find((o) => o['id'] === 'ord-watching')!['postDeploy']).toEqual({
      dev: { state: 'watching', checks: 3, consecutiveFailures: 1 },
      stage: {
        state: 'not-checked',
        checks: 0,
        consecutiveFailures: 0,
        reason: '명령 승인 대기',
      },
    });
    expect(orders.find((o) => o['id'] === 'ord-queued')).not.toHaveProperty('postDeploy');
  });

  it('텍스트 모드는 JSON 전용 칸인 최근 이벤트와 작업 내용을 읽지 않는다', () => {
    const ctx = seededCtx();
    linesOf(ctx, { all: true, withActivity: true });
    expect(readRecentEvents).not.toHaveBeenCalled();
    expect(orderActivity).not.toHaveBeenCalled();

    // 같은 저장소의 JSON 모드는 둘 다 읽는다. mock이 실제 호출 자리에 걸렸는지 대조한다
    jsonOf(ctx, { all: true, withActivity: true });
    expect(readRecentEvents).toHaveBeenCalledTimes(1);
    expect(orderActivity).toHaveBeenCalled();
  });

  it('패키지 로직은 warn으로 아무것도 알리지 않는다', () => {
    const ctx = seededCtx();
    buildStatusReport(ctx, { all: true });
    buildStatusReport(ctx, { all: true, json: true });
    expect(ctx.warn).not.toHaveBeenCalled();
  });
});

describe('rateLimitLine', () => {
  it('출력 문구로 판단한 한도는 근거를 붙인다', () => {
    expect(
      rateLimitLine({
        orderId: 'ord-1',
        workerId: 'wrk-1',
        since: AT,
        resetsAt: '2026-11-01T05:00:00.000Z',
        source: 'text',
      }),
    ).toBe(`한도 대기: wrk-1 ${AT}부터, 풀리는 시각 2026-11-01T05:00:00.000Z, 출력 문구로 판단`);
  });
});
