import type { CommitLog, GitReader, LoggedCommit } from './commit-log.js';
import { isMerge } from './commit-log.js';
import { parseSpecTrailers } from './spec-trailer.js';
import type { ExecutionRecord, LocalPrOutcome, OutcomeLink, OutcomeLinkMethod } from './types.js';

const MS_PER_SEC = 1_000;
const INFER_GRACE_MS = 48 * 60 * 60 * MS_PER_SEC;
const INFER_FILE_RATIO = 0.5;
const SHA = /^[0-9a-f]{40,64}$/;

const METHOD_RANK: Record<OutcomeLinkMethod, number> = {
  time_and_files: 0,
  local_pr: 1,
  trailer: 2,
};

export function rankOf(link: OutcomeLink | null | undefined): number {
  return link ? METHOD_RANK[link.method] : -1;
}

/** 스펙 번호가 같은 로컬 PR을 돌려준다 */
export type LocalPrReader = (specId: string) => readonly LocalPrOutcome[];

/** 커밋을 이을 스펙 하나 */
export interface LinkTarget {
  specId: string;
  executions: ExecutionRecord[];
  /** 앞선 수집에서 이은 결과. 이보다 약한 근거는 찾지 않는다 */
  known?: OutcomeLink | null;
}

export interface LinkResult {
  /** 이번 구간에서 찾은 연결. 키는 specId */
  links: Map<string, OutcomeLink>;
  /** 두 스펙 이상이 추정으로 잡아서 어디에도 안 이은 커밋 */
  contested: Set<string>;
}

/**
 * 읽은 구간의 커밋을 스펙에 잇는다. 스펙 줄, 로컬 PR의 스펙 번호, 시각과 파일 순서로 보고
 * 위 근거로 이은 커밋이 있으면 아래는 안 본다
 */
export async function linkCommits(
  git: GitReader,
  log: CommitLog,
  targets: readonly LinkTarget[],
  localPrs: LocalPrReader,
): Promise<LinkResult> {
  const links = new Map<string, OutcomeLink>();
  const trailers = commitsByTrailer(log);
  const claims = new Map<string, string[]>();

  for (const target of targets) {
    const { specId } = target;
    const known = rankOf(target.known);
    const add = (method: OutcomeLinkMethod, shas: readonly string[]): boolean => {
      if (shas.length === 0) return false;
      links.set(specId, toLink(log, method, shas));
      return true;
    };

    if (add('trailer', trailers.get(specId.toLowerCase()) ?? [])) continue;
    if (known > METHOD_RANK.local_pr) continue;
    if (add('local_pr', await localPrCommits(git, log, localPrs(specId)))) continue;
    if (known > METHOD_RANK.time_and_files) continue;
    for (const sha of await inferredCommits(git, log, target.executions)) {
      claims.set(sha, [...(claims.get(sha) ?? []), specId]);
    }
  }

  const contested = new Set([...claims].filter(([, by]) => by.length > 1).map(([sha]) => sha));
  const inferred = new Map<string, string[]>();
  for (const [sha, by] of claims) {
    if (contested.has(sha)) continue;
    inferred.set(by[0]!, [...(inferred.get(by[0]!) ?? []), sha]);
  }
  for (const [specId, shas] of inferred) links.set(specId, toLink(log, 'time_and_files', shas));
  return { links, contested };
}

function toLink(log: CommitLog, method: OutcomeLinkMethod, shas: readonly string[]): OutcomeLink {
  const commits = shas
    .map((sha) => ({ sha, landing: log.landingOf(sha)! }))
    .sort((a, b) => a.landing.order - b.landing.order)
    .map(({ sha, landing }) => ({
      sha,
      mergeSha: landing.sha,
      mergedAt: new Date(landing.at).toISOString(),
    }));
  return { method, confidence: method === 'time_and_files' ? 'inferred' : 'exact', commits };
}

function commitsByTrailer(log: CommitLog): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const commit of log.commits.values()) {
    for (const specId of parseSpecTrailers(commit.message)) {
      found.set(specId, [...(found.get(specId) ?? []), commit.sha]);
    }
  }
  return found;
}

async function localPrCommits(
  git: GitReader,
  log: CommitLog,
  prs: readonly LocalPrOutcome[],
): Promise<string[]> {
  const found = new Set<string>();
  for (const { baseSha, headSha } of prs) {
    if (!SHA.test(baseSha) || !SHA.test(headSha)) continue;
    // 정리된 PR의 커밋은 레포에 없을 수 있다
    const out = await git.tryRun(['rev-list', '--parents', headSha, `^${baseSha}`, '--']);
    if (out) for (const sha of ownCommits(log, headSha, out)) found.add(sha);
  }
  return [...found];
}

/**
 * PR 구간에는 작업 중에 머지해 넣은 기본 브랜치의 커밋도 들어 있다.
 * 브랜치의 첫 부모 줄에 있거나 PR의 head와 함께 기본 브랜치로 들어온 커밋만 PR의 것이다
 */
function ownCommits(log: CommitLog, headSha: string, revList: string): string[] {
  const parents = new Map(
    revList
      .trim()
      .split('\n')
      .map((line) => line.split(' '))
      .map(([sha, ...rest]) => [sha!, rest] as const),
  );
  const mainline = new Set<string>();
  for (let sha = headSha; parents.has(sha) && !mainline.has(sha); ) {
    mainline.add(sha);
    sha = parents.get(sha)![0] ?? '';
  }
  const headLanding = log.landingOf(headSha);
  return [...parents.keys()].filter((sha) => {
    const commit = log.commits.get(sha);
    if (!commit || isMerge(commit)) return false;
    return mainline.has(sha) || (headLanding && log.landingOf(sha)?.sha === headLanding.sha);
  });
}

async function inferredCommits(
  git: GitReader,
  log: CommitLog,
  executions: readonly ExecutionRecord[],
): Promise<string[]> {
  const found = new Set<string>();
  for (const execution of executions) {
    const candidates = [...log.commits.values()].filter((c) => looksLikeWorkOf(c, execution));
    if (candidates.length === 0 || !SHA.test(execution.baselineHead ?? '')) continue;
    const after = await git.tryRun(['rev-list', log.tip, `^${execution.baselineHead}`, '--']);
    const landedAfter = new Set(after?.split('\n'));
    for (const { sha } of candidates) if (landedAfter.has(sha)) found.add(sha);
  }
  return [...found];
}

function looksLikeWorkOf(commit: LoggedCommit, execution: ExecutionRecord): boolean {
  if (isMerge(commit) || commit.files.length === 0) return false;
  // git 시각은 초까지만 있다
  if (commit.authoredAt + MS_PER_SEC <= Date.parse(execution.startedAt)) return false;
  if (commit.authoredAt > Date.parse(execution.snapshotAt) + INFER_GRACE_MS) return false;
  // 실행 기록이 없는 스펙의 줄이어도 남의 작업이라는 표시다
  if (parseSpecTrailers(commit.message).length > 0) return false;
  const reported = new Set(execution.files);
  const overlap = commit.files.filter((file) => reported.has(file)).length;
  return overlap / commit.files.length >= INFER_FILE_RATIO;
}
