import { errorMessage } from '../../core/errors.js';
import { log } from '../../core/log.js';
import { gitErrorLine } from '../../utils/git.js';
import { redactSecrets } from '../../utils/redact-secrets.js';
import {
  gitReader,
  isCommitSha,
  MS_PER_SEC,
  readCommitLog,
  resolveDefaultBranch,
  type CommitLog,
  type DefaultBranch,
  type GitReader,
} from './commit-log.js';
import { linkCommits, rankOf, type LinkResult, type LocalPrReader } from './link.js';
import { countRework } from './rework.js';
import { readOutcomeFile, updateOutcomeFile, type LockLimit } from './store.js';
import type {
  ExecutionRecord,
  LocalPrOutcome,
  LocalPrOutcomeLookup,
  OutcomeFile,
  OutcomeLink,
  ReviewSummary,
  SpecOutcome,
  SpecOutcomeStatus,
} from './types.js';

const MS_PER_DAY = 24 * 60 * 60 * MS_PER_SEC;
const EXPIRE_AFTER_DAYS = 90;
const ERROR_MAX_LENGTH = 200;

export interface CollectOptions {
  /** 기록 파일 경로 */
  path: string;
  /** git을 부를 폴더. 기록 파일과 같은 레포여야 한다 */
  repoRoot: string;
  /** 마지막 머지 뒤 되돌림과 재작업 후보를 세는 기간(일) */
  windowDays: number;
  localPrs: LocalPrOutcomeLookup;
  now?: Date;
  /**
   * 이 스펙만 모은다. 다른 스펙은 겹치는 커밋을 가리는 데만 쓰고 새로 잇지 않으니 훑은 자리는 옮기지 않는다.
   * 다른 스펙이 관찰 중이고 겹친 커밋을 추정으로 잡아 뒀으면 그 연결에서도 해당 커밋을 뺀다
   */
  specId?: string;
  /** 이 실행 세션만 있는 스펙은 대상에서 뺀다 */
  excludeSessionId?: string;
  /** 수치를 셀 스펙. ended는 관찰 기간이 끝난 것만 센다. 기본은 all */
  count?: 'all' | 'ended';
  /** final과 expired도 처음부터 다시 잇고 센다 */
  refresh?: boolean;
  /** 기록 파일을 바꾸지 않는다 */
  dryRun?: boolean;
  signal?: AbortSignal;
  /** 이 시각(epoch ms)이 지나면 로컬 PR 조회와 잠금 대기도 멈춘다. 동기로 돌아서 signal로는 못 끊는다 */
  deadline?: number;
  /** 기록 파일 잠금을 한 번에 기다리는 상한. 실패를 적을 때는 `deadline`이 지났어도 이만큼 기다린다 */
  lockWaitMs?: number;
}

export interface CollectResult {
  /** 대상이 없어 git을 안 불렀으면 null */
  branch: DefaultBranch | null;
  outcomes: SpecOutcome[];
}

interface Target {
  specId: string;
  executions: ExecutionRecord[];
  startedAt: number;
  lastSnapshotAt: number;
}

interface Scan extends LinkResult {
  branch: DefaultBranch;
  commits: CommitLog;
  /** 앞선 수집에 잇대지 않고 처음부터 훑었는지 */
  fromScratch: boolean;
}

/**
 * 실행 기록이 있는 스펙마다 기본 브랜치의 커밋을 잇고 상태를 갱신하고 수치를 센다. 대상이 없으면 git을 안 부른다.
 *
 * git을 부르는 동안은 파일 잠금을 쥐지 않는다. 연결을 저장하기 전에 멈추거나 던지면 다음 수집이
 * 같은 커밋부터 다시 읽는다. 그 뒤 수치를 세다 실패하면 저장한 연결은 남는다. 관찰 중인 스펙은 이번에 셌더라도
 * 다음에 셀 때 다시 센다.
 * 전체 수집(specId와 dryRun 없음)이 실패하면 그때까지 센 수치와 이유 한 줄을 기록 파일에 남기고 던진다
 */
export async function collectOutcomes(options: CollectOptions): Promise<CollectResult> {
  const now = options.now ?? new Date();
  const file = readOutcomeFile(options.path);
  const targets = selectTargets(file, options);
  if (targets.length === 0) return { branch: null, outcomes: [] };
  const counted: SpecOutcome[] = [];
  try {
    return await collect({ ...options, now }, file, targets, counted);
  } catch (e) {
    const reason: unknown = options.signal?.aborted ? options.signal.reason : e;
    if (!options.dryRun && options.specId === undefined) {
      recordFailure(options, now, reason, counted);
    }
    throw reason;
  }
}

