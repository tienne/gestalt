import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchPrSnapshot, runGh, type GhRunner, type PrSnapshot } from './fetch.js';
import { deriveSignal, type LoopSignal } from './signal.js';
import { countPending, isMine } from './threads.js';
import { LOGIN_FILE, REVIEWED_HEAD_FILE, stateDir } from './state.js';
import { parseTarget } from './target.js';
import type { PrRef } from './pr-commits.js';

export interface LoopStateReport {
  prNumber: number;
  /** 실제로 조회한 레포. 부르는 쪽이 게시할 때 같은 곳을 가리키려면 이 값을 쓴다 */
  owner: string;
  repo: string;
  /** 상태 자리의 절대 경로. 부르는 쪽이 다시 계산하지 않게 함께 낸다 */
  stateDir: string;
  prState: string;
  open: boolean;
  head: string;
  reviewedHead: string | null;
  changed: boolean;
  rerequested: boolean;
  me: string;
  /** PR 에 달린 전체 스레드. 남이 연 것도 들어간다 */
  prThreads: number;
  /** 그중 내가 연 것. 사람에게 보이는 수는 이쪽이다 */
  myThreads: number;
  pending: number;
  signal: LoopSignal;
}

/**
 * 판정에 쓰는 수를 전부 만든다.
 *
 * 부르는 쪽이 이 함수 하나만 보면 되도록 조회와 집계와 신호 도출을 여기서 잇는다.
 * 문서가 이 셋을 따로 적던 때는 각 코드블록이 다른 Bash 호출이라 앞 블록의 값이 뒤에서
 * 빈 문자열로 풀렸다. 그 빈 값이 미대응 0 으로 읽혀 승인이 나갔다.
 */
export function readLoopState(
  opts: { prNumber: number; owner?: string; repo?: string; me?: string; cwd?: string },
  gh: GhRunner = runGh,
): LoopStateReport {
  const { owner, repo, dir, me, snapshot } = loadPrContext(opts, gh);

  const reviewedPath = join(dir, REVIEWED_HEAD_FILE);
  const reviewedHead = existsSync(reviewedPath)
    ? readFileSync(reviewedPath, 'utf-8').trim() || null
    : null;

  const pending = countPending(snapshot.threads, me);
  const open = snapshot.prState === 'OPEN';
  // 첫 라운드는 비교할 이전 head 가 없다. 그때 changed 를 참으로 두면 리뷰도 안 한
  // 커밋을 "새 커밋이 왔다"로 읽으므로 거짓으로 둔다
  const changed = reviewedHead !== null && snapshot.headRefOid !== reviewedHead;
  const lower = me.toLowerCase();
  const rerequested = snapshot.requestedReviewers.some((r) => r.toLowerCase() === lower);

  return {
    prNumber: opts.prNumber,
    owner,
    repo,
    stateDir: dir,
    prState: snapshot.prState,
    open,
    head: snapshot.headRefOid,
    reviewedHead,
    changed,
    rerequested,
    me,
    prThreads: snapshot.threads.length,
    myThreads: snapshot.threads.filter((th) => isMine(th, me)).length,
    pending,
    signal: deriveSignal({ open, reviewed: reviewedHead !== null, pending, changed, rerequested }),
  };
}

export interface PrContext {
  owner: string;
  repo: string;
  /** 상태 자리의 절대 경로 */
  dir: string;
  me: string;
  snapshot: PrSnapshot;
}

/**
 * 레포와 상태 자리, 내 로그인, PR 스냅샷을 한 번에 푼다.
 *
 * 상태 조회와 판정 결정이 같은 순서로 이 넷을 얻어야 같은 PR 을 보고 같은 수가 나온다.
 */
export function loadPrContext(
  opts: { prNumber: number; owner?: string; repo?: string; me?: string; cwd?: string },
  gh: GhRunner = runGh,
): PrContext {
  const cwd = opts.cwd ?? process.cwd();
  // 대상이 URL 로 왔으면 거기 적힌 레포를 본다. 번호만 왔을 때만 현재 레포로 떨어진다
  const { owner, repo } =
    opts.owner && opts.repo ? { owner: opts.owner, repo: opts.repo } : resolveRepo(gh);
  const dir = stateDir({ owner, repo, prNumber: opts.prNumber }, cwd);
  const me = validateLogin(opts.me?.trim() || resolveLogin(dir, gh));
  const snapshot = fetchPrSnapshot({ owner, repo, prNumber: opts.prNumber }, gh);
  return { owner, repo, dir, me, snapshot };
}

/**
 * 로그인이 GitHub 이 실제로 낼 수 있는 꼴인지 본다.
 *
 * 공백만 걷어내고 그대로 쓰면 보이지 않는 문자가 섞인 값이 검사를 통과한 뒤 어떤
 * 스레드와도 안 맞아 미대응이 0이 되고 승인이 열린다. 대소문자는 비교하는 쪽에서
 * 맞추므로 여기서는 문법만 본다.
 */
function validateLogin(login: string): string {
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/.test(login)) {
    throw new Error(`내 로그인을 못 읽었다: ${JSON.stringify(login)}`);
  }
  return login;
}

/**
 * 내 로그인. 캐시가 있으면 그걸 쓰고 없으면 조회한다.
 *
 * 캐시 파일이 비어 있으면 조회로 떨어진다. 셸로 적던 때는 `gh api user > my-login` 이
 * 종료 코드를 안 봐서 인증이 끊긴 순간 0 바이트 파일이 남았다. 그 뒤 모든 라운드가
 * 빈 로그인으로 집계해 미대응이 영구히 0이 됐다.
 */
function resolveLogin(dir: string, gh: GhRunner): string {
  const cached = join(dir, LOGIN_FILE);
  if (existsSync(cached)) {
    const value = readFileSync(cached, 'utf-8').trim();
    if (value) return value;
  }
  const login = gh(['api', 'user', '--jq', '.login']).trim();
  if (!login) throw new Error('내 로그인을 못 읽었다 — gh 인증을 확인한다');
  // 굳혀둔다. 안 그러면 조회할 때마다 왕복이 하나씩 더 붙는다. 상태 자리 표가 선언한
  // 파일도 영영 안 생긴다
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(cached, `${login}\n`);
  } catch {
    // 캐시를 못 써도 조회는 성립한다. 다음 라운드가 다시 묻는다
  }
  return login;
}

/** PR 번호나 URL에서 레포까지 푼다. 번호만 왔으면 현재 레포를 묻는다 */
export function resolvePrRef(target: string, gh: GhRunner): PrRef {
  const { owner, repo, prNumber } = parseTarget(target);
  return owner && repo ? { owner, repo, prNumber } : { ...resolveRepo(gh), prNumber };
}

export function resolveRepo(gh: GhRunner): { owner: string; repo: string } {
  const raw = gh(['repo', 'view', '--json', 'owner,name']).trim();
  const parsed = JSON.parse(raw) as { owner?: { login?: string }; name?: string };
  const owner = parsed.owner?.login;
  const repo = parsed.name;
  if (!owner || !repo) throw new Error('레포를 못 읽었다 — origin 원격을 확인한다');
  return { owner, repo };
}
