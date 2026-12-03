import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  computePlanMetrics,
  planMetricsPath,
  transcriptTokens,
  workerTranscriptTokens,
  writePlanMetrics,
  type PlanMetrics,
} from '#conductor/conductor/plan-metrics.js';
import type { Gate, Order, Worker } from '#conductor/conductor/types.js';
import { cleanupStateDirs, order, tempStateDir, worker } from './fixtures.js';

afterEach(() => cleanupStateDirs());

const T0 = Date.parse('2026-11-01T00:00:00.000Z');
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const PLAN_ID = 'plan-1234';
const BRANCH = 'feat/plan-plan-123';

function parent(over: Partial<Order> = {}): Order {
  return order({
    id: 'ord-parent',
    createdAt: at(0),
    planSplit: { unit: 'stream', sharedBranch: BRANCH, children: 2 },
    preparedPlan: { plan: { planId: PLAN_ID } } as Order['preparedPlan'],
    ...over,
  });
}

function child(id: string, index: number, retries: number): Order {
  return order({
    id,
    parentOrderId: 'ord-parent',
    planUnit: { index, taskIds: [`task-${index}`], sharedBranch: BRANCH, dependsOn: [], retries },
  });
}

/** 자식 a는 한 번에 끝나고 b는 첫 시도가 실패해 두 번째 시도로 끝났다 */
function workers(): Map<string, Worker[]> {
  return new Map([
    ['ord-parent', [worker('ord-parent', { id: 'w-p', startedAt: at(40), lastSeenAt: at(50) })]],
    ['ord-a', [worker('ord-a', { id: 'w-a', startedAt: at(1), lastSeenAt: at(21) })]],
    [
      'ord-b',
      [
        worker('ord-b', { id: 'w-b1', attempt: 1, startedAt: at(1), lastSeenAt: at(11) }),
        worker('ord-b', { id: 'w-b2', attempt: 2, startedAt: at(12), lastSeenAt: at(37) }),
      ],
    ],
  ]);
}

const TOKENS: Record<string, number> = { 'w-p': 100, 'w-a': 1000, 'w-b1': 400, 'w-b2': 700 };

function gate(orderId: string, from: number, to?: number): Gate {
  return {
    id: `gate-${orderId}-${from}`,
    orderId,
    type: 'no-procedure',
    status: to === undefined ? 'open' : 'resolved',
    reason: '확인해 주세요',
    refs: [],
    openedAt: at(from),
    ...(to === undefined ? {} : { resolvedAt: at(to) }),
  };
}

function metrics(
  tokensOf: (w: Worker) => number | undefined = (w) => TOKENS[w.id],
  gates: Gate[] = [],
): PlanMetrics | undefined {
  const byOrder = workers();
  return computePlanMetrics({
    parent: parent(),
    children: [child('ord-a', 0, 0), child('ord-b', 1, 1)],
    workersOf: (id) => byOrder.get(id) ?? [],
    tokensOf,
    gatesOf: (id) => gates.filter((g) => g.orderId === id),
    endedAt: at(60),
  });
}

describe('computePlanMetrics', () => {
  it('끝까지 걸린 시간과 토큰, 단일 주문으로 미루어 셈한 값, 재실행 비율을 낸다', () => {
    expect(metrics()).toEqual({
      planId: PLAN_ID,
      parentOrderId: 'ord-parent',
      unit: 'stream',
      wallClockMs: 60 * 60_000,
      humanWaitMs: 0,
      tokens: 2200,
      // 부모 10분 + a 20분 + b 마지막 시도 25분. 실패한 첫 시도는 단일 주문이면 안 들었을 몫이라 뺀다
      baselineWallClockMs: 55 * 60_000,
      baselineTokens: 1800,
      children: 2,
      retries: 1,
      retryRate: 0.5,
      tokenMisses: 0,
      startedAt: at(0),
      endedAt: at(60),
    });
  });

  it('토큰을 못 센 워커가 있으면 합을 null로 두고 못 센 수를 남긴다', () => {
    const m = metrics((w) => (w.id === 'w-b1' ? undefined : TOKENS[w.id]));
    expect(m?.tokens).toBeNull();
    // 버린 시도만 못 셌으면 기준값은 그대로 센다
    expect(m?.baselineTokens).toBe(1800);
    expect(m?.tokenMisses).toBe(1);
  });

  it('게이트가 열려 사람을 기다린 시간은 걸린 시간과 기준값에서 뺀다', () => {
    const m = metrics(undefined, [
      // 부모 ship이 연 확인 자리. 부모 워커가 끝난 뒤까지 열려 있었다
      gate('ord-parent', 45, 58),
      // 같은 동안 하나 더 열렸다. 겹친 구간은 한 번만 뺀다
      gate('ord-parent', 50, 55),
      // b가 두 번째 시도를 띄우기 전에 연 확인 자리
      gate('ord-b', 11, 12),
      // 끝날 때까지 안 닫힌 게이트는 끝 시각까지 기다린 것으로 본다
      gate('ord-a', 59),
    ]);
    // 13분 + 1분 + 1분
    expect(m?.humanWaitMs).toBe(15 * 60_000);
    expect(m?.wallClockMs).toBe(45 * 60_000);
    // 부모 10분에서 45~50분 5분을 빼고 a 20분, b 마지막 시도 25분은 그대로다.
    // b의 게이트는 버린 시도와 마지막 시도 사이라 마지막 시도 시간과 안 겹친다
    expect(m?.baselineWallClockMs).toBe(50 * 60_000);
  });

  it('자식 게이트끼리 겹치면 걸린 시간에서는 한 번만 빼고 기준값에서는 워커마다 제 주문 게이트만 뺀다', () => {
    const m = metrics(undefined, [gate('ord-a', 15, 20), gate('ord-b', 18, 25)]);
    // 15~25분 합집합
    expect(m?.humanWaitMs).toBe(10 * 60_000);
    expect(m?.wallClockMs).toBe(50 * 60_000);
    // 부모 10분 + a 20분에서 제 게이트 5분을 뺀 15분 + b 마지막 시도 25분에서 제 게이트 7분을 뺀 18분.
    // ord-a 게이트는 b2 시간(12~37분)과도 겹치지만 b2 기준값에서는 빼지 않는다
    expect(m?.baselineWallClockMs).toBe(43 * 60_000);
  });

  it('사람이 답하지 않아 컨덕터가 닫은 게이트도 열려 있던 동안을 센다', () => {
    const m = metrics(undefined, [{ ...gate('ord-parent', 45, 58), decision: 'superseded' }]);
    expect(m?.humanWaitMs).toBe(13 * 60_000);
    expect(m?.wallClockMs).toBe(47 * 60_000);
  });

  it('쪼갠 부모가 아니거나 계획 id가 없으면 셈하지 않는다', () => {
    const base = {
      children: [],
      workersOf: () => [],
      tokensOf: () => 0,
      gatesOf: () => [],
      endedAt: at(1),
    };
    expect(
      computePlanMetrics({ ...base, parent: parent({ planSplit: undefined }) }),
    ).toBeUndefined();
    expect(
      computePlanMetrics({ ...base, parent: parent({ preparedPlan: undefined }) }),
    ).toBeUndefined();
  });
});

