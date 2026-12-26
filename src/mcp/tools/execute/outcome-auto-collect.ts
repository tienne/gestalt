import type { ExecuteSession } from '#core/core/types.js';
import { loadConfig } from '#core/core/config.js';
import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import { collectOutcomes } from '#core/memory/outcome/collect.js';
import { readLocalPrsForOutcome } from '#local-pr/local-pr/outcome-lookup.js';
import type { RecordedAt } from './outcome-record.js';

// 비동기 git은 2.5초에 끊어 실패를 적는 시간까지 3초 안에 끝나게 잡았다. 잠금 대기 같은 동기 구간과
// 수집 전의 실행 기록 저장은 이 상한에 안 든다. 로컬 PR 조회는 타이머 대신 PR마다 deadline을 봐서 PR 하나를 읽는 시간만큼 넘칠 수 있다
const COLLECT_TIMEOUT_MS = 2_500;
/** 잠금 대기는 동기라 타이머가 못 끊는다. 저장 두 번과 실패 기록 한 번을 합쳐 최대 세 번 기다린다 */
const LOCK_WAIT_MS = 200;

/** 앞선 스펙들의 머지 뒤 결과를 모은다. 실패하거나 시간이 넘으면 로그와 기록 파일에만 남긴다 */
export async function autoCollectOutcomes(
  session: ExecuteSession,
  recorded: RecordedAt | undefined,
): Promise<void> {
  if (!recorded) return;
  const deadline = Date.now() + COLLECT_TIMEOUT_MS;
  const timeout = new AbortController();
  const timer = setTimeout(
    () =>
      timeout.abort(
        new Error(
          '자동 수집이 시간 안에 안 끝나서 멈췄어요. gestalt outcome collect로 이어서 모을 수 있어요',
        ),
      ),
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
      deadline,
      lockWaitMs: LOCK_WAIT_MS,
    });
  } catch (e) {
    log(`[outcome] auto collect failed for ${session.sessionId}: ${errorMessage(e)}`);
  } finally {
    clearTimeout(timer);
  }
}
