import {
  BLOCKING_ISSUES,
  decideApproveGate,
  localRoundsDir,
  nextRoundNumber,
  parseScope,
  readRounds,
  recordRound,
  resolvePostedEvent,
  reusableNoRemoteChoice,
  type BlockingIssue,
} from '#engine/harness-review/approve-gate.js';
import {
  POSTED_EVENT_TYPES,
  USER_CHOICE_TYPES,
  type ApproveGate,
  type PostedEventType,
  type ReviewRound,
  type UserChoiceType,
} from '#engine/harness-review/types.js';
import {
  parseTarget,
  preparePrCommits,
  resolveRepo,
  runGh,
  stateDir,
  type GhRunner,
  type PrRef,
} from '#engine/review-loop/index.js';
import { structureRisk } from '#code-graph/structure/index.js';
import { errorMessage } from '#core/core/errors.js';
import { unknownRisk, type RiskAssessment } from '#core/core/risk-assessment.js';

/**
 * `gestalt review-loop rounds` 와 `gestalt review-loop approve-gate`.
 *
 * 리뷰 이벤트 결정과 review-loop ⓟ 가 셸에서 부른다. 명시 여부는 프롬프트 맥락이라
 * 스킬이 `--scope` 로 넘기고 여기서는 라운드 기록과 규칙만 본다. 위험 등급은 반대로 인자로
 * 받지 않는다. 검사받는 쪽이 등급을 적어 넣을 수 있으면 게이트가 아니라서 PR의 커밋으로 직접 계산한다.
 */

export interface RoundsLocationOptions {
  pr?: string;
  dir?: string;
  branch?: string;
}

/** 테스트가 실제 GitHub과 현재 디렉토리를 안 타게 갈아끼우는 자리 */
export interface ApproveGateDeps {
  gh?: GhRunner;
  cwd?: string;
}

interface RoundsLocation {
  dir: string;
  /** --pr로 불렀을 때만 있다 */
  pr?: PrRef;
}

function locateRounds(opts: RoundsLocationOptions, deps: ApproveGateDeps = {}): RoundsLocation {
  const given = [opts.pr, opts.dir, opts.branch].filter((v) => v !== undefined).length;
  if (given > 1) throw new Error('--pr, --dir, --branch 중 하나만 준다');
  if (opts.dir) return { dir: opts.dir };
  const cwd = deps.cwd ?? process.cwd();
  if (opts.pr) {
    const parsed = parseTarget(opts.pr);
    const { owner, repo } =
      parsed.owner && parsed.repo
        ? { owner: parsed.owner, repo: parsed.repo }
        : resolveRepo(deps.gh ?? runGh);
    const pr = { owner, repo, prNumber: parsed.prNumber };
    return { dir: stateDir(pr, cwd), pr };
  }
  return { dir: localRoundsDir(cwd, opts.branch) };
}

async function assessPrRisk(pr: PrRef, deps: ApproveGateDeps): Promise<RiskAssessment> {
  const commits = preparePrCommits(pr, deps.gh ?? runGh, deps.cwd);
  if (!commits.ok) return unknownRisk(commits.cause, commits);
  // 캐시가 레포 안에 저장되므로 체크아웃한 PR이 base 결과를 미리 심어 둘 수 있다. 게이트는 매번 새로 뽑는다
  const { risk } = await structureRisk(commits.repoRoot, {
    base: commits.mergeBase,
    head: commits.headSha,
    noCache: true,
  });
  return risk;
}

export async function reviewRoundsCommand(opts: RoundsLocationOptions): Promise<void> {
  await run(() => {
    const { dir } = locateRounds(opts);
    const rounds = readRounds(dir);
    console.log(
      JSON.stringify({
        dir,
        rounds,
        nextRound: nextRoundNumber(rounds),
        noRemoteChoice: reusableNoRemoteChoice(rounds) ?? null,
      }),
    );
  });
}