describe('writePlanMetrics', () => {
  it('계획마다 한 번만 쓰고 이미 있으면 덮어쓰지 않는다', () => {
    const dir = tempStateDir();
    const m = metrics()!;
    expect(writePlanMetrics(dir, m)).toBe(true);
    expect(writePlanMetrics(dir, { ...m, tokens: 1 })).toBe(false);
    const file = planMetricsPath(dir, PLAN_ID);
    expect(file).toBe(join(dir, 'plan-metrics', `${PLAN_ID}.json`));
    expect(JSON.parse(readFileSync(file, 'utf-8'))).toEqual(m);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('계획 id에 경로 문자가 있어도 plan-metrics 디렉토리 밖에 쓰지 않는다', () => {
    const dir = tempStateDir();
    expect(writePlanMetrics(dir, { ...metrics()!, planId: '../escape' })).toBe(true);
    expect(existsSync(join(dir, 'plan-metrics', '___escape.json'))).toBe(true);
    expect(existsSync(join(dir, 'escape.json'))).toBe(false);
  });
});

function assistant(id: string, usage: Record<string, number>): string {
  return JSON.stringify({ type: 'assistant', message: { id, usage } });
}

describe('transcriptTokens', () => {
  it('입력, 캐시, 출력 토큰을 메시지마다 한 번씩 더한다', () => {
    const usage = {
      input_tokens: 10,
      cache_creation_input_tokens: 20,
      cache_read_input_tokens: 30,
      output_tokens: 5,
    };
    const text = [
      JSON.stringify({ type: 'user', message: { content: 'hi' } }),
      assistant('m1', usage),
      // 같은 응답이 내용 블록마다 줄을 남기며 usage를 되풀이한다
      assistant('m1', usage),
      assistant('m2', { input_tokens: 1, output_tokens: 2 }),
      '{깨진 줄',
      '',
    ].join('\n');
    expect(transcriptTokens(text)).toBe(65 + 3);
  });
});

describe('workerTranscriptTokens', () => {
  const CWD = '/work/plan-child';

  it('워커 워크트리의 세션 트랜스크립트를 찾아 센다', () => {
    const stateDir = tempStateDir();
    const root = resolve(tempStateDir(), 'projects');
    const id = 'cccccccc-1111-2222-3333-444444444444';
    const dir = join(root, CWD.replace(/[^A-Za-z0-9-]/g, '-'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, `${id}.jsonl`),
      `${assistant('m1', { input_tokens: 7, output_tokens: 3 })}\n`,
    );
    const w = worker('ord-a', {
      kind: 'git-worktree',
      agent: 'claude',
      handle: CWD,
      sessionId: id,
    });
    expect(workerTranscriptTokens(stateDir, w, [root])).toBe(10);
  });

  it('트랜스크립트를 못 찾거나 Claude 워커가 아니면 undefined', () => {
    const stateDir = tempStateDir();
    const root = resolve(tempStateDir(), 'projects');
    expect(
      workerTranscriptTokens(stateDir, worker('ord-a', { kind: 'git-worktree', handle: CWD }), [
        root,
      ]),
    ).toBeUndefined();
    expect(
      workerTranscriptTokens(stateDir, worker('ord-a', { kind: 'subagent' }), [root]),
    ).toBeUndefined();
  });
});
