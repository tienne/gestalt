import {
  preparePrCommits,
  readReviewMd,
  resolvePrRef,
  runGh,
  unreadableReviewMd,
  type GhRunner,
  type PrRef,
  type ReviewMdResult,
} from '#engine/review-loop/index.js';
import { reviewMergeBase } from '#code-graph/structure/index.js';
import { errorMessage } from '#core/core/errors.js';
import { tryGit } from '#core/utils/git.js';

export interface ReviewMdOptions {
  pr?: string;
  base?: string;
  head?: string;
}

export interface ReviewMdDeps {
  gh?: GhRunner;
  cwd?: string;
}

/**
 * 인자를 잘못 준 것만 던진다. REVIEW.md를 못 읽은 것은 리뷰를 멈출 일이 아니라서
 * `ok: false`와 원인으로 돌려준다
 */
export function runReviewMd(opts: ReviewMdOptions, deps: ReviewMdDeps = {}): ReviewMdResult {
  if (opts.pr && (opts.base || opts.head)) {
    throw new Error('--pr은 --base, --head와 같이 못 쓴다');
  }
  const cwd = deps.cwd ?? process.cwd();
  if (opts.pr) return readForPr(opts.pr, deps.gh ?? runGh, cwd);

  const repoRoot = tryGit(cwd, ['rev-parse', '--show-toplevel'])?.trim();
  if (!repoRoot) return unreadableReviewMd('현재 디렉토리가 git 레포가 아니다');
  const head = opts.head ?? 'HEAD';
  const base = opts.base ?? reviewMergeBase(repoRoot, head);
  if (!base) return unreadableReviewMd(`기본 브랜치와 ${head}의 공통 조상을 못 찾았다`);
  return readReviewMd(repoRoot, { base, head });
}

function readForPr(target: string, gh: GhRunner, cwd: string): ReviewMdResult {
  let pr: PrRef;
  try {
    pr = resolvePrRef(target, gh);
  } catch (e) {
    return unreadableReviewMd(`PR을 찾지 못했다: ${errorMessage(e)}`);
  }
  const commits = preparePrCommits(pr, gh, cwd);
  if (!commits.ok) return unreadableReviewMd(commits.cause);
  return readReviewMd(commits.repoRoot, { base: commits.mergeBase, head: commits.headSha });
}

export function reviewMdCommand(opts: ReviewMdOptions): void {
  try {
    console.log(JSON.stringify(runReviewMd(opts)));
  } catch (e) {
    console.error(errorMessage(e));
    process.exit(1);
  }
}