async function collect(
  options: CollectOptions & { now: Date },
  file: OutcomeFile,
  targets: readonly Target[],
  counted: SpecOutcome[],
): Promise<CollectResult> {
  const { now, windowDays, specId, refresh = false, count = 'all' } = options;
  const git = gitReader(options.repoRoot, options.signal);
  const branch = await resolveDefaultBranch(git);
  if (!branch) throw new Error('기본 브랜치를 못 찾았어요. origin/HEAD도 main도 master도 없어요');
  const localPrs = localPrReader(options);

  const save = (mutate: (file: OutcomeFile) => void): OutcomeFile => {
    if (!options.dryRun) return updateOutcomeFile(options.path, mutate, lockLimit(options));
    mutate(file);
    return file;
  };

  const others = selectTargets(file, { excludeSessionId: options.excludeSessionId }).filter(
    (other) => !targets.some((t) => t.specId === other.specId),
  );
  const scan = await scanCommits(git, branch, file, targets, { others, refresh, localPrs });
  const linked = save((current) => {
    const outcomes = (current.outcomes ??= {});
    for (const { specId: id } of targets) {
      const target = targetOf(current, id);
      if (target) outcomes[id] = relink(target, outcomes[id], scan, { now, windowDays, refresh });
    }
    for (const { specId: id } of others) {
      const target = targetOf(current, id);
      const stored = outcomes[id];
      if (target && stored) outcomes[id] = releaseCommits(target, stored, scan, now);
    }
    if (specId !== undefined) return;
    current.scannedRef = branch.ref;
    current.scannedTip = branch.tip;
  });

  const countable = targets
    .flatMap((target) => {
      const outcome = linked.outcomes?.[target.specId];
      return outcome && !isSettled(target, outcome) ? outcome : [];
    })
    .filter((o) => count === 'all' || hasEnded(o, now));
  await countOutcomes(git, scan.commits, countable, { localPrs, now, counted });

  const done = save((current) => {
    storeCounts(current, counted);
    if (specId !== undefined) return;
    current.lastCollectAt = now.toISOString();
    delete current.lastCollectError;
  });
  return { branch, outcomes: targets.flatMap((t) => done.outcomes?.[t.specId] ?? []) };
}

/** 더는 세지 않는 스펙. expired는 90일이 지난 뒤 한 번만 세고 그 뒤에 바뀐 로컬 PR 수치는 --refresh로 다시 센다 */
function isSettled(target: Target, { status, countedAt }: SpecOutcome): boolean {
  if (status !== 'expired') return status === 'final';
  return countedAt !== null && unlinkedStatus(target, new Date(countedAt)) === 'expired';
}

function lockLimit({ lockWaitMs, deadline }: CollectOptions): LockLimit {
  return {
    ...(lockWaitMs === undefined ? {} : { lockWaitMs }),
    ...(deadline === undefined ? {} : { deadline }),
  };
}

function storeCounts(file: OutcomeFile, counted: readonly SpecOutcome[]): void {
  for (const outcome of counted) {
    const latest = file.outcomes?.[outcome.specId];
    // 세는 사이에 다른 수집이 새 커밋을 이었으면 이 수치는 옛 연결의 것이다
    if (latest && isSameLink(latest.link, outcome.link)) file.outcomes![outcome.specId] = outcome;
  }
}

/** 스펙 번호로 로컬 PR을 고른다. 부를 때마다 이벤트를 전부 읽는 조회라 아직 안 본 스펙만 묶어서 묻는다 */
function localPrReader({ localPrs, repoRoot, deadline }: CollectOptions): LocalPrReader {
  const seen = new Map<string, LocalPrOutcome[]>();
  return (specIds) => {
    const unseen = specIds.filter((id) => !seen.has(id));
    if (unseen.length > 0) {
      for (const id of unseen) seen.set(id, []);
      const prs = localPrs(repoRoot, unseen, deadline === undefined ? {} : { deadline });
      for (const pr of prs) seen.get(pr.specId)?.push(pr);
    }
    return seen;
  };
}

