import { loadConfig, MAX_REWORK_WINDOW_DAYS } from '#core/core/config.js';
import { errorMessage } from '#core/core/errors.js';
import { collectOutcomes } from '#core/memory/outcome/collect.js';
import { isCommitSha } from '#core/memory/outcome/commit-log.js';
import { outcomeFilePath } from '#core/memory/outcome/path.js';
import { FILE_LIMIT } from '#core/memory/outcome/snapshot.js';
import { readOutcomeFile } from '#core/memory/outcome/store.js';
import type {
  ExecutionRecord,
  OutcomeFile,
  OutcomeLink,
  OutcomeLinkMethod,
  SpecOutcome,
  SpecOutcomeStatus,
} from '#core/memory/outcome/types.js';
import { GIT_OFFLINE_ENV, GIT_READ_CONFIG, tryGit } from '#core/utils/git.js';
import { readLocalPrsForOutcome } from '#local-pr/local-pr/outcome-lookup.js';

/** `gestalt outcome`. 머지된 뒤의 결과를 모으고 모아 둔 결과를 보여 준다 */

const STATUS_LABEL: Record<SpecOutcomeStatus, string> = {
  unmerged: '머지 안 됨',
  observing: '관찰 중',
  final: '관찰 끝',
  expired: '머지 없이 90일 지남',
};

const METHOD_LABEL: Record<OutcomeLinkMethod, string> = {
  trailer: '커밋의 스펙 줄',
  local_pr: '로컬 PR의 스펙 번호',
  time_and_files: '시각과 파일로 추정',
};

export interface OutcomeCollectOptions {
  spec?: string;
  window?: string;
  refresh?: boolean;
  dryRun?: boolean;
  json?: boolean;
}

export async function outcomeCollectCommand(opts: OutcomeCollectOptions): Promise<void> {
  try {
    const repoRoot = process.cwd();
    const path = recordPath(repoRoot);
    const file = readOutcomeFile(path);
    if (opts.spec !== undefined) assertKnownSpec(file, opts.spec);
    const { branch, outcomes } = await collectOutcomes({
      path,
      repoRoot,
      windowDays: windowDays(opts.window),
      localPrs: readLocalPrsForOutcome,
      ...(opts.spec === undefined ? {} : { specId: opts.spec }),
      refresh: opts.refresh === true,
      dryRun: opts.dryRun === true,
    });
    if (opts.json) {
      const found = opts.dryRun ? outcomes.map(linkOnly) : outcomes;
      console.log(
        JSON.stringify({ dryRun: opts.dryRun === true, branch, outcomes: found }, null, 2),
      );
      return;
    }
    if (outcomes.length === 0) {
      print('모을 실행 기록이 없어요. execute_start로 실행을 시작하면 기록이 생겨요');
      return;
    }
    print(`기준: ${branch!.ref} ${shortSha(branch!.tip)}`);
    if (opts.dryRun) {
      for (const { specId, link } of outcomes) {
        print();
        print(specId);
        if (link) printLink(link, true);
        else print('  이을 커밋이 없어요');
      }
      print();
      print('--dry-run이라 기록 파일은 안 바꿨어요');
      return;
    }
    for (const outcome of outcomes) printSummary(outcome);
    print();
    print(`스펙 ${outcomes.length}개를 모았어요`);
  } catch (e) {
    exitWithError(e);
  }
}

function linkOnly({ specId, link }: SpecOutcome): Pick<SpecOutcome, 'specId' | 'link'> {
  return { specId, link };
}

export function outcomeShowCommand(specId: string | undefined, opts: { json?: boolean }): void {
  try {
    const repoRoot = process.cwd();
    const file = readOutcomeFile(recordPath(repoRoot));
    if (specId !== undefined) assertKnownSpec(file, specId);
    const scan = scanState(repoRoot, file);
    const outcomes = Object.values(file.outcomes ?? {});
    if (specId !== undefined) {
      const outcome = file.outcomes?.[specId] ?? null;
      const executions = executionsOf(file, specId);
      if (opts.json) {
        console.log(JSON.stringify({ ...scan, outcome, executions }, null, 2));
        return;
      }
      printScan(scan);
      printDetail(specId, outcome, executions);
      return;
    }
    const uncollected = [...specIdsOf(file)].filter((id) => !file.outcomes?.[id]);
    if (opts.json) {
      console.log(JSON.stringify({ ...scan, outcomes, uncollected }, null, 2));
      return;
    }
    printScan(scan);
    for (const outcome of outcomes) printSummary(outcome);
    if (uncollected.length > 0) {
      print();
      print(`아직 안 모은 스펙 ${uncollected.length}개: ${uncollected.join(', ')}`);
    }
    if (outcomes.length === 0) {
      print('모은 결과가 없어요. gestalt outcome collect로 모을 수 있어요');
    }
  } catch (e) {
    exitWithError(e);
  }
}

interface ScanState {
  scannedRef: string | null;
  scannedTip: string | null;
  /** 훑은 끝 커밋의 커밋 시각. 레포에서 그 커밋을 못 읽으면 null */
  scannedTipAt: string | null;
  lastCollectAt: string | null;
  lastCollectError: string | null;
}

