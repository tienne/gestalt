import { describe, expect, it } from 'vitest';
import type { ArtifactVerification, ChangeCheck } from '#core/core/types.js';
import { CHANGED_FILE_LIST_LIMIT } from '#core/core/constants.js';
import { measureCodeDrift } from '#engine/execute/code-drift.js';

function verified(lists: {
  changed: string[];
  unreported?: string[];
  unplanned?: string[];
  shared?: string[];
}): ArtifactVerification {
  const { changed, unreported = [], unplanned = [], shared = [] } = lists;
  const changeCheck: ChangeCheck = {
    baselineScope: 'task',
    attribution: shared.length > 0 ? 'shared' : 'exclusive',
    counts: {
      changed: changed.length,
      unreported: unreported.length,
      unplanned: unplanned.length,
      shared: shared.length,
    },
    changedFiles: changed,
    unreportedFiles: unreported,
    unplannedFiles: unplanned,
    sharedFiles: shared,
  };
  return { verified: true, files: [], baselineScope: 'task', changeCheck };
}

describe('measureCodeDrift', () => {
  it('보고 누락이면서 계획 밖인 파일은 한 번만 센다', () => {
    const drift = measureCodeDrift(
      verified({
        changed: ['a.ts', 'b.ts', 'c.ts', 'd.ts'],
        unreported: ['a.ts', 'b.ts'],
        unplanned: ['b.ts', 'c.ts'],
      }),
    );
    expect(drift).toMatchObject({
      status: 'measured',
      score: 0.75,
      counts: { changed: 4, unreported: 2, unplanned: 2, drifted: 3 },
    });
  });

  it('다른 태스크의 것일 수 있는 파일은 분모에만 든다', () => {
    const drift = measureCodeDrift(
      verified({ changed: ['a.ts', 'b.ts'], unplanned: ['a.ts'], shared: ['b.ts'] }),
    );
    expect(drift).toMatchObject({ score: 0.5, attribution: 'shared', counts: { shared: 1 } });
  });

  it('바뀐 파일이 없으면 0점이다', () => {
    expect(measureCodeDrift(verified({ changed: [] }))).toMatchObject({
      status: 'measured',
      score: 0,
    });
  });

  it('목록은 잘라도 점수와 개수는 자르기 전 값으로 낸다', () => {
    const files = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => prefix + i);
    const unreported = files('u', CHANGED_FILE_LIST_LIMIT + 10);
    const unplanned = files('p', CHANGED_FILE_LIST_LIMIT);
    const changed = [...unreported, ...unplanned, ...files('ok', 50)];
    const drift = measureCodeDrift(verified({ changed, unreported, unplanned }));
    expect(drift).toMatchObject({
      score: 0.5,
      counts: { changed: 100, unreported: 30, unplanned: 20, drifted: 50 },
      unreportedFiles: unreported.slice(0, CHANGED_FILE_LIST_LIMIT),
      unplannedFiles: unplanned,
      truncated: true,
    });
    expect(measureCodeDrift(verified({ changed, unplanned }))).not.toHaveProperty('truncated');
  });

  it.each([
    [{ skipped: 'baseline_failed' }, 'baseline_failed'],
    [{ baselineScope: 'session' }, 'task_baseline_off'],
    [{ baselineScope: 'session', skipped: 'no_code_change' }, 'task_baseline_off'],
  ] as const)('대조 결과가 없으면 0점 대신 사유를 남긴다 (%o)', (fields, skipped) => {
    expect(measureCodeDrift({ verified: true, files: [], ...fields })).toEqual({
      status: 'skipped',
      skipped,
    });
  });

  it('계산하다 예외가 나도 던지지 않고 비밀 값을 가린 사유를 남긴다', () => {
    const token = `ghp_${'a1B2'.repeat(9)}`;
    const broken = verified({ changed: ['a.ts'] });
    Object.defineProperty(broken.changeCheck, 'unreportedFiles', {
      get: () => {
        throw new Error(`깨진 목록 ${token}`);
      },
    });
    const drift = measureCodeDrift(broken);
    expect(drift).toMatchObject({ status: 'skipped', skipped: 'error' });
    expect(drift).toHaveProperty('error', expect.stringContaining('깨진 목록'));
    expect(JSON.stringify(drift)).not.toContain(token);
  });
});
