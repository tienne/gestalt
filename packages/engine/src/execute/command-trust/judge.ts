import type { AcCheckDowngradeReason } from '#core/core/types.js';
import {
  readCommandRecords,
  type CommandStoreOptions,
  type RepoCommandRecords,
} from './approvals.js';
import { detectDangers, type DangerMatch } from './danger.js';
import { rejectionCovers } from './rejections.js';
import {
  canHideFailure,
  splitCommand,
  trimCommand,
  type UnsplittableReason,
} from './shell-split.js';
import { collectRepoEntries, entriesFromApprovals } from './sources.js';
import {
  matchesEntry,
  type RepoCodeLocation,
  type TrustedEntry,
  type TrustSource,
} from './sources/entry.js';

/**
 * 명령 문자열 하나가 믿는 명령인지, 모르는 명령인지, 위험 패턴이 든 명령인지 가른다.
 *
 * 평가는 trusted만 돌려 판정하고 나머지는 그 평가에서만 manual로 낮춘다(ac-checks.ts).
 */

export type CommandVerdict = 'trusted' | 'unknown' | 'dangerous';

export interface FragmentJudgement {
  text: string;
  trusted: boolean;
  /** 믿었으면 맞은 출처 */
  source?: TrustSource;
  location?: RepoCodeLocation;
  file?: string;
  /** 맞은 목록 항목(토큰을 공백으로 이은 것) */
  matched?: string;
}

export interface CommandJudgement {
  /** 앞뒤 공백을 뺀 명령 */
  command: string;
  verdict: CommandVerdict;
  /** 조각마다 판정. 단순한 명령이 아니면 막힌 자리 앞에서 끝난 조각만 있다 */
  fragments: FragmentJudgement[];
  /** 믿지 못한 조각. 단순한 명령이 아니면 명령 전체가 들어간다 */
  unknownFragments: string[];
  /** 단순한 명령이 아닌 이유. 있으면 같은 문자열을 승인한 기록으로만 믿는다 */
  unsplittable?: UnsplittableReason;
  /** 걸린 위험 패턴. verdict가 dangerous면 비어 있지 않다 */
  dangers: DangerMatch[];
  /**
   * 같은 레포에서 거절한 명령이 이 명령까지 덮는다. true면 verdict는 trusted가 아니다.
   * 거절한 대상 이름만 들어 있어도 true라 이 명령 자체를 거절한 적은 없을 수 있다
   */
  rejected: boolean;
  /** 같은 문자열을 승인했고 그 뒤로 거절하지 않았다. 위험 패턴이 들었거나 단순하지 않은 명령은 이 길로만 trusted가 된다 */
  approvedExactly: boolean;
  /** 못 읽은 이유. 레포 출처면 못 읽은 파일이나 칸만 빼고 판정했고 승인 기록이면 아무 명령도 믿지 않았다 */
  sourceErrors: string[];
}

export interface JudgeCommandInput extends CommandStoreOptions {
  /** 명령을 돌릴 레포의 루트(워크트리 루트) */
  repoRoot: string;
  /**
   * 레포 출처 넷을 읽을 커밋. 실행 시작 커밋(session.workingTreeBaseline.head)을 넘긴다.
   * 시작 커밋을 못 잡은 세션이면 null이다. 이때는 레포 출처를 하나도 안 읽고 로컬 승인 기록만 믿는다.
   * 현재 HEAD로 대신하면 실행 중에 커밋한 스크립트나 문서가 믿는 출처가 된다
   */
  baseCommit: string | null;
}

interface TrustContext {
  repoRoot: string;
  records: RepoCommandRecords;
  entries: TrustedEntry[];
  sourceErrors: string[];
}

function findEntry(
  tokens: readonly string[],
  entries: readonly TrustedEntry[],
): TrustedEntry | undefined {
  // 더 긴 항목이 더 구체적인 출처를 알려 준다
  let best: TrustedEntry | undefined;
  for (const e of entries) {
    if (!matchesEntry(tokens, e)) continue;
    if (!best || e.tokens.length > best.tokens.length) best = e;
  }
  return best;
}

