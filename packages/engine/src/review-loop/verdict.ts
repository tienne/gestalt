import { existsSync, readFileSync, renameSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { runGh, type GhRunner } from './fetch.js';
import { loadPrContext, resolveRepo } from './report.js';
import { stateDir } from './state.js';
import { pendingThreads, type ReviewThread } from './threads.js';

/**
 * 라운드 기준선 파일. `<N>` 자리에 라운드 번호가 들어간다.
 *
 * 리뷰가 인라인 코멘트를 게시하기 직전에 PR 의 스레드 id 를 전부 적어 둔다. 판정할 때
 * 여기 없는 스레드가 이번 라운드에 새로 생긴 것이다. 시각(createdAt)으로 가르지 않는
 * 이유는 내 시계와 GitHub 시계가 어긋나면 경계에 걸친 코멘트가 양쪽으로 뒤집혀서다.
 */
export const THREAD_BASELINE_FILE = 'threads-before-r<N>.json';

export function threadBaselineFile(round: number): string {
  return THREAD_BASELINE_FILE.replace('<N>', String(assertRound(round)));
}

export interface ThreadBaseline {
  round: number;
  head: string;
  threadIds: string[];
}

function assertRound(round: number): number {
  if (!Number.isSafeInteger(round) || round <= 0) {
    throw new Error(`라운드 번호가 양의 정수가 아니다: ${round}`);
  }
  return round;
}

/**
 * 이번 라운드의 기준선을 적는다.
 *
 * 조회가 실패하면 파일을 안 남긴다. 같은 라운드를 다시 도는 경우를 위해 먼저 지운다 —
 * 지난 시도의 기준선이 남아 있으면 그 뒤에 단 코멘트가 전부 이번 라운드 것으로 읽힌다.
 * 임시 파일에 쓰고 이름을 바꿔서 반쯤 쓴 파일이 판정에 읽히지 않게 한다.
 */
export function recordThreadBaseline(
  opts: {
    prNumber: number;
    round: number;
    owner?: string;
    repo?: string;
    me?: string;
    cwd?: string;
  },
  gh: GhRunner = runGh,
): ThreadBaseline & { path: string } {
  const round = assertRound(opts.round);
  const { owner, repo } =
    opts.owner && opts.repo ? { owner: opts.owner, repo: opts.repo } : resolveRepo(gh);
  const path = join(
    stateDir({ owner, repo, prNumber: opts.prNumber }, opts.cwd ?? process.cwd()),
    threadBaselineFile(round),
  );
  // 조회보다 먼저 지운다. 조회가 실패해도 지난 시도의 기준선이 남지 않는다
  rmSync(path, { force: true });
  const { dir, snapshot } = loadPrContext({ ...opts, owner, repo }, gh);

  const threadIds = snapshot.threads.map((t) => t.id);
  if (threadIds.some((id) => typeof id !== 'string' || id === '')) {
    throw new Error('id 없는 스레드가 있다 — 기준선을 안 남긴다');
  }

  const baseline: ThreadBaseline = { round, head: snapshot.headRefOid, threadIds };
  mkdirSync(dir, { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(baseline)}\n`);
  renameSync(tmp, path);
  return { ...baseline, path };
}

/**
 * 기준선을 읽는다. 파일이 없으면 `null` 이다.
 *
 * 있는데 꼴이 틀리면 던진다. 빈 목록으로 읽고 넘어가면 모든 스레드가 이번 라운드 것이
 * 돼 승인을 막던 스레드가 전부 빠진다.
 */
export function readThreadBaseline(dir: string, round: number): ThreadBaseline | null {
  const path = join(dir, threadBaselineFile(round));
  if (!existsSync(path)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf-8'));
  } catch {
    throw new Error(`기준선 파일을 못 읽었다: ${path}`);
  }
  const b = parsed as Partial<ThreadBaseline> | null;
  if (
    !b ||
    b.round !== round ||
    typeof b.head !== 'string' ||
    !Array.isArray(b.threadIds) ||
    !b.threadIds.every((id) => typeof id === 'string' && id !== '')
  ) {
    throw new Error(`기준선 파일 꼴이 틀렸다: ${path}`);
  }
  return { round: b.round, head: b.head, threadIds: b.threadIds };
}

export type ApproveWhenNoBlockingSource = 'flag' | 'profile' | 'default';

/**
 * `approveWhenNoBlocking` 을 정한다. review 스킬 0단계와 같은 순서다 — 호출 인자,
 * 프로필, 기본값 `true`.
 */
export function resolveApproveWhenNoBlocking(
  flag: boolean | undefined,
  profile: boolean | undefined,
): { value: boolean; source: ApproveWhenNoBlockingSource } {
  if (flag !== undefined) return { value: flag, source: 'flag' };
  if (profile !== undefined) return { value: profile, source: 'profile' };
  return { value: true, source: 'default' };
}

export type LoopVerdictEvent = 'APPROVE' | 'COMMENT' | 'REQUEST_CHANGES';

/**
 * - `used`: 기준선으로 이번 라운드 스레드를 갈랐다
 * - `missing`: 켜져 있는데 기준선이 없어 미대응을 전부 막는 쪽으로 셌다
 * - `off`: `approveWhenNoBlocking` 이 꺼져 미대응을 전부 셌다
 */
export type BaselineUse = 'used' | 'missing' | 'off';

export interface LoopVerdictDecision {
  event: LoopVerdictEvent;
  /** 내가 연 스레드 중 미대응 전부 */
  pending: number;
  /** 그중 승인을 막는 수. 이전 라운드에서 넘어온 미대응이다 */
  blockingPending: number;
  /** 그중 이번 라운드에 새로 단 것. 승인을 안 막는다 */
  thisRoundPending: number;
  baseline: BaselineUse;
}

/**
 * review-loop 2.2 판정표.
 *
 * Block 이면 변경 요청이다. Pass 면 승인을 막는 미대응이 남았는지만 본다.
 *
 * `approveWhenNoBlocking` 이 켜져 있으면 이번 라운드에 새로 단 스레드는 막는 수에서 뺀다.
 * Pass 라운드라 critical 과 high 가 없으니 그 스레드는 warning 이나 suggestion 이다 —
 * review 스킬이 같은 값으로 warning 만 남은 리뷰를 APPROVE 로 내는 것과 같은 선이다.
 * 이전 라운드 스레드 중 작성자가 아직 손대지 않은 것은 그대로 막는다.
 *
 * 기준선이 없으면 이번 라운드 것을 못 가르므로 전부 막는 쪽으로 센다. id 가 빈 스레드도
 * 같다. 가르지 못한 스레드를 빼는 쪽으로 틀리면 승인이 나간다.
 */
export function decideLoopVerdict(input: {
  overallApproved: boolean;
  pending: readonly ReviewThread[];
  baselineIds: ReadonlySet<string> | null;
  approveWhenNoBlocking: boolean;
}): LoopVerdictDecision {
  const pending = input.pending.length;
  const baseline: BaselineUse = !input.approveWhenNoBlocking
    ? 'off'
    : input.baselineIds
      ? 'used'
      : 'missing';

  const ids = input.baselineIds;
  const blockingPending =
    baseline === 'used' && ids
      ? input.pending.filter((t) => !t.id || ids.has(t.id)).length
      : pending;
  const thisRoundPending = pending - blockingPending;

  const event: LoopVerdictEvent = !input.overallApproved
    ? 'REQUEST_CHANGES'
    : blockingPending > 0
      ? 'COMMENT'
      : 'APPROVE';

  return { event, pending, blockingPending, thisRoundPending, baseline };
}

export interface LoopVerdictReport extends LoopVerdictDecision {
  prNumber: number;
  owner: string;
  repo: string;
  round: number;
  overallApproved: boolean;
  approveWhenNoBlocking: boolean;
  approveWhenNoBlockingSource: ApproveWhenNoBlockingSource;
}

/**
 * 조회부터 판정까지 한 프로세스에서 끝낸다. 상태 조회와 같은 이유다 — 문서가 수를
 * 셸 변수로 들고 다니면 빈 값이 0 으로 읽혀 승인이 열린다.
 */
export function readLoopVerdict(
  opts: {
    prNumber: number;
    round: number;
    overallApproved: boolean;
    approveWhenNoBlocking: { value: boolean; source: ApproveWhenNoBlockingSource };
    owner?: string;
    repo?: string;
    me?: string;
    cwd?: string;
  },
  gh: GhRunner = runGh,
): LoopVerdictReport {
  const round = assertRound(opts.round);
  const { owner, repo, dir, me, snapshot } = loadPrContext(opts, gh);
  // 꺼져 있으면 기준선을 안 읽는다. 파일이 깨져 있어도 기존 판정은 그대로 나와야 한다
  const baseline = opts.approveWhenNoBlocking.value ? readThreadBaseline(dir, round) : null;
  const decision = decideLoopVerdict({
    overallApproved: opts.overallApproved,
    pending: pendingThreads(snapshot.threads, me),
    baselineIds: baseline ? new Set(baseline.threadIds) : null,
    approveWhenNoBlocking: opts.approveWhenNoBlocking.value,
  });
  return {
    prNumber: opts.prNumber,
    owner,
    repo,
    round,
    overallApproved: opts.overallApproved,
    approveWhenNoBlocking: opts.approveWhenNoBlocking.value,
    approveWhenNoBlockingSource: opts.approveWhenNoBlocking.source,
    ...decision,
  };
}
