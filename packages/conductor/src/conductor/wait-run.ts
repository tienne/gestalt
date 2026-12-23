import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { WAIT_MAX_SEC_LIMIT } from '#core/core/config.js';
import { writeJsonAtomic } from '#core/core/json-file.js';
import { assertBotOwner } from './bot-owner.js';
import { assertConductorSession } from './conductor-session.js';
import type { HandoffCloseResult } from './handoff-close.js';
import type { Ctx } from './run-context.js';
import { findActiveConductor } from './session-owner.js';
import {
  activeConductorWindowMs,
  enterTickSession,
  runConductorTick,
  tickBotCaller,
  tickJson,
  type TickDeps,
  type TickRunOptions,
} from './tick.js';
import {
  claimWaitOwner,
  consumeWaitCarry,
  hasWaitCarry,
  mergeWaitCarry,
  readSeen,
  saveWaitCarry,
  shownLines,
  WAIT_REPORT_FILE,
  waitForAttention,
  withWaitOwnerLock,
  writeSeen,
  type WaitLoopDeps,
  type WaitResult,
} from './wait.js';

/** 출력이 이 글자 수를 넘으면 tick 결과 전체는 파일로 두고 경로만 싣는다 */
export const WAIT_INLINE_MAX = 6000;

export interface WaitRunOptions extends TickRunOptions {
  maxWaitSec?: number;
}

/** 테스트가 감시 간격의 대기 함수와 시계를 바꿔 넣는 자리 */
export type WaitRunDeps = TickDeps & Partial<Pick<WaitLoopDeps, 'sleep' | 'now'>>;

/** wait가 끝난 결과. 보고서 파일은 이미 써 둔 상태라 CLI는 이 값으로 찍기만 한다 */
export interface WaitReport {
  result: WaitResult;
  /** 할 일이 생겨 끝났을 때 보고서 파일에 쓴 tick 결과 */
  full?: Record<string, unknown>;
  /** 이미 보여 준 결정을 id로 줄인 tick 결과가 출력에 실을 만큼 짧은지 */
  inline: boolean;
  /** 앞선 wait가 보여 준 목록. 출력에서 이미 보여 준 결정을 줄이는 데 쓴다 */
  seen?: ReadonlySet<string>;
  /** full을 쓴 파일. full이 없으면 공용 사본 자리를 가리킨다 */
  reportFile: string;
}

/**
 * 할 일이 생길 때까지 tick을 감시 간격마다 돌린다. 지휘자 세션이 백그라운드로 띄우고 끝나면 결과만 처리한다.
 * 상한 시간이 지나면 할 일이 없어도 timeout으로 끝난다.
 * onClose는 tick마다 이전 탭을 닫은 결과를 넘긴다. tick 본문이 던져도 CLI가 그 결과를 찍을 수 있게 한다.
 * onReport는 소유 잠금 안에서 넘김 결과를 소비하는 도중에 보고서를 넘긴다. 여기서 던지면 넘김 결과가 되돌아가 다음 wait가 다시 가져간다
 */
export async function conductorWait(
  ctx: Ctx,
  deps: WaitRunDeps,
  opts: WaitRunOptions,
  onClose: (r: HandoffCloseResult[]) => void = () => {},
  onReport: (r: WaitReport) => void = () => {},
): Promise<WaitReport> {
  assertConductorSession(ctx, 'wait');
  const maxWaitSec = opts.maxWaitSec ?? ctx.config.waitMaxSec;
  if (!Number.isInteger(maxWaitSec) || maxWaitSec < 1 || maxWaitSec > WAIT_MAX_SEC_LIMIT)
    throw new Error(`--max-wait-sec는 1~${WAIT_MAX_SEC_LIMIT} 사이의 정수여야 해요`);
  const caller = await tickBotCaller(ctx);
  const sessionId = await enterTickSession(ctx, opts.takeOver === true, caller);
  const owner = claimWaitOwner(ctx.store.dir, sessionId, () => {
    assertBotOwner(ctx.store.dir, caller);
    if (sessionId || caller) return;
    const active = findActiveConductor(
      ctx.store.dir,
      '',
      Date.now(),
      activeConductorWindowMs(ctx.config),
    );
    if (active) {
      throw new Error(
        `다른 컨덕터 세션이 돌고 있어요(세션 ${active.sessionId}, 마지막 tick ${active.lastTickAt}). 세션 id가 없는 wait는 이 저장소의 감시를 넘겨받을 수 없어요`,
      );
    }
  });
  const seen = readSeen(ctx.store.dir);
  const result = await waitForAttention(
    {
      // 간격은 wait가 직접 잰다. 시계 하한에 맡기면 호스트가 방금 돌린 tick 때문에 첫 주기를 통째로 건너뛴다
      runTick: async () => {
        onClose([]);
        return runConductorTick(ctx, deps, { ...opts, force: true }, sessionId, caller, onClose);
      },
      sleep: deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      now: deps.now ?? (() => Date.now()),
      stillOwner: owner.stillOwner,
      hasCarry: () => hasWaitCarry(ctx.store.dir),
      seen,
      openGatesBefore: ctx.store.openGates().length,
    },
    { maxWaitMs: maxWaitSec * 1000, intervalMs: ctx.config.pollIntervalSec * 1000 },
  );
  return withWaitOwnerLock(ctx.store.dir, () => {
    if (result.reason === 'superseded' || !owner.stillOwner()) {
      if (result.last) saveWaitCarry(ctx.store.dir, result.last, result.reasons, seen);
      const report = writeWaitReport(ctx, { ...result, reason: 'superseded', reasons: [] }, seen);
      onReport(report);
      return report;
    }
    return consumeWaitCarry(ctx.store.dir, (carried) => {
      const merged = mergeWaitCarry(result, carried, sessionId);
      const shown = merged.reason === 'attention' && merged.last ? shownLines(merged.last) : [];
      if (merged.observed || shown.length > 0) {
        writeSeen(ctx.store.dir, seen, merged.observed, shown);
      }
      const report = writeWaitReport(ctx, merged, seen, carried.length > 0);
      onReport(report);
      return report;
    });
  });
}

function writeWaitReport(
  ctx: Pick<Ctx, 'store'>,
  result: WaitResult,
  seen: ReadonlySet<string>,
  carried = false,
): WaitReport {
  const latestFile = join(ctx.store.dir, WAIT_REPORT_FILE);
  // superseded로 끝난 앞선 wait가 이어받은 wait의 보고서를 덮지 않게 한다.
  const last = result.reason === 'attention' ? result.last : undefined;
  const short = last && tickJson(last, seen);
  // 결과가 길면 호스트는 파일만 읽는다. 이미 보여 준 id를 같이 적어야 새로 올라온 결정을 가려낸다
  const full = last && { ...short, ...tickJson(last) };
  // 답 없는 결정은 tick마다 다시 실린다. 이미 보여 준 질문까지 세면 할 일 하나만 있어도 상한을 넘는다
  const inline = short !== undefined && JSON.stringify(short).length <= WAIT_INLINE_MAX;
  // 다음 wait가 공용 사본을 갱신해도 알림에 실린 넘김 결과는 그대로 읽을 수 있어야 한다.
  const separateFile = full && carried && !inline;
  const reportFile = separateFile
    ? join(ctx.store.dir, 'wait-reports', `${randomUUID()}.json`)
    : latestFile;
  if (full) {
    if (separateFile) writeJsonAtomic(reportFile, full, { mode: 0o600 });
    writeJsonAtomic(latestFile, full, { mode: 0o600 });
  }
  return { result, ...(full ? { full } : {}), inline, seen, reportFile };
}