function selectTargets(
  file: OutcomeFile,
  { specId, excludeSessionId }: Pick<CollectOptions, 'specId' | 'excludeSessionId'>,
): Target[] {
  const specIds = new Set(
    Object.values(file.executions)
      .filter((e) => e.executeSessionId !== excludeSessionId)
      .map((e) => e.specId),
  );
  return [...specIds]
    .filter((id) => specId === undefined || id === specId)
    .flatMap((id) => targetOf(file, id) ?? []);
}

function targetOf(file: OutcomeFile, specId: string): Target | undefined {
  const executions = Object.values(file.executions).filter((e) => e.specId === specId);
  if (executions.length === 0) return undefined;
  return {
    specId,
    executions,
    startedAt: Math.min(...executions.map((e) => Date.parse(e.startedAt))),
    lastSnapshotAt: Math.max(...executions.map((e) => Date.parse(e.snapshotAt))),
  };
}

async function scanCommits(
  git: GitReader,
  branch: DefaultBranch,
  file: OutcomeFile,
  targets: readonly Target[],
  {
    others,
    refresh,
    localPrs,
  }: { others: readonly Target[]; refresh: boolean; localPrs: LocalPrReader },
): Promise<Scan> {
  const scanned = refresh ? null : await scannedCommit(git, branch, file.scannedTip);
  const base = scanned
    ? await resumeFrom(git, branch, scanned, needingRescan(file, targets))
    : await lastCommitBefore(git, branch, earliestStart(targets));
  const commits = await readCommitLog(git, branch.tip, base);
  const linkOf = ({ specId }: Target) => file.outcomes?.[specId]?.link;
  // 한 스펙만 모을 때도 같은 커밋을 잡을 다른 스펙이 있는지 봐야 한다
  const known = [
    ...targets.map((t) => ({ ...t, known: scanned ? linkOf(t) : null })),
    ...others.map((t) => ({ ...t, known: linkOf(t) })),
  ];
  const result = await linkCommits(git, commits, known, localPrs);
  return { ...result, branch, commits, fromScratch: !scanned };
}

/** 앞서 훑은 자리. 기본 브랜치 이력에서 사라졌으면 null */
async function scannedCommit(
  git: GitReader,
  branch: DefaultBranch,
  scannedTip: string | undefined,
): Promise<{ sha: string; at: number } | null> {
  if (!isCommitSha(scannedTip)) return null;
  const kept = await git.tryRun(['merge-base', '--is-ancestor', scannedTip, branch.tip]);
  if (kept === null) return null;
  const at = await git.run(['log', '-1', '--format=%ct', scannedTip, '--']);
  return { sha: scannedTip, at: Number(at) * MS_PER_SEC };
}

/**
 * 앞서 훑은 커밋이라도 다시 봐야 하는 스펙. 그때는 대상이 아니었거나, 확실한 근거로 못 이은 채
 * 실행 기록이 바뀌어서 시각과 파일 추정이 달라질 수 있는 것이다
 */
function needingRescan(file: OutcomeFile, targets: readonly Target[]): Target[] {
  return targets.filter(({ specId, lastSnapshotAt }) => {
    const outcome = file.outcomes?.[specId];
    if (!outcome) return true;
    const isExact = outcome.link?.confidence === 'exact';
    return !isExact && lastSnapshotAt > Date.parse(outcome.collectedAt);
  });
}

async function resumeFrom(
  git: GitReader,
  branch: DefaultBranch,
  scanned: { sha: string; at: number },
  rescan: readonly Target[],
): Promise<string | null> {
  const start = earliestStart(rescan);
  if (start >= scanned.at + MS_PER_SEC) return scanned.sha;
  const before = await lastCommitBefore(git, branch, start);
  if (!before) return null;
  // 훑은 자리가 첫 부모 줄에 없을 수 있어서 둘 다의 조상에서 시작한다
  return (await git.tryRun(['merge-base', before, scanned.sha]))?.trim() ?? null;
}

function earliestStart(targets: readonly Target[]): number {
  return Math.min(...targets.map((t) => t.startedAt));
}

/** 그 시각보다 먼저 기본 브랜치에 들어온 마지막 커밋. 없으면 null */
async function lastCommitBefore(
  git: GitReader,
  branch: DefaultBranch,
  at: number,
): Promise<string | null> {
  const before = Math.floor(at / MS_PER_SEC) - 1;
  const args = ['rev-list', '--first-parent', '-1', `--min-age=${before}`, branch.tip, '--'];
  return (await git.run(args)).trim() || null;
}