function scanState(repoRoot: string, file: OutcomeFile): ScanState {
  const { scannedRef = null, scannedTip = null } = file;
  // 기록 파일은 다른 도구가 고칠 수 있어서 git 인자로 넘기기 전에 모양을 본다
  const at = isCommitSha(scannedTip) ? committedAt(repoRoot, scannedTip) : null;
  return {
    scannedRef,
    scannedTip,
    scannedTipAt: at,
    lastCollectAt: file.lastCollectAt ?? null,
    lastCollectError: file.lastCollectError ?? null,
  };
}

function committedAt(repoRoot: string, sha: string): string | null {
  const args = ['log', '-1', '--no-show-signature', '--format=%cI', sha, '--'];
  const env = { ...process.env, ...GIT_OFFLINE_ENV };
  const at = tryGit(repoRoot, args, { config: GIT_READ_CONFIG, env })?.trim();
  return at ? new Date(at).toISOString() : null;
}

function printScan(scan: ScanState): void {
  if (scan.scannedRef && scan.scannedTip) {
    const at = scan.scannedTipAt ? ` (${localTime(scan.scannedTipAt)} 커밋)` : '';
    print(`기준: ${scan.scannedRef} ${shortSha(scan.scannedTip)}${at}`);
  }
  if (scan.lastCollectAt) print(`마지막 수집: ${localTime(scan.lastCollectAt)}`);
  if (scan.lastCollectError) print(`마지막 수집 오류: ${scan.lastCollectError}`);
}

function printSummary(outcome: SpecOutcome): void {
  print();
  print(outcome.specId);
  printOutcome(outcome, { withCommits: false });
}

function printDetail(
  specId: string,
  outcome: SpecOutcome | null,
  executions: readonly ExecutionRecord[],
): void {
  print();
  print(specId);
  if (executions[0]) print(`  목표: ${executions[0].goal}`);
  if (outcome) printOutcome(outcome, { withCommits: true });
  else print('  아직 결과를 안 모았어요');
  if (outcome && !outcome.link && executions.some((e) => e.fileCount > e.files.length)) {
    print(`  실행 기록의 파일 목록이 ${FILE_LIMIT}개에서 잘려 추정에서 빠졌을 수 있어요`);
  }
  print(`  실행 ${executions.length}번`);
  for (const e of executions) {
    const scores = `첫 점수 ${score(e.firstScore)}, 마지막 점수 ${score(e.finalScore)}`;
    print(`    ${e.executeSessionId} ${e.status}: ${scores}`);
  }
}

function printOutcome(outcome: SpecOutcome, { withCommits }: { withCommits: boolean }): void {
  const { status, link, lastMergedAt, observeUntil, review, rework } = outcome;
  print(`  상태: ${STATUS_LABEL[status]} (${status})`);
  if (link) printLink(link, withCommits);
  if (lastMergedAt) print(`  마지막 머지: ${localTime(lastMergedAt)}`);
  if (observeUntil) print(`  관찰 기간: ${localTime(observeUntil)}까지`);
  if (review) {
    print(
      `  리뷰: 로컬 PR ${review.prCount}개, 라운드 ${review.rounds}, 스레드 ${review.threads}, ` +
        `변경 요청 ${review.changeRequests}, 머지 때 미해결 ${review.unresolvedAtMerge}`,
    );
  }
  if (rework) {
    print(`  되돌림: ${rework.reverts}`);
    print(`  재작업 후보: ${rework.fixCandidates}`);
  }
}

function printLink(link: OutcomeLink, withCommits: boolean): void {
  const count = `커밋 ${link.commits.length}개`;
  print(`  연결: ${METHOD_LABEL[link.method]} (${link.confidence}), ${count}`);
  if (!withCommits) return;
  for (const { sha, mergedAt } of link.commits) {
    print(`    ${shortSha(sha)} ${localTime(mergedAt)} 머지`);
  }
}

function recordPath(repoRoot: string): string {
  const path = outcomeFilePath(repoRoot);
  if (!path) throw new Error(`git 레포가 아니에요: ${repoRoot}`);
  return path;
}

function specIdsOf(file: OutcomeFile): Set<string> {
  return new Set(Object.values(file.executions).map((e) => e.specId));
}

function executionsOf(file: OutcomeFile, specId: string): ExecutionRecord[] {
  return Object.values(file.executions).filter((e) => e.specId === specId);
}

function assertKnownSpec(file: OutcomeFile, specId: string): void {
  if (!specIdsOf(file).has(specId)) {
    throw new Error(`이 레포에 실행 기록이 없는 스펙이에요: ${specId}`);
  }
}

function windowDays(given: string | undefined): number {
  if (given === undefined) return loadConfig().outcome.reworkWindowDays;
  const days = Number(given);
  if (!Number.isInteger(days) || days < 1 || days > MAX_REWORK_WINDOW_DAYS) {
    throw new Error(`--window는 1에서 ${MAX_REWORK_WINDOW_DAYS} 사이 정수여야 해요: ${given}`);
  }
  return days;
}

/** 기록 파일에서 읽은 글자가 터미널을 조작하지 못하게 제어 문자를 뺀다 */
function print(line = ''): void {
  console.log(line.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ''));
}

function shortSha(sha: string): string {
  return sha.slice(0, 9);
}

function score(value: number | null): string {
  return value === null ? '없음' : value.toFixed(2);
}

function localTime(iso: string): string {
  return new Date(iso).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' });
}

function exitWithError(e: unknown): never {
  console.error(errorMessage(e));
  process.exit(1);
}
