import type { LocalPrLookup } from '#engine/ship/checkpoint.js';
import { LocalPrEngine } from './engine.js';

/** ship 체크포인트 대조에 쓰는 로컬 PR 조회. ship이 local-pr를 import하지 않도록 앱이 이 함수를 끼운다 */
export const readLocalPrForShip: LocalPrLookup = (root, id) => {
  const engine = new LocalPrEngine(root);
  try {
    const pr = engine.get(id);
    return pr ? { status: pr.status, headSha: pr.headSha } : null;
  } finally {
    engine.dispose();
  }
};
