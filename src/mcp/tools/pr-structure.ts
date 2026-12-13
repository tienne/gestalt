import type { StructureChangeSummary } from '#core/core/structure-summary.js';
import { log } from '#core/core/log.js';
import type { LocalPrEngine } from '#local-pr/local-pr/engine.js';
import type { PullRequest } from '#local-pr/local-pr/types.js';
import { executeCodeGraph } from '../execute-engine.js';
import { errorMessage } from '#core/core/errors.js';

export type PrStructureSummarizer = (
  repoRoot: string,
  req: { base: string; head?: string },
) => Promise<StructureChangeSummary | undefined>;

/**
 * 로컬 PR의 base와 head를 비교한 구조 변경 요약을 PR에 싣는다. local-pr은 구조 추출을
 * 부를 수 없어서 앱이 만들어 넘긴다. 이미 지금 head의 요약이 있으면 다시 만들지 않는다.
 * 비교가 실패해도 PR 명령은 성공으로 끝나야 하므로 로그만 남기고 PR을 그대로 돌려준다
 */
export async function attachPrStructureSummary(
  engine: LocalPrEngine,
  repoRoot: string,
  pr: PullRequest,
  summarize: PrStructureSummarizer = executeCodeGraph.structureSummary,
): Promise<PullRequest> {
  if (pr.structureSummary) return pr;
  try {
    const summary = await summarize(repoRoot, { base: pr.baseSha, head: pr.headSha });
    return summary ? engine.recordStructureSummary(pr.id, pr.headSha, summary) : pr;
  } catch (e) {
    log(`pr ${pr.id}: structure summary skipped: ${errorMessage(e)}`);
    return pr;
  }
}
