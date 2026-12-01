import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '#conductor/conductor/run-context.js';
import {
  buildStatusReport,
  rateLimitLine,
  type StatusJson,
} from '#conductor/conductor/status-report.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { runCtx } from './bot-fixtures.js';
import { cleanupStateDirs, order, tempStateDir, worker } from './fixtures.js';

const NOW = '2026-11-01T03:00:00.000Z';
const AT = '2026-11-01T00:30:00.000Z';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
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

function jsonOf(ctx: Ctx, opts: { all?: boolean } = {}): StatusJson {
  const report = buildStatusReport(ctx, { ...opts, json: true });
  if (!('json' in report)) throw new Error('JSON 보고서가 아니에요');
  return report.json;
}

function linesOf(ctx: Ctx, opts: { all?: boolean } = {}): string[] {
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
