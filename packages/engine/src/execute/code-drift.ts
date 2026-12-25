import type { ArtifactVerification, CodeDrift, CodeDriftSkipReason } from '#core/core/types.js';
import { CHANGED_FILE_LIST_LIMIT } from '#core/core/constants.js';
import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import { clipReason } from './task-breaker.js';

/** 점수를 소수 셋째 자리까지 남기는 배율 */
const SCORE_SCALE = 1000;

function skipReason({ skipped }: ArtifactVerification): CodeDriftSkipReason {
  return skipped && skipped !== 'no_code_change' ? skipped : 'task_baseline_off';
}

/**
 * 완료로 받은 대조 결과에서 이탈 점수를 낸다. 목록이 잘리면 겹친 파일을 못 가리니 자르기 전 값을 받는다.
 * 결과를 기록한 뒤에 불러서 예외를 밖으로 던지지 않는다. 0점은 안 벗어났다는 뜻이라 못 쟀으면 사유를 남긴다
 */
export function measureCodeDrift(
  verification: ArtifactVerification,
  plannedFiles?: readonly string[],
): CodeDrift {
  try {
    const check = verification.changeCheck;
    if (!check) return { status: 'skipped', skipped: skipReason(verification) };

    const { counts, unreportedFiles, unplannedFiles, baselineScope, attribution } = check;
    const drifted = new Set([...unreportedFiles, ...unplannedFiles]).size;
    if (!plannedFiles && drifted === 0 && counts.shared > 0) {
      return { status: 'skipped', skipped: 'unattributable' };
    }

    const truncated = [unreportedFiles, unplannedFiles].some(
      (list) => list.length > CHANGED_FILE_LIST_LIMIT,
    );
    return {
      status: 'measured',
      score:
        counts.changed === 0
          ? 0
          : Math.round((drifted / counts.changed) * SCORE_SCALE) / SCORE_SCALE,
      baselineScope,
      attribution,
      counts: { ...counts, drifted },
      unreportedFiles: unreportedFiles.slice(0, CHANGED_FILE_LIST_LIMIT),
      unplannedFiles: unplannedFiles.slice(0, CHANGED_FILE_LIST_LIMIT),
      ...(truncated ? { truncated } : {}),
    };
  } catch (e) {
    log('execute: code drift measurement failed:', e);
    return { status: 'skipped', skipped: 'error', error: clipReason(errorMessage(e)) };
  }
}