export interface ApproveGateOptions extends RoundsLocationOptions {
  scope?: string;
  issue?: string[];
  referenceCheckSkipped?: boolean;
  userChoice?: string;
  autoConsent?: boolean;
  event?: string;
  round?: string;
  record?: boolean;
}

function oneOf<T extends string>(value: string, allowed: readonly T[], label: string): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`${label} 값이 틀렸다: ${value} (${allowed.join('|')})`);
  }
  return value as T;
}

export interface ApproveGateResult {
  dir: string;
  round: ReviewRound;
  gate: ApproveGate;
  event: PostedEventType;
  /** --pr로 부르고 APPROVE를 내려던 라운드에만 있다. 나머지는 등급이 이벤트에 영향을 안 준다 */
  risk: RiskAssessment | null;
  noRemoteChoice: UserChoiceType | null;
  recorded: boolean;
}

export async function runApproveGate(
  opts: ApproveGateOptions,
  deps: ApproveGateDeps = {},
): Promise<ApproveGateResult> {
  const scope = parseScope(opts.scope);
  const issues = new Set<BlockingIssue>(
    (opts.issue ?? []).map((i) => oneOf(i, BLOCKING_ISSUES, '--issue')),
  );
  const intended: PostedEventType = oneOf(opts.event ?? 'APPROVE', POSTED_EVENT_TYPES, '--event');
  const { dir, pr } = locateRounds(opts, deps);
  const all = readRounds(dir);
  const roundNumber = opts.round === undefined ? nextRoundNumber(all) : Number(opts.round);
  if (!Number.isSafeInteger(roundNumber) || roundNumber <= 0) {
    throw new Error(`라운드 번호가 양의 정수가 아니다: ${opts.round}`);
  }
  const history = all.filter((r) => r.roundNumber < roundNumber);

  const noRemoteChoice = reusableNoRemoteChoice(history);
  let userChoice: UserChoiceType | undefined =
    opts.userChoice === undefined
      ? undefined
      : oneOf(opts.userChoice, USER_CHOICE_TYPES, '--user-choice');
  if (userChoice === undefined && issues.has('noGitHubRemote')) userChoice = noRemoteChoice;

  const current = {
    lookupBlocked: issues.has('lookupBlocked'),
    noGitHubRemote: issues.has('noGitHubRemote'),
    relatedPrUnconfirmed: issues.has('relatedPrUnconfirmed'),
    referenceCheckSkipped:
      opts.referenceCheckSkipped === true || userChoice === 'proceedWithoutRefs',
  };
  const risk = pr && intended === 'APPROVE' ? await assessPrRisk(pr, deps) : undefined;
  const gate = decideApproveGate({
    history,
    current,
    scope,
    autoConsent: opts.autoConsent,
    ...(risk ? { risk } : {}),
  });
  const event = resolvePostedEvent(intended, gate);
  const round: ReviewRound = {
    roundNumber,
    ...current,
    ...(userChoice ? { userChoice } : {}),
    explicitApproveInstruction: scope !== 'none',
    postedEvent: event,
    ...(risk ? { riskLevel: risk.level } : {}),
  };
  if (opts.record) recordRound(dir, round);
  return {
    dir,
    round,
    gate,
    event,
    risk: risk ?? null,
    noRemoteChoice: noRemoteChoice ?? null,
    recorded: opts.record === true,
  };
}

export async function approveGateCommand(opts: ApproveGateOptions): Promise<void> {
  await run(async () => {
    console.log(JSON.stringify(await runApproveGate(opts)));
  });
}

/** 실패하면 stdout 을 비우고 종료 코드로 답한다. 빈 출력이 allow 로 읽히면 안 된다 */
async function run(body: () => void | Promise<void>): Promise<void> {
  try {
    await body();
  } catch (e) {
    console.error(errorMessage(e));
    process.exit(1);
  }
}
