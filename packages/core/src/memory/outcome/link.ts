import type { CommitLog, GitReader, LoggedCommit } from './commit-log.js';
import { isCommitSha, isMerge, MS_PER_SEC } from './commit-log.js';
import { revertedShas } from './rework.js';
import { parseSpecTrailers } from './spec-trailer.js';
import type {
  ExecutionRecord,
  LinkedCommit,
  LocalPrOutcome,
  OutcomeLink,
  OutcomeLinkMethod,
} from './types.js';

const INFER_GRACE_MS = 48 * 60 * 60 * MS_PER_SEC;
const INFER_FILE_RATIO = 0.5;

const METHOD_RANK: Record<OutcomeLinkMethod, number> = {
  time_and_files: 0,
  local_pr: 1,
  trailer: 2,
};

export function rankOf(link: OutcomeLink | null | undefined): number {
  return link ? METHOD_RANK[link.method] : -1;
}

/** 스펙 번호마다 로컬 PR을 돌려준다. 열쇠가 없는 스펙은 로컬 PR이 없다 */
export type LocalPrReader = (
  specIds: readonly string[],
) => ReadonlyMap<string, readonly LocalPrOutcome[]>;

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
  /** 추정으로 이으면 안 되는 커밋. 두 스펙 이상이 추정으로 잡았거나, 앞선 작업을 되돌렸거나, 확실한 근거로 이은 스펙이 있다 */
  notInferable: Set<string>;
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
  const linkAll = (method: OutcomeLinkMethod, found: ReadonlyMap<string, readonly string[]>) => {
    for (const [specId, shas] of found) links.set(specId, toLink(log, method, shas));
  };
  /** 이번 구간에서 아직 못 이었고 앞서 이은 근거도 이 근거보다 강하지 않은 스펙 */
  const open = (method: OutcomeLinkMethod): LinkTarget[] =>
    targets.filter((t) => !links.has(t.specId) && rankOf(t.known) <= METHOD_RANK[method]);

  linkAll(
    'trailer',
    pick(targets, (t) => trailers.get(t.specId.toLowerCase())),
  );
  if (log.commits.size > 0) {
    linkAll('local_pr', await localPrCommits(git, log, open('local_pr'), localPrs));
  }

  const exact = [...links.values(), ...targets.flatMap((t) => t.known ?? [])]
    .filter((link) => link.confidence === 'exact')
    .flatMap((link) => link.commits);
  const notInferable = new Set(exact.map((c) => c.sha));
  const claims = await inferredClaims(git, log, open('time_and_files'), exact);
  for (const [sha, by] of claims) if (by.length !== 1) notInferable.add(sha);
  linkAll(
    'time_and_files',
    pick(targets, ({ specId }) =>
      [...claims]
        .filter(([sha, by]) => by[0] === specId && !notInferable.has(sha))
        .map(([sha]) => sha),
    ),
  );
  return { links, notInferable };
}

/** 커밋이 하나라도 있는 스펙만 담는다 */
function pick(
  targets: readonly LinkTarget[],
  commitsOf: (target: LinkTarget) => readonly string[] | undefined,
): Map<string, readonly string[]> {
  return new Map(
    targets
      .map((t) => [t.specId, commitsOf(t) ?? []] as const)
      .filter(([, shas]) => shas.length > 0),
  );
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
  targets: readonly LinkTarget[],
  localPrs: LocalPrReader,
): Promise<Map<string, readonly string[]>> {
  if (targets.length === 0) return new Map();
  const bySpec = localPrs(targets.map((t) => t.specId));
  const prs = targets.flatMap((t) => bySpec.get(t.specId) ?? []).filter(hasRange);
  if (prs.length === 0) return new Map();

  const ends = [...new Set(prs.flatMap((pr) => [pr.baseSha, pr.headSha]))];
  // 정리된 PR의 커밋은 레포에 없을 수 있다
  const listed = await git.run(['rev-list', '--no-walk', '--ignore-missing', ...ends, '--']);
  const present = new Set(listed.trim().split('\n'));
  const parents = await readParents(
    git,
    log,
    ends.filter((sha) => present.has(sha)),
  );
  return pick(targets, ({ specId }) => {
    const ranges = (bySpec.get(specId) ?? []).filter(
      (pr) => present.has(pr.baseSha) && present.has(pr.headSha),
    );
    return [...new Set(ranges.flatMap((pr) => ownCommits(log, parents, pr)))];
  });
}

function hasRange({ baseSha, headSha }: LocalPrOutcome): boolean {
  return isCommitSha(baseSha) && isCommitSha(headSha);
}

type ParentMap = ReadonlyMap<string, readonly string[]>;

/** PR마다 git을 부르지 않게 모든 PR의 부모 관계를 한 번에 읽는다. 훑는 구간보다 앞선 커밋은 뺀다 */
async function readParents(
  git: GitReader,
  log: CommitLog,
  ends: readonly string[],
): Promise<ParentMap> {
  if (ends.length === 0) return new Map();
  const before = log.base ? [`^${log.base}`] : [];
  const out = await git.run(['rev-list', '--parents', ...ends, ...before, '--']);
  return new Map(
    out
      .trim()
      .split('\n')
      .map((line) => line.split(' '))
      .map(([sha, ...rest]) => [sha!, rest] as const),
  );
}

