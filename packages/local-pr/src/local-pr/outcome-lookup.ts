import { existsSync } from 'node:fs';
import { EventStore } from '#core/events/store.js';
import type { LocalPrOutcomeLookup } from '#core/memory/outcome/types.js';
import { reviewsDbPath } from './git.js';
import { threadsOf } from './policy.js';
import { PrEvent, PullRequestRepository } from './repository.js';
import { PR_AGGREGATE, type PrCreatedPayload, type PrMergedPayload } from './types.js';

/**
 * 결과 수집에 쓰는 로컬 PR 조회. core가 local-pr를 import하지 않도록 앱이 이 함수를 끼운다.
 * 이름과 본문, 경로는 돌려주지 않는다. 로컬 PR을 쓴 적이 없는 레포에 저장소를 만들지 않는다.
 * 이벤트를 동기로 읽어서 타이머가 못 끊으니 PR을 하나 접을 때마다 `deadline`을 본다
 */
export const readLocalPrsForOutcome: LocalPrOutcomeLookup = (
  repoRoot,
  specIds,
  { deadline = Infinity } = {},
) => {
  const dbPath = reviewsDbPath(repoRoot);
  if (!existsSync(dbPath)) return [];
  const wanted = new Map(specIds.map((id) => [id.toLowerCase(), id]));
  const store = new EventStore(dbPath, { readOnly: true });
  try {
    const repository = new PullRequestRepository(store);
    // PR을 전부 접으면 코멘트 본문까지 다 읽는다. 만든 이벤트로 대상을 먼저 고른다
    return store.getByType(PrEvent.CREATED, Number.MAX_SAFE_INTEGER).flatMap((created) => {
      const specId = wanted.get((created.payload as PrCreatedPayload).specId?.toLowerCase() ?? '');
      if (Date.now() > deadline) {
        throw new Error(
          '로컬 PR 조회가 시간 안에 안 끝나서 멈췄어요. gestalt outcome collect로 이어서 모을 수 있어요',
        );
      }
      const pr = specId === undefined ? null : repository.reconstruct(created.aggregateId);
      if (specId === undefined || !pr) return [];
      const merged = store.getLatest(PR_AGGREGATE, pr.id, PrEvent.MERGED)?.payload as
        | PrMergedPayload
        | undefined;
      return {
        specId,
        baseSha: pr.baseSha,
        headSha: pr.headSha,
        mergeSha: merged?.mergeSha ?? null,
        rounds: pr.rounds.length,
        threads: threadsOf(pr).length,
        changeRequests: pr.reviews.filter((r) => r.verdict === 'request_changes').length,
        unresolvedAtMerge: merged?.unresolvedCount ?? 0,
      };
    });
  } finally {
    store.close();
  }
};
