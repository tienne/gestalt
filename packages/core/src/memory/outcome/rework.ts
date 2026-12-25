import { basename } from 'node:path';
import { isMerge, type CommitLog, type Landing, type LoggedCommit } from './commit-log.js';
import type { OutcomeLink, ReworkSummary } from './types.js';

const REVERTED_SHA = /This reverts commit ([0-9a-f]{7,64})/g;
const FIX_SUBJECT = /^(?:(?:fix|hotfix|revert)(?:\([^)]*\))?!?:|Revert\b)/i;
const LOCK_FILES = new Set([
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'bun.lockb',
  'bun.lock',
]);

export interface ReworkInput {
  /** 첫 머지 커밋부터 담은 구간이어야 한다 */
  log: CommitLog;
  link: OutcomeLink;
  /** 이 시각까지 기본 브랜치에 들어온 커밋만 센다 */
  until: Date;
  /** 이 스펙의 로컬 PR을 머지한 커밋. 되돌림이 이 커밋을 가리켜도 센다 */
  localMergeShas?: readonly string[];
}

/** 연결된 커밋이 들어온 뒤 그 작업을 되돌리거나 고친 커밋을 센다. 한 커밋은 한쪽에만 센다 */
export function countRework(input: ReworkInput): ReworkSummary {
  const { log, link, until } = input;
  const linked = new Set(link.commits.map((c) => c.sha));
  const revertable = landingsBySha(input);
  const touched = landingsByFile(log, link);

  const summary: ReworkSummary = { reverts: 0, fixCandidates: 0 };
  for (const commit of log.commits.values()) {
    const landing = log.landingOf(commit.sha)!;
    if (landing.at > until.getTime() || linked.has(commit.sha)) continue;
    if (isMerge(commit)) continue;
    const isAfter = (earlier: Landing | undefined): boolean =>
      earlier !== undefined && earlier.order < landing.order;

    const targets = revertedShas(commit);
    if (targets.some((sha) => isAfter(findBySha(revertable, sha)))) {
      summary.reverts++;
    } else if (
      FIX_SUBJECT.test(commit.message) &&
      commit.files.some((file) => isAfter(touched.get(file))) &&
      !revertsOnlyWithin(log, targets, landing)
    ) {
      summary.fixCandidates++;
    }
  }
  return summary;
}

function landingsBySha({ log, link, localMergeShas = [] }: ReworkInput): Map<string, Landing> {
  const shas = [...link.commits.flatMap((c) => [c.sha, c.mergeSha]), ...localMergeShas];
  const found = new Map<string, Landing>();
  for (const sha of shas) {
    const landing = log.landingOf(sha);
    if (landing) found.set(sha, landing);
  }
  return found;
}

/** 파일마다 그 파일을 바꾼 연결 커밋이 가장 먼저 들어온 자리 */
function landingsByFile(log: CommitLog, link: OutcomeLink): Map<string, Landing> {
  const found = new Map<string, Landing>();
  for (const { sha } of link.commits) {
    const landing = log.landingOf(sha);
    if (!landing) continue;
    for (const file of log.filesOf(sha)) {
      if (LOCK_FILES.has(basename(file))) continue;
      const earliest = found.get(file);
      if (!earliest || landing.order < earliest.order) found.set(file, landing);
    }
  }
  return found;
}

/** 커밋 본문이 되돌렸다고 적은 sha. `git revert --reference`는 줄여 적으니 앞자리로 비교한다 */
export function revertedShas(commit: LoggedCommit): string[] {
  return [...commit.message.matchAll(REVERTED_SHA)].map((m) => m[1]!);
}

/** 같은 머지로 들어온 커밋만 되돌렸는지. 머지 전에 고친 것이라 어느 스펙의 커밋이든 재작업이 아니다 */
function revertsOnlyWithin(log: CommitLog, targets: readonly string[], landing: Landing): boolean {
  if (targets.length === 0) return false;
  const landedTogether = [...log.commits.keys()].filter(
    (sha) => log.landingOf(sha)?.order === landing.order,
  );
  return targets.every((target) => landedTogether.some((sha) => sha.startsWith(target)));
}

function findBySha(landings: Map<string, Landing>, prefix: string): Landing | undefined {
  return [...landings].find(([sha]) => sha.startsWith(prefix))?.[1];
}