function judgeFragment(
  text: string,
  tokens: readonly string[],
  entries: readonly TrustedEntry[],
): FragmentJudgement {
  const hit = findEntry(tokens, entries);
  if (!hit) return { text, trusted: false };
  return {
    text,
    trusted: true,
    source: hit.source,
    ...(hit.location ? { location: hit.location } : {}),
    ...(hit.file ? { file: hit.file } : {}),
    matched: hit.tokens.join(' '),
  };
}

function decideVerdict(parts: {
  recordsUnreadable: boolean;
  rejected: boolean;
  approvedExactly: boolean;
  dangerous: boolean;
  allTrusted: boolean;
}): CommandVerdict {
  if (parts.dangerous && !parts.approvedExactly) return 'dangerous';
  if (parts.recordsUnreadable || parts.rejected) return 'unknown';
  if (parts.approvedExactly || parts.allTrusted) return 'trusted';
  return 'unknown';
}

function judgeWith(command: string, ctx: TrustContext): CommandJudgement {
  const text = trimCommand(command);
  const dangers = detectDangers(text, ctx.repoRoot);
  const { approved, rejected: rejections, error: recordsError } = ctx.records;
  const covering = rejections.filter((r) => rejectionCovers(r.command, text));
  // 이 문자열을 콕 집어 승인한 뒤로 이 명령까지 덮는 거절이 없었으면 승인이 이긴다
  const approvedExactly = approved.some(
    (a) => a.command === text && covering.every((r) => r.decidedAt < a.decidedAt),
  );
  const rejected = !approvedExactly && covering.length > 0;
  const split = splitCommand(text);
  const fragments = split.fragments.map((f) => judgeFragment(f.text, f.tokens, ctx.entries));

  const unknownFragments = split.unsplittable
    ? [text]
    : fragments.filter((f) => !f.trusted).map((f) => f.text);
  const allTrusted = !split.unsplittable && fragments.length > 0 && unknownFragments.length === 0;

  return {
    command: text,
    verdict: decideVerdict({
      recordsUnreadable: recordsError !== undefined,
      rejected,
      approvedExactly,
      dangerous: dangers.length > 0,
      allTrusted,
    }),
    fragments,
    unknownFragments,
    ...(split.unsplittable ? { unsplittable: split.unsplittable } : {}),
    dangers,
    rejected,
    approvedExactly,
    sourceErrors: ctx.sourceErrors,
  };
}

function buildContext(input: JudgeCommandInput): TrustContext {
  const records = readCommandRecords(input.repoRoot, input);
  const repo =
    input.baseCommit === null
      ? { entries: [], sourceErrors: [] }
      : collectRepoEntries(input.repoRoot, input.baseCommit);
  return {
    repoRoot: input.repoRoot,
    records,
    entries: [...entriesFromApprovals(records), ...repo.entries],
    sourceErrors: [...(records.error ? [records.error] : []), ...repo.sourceErrors],
  };
}

/**
 * 명령 여럿을 한 번에 판정한다. 출처는 이 호출 안에서 한 번 읽고 결과를 남기지 않는다.
 * 다음 호출은 출처를 다시 읽는다.
 */
export function judgeCommands(
  commands: readonly string[],
  input: JudgeCommandInput,
): CommandJudgement[] {
  const ctx = buildContext(input);
  return commands.map((c) => judgeWith(c, ctx));
}

/** 명령 하나를 판정한다. 다섯 출처를 부를 때마다 다시 읽는다 */
export function judgeCommand(command: string, input: JudgeCommandInput): CommandJudgement {
  return judgeWith(command, buildContext(input));
}

/**
 * 사람 없이 이 명령을 돌려 종료 코드로 판정하면 안 되는 이유. 돌려도 되면 undefined다.
 * 지금은 평가만 쓴다. 컨덕터의 배포 뒤 확인도 같은 기준을 쓰도록 따로 뒀다
 */
export function commandRunBlocker(
  command: string,
  judgement: CommandJudgement,
): Exclude<AcCheckDowngradeReason, 'human-judge-unattended'> | undefined {
  if (judgement.rejected) return 'rejected-command';
  if (judgement.verdict === 'dangerous') return 'risky-command';
  if (judgement.verdict !== 'trusted') return 'unknown-command';
  // 같은 문자열을 승인한 사람은 그 종료 코드로 판정하는 것까지 받아들였다고 본다
  if (canHideFailure(command) && !judgement.approvedExactly) return 'masked-exit-code';
  return undefined;
}