/** `from`과 그 조상. `skip`에 든 커밋에서 멈춘다 */
function ancestorsOf(
  parents: ParentMap,
  from: string,
  skip: ReadonlySet<string> = new Set(),
): Set<string> {
  const seen = new Set<string>();
  const pending = [from];
  for (let sha = pending.pop(); sha !== undefined; sha = pending.pop()) {
    const next = parents.get(sha);
    if (!next || seen.has(sha) || skip.has(sha)) continue;
    seen.add(sha);
    pending.push(...next);
  }
  return seen;
}

/**
 * PR 구간에는 작업 중에 머지해 넣은 기본 브랜치의 커밋도 들어 있다.
 * 브랜치의 첫 부모 줄에 있거나 PR의 head와 함께 기본 브랜치로 들어온 커밋만 PR의 것이다
 */
function ownCommits(
  log: CommitLog,
  parents: ParentMap,
  { baseSha, headSha }: LocalPrOutcome,
): string[] {
  const range = ancestorsOf(parents, headSha, ancestorsOf(parents, baseSha));
  const mainline = new Set<string>();
  for (let sha = headSha; range.has(sha); sha = parents.get(sha)![0] ?? '') mainline.add(sha);
  const headLanding = log.landingOf(headSha);
  return [...range].filter((sha) => {
    const commit = log.commits.get(sha);
    if (!commit || isMerge(commit)) return false;
    return mainline.has(sha) || (headLanding && log.landingOf(sha)?.sha === headLanding.sha);
  });
}

/**
 * 시각과 파일로 추정한 커밋마다 그 커밋을 잡은 스펙들. 앞선 작업을 되돌린 커밋은 빈 배열로 남긴다.
 * `exact`는 확실한 근거로 이은 커밋이다
 */
async function inferredClaims(
  git: GitReader,
  log: CommitLog,
  targets: readonly LinkTarget[],
  exact: readonly LinkedCommit[],
): Promise<Map<string, string[]>> {
  const skip = new Set(exact.map((c) => c.sha));
  const exactShas = shasOf(exact);
  const orderOf = (sha: string): number => log.landingOf(sha)?.order ?? -1;
  // 같은 머지로 들어온 커밋도 되돌린 커밋이 그 대상보다 뒤에 온다
  const commits = [...log.commits.values()]
    .reverse()
    .filter((c) => !skip.has(c.sha))
    .sort((a, b) => orderOf(a.sha) - orderOf(b.sha));
  const landedAfter = new Map<string, ReadonlySet<string>>();
  const specs: { specId: string; own: string[]; runs: InferredRun[] }[] = [];
  for (const { specId, executions, known } of targets) {
    const runs: InferredRun[] = [];
    for (const execution of executions) {
      const { baselineHead } = execution;
      const candidates = commits.filter((c) => looksLikeWorkOf(c, execution));
      if (candidates.length === 0 || !isCommitSha(baselineHead)) continue;
      if (!landedAfter.has(baselineHead)) {
        const after = await git.tryRun(['rev-list', log.tip, `^${baselineHead}`, '--']);
        landedAfter.set(baselineHead, new Set(after?.split('\n')));
      }
      const landed = landedAfter.get(baselineHead)!;
      runs.push({
        candidates: new Set(candidates.filter((c) => landed.has(c.sha))),
        others: exactShas.filter((sha) => landed.has(sha)),
      });
    }
    specs.push({ specId, own: shasOf(known?.commits ?? []), runs });
  }

  const claims = new Map<string, string[]>();
  for (const commit of commits) {
    const found = specs
      .map((spec) => ({ ...spec, runs: spec.runs.filter((r) => r.candidates.has(commit)) }))
      .filter(({ runs }) => runs.length > 0);
    if (found.length === 0) continue;
    // 한 스펙에라도 되돌림이면 다른 스펙의 작업으로도 안 잇는다. 이으면 되돌림으로 못 센다
    const isRevert = found.some(({ own, runs }) =>
      runs.every(({ others }) => revertsAny(commit, [...own, ...others])),
    );
    claims.set(commit.sha, isRevert ? [] : found.map(({ specId }) => specId));
    if (isRevert) continue;
    for (const { own } of found) own.push(commit.sha, log.landingOf(commit.sha)!.sha);
  }
  return claims;
}

/** 실행 하나가 추정으로 잡을 만한 커밋과, 그 실행 뒤에 들어온 확실한 커밋 */
interface InferredRun {
  candidates: ReadonlySet<LoggedCommit>;
  others: readonly string[];
}

function shasOf(commits: readonly LinkedCommit[]): string[] {
  return commits.flatMap((c) => [c.sha, c.mergeSha]);
}

function revertsAny(commit: LoggedCommit, shas: readonly string[]): boolean {
  return revertedShas(commit).some((prefix) => shas.some((sha) => sha.startsWith(prefix)));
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
