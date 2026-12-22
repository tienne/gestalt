import { gitErrorLine, runGit, tryGit } from '#core/utils/git.js';
import { errorMessage } from '#core/core/errors.js';
import type { GhRunner } from './fetch.js';

export interface PrRef {
  owner: string;
  repo: string;
  prNumber: number;
}

/** GitHub이 아는 PR의 양 끝 */
export interface PrPoints {
  baseRef: string;
  /** base 브랜치 쪽 커밋. head와의 merge-base가 아니다 */
  baseSha: string;
  headSha: string;
}

export type PrCommits =
  | { ok: true; repoRoot: string; mergeBase: string; headSha: string }
  | { ok: false; cause: string; baseSha?: string; headSha?: string };

const SHA = /^[0-9a-f]{40,64}$/;
const FETCH_TIMEOUT_MS = 120_000;

export function fetchPrPoints(pr: PrRef, gh: GhRunner): PrPoints {
  const raw = gh([
    'api',
    `repos/${pr.owner}/${pr.repo}/pulls/${pr.prNumber}`,
    '--jq',
    '{baseRef: .base.ref, baseSha: .base.sha, headSha: .head.sha}',
  ]);
  const p = JSON.parse(raw) as Partial<PrPoints>;
  if (!p.baseRef || !SHA.test(p.baseSha ?? '') || !SHA.test(p.headSha ?? '')) {
    throw new Error('PR 조회 응답에 base나 head 커밋이 없다');
  }
  return p as PrPoints;
}

/** PR이 있는 레포를 가리키는 원격. 포크를 클론했으면 origin이 아닐 수 있다. 못 찾으면 origin이다 */
function remoteFor(repoRoot: string, pr: PrRef): string {
  const slug = `${pr.owner}/${pr.repo}`.toLowerCase();
  const lines = tryGit(repoRoot, ['config', '--get-regexp', '^remote\\..*\\.url$']) ?? '';
  for (const line of lines.split('\n')) {
    const m = /^remote\.(.+)\.url (.+)$/.exec(line);
    if (!m) continue;
    const url = m[2]!
      .trim()
      .toLowerCase()
      .replace(/\/$/, '')
      .replace(/\.git$/, '');
    if (url.endsWith(`/${slug}`) || url.endsWith(`:${slug}`)) return m[1]!;
  }
  return 'origin';
}

function hasCommit(repoRoot: string, sha: string): boolean {
  return tryGit(repoRoot, ['cat-file', '-e', `${sha}^{commit}`]) !== null;
}

/** 커밋이 로컬에 없으면 체크아웃 없이 한 번 받아 본다. 그래도 없으면 원인을 돌려준다 */
function ensureCommit(
  repoRoot: string,
  remote: string,
  sha: string,
  ref: string,
): string | undefined {
  if (hasCommit(repoRoot, sha)) return undefined;
  try {
    const args = ['fetch', '--quiet', '--no-tags', '--no-recurse-submodules'];
    runGit(repoRoot, [...args, '--end-of-options', remote, ref], {
      timeout: FETCH_TIMEOUT_MS,
      // 인증이 없으면 입력을 기다리며 멈추지 않고 실패한다
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
  } catch (e) {
    return `${ref}를 받지 못했다: ${gitErrorLine(e)}`;
  }
  return hasCommit(repoRoot, sha) ? undefined : `${ref}를 받았지만 ${sha} 커밋이 없다`;
}

/**
 * PR의 head 커밋과 merge-base를 로컬 레포에서 읽을 수 있게 준비한다. 남의 PR은 head가 로컬에
 * 없는 게 보통이라 없으면 fetch를 한 번 한다. 작업 트리와 브랜치는 건드리지 않는다.
 *
 * 던지지 않는다. 못 읽은 것도 부르는 쪽에는 판정 재료다
 */
export function preparePrCommits(pr: PrRef, gh: GhRunner, cwd = process.cwd()): PrCommits {
  const repoRoot = tryGit(cwd, ['rev-parse', '--show-toplevel'])?.trim();
  if (!repoRoot) return { ok: false, cause: '현재 디렉토리가 git 레포가 아니다' };
  let points: PrPoints;
  try {
    points = fetchPrPoints(pr, gh);
  } catch (e) {
    return { ok: false, cause: `PR을 조회하지 못했다: ${errorMessage(e)}` };
  }
  const { baseRef, baseSha, headSha } = points;
  const remote = remoteFor(repoRoot, pr);
  const headError = ensureCommit(repoRoot, remote, headSha, `refs/pull/${pr.prNumber}/head`);
  if (headError) {
    return { ok: false, cause: `head 커밋을 못 읽었다: ${headError}`, baseSha, headSha };
  }
  const baseError = ensureCommit(repoRoot, remote, baseSha, `refs/heads/${baseRef}`);
  if (baseError) {
    return { ok: false, cause: `base 커밋을 못 읽었다: ${baseError}`, baseSha, headSha };
  }
  const mergeBase = tryGit(repoRoot, ['merge-base', baseSha, headSha])?.trim();
  if (!mergeBase) {
    return { ok: false, cause: 'base와 head의 공통 조상을 못 찾았다', baseSha, headSha };
  }
  return { ok: true, repoRoot, mergeBase, headSha };
}
