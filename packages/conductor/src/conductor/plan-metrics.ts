import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  readsClaudeTranscript,
  readWorkerInfo,
  safeId,
  updateWorkerInfo,
  worktreeOf,
} from './activity.js';
import type { Launcher } from './launcher.js';
import { locateWorkerTranscript } from './transcript.js';
import type { Gate, Order, PlanSplitUnit, Worker } from './types.js';

/**
 * 계획 하나를 쪼개 돌린 결과. 단일 주문 기준값은 실제로 따로 돌린 값이 아니라 이번 실행에서 미루어 셈한 값이다.
 * 자식 워커들이 차례로 돌았다고 보고 소요 시간을 더한다. 실패해서 버린 시도는 뺀다.
 * 시간은 양쪽 다 게이트가 열려 사람을 기다린 동안을 뺀다. 단일 주문도 같은 확인 자리에서 사람을 기다렸을 테고
 * 사람이 언제 답하느냐에 따라 값이 몇 분씩 흔들려서 쪼갠 효과와 섞이기 때문이다
 */
export interface PlanMetrics {
  planId: string;
  parentOrderId: string;
  unit: PlanSplitUnit;
  /** 부모 접수부터 부모가 끝날 때까지에서 humanWaitMs를 뺀 값 */
  wallClockMs: number;
  /** 부모와 자식 중 하나라도 게이트가 열려 있던 시간의 합. 겹친 구간은 한 번만 센다 */
  humanWaitMs: number;
  /** 부모와 자식의 모든 워커 토큰 합. 한 워커라도 못 셌으면 null */
  tokens: number | null;
  /** 자식마다 마지막 시도 워커의 소요 시간 합에 부모 워커 소요 시간을 더한 값. 워커마다 제 주문의 게이트가 열려 있던 시간은 뺀다 */
  baselineWallClockMs: number;
  /** 자식마다 마지막 시도 워커의 토큰 합에 부모 워커 토큰을 더한 값. 한 워커라도 못 셌으면 null */
  baselineTokens: number | null;
  children: number;
  /** 실패해서 다시 띄운 자식 수의 합 */
  retries: number;
  /** retries / children */
  retryRate: number;
  /** 토큰을 못 센 워커 수 */
  tokenMisses: number;
  startedAt: string;
  endedAt: string;
}

export interface PlanMetricsInput {
  parent: Order;
  children: Order[];
  workersOf: (orderId: string) => Worker[];
  /** 워커 하나의 토큰. 트랜스크립트를 못 찾으면 undefined */
  tokensOf: (worker: Worker) => number | undefined;
  /** 주문의 게이트. 종료된 것도 싣는다 */
  gatesOf: (orderId: string) => Gate[];
  endedAt: string;
}

/** 쪼갠 부모가 아니거나 계획이 없으면 undefined */
export function computePlanMetrics(input: PlanMetricsInput): PlanMetrics | undefined {
  const { parent, children, workersOf, tokensOf, gatesOf, endedAt } = input;
  const planId = parent.preparedPlan?.plan.planId;
  if (!parent.planSplit || !planId) return undefined;

  let misses = 0;
  const tokenOf = (w: Worker): number | undefined => {
    const n = tokensOf(w);
    if (n === undefined) misses++;
    return n;
  };
  const sum = (list: (number | undefined)[]): number | null =>
    list.some((n) => n === undefined) ? null : list.reduce<number>((a, n) => a + n!, 0);

  const parentWorkers = workersOf(parent.id);
  const childWorkers = children.map((c) => workersOf(c.id));
  const all = [...parentWorkers, ...childWorkers.flat()];
  const counted = new Map(all.map((w) => [w.id, tokenOf(w)]));
  const kept = [...parentWorkers, ...childWorkers.flatMap((ws) => lastAttempt(ws))];

  // 아직 열린 게이트는 끝날 때까지 기다린 것으로 본다.
  // 게이트 결정이 superseded나 taken-over여도 열려 있던 동안을 센다.
  // 사람이 답하지 않고 PR을 직접 머지했거나 넘겨받으면 컨덕터가 게이트를 이 결정으로 종료한다.
  // 이때도 열려 있던 시간은 사람이 언제 움직였느냐에 따라 달라진다
  const waitsOf = (orderId: string): Span[] =>
    gatesOf(orderId).map((g) => ({ from: g.openedAt, to: g.resolvedAt ?? endedAt }));
  const allWaits = [parent, ...children].flatMap((o) => waitsOf(o.id));
  const humanWaitMs = overlapMs(allWaits, { from: parent.createdAt, to: endedAt });
  const workMs = (w: Worker): number =>
    elapsed(w.startedAt, w.lastSeenAt) -
    overlapMs(waitsOf(w.orderId), { from: w.startedAt, to: w.lastSeenAt });

  const retries = children.reduce((n, c) => n + (c.planUnit?.retries ?? 0), 0);
  return {
    planId,
    parentOrderId: parent.id,
    unit: parent.planSplit.unit,
    wallClockMs: elapsed(parent.createdAt, endedAt) - humanWaitMs,
    humanWaitMs,
    tokens: sum(all.map((w) => counted.get(w.id))),
    baselineWallClockMs: kept.reduce((n, w) => n + workMs(w), 0),
    baselineTokens: sum(kept.map((w) => counted.get(w.id))),
    children: children.length,
    retries,
    retryRate: children.length ? retries / children.length : 0,
    tokenMisses: misses,
    startedAt: parent.createdAt,
    endedAt,
  };
}

