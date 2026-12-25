import type { ExecuteSession } from '#core/core/types.js';
import { loadConfig } from '#core/core/config.js';
import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import { collectOutcomes } from '#core/memory/outcome/collect.js';
import { readLocalPrsForOutcome } from '#local-pr/local-pr/index.js';
import type { RecordedAt } from './outcome-record.js';

// 멈춘 뒤 실패를 적는 시간까지 합쳐 응답이 3초를 넘지 않게 한다
const COLLECT_TIMEOUT_MS = 2_500;
/** 잠금 대기는 동기라 타이머가 못 끊는다. 한 번 수집에 많으면 두 번 기다린다 */
const LOCK_WAIT_MS = 200;

/** 앞선 스펙들의 머지 뒤 결과를 모은다. 실패하거나 시간이 넘으면 로그와 기록 파일에만 남긴다 */
export async function autoCollectOutcomes(
  session: ExecuteSession,
  recorded: RecordedAt | undefined,
): Promise<void> {
  if (!recorded) return;
  const timeout = new AbortController();
  const timer = setTimeout(
    () => timeout.abort(new Error('자동 수집이 시간 안에 안 끝나서 멈췄어요')),
    COLLECT_TIMEOUT_MS,
  );
  try {
    const { autoCollect, reworkWindowDays } = loadConfig({}, { skipDotEnv: true }).outcome;
    if (!autoCollect) return;
    await collectOutcomes({
      ...recorded,
      windowDays: reworkWindowDays,
      localPrs: readLocalPrsForOutcome,
      excludeSessionId: session.sessionId,
      count: 'ended',
      signal: timeout.signal,
      lockWaitMs: LOCK_WAIT_MS,
    });
  } catch (e) {
    log(`[outcome] auto collect failed for ${session.sessionId}: ${errorMessage(e)}`);
  } finally {
    clearTimeout(timer);
  }
}