function relink(
  target: Target,
  stored: SpecOutcome | undefined,
  scan: Scan,
  { now, windowDays, refresh }: { now: Date; windowDays: number; refresh: boolean },
): SpecOutcome {
  const executeSessionIds = target.executions.map((e) => e.executeSessionId);
  const found = scan.links.get(target.specId) ?? null;
  const settled = stored?.status === 'final' && !refresh;
  if (settled && !bringsNewCommit(stored.link, found)) {
    // 다시 훑은 실행 기록까지 봤다고 적어야 다음 수집이 같은 구간을 또 읽지 않는다
    const isStale = target.lastSnapshotAt > Date.parse(stored.collectedAt);
    const collectedAt = isStale ? now.toISOString() : stored.collectedAt;
    return { ...stored, executeSessionIds, collectedAt };
  }

  const link = scan.fromScratch
    ? found
    : mergeLinks(settled ? stored.link : withoutCommits(stored?.link, scan.notInferable), found);
  // 확정한 수치도 관찰 중에 센 수치도 옛 연결의 것이라 연결이 바뀌면 비운다
  const kept = stored && !refresh && isSameLink(stored.link, link) ? stored : undefined;
  return withLink(target, link, { now, windowDays, kept });
}

/** 다른 스펙의 것이나 되돌림으로 밝혀진 커밋을 뺀다. 확정한 스펙과 바뀔 게 없는 스펙은 그대로 둔다 */
function releaseCommits(target: Target, stored: SpecOutcome, scan: Scan, now: Date): SpecOutcome {
  if (stored.status === 'final') return stored;
  // 이 스펙이 더 강한 근거로 다시 잡은 커밋도 notInferable에 들어 있다
  const own = new Set(scan.links.get(target.specId)?.commits.map((c) => c.sha));
  const taken = new Set([...scan.notInferable].filter((sha) => !own.has(sha)));
  const link = withoutCommits(stored.link, taken);
  if (isSameLink(link, stored.link)) return stored;
  const { windowDays, collectedAt } = stored;
  // 이 스펙의 커밋은 새로 안 찾았으니 다시 훑을지 정하는 시각은 옮기지 않는다
  return { ...withLink(target, link, { now, windowDays }), collectedAt };
}

function withLink(
  target: Target,
  link: OutcomeLink | null,
  { now, windowDays, kept }: { now: Date; windowDays: number; kept?: SpecOutcome | undefined },
): SpecOutcome {
  const lastMergedAt = link?.commits.at(-1)!.mergedAt ?? null;
  return {
    specId: target.specId,
    status: link ? 'observing' : unlinkedStatus(target, now),
    executeSessionIds: target.executions.map((e) => e.executeSessionId),
    link,
    firstMergedAt: link?.commits[0]!.mergedAt ?? null,
    lastMergedAt,
    observeUntil: lastMergedAt
      ? new Date(Date.parse(lastMergedAt) + windowDays * MS_PER_DAY).toISOString()
      : null,
    windowDays,
    review: kept?.review ?? null,
    rework: kept?.rework ?? null,
    countedAt: kept?.countedAt ?? null,
    collectedAt: now.toISOString(),
  };
}

function unlinkedStatus(target: Target, now: Date): SpecOutcomeStatus {
  return now.getTime() - target.lastSnapshotAt > EXPIRE_AFTER_DAYS * MS_PER_DAY
    ? 'expired'
    : 'unmerged';
}

/** 수치를 센 뒤의 상태. 관찰 기간이 끝났으면 확정한다 */
function afterCount(status: SpecOutcomeStatus, ended: boolean): SpecOutcomeStatus {
  return status === 'observing' && ended ? 'final' : status;
}

function bringsNewCommit(stored: OutcomeLink | null, found: OutcomeLink | null): boolean {
  if (!found || rankOf(found) < rankOf(stored)) return false;
  const known = new Set(stored?.commits.map((c) => c.sha));
  return found.commits.some((c) => !known.has(c.sha));
}

function withoutCommits(
  link: OutcomeLink | null | undefined,
  excluded: ReadonlySet<string>,
): OutcomeLink | null {
  if (!link || link.confidence === 'exact') return link ?? null;
  const commits = link.commits.filter((c) => !excluded.has(c.sha));
  return commits.length > 0 ? { ...link, commits } : null;
}

