import type { OpenCoChangeReader } from '#engine/harness-review/copy-drift.js';
import { queryCoChange } from './cochange.js';
import { CodeGraphStore } from './storage.js';

/** harness-review의 copy-drift가 쓰는 co-change 조회 구현. 앱이 collect 옵션으로 넘긴다 */
export const openCoChangeReader: OpenCoChangeReader = (dbPath, root) => {
  const store = new CodeGraphStore(dbPath);
  return {
    hasHistory: () => Boolean(store.getCoChangeMeta()),
    neighbors: (seed, exists) => queryCoChange(store, root, { target: seed, exists }),
    close: () => store.close(),
  };
};
