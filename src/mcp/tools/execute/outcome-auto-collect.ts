import type { ExecuteSession } from '#core/core/types.js';
import { loadConfig } from '#core/core/config.js';
import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import { collectOutcomes } from '#core/memory/outcome/collect.js';
import { readLocalPrsForOutcome } from '#local-pr/local-pr/outcome-lookup.js';
import { recordExecutionOutcome, type RecordedAt } from './outcome-record.js';

// 실행 기록 저장과 수집이 나눠 쓰는 시간. 마감 뒤에 실패를 적는 시간까지 합쳐 3초 안에 끝나게 잡았다.
// 로컬 PR 조회는 PR마다 deadline을 봐서 PR 하나를 읽는 시간만큼 넘칠 수 있다
// 저장소 자리를 찾는 git은 deadline을 안 본다. 서버 프로세스에 레포 경로마다 캐시돼 첫 조회 때만 부른다
const TIME_LIMIT_MS = 2_500;
/** 수집이 잠금을 한 번에 기다리는 상한. 실패를 적을 때는 마감이 지났어도 이만큼 기다린다 */
const LOCK_WAIT_MS = 200;

/** 실행을 시작할 때 기록을 남기고 앞선 스펙들의 결과를 모은다. 둘이 마감 시각 하나를 나눠 쓴다 */
export async function recordStartOutcome(session: ExecuteSession, cwd?: string): Promise<void> {
  const deadline = Date.now() + TIME_LIMIT_MS;
  const recorded = recordExecutionOutcome(session, cwd, { deadline });
  if (recorded) await autoCollectOutcomes(session, recorded, deadline);
}

/** 앞선 스펙들의 머지 뒤 결과를 모은다. 실패하거나 시간이 넘으면 로그와 기록 파일에만 남긴다 */
export async function autoCollectOutcomes(
  session: ExecuteSession,
  recorded: RecordedAt,
  deadline: number,
): Promise<void> {
  const timeout = new AbortController();
  const timer = setTimeout(
    () =>
      timeout.abort(
        new Error(
          '자동 수집이 시간 안에 안 끝나서 멈췄어요. gestalt outcome collect로 이어서 모을 수 있어요',
        ),
      ),
    Math.max(0, deadline - Date.now()),
  );
  try {
    const { autoCollect, reworkWindowDays } = loadConfig({}, { skipDotEnv: true }).outcome;
    if (!autoCollect) return;
    if (Date.now() >= deadline) {
      log(
        `[outcome] auto collect skipped for ${session.sessionId}: saving the execution record used up the time; run gestalt outcome collect`,
      );
      return;
    }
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