/** 더 확실한 근거로 찾은 커밋이 있으면 그것만 남긴다. 근거가 같으면 합친다 */
function mergeLinks(stored: OutcomeLink | null, found: OutcomeLink | null): OutcomeLink | null {
  if (!stored || rankOf(found) > rankOf(stored)) return found ?? stored;
  if (!found || rankOf(found) < rankOf(stored)) return stored;
  const known = new Set(stored.commits.map((c) => c.sha));
  const commits = [...stored.commits, ...found.commits.filter((c) => !known.has(c.sha))];
  return { ...stored, commits: commits.sort((a, b) => a.mergedAt.localeCompare(b.mergedAt)) };
}

function isSameLink(a: OutcomeLink | null, b: OutcomeLink | null): boolean {
  const shas = (link: OutcomeLink | null) => link?.commits.map((c) => c.sha).join() ?? '';
  return shas(a) === shas(b);
}

function hasEnded(outcome: SpecOutcome, now: Date): boolean {
  return outcome.observeUntil !== null && Date.parse(outcome.observeUntil) <= now.getTime();
}

/** 센 스펙을 하나씩 `counted`에 넣는다. 중간에 멈춰도 부르는 쪽이 그때까지 센 것을 저장한다 */
async function countOutcomes(
  git: GitReader,
  scanned: CommitLog,
  outcomes: readonly SpecOutcome[],
  { localPrs, now, counted }: { localPrs: LocalPrReader; now: Date; counted: SpecOutcome[] },
): Promise<void> {
  // 가장 먼저 머지된 것부터 보면 한 번 읽은 구간에 나머지도 들어 있다
  const inOrder = [...outcomes].sort((a, b) =>
    (a.firstMergedAt ?? '').localeCompare(b.firstMergedAt ?? ''),
  );
  let commits = scanned;
  const prsBySpec = localPrs(inOrder.map((o) => o.specId));
  for (const outcome of inOrder) {
    const prs = prsBySpec.get(outcome.specId) ?? [];
    const next = { ...outcome, review: sumReviews(prs), countedAt: now.toISOString() };
    const { link } = outcome;
    if (link) {
      if (!link.commits.every((c) => commits.commits.has(c.mergeSha))) {
        commits = await readLogSince(git, scanned.tip, link);
      }
      const ended = hasEnded(outcome, now);
      next.rework = countRework({
        log: commits,
        link,
        until: ended ? new Date(outcome.observeUntil!) : now,
        localMergeShas: prs.flatMap((pr) => pr.mergeSha ?? []),
      });
      next.status = afterCount(outcome.status, ended);
    }
    counted.push(next);
  }
}

async function readLogSince(git: GitReader, tip: string, link: OutcomeLink): Promise<CommitLog> {
  const first = link.commits[0]!.mergeSha;
  const parent = isCommitSha(first)
    ? await git.tryRun(['rev-parse', '--verify', '-q', `${first}^1`])
    : null;
  return readCommitLog(git, tip, parent?.trim() ?? null);
}

function sumReviews(prs: readonly LocalPrOutcome[]): ReviewSummary {
  const sum = (pick: (pr: LocalPrOutcome) => number): number =>
    prs.reduce((total, pr) => total + pick(pr), 0);
  return {
    prCount: prs.length,
    rounds: sum((pr) => pr.rounds),
    threads: sum((pr) => pr.threads),
    changeRequests: sum((pr) => pr.changeRequests),
    unresolvedAtMerge: sum((pr) => pr.unresolvedAtMerge),
  };
}

function recordFailure(
  options: CollectOptions,
  now: Date,
  reason: unknown,
  counted: readonly SpecOutcome[],
): void {
  const { path, lockWaitMs } = options;
  try {
    updateOutcomeFile(
      path,
      (file) => {
        storeCounts(file, counted);
        file.lastCollectAt = now.toISOString();
        file.lastCollectError = describeFailure(reason);
      },
      lockWaitMs === undefined ? {} : { lockWaitMs },
    );
  } catch (e) {
    // 수집이 실패한 원래 이유를 부르는 쪽에 그대로 던져야 한다
    log(`[outcome] could not record the collect failure in ${path}: ${errorMessage(e)}`);
  }
}

/** 실패 이유 한 줄. 토큰과 주소에 든 계정 정보는 가린다 */
export function describeFailure(reason: unknown): string {
  const line = redactSecrets(gitErrorLine(reason))
    .replace(/:\/\/[^\s/'"]+@/g, '://***@')
    .replace(/\s+/g, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim();
  return Array.from(line).slice(0, ERROR_MAX_LENGTH).join('');
}