/** 마지막 시도 하나만 남긴다. 앞 시도는 실패해서 버렸거나 끊겨서 이어받은 것이다 */
function lastAttempt(workers: Worker[]): Worker[] {
  const last = workers.reduce<Worker | undefined>(
    (a, w) => (!a || w.attempt > a.attempt ? w : a),
    undefined,
  );
  return last ? [last] : [];
}

function elapsed(from: string, to: string): number {
  const ms = Date.parse(to) - Date.parse(from);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

interface Span {
  from: string;
  to: string;
}

/** 구간들이 window와 겹치는 길이. 구간끼리 겹치면 한 번만 센다 */
function overlapMs(spans: Span[], window: Span): number {
  const lo = Date.parse(window.from);
  const hi = Date.parse(window.to);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return 0;
  const clipped = spans
    .map((s) => [Math.max(Date.parse(s.from), lo), Math.min(Date.parse(s.to), hi)] as const)
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let end = -Infinity;
  for (const [a, b] of clipped) {
    if (b <= end) continue;
    total += b - Math.max(a, end);
    end = b;
  }
  return total;
}

export function planMetricsPath(stateDir: string, planId: string): string {
  return join(stateDir, 'plan-metrics', `${safeId(planId)}.json`);
}

/** 측정이 이만큼 실패하면 그 계획은 더 시도하지 않는다. tick마다 트랜스크립트를 다시 읽지 않게 막는다 */
export const PLAN_METRICS_MAX_FAILURES = 3;

function failuresPath(stateDir: string, planId: string): string {
  return join(stateDir, 'plan-metrics', `${safeId(planId)}.failures`);
}

/** 지금까지 측정이 실패한 횟수. tick은 매번 새 프로세스라 저장소에 남긴 값을 읽는다 */
export function planMetricsFailures(stateDir: string, planId: string): number {
  try {
    const n = Number(readFileSync(failuresPath(stateDir, planId), 'utf-8').trim());
    return Number.isInteger(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

/** 실패 횟수를 하나 올려 쓰고 새 값을 돌려준다. 못 써도 던지지 않는다. 측정은 주문 진행과 무관해서다 */
export function notePlanMetricsFailure(stateDir: string, planId: string): number {
  const n = planMetricsFailures(stateDir, planId) + 1;
  try {
    mkdirSync(join(stateDir, 'plan-metrics'), { recursive: true, mode: 0o700 });
    writeFileSync(failuresPath(stateDir, planId), `${n}\n`, { mode: 0o600 });
  } catch {
    // 다음 tick이 같은 횟수부터 다시 센다
  }
  return n;
}

/** 계획마다 한 번만 쓴다. 이미 있으면 덮어쓰지 않고 false를 돌려준다 */
export function writePlanMetrics(stateDir: string, metrics: PlanMetrics): boolean {
  const file = planMetricsPath(stateDir, metrics.planId);
  mkdirSync(join(stateDir, 'plan-metrics'), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(file, `${JSON.stringify(metrics, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  }
}

/**
 * 트랜스크립트 한 파일의 토큰 합. 입력, 캐시 쓰기, 캐시 읽기, 출력을 다 센다.
 * 응답 하나가 내용 블록마다 줄을 따로 남기고 usage를 되풀이하므로 메시지 id로 한 번만 센다
 */
export function transcriptTokens(text: string): number {
  const seen = new Set<string>();
  let total = 0;
  for (const line of text.split('\n')) {
    // usage가 없는 줄은 셀 게 없어서 파싱하지 않는다. 트랜스크립트 대부분이 이런 줄이다
    if (!line.includes('"usage"')) continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const e = entry as {
      type?: unknown;
      message?: { id?: unknown; usage?: Record<string, unknown> };
    };
    if (e.type !== 'assistant' || !e.message?.usage) continue;
    const id = typeof e.message.id === 'string' ? e.message.id : undefined;
    if (id) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    const u = e.message.usage;
    total +=
      num(u['input_tokens']) +
      num(u['cache_creation_input_tokens']) +
      num(u['cache_read_input_tokens']) +
      num(u['output_tokens']);
  }
  return total;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/**
 * 워크트리 경로가 안 남은 워커를 런처에 한 번 더 물어 기록한다. 착수 응답에 경로가 없었고 tick 활동 갱신도
 * 못 보고 끝난 워커가 여기 걸린다. 못 찾으면 그대로 두고 토큰 셈이 못 센 워커로 친다
 */
export async function fillWorkerWorktreePaths(
  stateDir: string,
  workers: Worker[],
  launchers: Partial<Record<Worker['kind'], Pick<Launcher, 'worktreePath'>>>,
): Promise<void> {
  for (const w of workers) {
    if (!readsClaudeTranscript(w) || worktreeOf(w, readWorkerInfo(stateDir, w.id))) continue;
    const path = await launchers[w.kind]?.worktreePath?.(w).catch(() => undefined);
    if (path) updateWorkerInfo(stateDir, w.id, { worktreePath: path });
  }
}

/** 엔진 기본 토큰 셈. 워커 워크트리의 Claude Code 트랜스크립트를 찾아 센다. 못 찾으면 undefined */
export function workerTranscriptTokens(
  stateDir: string,
  w: Worker,
  roots?: string[],
): number | undefined {
  if (!readsClaudeTranscript(w)) return undefined;
  const cwd = worktreeOf(w, readWorkerInfo(stateDir, w.id));
  if (!cwd) return undefined;
  const file = locateWorkerTranscript({
    cwd,
    startedAt: w.startedAt,
    endedAt: w.lastSeenAt,
    ...(w.sessionId ? { sessionId: w.sessionId } : {}),
    ...(roots ? { roots } : {}),
  });
  if (!file) return undefined;
  try {
    return transcriptTokens(readFileSync(file, 'utf-8'));
  } catch {
    return undefined;
  }
}
