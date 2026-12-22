import {
  readCommandRecords,
  type CommandStoreOptions,
  type RepoCommandRecords,
} from './approvals.js';
import { detectDangers, type DangerMatch } from './danger.js';
import { splitCommand, startsWithTokens, type UnsplittableReason } from './shell-split.js';
import {
  collectRepoEntries,
  entriesFromApprovals,
  type RepoCodeLocation,
  type TrustedEntry,
  type TrustSource,
} from './sources.js';

/**
 * 명령 문자열 하나가 믿는 명령인지, 모르는 명령인지, 위험 패턴이 든 명령인지 가른다.
 *
 * 평가 흐름은 이 결과를 보고 trusted만 종료 코드로 판정하고 나머지는 그 실행에서 manual로 낮춘다.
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
  /** 조각마다 판정. 조각으로 못 나눴으면 그 자리 앞까지만 있다 */
  fragments: FragmentJudgement[];
  /** 믿지 못한 조각. 조각으로 못 나눴으면 명령 전체가 들어간다 */
  unknownFragments: string[];
  unsplittable?: UnsplittableReason;
  /** 걸린 위험 패턴. verdict가 dangerous면 비어 있지 않다 */
  dangers: DangerMatch[];
  /** 같은 레포에서 같은 문자열을 거절한 기록이 있다. 있으면 verdict는 trusted가 아니다 */
  rejected: boolean;
  /** 같은 문자열 승인 기록으로 믿었다. 위험 패턴이 든 명령은 이 길로만 trusted가 된다 */
  approvedExactly: boolean;
  /** 못 읽은 레포 출처. 있으면 그 출처는 아무것도 믿지 않은 채로 판정했다 */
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
    if (!startsWithTokens(tokens, e.tokens)) continue;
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
  rejected: boolean;
  approvedExactly: boolean;
  dangerous: boolean;
  allTrusted: boolean;
}): CommandVerdict {
  if (parts.dangerous && !parts.approvedExactly) return 'dangerous';
  if (parts.rejected) return 'unknown';
  if (parts.approvedExactly || parts.allTrusted) return 'trusted';
  return 'unknown';
}

function judgeWith(command: string, ctx: TrustContext): CommandJudgement {
  const text = command.trim();
  const dangers = detectDangers(text, ctx.repoRoot);
  const rejected = ctx.records.rejected.some((r) => r.command === text);
  const approvedExactly = !rejected && ctx.records.approved.some((a) => a.command === text);
  const split = splitCommand(text);
  const fragments = split.fragments.map((f) => judgeFragment(f.text, f.tokens, ctx.entries));

  const unknownFragments = split.unsplittable
    ? [text]
    : fragments.filter((f) => !f.trusted).map((f) => f.text);
  const allTrusted =
    text !== '' && !split.unsplittable && fragments.length > 0 && unknownFragments.length === 0;

  return {
    command: text,
    verdict: decideVerdict({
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
    sourceErrors: repo.sourceErrors,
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
