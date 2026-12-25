import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { errorMessage } from '#core/core/errors.js';
import { runGit } from '#core/utils/git.js';

/**
 * 로컬 PR이 쓰는 git 연산.
 *
 * 명령은 전부 execFileSync로 인자를 배열로 넘긴다. 셸을 안 거치므로 제목이나
 * 브랜치 이름에 따옴표와 공백이 섞여도 그대로 간다.
 */

/**
 * 대상 레포의 config가 시키는 외부 명령을 끈다.
 *
 * `core.fsmonitor`에 적힌 값은 git이 그대로 실행한다. 그런데 이 모듈이 도는 자리
 * 중에는 `pr serve`가 띄운 인증 없는 웹 서버의 요청 경로가 있다. 그 서버가 여는
 * 레포 목록에는 사용자가 한 번이라도 serve를 돌린 남의 클론이 함께 들어 있다.
 * `.git/config`는 에이전트가 쓸 수 있는 파일이라, 막지 않으면 HTTP GET 한 번이
 * 그 config에 적힌 명령을 실행시킨다.
 *
 * 상태를 바꾸는 명령에도 함께 건다. fsmonitor는 파일 변경을 캐시로 앞당기는
 * 성능 장치일 뿐이라 꺼도 결과가 안 달라진다 — 큰 레포에서 `status`가 느려질 뿐이다.
 * 대신 훅이나 머지 드라이버는 안 건드린다. 그쪽은 사람이 직접 부른 머지에서
 * 돌라고 있는 것이다. 웹 요청 경로에는 안 실린다.
 *
 * diff 쪽 벡터(`diff.external`, `diff.<드라이버>.textconv`)는 여기가 아니라
 * diff 명령의 `--no-ext-diff --no-textconv`로 막는다. `-c diff.external=`은 빈
 * 문자열을 실행 파일로 알아들어서 `cannot run : No such file or directory`로
 * 죽는다 — 막기는 하지만 diff 자체가 안 나온다.
 */
const NO_CONFIG_EXEC = { 'core.fsmonitor': '' };

/** diff 계열이 config에 적힌 외부 필터를 안 타게 하는 스위치 */
const NO_DIFF_FILTERS = ['--no-ext-diff', '--no-textconv'];

function git(repoRoot: string, args: string[]): string {
  return runGit(repoRoot, args, { config: NO_CONFIG_EXEC }).trim();
}

/**
 * rev와 ref 이름에 `-`로 시작하는 값을 막는다.
 *
 * execFileSync라 셸 주입은 없지만 git은 `-`로 시작하는 인자를 옵션으로 읽는다.
 * 이 값들의 출처는 MCP `ges_pr`의 `base`와 `head`이고 거기 스키마는 아직
 * `z.string()`뿐이다. 서브커맨드마다 `--`를 받는지가 갈려서 — `rev-parse --verify`는
 * `--` 뒤를 경로로 읽어 `Needed a single revision`으로 죽는다 — 옵션 종결자만으로는
 * 다 못 막는다. 값 자체를 여기서 거른다.
 */
function assertRev(value: string, what: string): void {
  if (value === '') throw new Error(`${what}가 비었다`);
  if (value.startsWith('-')) throw new Error(`${what}는 -로 시작할 수 없다: ${value}`);
}

/**
 * `<base>..<head>` 범위를 만들기 전에 양쪽을 거른다.
 *
 * 이 자리에는 `--`가 이미 붙어 있는데 그게 안 막는다. git은 첫 비옵션 인자를 만나기
 * 전까지 옵션을 읽으므로, 범위 문자열이 `-`로 시작하면 그 뒤의 `--`가 손을 못 쓴다.
 * `git diff "--output=/tmp/X..HEAD" --`로 임의 파일 쓰기가 실제로 된다.
 *
 * 지금 부르는 쪽이 넘기는 값은 전부 `resolveSha`가 뱉은 40자 sha라 실전 경로에서는
 * 안 걸린다. 그래도 여기서 다시 막는 이유는 `assertPrId`가 든 것과 같다 — `index.ts`가
 * 이 모듈을 통째로 내보내므로 엔진을 안 거치고 직접 부르는 경로가 열려 있다. 값의
 * 출처인 `reviews.db`는 워크트리 여럿이 함께 쓰는 로컬 파일이다. diff 세 함수는 그중
 * 인증 없는 웹 서버가 매 요청마다 지나는 자리다.
 */
function assertShaPair(baseSha: string, headSha: string): void {
  assertRev(baseSha, 'base sha');
  assertRev(headSha, 'head sha');
}

/**
 * 이 레포의 공용 git 디렉토리.
 *
 * 워크트리에서 `--git-dir`는 그 워크트리 전용 경로를 준다. PR 목록은 워크트리
 * 여럿이 함께 봐야 하므로 본체를 가리키는 `--git-common-dir`로 잡는다.
 */
const commonDirCache = new Map<string, string>();

/**
 * 캐시 상한. MCP 서버는 한 번 떠서 오래 사는데 `repoRoot`는 요청마다 다를 수 있어,
 * 상한이 없으면 항목이 단조 증가한다. 실제로 오가는 레포는 한 자릿수라 넉넉하다.
 */
const COMMON_DIR_CACHE_MAX = 64;

export function gitCommonDir(repoRoot: string): string {
  // 키를 실경로로 맞춘다. 같은 자리를 심볼릭 링크로도 부르고 실경로로도 부르면
  // 문자열이 갈려 같은 레포가 캐시에 두 줄로 앉는다
  let key: string;
  try {
    key = realpathSync(repoRoot);
  } catch {
    key = resolve(repoRoot);
  }

  // 프로세스 수명 동안 repoRoot당 불변이다. 캐시가 없으면 checkout 한 번에 이 값을
  // 구하는 git 프로세스가 예닐곱 번 뜬다 — spawn당 수십 ms라 그대로 쌓인다
  const hit = commonDirCache.get(key);
  if (hit !== undefined) return hit;

  const raw = resolve(repoRoot, git(repoRoot, ['rev-parse', '--git-common-dir']));
  // 심볼릭 링크를 푼다. 본체에서는 상대 경로(.git)로, 워크트리에서는 절대 경로로
  // 나오는데 macOS의 /tmp처럼 링크를 타는 자리에서는 그 둘이 다른 문자열이 된다.
  // 이 값이 저장소 경로와 레포 키의 기준이라 갈리면 같은 레포가 둘로 보인다
  const common = realpathSync(raw);

  // 가장 오래된 항목부터 버린다. Map은 넣은 순서를 지키므로 첫 키가 그 자리다.
  // 레포가 옮겨졌거나 `.git`이 갈린 경우에 낡은 값을 영영 붙들지 않는 효과도 있다
  while (commonDirCache.size >= COMMON_DIR_CACHE_MAX) {
    const oldest = commonDirCache.keys().next();
    if (oldest.done === true) break;
    commonDirCache.delete(oldest.value);
  }
  commonDirCache.set(key, common);
  return common;
}

/**
 * PR 저장소 경로. 본체 git 디렉토리 옆에 둔다.
 *
 * 워크트리 어디서 불러도 같은 파일을 가리켜야 목록이 갈라지지 않는다.
 */
export function reviewsDbPath(repoRoot: string): string {
  return join(gitCommonDir(repoRoot), '..', '.gestalt', 'reviews.db');
}

/**
 * PR 커밋을 붙잡아 두는 ref의 뿌리.
 *
 * 이름을 리터럴로 여러 자리에 적으면 하나를 고칠 때 나머지가 남는다. 붙이는 자리와
 * 놓는 자리와 훑는 자리가 이미 셋이라 상수로 둔다.
 */
export const PR_REF_ROOT = 'refs/gestalt/pr';

/** `--force`로 지울 때 워크트리 전용 커밋을 붙잡아 둘 ref의 뿌리 */
export const CHECKOUT_REF_ROOT = 'refs/gestalt/pr-checkout';

export function resolveSha(repoRoot: string, rev: string): string {
  assertRev(rev, 'rev');
  return git(repoRoot, ['rev-parse', '--verify', `${rev}^{commit}`]);
}

/** 두 리비전이 갈라진 지점. PR의 base가 된다 — 양쪽 다 브랜치일 수도 sha일 수도 있다 */
export function mergeBase(repoRoot: string, base: string, head: string): string {
  assertRev(base, 'base');
  assertRev(head, 'head');
  return git(repoRoot, ['merge-base', '--', base, head]);
}

/** 지금 올라타 있는 브랜치 이름. detached HEAD면 null */
export function currentBranch(repoRoot: string): string | null {
  const name = git(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
  return name === 'HEAD' ? null : name;
}

/**
 * PR의 커밋을 ref로 붙잡는다.
 *
 * 워커가 브랜치를 지우거나 리베이스해도 이 ref가 커밋을 잡고 있어 diff가 산다.
 * GitHub이 `refs/pull/N/head`를 두는 것과 같은 이유다. 붙잡지 않으면 gc가
 * 수거해 간 뒤 PR이 빈 껍데기가 된다.
 */
export function pinRefs(repoRoot: string, prId: string, baseSha: string, headSha: string): void {
  git(repoRoot, ['update-ref', '--', `${PR_REF_ROOT}/${prId}/base`, baseSha]);
  git(repoRoot, ['update-ref', '--', `${PR_REF_ROOT}/${prId}/head`, headSha]);
}

/**
 * 붙잡아 둔 ref를 놓는다.
 *
 * **head는 안 놓는다.** PR을 종료해도 그 커밋은 되짚을 수 있어야 한다 — `checkout`이
 * 닫힌 PR도 떼어낸다고 약속한다. 그게 "그때 그 코드가 맞았나"를 나중에 보는 자리다.
 * head까지 놓으면 브랜치도 지워진 PR은 gc가 한 번 돌고 나서 빈 껍데기가 된다.
 *
 * base만 놓는 이유는 그 커밋이 base 브랜치 이력에 이미 들어 있어서다. 놓아도 안 사라진다.
 */
export function unpinRefs(repoRoot: string, prId: string): void {
  try {
    git(repoRoot, ['update-ref', '-d', '--', `${PR_REF_ROOT}/${prId}/base`]);
  } catch {
    // 이미 없으면 지울 것도 없다
  }
}

/**
 * diff 계열은 셋 다 config에 적힌 외부 필터를 끄고 부른다.
 *
 * `diff.external`과 `diff.<드라이버>.textconv`는 git이 실행하는 외부 명령이다.
 * 이 셋은 인증 없는 웹 서버의 요청 경로에서 돈다. 켜져 있으면 출력이 통합 diff가
 * 아니게 되는데, 이 값을 읽는 쪽(웹 UI, 리뷰 에이전트)은 전부 통합 diff를 기대한다. 끄는 게 보안이자 정확성이다.
 */
export function diff(repoRoot: string, baseSha: string, headSha: string): string {
  assertShaPair(baseSha, headSha);
  return git(repoRoot, ['diff', ...NO_DIFF_FILTERS, `${baseSha}..${headSha}`, '--']);
}

export function changedFiles(repoRoot: string, baseSha: string, headSha: string): string[] {
  assertShaPair(baseSha, headSha);
  const out = git(repoRoot, [
    'diff',
    ...NO_DIFF_FILTERS,
    '--name-only',
    `${baseSha}..${headSha}`,
    '--',
  ]);
  return out ? out.split('\n') : [];
}

export function diffStat(repoRoot: string, baseSha: string, headSha: string): string {
  assertShaPair(baseSha, headSha);
  return git(repoRoot, ['diff', ...NO_DIFF_FILTERS, '--stat', `${baseSha}..${headSha}`, '--']);
}

/**
 * 범위 안 커밋의 메시지를 모두 이어 붙인다.
 *
 * `log.showSignature`가 켜진 레포에서는 git이 config의 `gpg.program`을 실행하므로 서명 확인을 끈다.
 */
export function commitMessages(repoRoot: string, baseSha: string, headSha: string): string {
  assertShaPair(baseSha, headSha);
  return git(repoRoot, [
    'log',
    '--no-show-signature',
    '--format=%B',
    `${baseSha}..${headSha}`,
    '--',
  ]);
}

export interface MergeResult {
  mergeSha: string;
  /** 임시 워크트리에서 합쳤는지. 곧장 합쳤으면 false다 */
  viaWorktree: boolean;
}

export interface WorktreeEntry {
  path: string;
  /** 이 워크트리가 올라타 있는 브랜치. detached면 null */
  branch: string | null;
}

/** 이 레포에 딸린 워크트리 목록 */
export function worktrees(repoRoot: string): WorktreeEntry[] {
  const out = git(repoRoot, ['worktree', 'list', '--porcelain']);
  const entries: WorktreeEntry[] = [];
  let current: Partial<WorktreeEntry> = {};

  for (const line of out.split('\n')) {
    if (line.startsWith('worktree ')) {
      current = { path: line.slice('worktree '.length), branch: null };
      entries.push(current as WorktreeEntry);
    } else if (line.startsWith('branch ')) {
      current.branch = line.slice('branch refs/heads/'.length);
    }
  }

  return entries;
}

/**
 * 이 브랜치를 올라타고 있는 워크트리. 없으면 null.
 *
 * `known`을 주면 목록을 다시 안 구한다. `worktree list`는 프로세스를 하나 띄우는데
 * 체크아웃 한 번에 이 목록을 보는 자리가 여럿이라 진입점에서 한 번 구해 돌린다.
 */
export function worktreeOn(
  repoRoot: string,
  branch: string,
  known?: WorktreeEntry[],
): WorktreeEntry | null {
  return (known ?? worktrees(repoRoot)).find((w) => w.branch === branch) ?? null;
}

/** 심볼릭 링크를 풀어 같은 자리인지 본다 */
function samePath(a: string, b: string): boolean {
  const real = (p: string) => {
    try {
      return realpathSync(resolve(p));
    } catch {
      return resolve(p);
    }
  };
  return real(a) === real(b);
}

export function isClean(repoRoot: string): boolean {
  return git(repoRoot, ['status', '--porcelain']) === '';
}

/**
 * PR의 head를 base 브랜치에 병합한다.
 *
 * 부르는 쪽이 base로 옮겨 타지 않아도 되게 임시 워크트리에서 합치고 브랜치 ref만
 * 옮긴다. 워커가 자기 워크트리에 그대로 있는 채로 머지할 수 있다.
 *
 * **base가 다른 워크트리에 체크아웃돼 있으면 ref를 밀지 않는다.** 그쪽은 파일이 옛
 * 상태인데 HEAD만 움직인다. 그러면 그 워크트리의 `git status`가 머지로 들어온 변경을
 * 전부 미커밋 삭제로 잡는다.
 * 그 자리에서 직접 머지하도록 돌려보낸다.
 *
 * ref는 옛 값을 함께 넘겨 옮긴다. 여기서 base를 읽은 뒤 update-ref를 부르기 전에
 * 다른 손이 base를 옮겼으면 git이 거부한다 — 그 사이에 낀 남의 커밋을 덮지 않는다.
 */
export function mergeIntoBase(
  repoRoot: string,
  input: { prId: string; baseRef: string; headSha: string; title: string },
): MergeResult {
  const { prId, baseRef, headSha, title } = input;
  assertRev(baseRef, 'base 브랜치');
  assertRev(headSha, 'head sha');
  const message = `Merge local PR ${prId}: ${title}`;

  const holder = worktreeOn(repoRoot, baseRef);

  // 지금 이 자리가 base를 올라타고 있으면 그냥 여기서 합치는 게 제일 안전하다.
  // macOS의 /tmp처럼 심볼릭 링크를 타는 경로가 있어 실경로로 맞춰야 같은 자리인지 안다
  if (holder && samePath(holder.path, repoRoot)) {
    try {
      git(repoRoot, ['merge', '--no-ff', headSha, '-m', message]);
    } catch (e) {
      // 충돌하면 부르는 사람의 워킹 트리에 MERGE_HEAD가 선 채 남는다. 임시 워크트리
      // 경로는 finally로 통째로 걷어내니 이쪽도 되돌려야 대칭이 맞는다. 안 그러면
      // 실패를 받은 에이전트가 자기 자리가 머지 중간 상태인 걸 모른다
      try {
        git(repoRoot, ['merge', '--abort']);
      } catch {
        // 머지가 서지도 못했다. 되돌릴 게 없다
      }
      const detail = errorMessage(e);
      throw new Error(`base ${baseRef}에 머지하다 실패했다. 워킹 트리는 되돌렸다\n${detail}`, {
        cause: e,
      });
    }
    return { mergeSha: resolveSha(repoRoot, 'HEAD'), viaWorktree: false };
  }

  if (holder) {
    throw new Error(
      `base 브랜치 ${baseRef}를 다른 워크트리가 올라타고 있다: ${holder.path}\n` +
        '거기서 머지하거나 그 워크트리를 정리한 뒤 다시 부른다',
    );
  }

  const before = resolveSha(repoRoot, baseRef);
  const scratch = mkdtempSync(join(tmpdir(), `gestalt-merge-${prId}-`));

  try {
    // 브랜치를 체크아웃하지 않고 그 지점만 떼어 온다. 어느 워크트리와도 안 겹친다
    git(repoRoot, ['worktree', 'add', '--detach', '-q', scratch, before]);
    git(scratch, ['merge', '--no-ff', headSha, '-m', message]);
    const mergeSha = resolveSha(scratch, 'HEAD');

    // 옛 값을 같이 넘긴다. 그 사이 base가 움직였으면 여기서 거부된다
    git(repoRoot, ['update-ref', '--', `refs/heads/${baseRef}`, mergeSha, before]);

    return { mergeSha, viaWorktree: true };
  } finally {
    try {
      git(repoRoot, ['worktree', 'remove', '--force', scratch]);
    } catch {
      rmSync(scratch, { recursive: true, force: true });
      git(repoRoot, ['worktree', 'prune']);
    }
  }
}

export function deleteBranch(repoRoot: string, branch: string): void {
  assertRev(branch, '브랜치 이름');
  git(repoRoot, ['branch', '-D', '--', branch]);
}

/** 이 커밋이 아직 살아 있는가. ref가 안 붙었으면 gc가 가져갈 수 있다 */
export function commitExists(repoRoot: string, sha: string): boolean {
  try {
    git(repoRoot, ['cat-file', '-e', '--', `${sha}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

/** `checkoutPrHead`가 떼어 놓은 워크트리 */
export interface PrCheckout {
  path: string;
  /** 이번 호출이 새로 뗐으면 true. 이미 있어서 그대로 돌려줬으면 false */
  created: boolean;
  headSha: string;
}

/** 떼어낸 워크트리를 모아 두는 칸. 공용 git 디렉토리 아래 이 이름으로 들어간다 */
const CHECKOUT_ROOT = 'gestalt/pr-checkout';

/**
 * PR 리뷰용 워크트리가 놓일 자리.
 *
 * 공용 git 디렉토리 아래에 둔다. `.git/`은 워킹 트리가 아니라서 추적 안 되는
 * 디렉토리가 리뷰 중인 diff에 섞이지 않는다 — 레포 안을 피해 tmp로 갔던 원래 이유가
 * 여기서는 안 생긴다.
 *
 * tmp를 안 쓰는 이유는 둘이다. 공유 /tmp를 쓰는 호스트에서는 이 경로가 예측 가능해서
 * 남이 먼저 그 자리를 만들어 두면 리뷰 중인 소스가 남의 소유 디렉토리에 풀린다.
 * 그리고 tmp 경로는 TMPDIR를 타므로 뗄 때와 지울 때 환경이 다르면 값이 갈린다.
 *
 * repoRoot와 prId만으로 정해져서 리뷰어가 경로를 안 적어놨어도 지울 때 같은 값이
 * 다시 나온다. 공용 git 디렉토리가 이미 레포마다 갈리므로 해시 칸도 필요 없다.
 */
export function prCheckoutPath(repoRoot: string, prId: string): string {
  assertPrId(prId);
  return join(gitCommonDir(repoRoot), CHECKOUT_ROOT, prId);
}

/**
 * PR id 형식.
 *
 * 이 값이 파일 경로와 git ref 이름으로 그대로 이어 붙는다. `removePrCheckout`은
 * 그 경로에 재귀 삭제를 건다. `pinRefs`는 ref를 만든다. 엔진을 거치지 않고 이
 * 모듈을 직접 부르는 경로가 열려 있어서(`index.ts`가 통째로 export한다) 방어를
 * 호출자에게 맡기지 않는다.
 */
const PR_ID = /^[0-9a-f]{8}$/;

function assertPrId(prId: string): void {
  if (!PR_ID.test(prId)) throw new Error(`PR id 형식이 아니다: ${prId}`);
}

/**
 * 이 PR이 떼어져 등록돼 있는 자리. 없으면 null.
 *
 * `known`을 주면 `worktree list` 스폰을 아낀다 — `worktreeOn`과 같은 이유다.
 */
function registeredCheckout(
  repoRoot: string,
  prId: string,
  known?: WorktreeEntry[],
): string | null {
  const canonical = prCheckoutPath(repoRoot, prId);
  return (known ?? worktrees(repoRoot)).some((w) => samePath(w.path, canonical)) ? canonical : null;
}

/**
 * 워크트리를 지운 뒤에도 git을 부를 수 있는 자리.
 *
 * `scrub`은 자기 cwd를 지울 수 있다 — `checkout`이 알려준 경로로 `cd` 한 채
 * `--remove`를 부르는 게 이 명령의 정상 흐름이다. 사라진 cwd에서 git을 부르면
 * spawn이 ENOENT로 죽어, 정리는 됐는데 실패로 보고한다. 그래서 지우는 자리 밖인
 * 본체 워킹 트리를 잡는다. 본체가 없는 bare 레포면 공용 git 디렉토리 자신을 쓴다.
 */
function gitAnchor(repoRoot: string): string {
  const common = gitCommonDir(repoRoot);
  const main = dirname(common);
  return existsSync(join(main, '.git')) ? main : common;
}

/**
 * 그 자리가 아직 워크트리 노릇을 하면 거기 HEAD를, 아니면 null을 준다.
 *
 * `.git` 링크 파일이 있는지를 먼저 본다. 이 경로는 공용 git 디렉토리 아래라 링크가
 * 깨져도 git이 상위를 훑어 레포를 찾아낸다 — `rev-parse`만으로는 성한 워크트리와
 * 껍데기만 남은 자리를 못 가른다.
 *
 * 성했는지만 답하고 sha를 버리면 부르는 쪽이 `rev-parse`를 한 번 더 돌린다. 같은
 * 값을 구하는 프로세스를 두 번 띄우게 되므로 여기서 함께 돌려준다.
 */
function headOf(path: string): string | null {
  if (!existsSync(join(path, '.git'))) return null;
  try {
    return resolveSha(path, 'HEAD');
  } catch {
    return null;
  }
}

/** 이 커밋을 품은 ref가 하나라도 있는가. 없으면 워크트리와 함께 사라진다 */
function anchoredByRef(repoRoot: string, sha: string): boolean {
  return (
    git(repoRoot, ['for-each-ref', '--contains', sha, '--count=1', '--format=%(refname)']) !== ''
  );
}

/** 반쯤 남은 흔적을 치운다. 등록과 디렉토리 둘 다 없앤다 */
function scrub(repoRoot: string, path: string): void {
  const anchor = gitAnchor(repoRoot);

  let removed = true;
  try {
    git(anchor, ['worktree', 'remove', '--force', path]);
  } catch {
    // 등록이 없거나 이미 깨졌다. 아래에서 손으로 치운다
    removed = false;
  }

  rmSync(path, { recursive: true, force: true });
  // `worktree remove`가 통했으면 등록은 이미 그 명령이 걷어갔다. prune은 손으로
  // 치운 경우에만 필요하다 — 늘 부르면 프로세스가 한 번 더 뜬다
  if (!removed) git(anchor, ['worktree', 'prune']);

  // 해시 칸에는 이 레포의 PR 자리만 들어간다. 비었으면 같이 치운다 — 안 그러면
  // 레포마다 빈 디렉토리가 tmp에 쌓인다. 다른 PR이 남아 있으면 rmdir이 거부한다
  try {
    rmdirSync(dirname(path));
  } catch {
    // 비어 있지 않거나 이미 없다. 어느 쪽이든 더 할 일이 없다
  }
}

/**
 * PR head를 임시 워크트리로 떼어 놓는다.
 *
 * 리뷰어가 코드를 일부러 깨서 테스트가 잡는지 보려면 PR head가 실물 파일로 있어야
 * 한다. 리뷰어 자신의 워크트리는 자기 브랜치를 올라타고 있어 그 코드가 없다.
 *
 * `--detach`로 뗀다. 브랜치를 체크아웃하면 그 브랜치를 이미 올라탄 워크트리와
 * 부딪힌다. mergeIntoBase가 임시 워크트리에서 같은 선택을 한 이유와 같다.
 *
 * 같은 PR을 두 번 부르면 있는 워크트리를 그대로 돌려준다. 리뷰어가 거기서 하던
 * 작업을 날리지 않는다. 그 자리가 이미 워크트리로 등록돼 있는지를 먼저 본다. 등록만
 * 남고 속이 깨졌으면 치운 뒤 다시 뗀다. 어느 쪽으로 가든 한 PR에 워크트리는 하나다.
 */
export function checkoutPrHead(repoRoot: string, prId: string, headSha: string): PrCheckout {
  assertRev(headSha, 'head sha');

  // 목록을 한 번만 구한다. `worktree list`는 프로세스를 띄우는 호출이다
  const existing = registeredCheckout(repoRoot, prId, worktrees(repoRoot));

  // 리뷰어가 거기서 커밋을 얹었으면 HEAD가 PR head에서 옮겨가 있다. 인자로 받은
  // 값이 아니라 그 자리의 실제 HEAD를 돌려준다
  const liveHead = existing === null ? null : headOf(existing);
  if (existing && liveHead !== null) {
    return { path: existing, created: false, headSha: liveHead };
  }

  const path = prCheckoutPath(repoRoot, prId);

  // 등록이나 디렉토리 한쪽만 남은 자리. 지난번 정리가 중간에 끊긴 흔적이다.
  // 그대로 두면 `worktree add`가 거부하므로 치우고 다시 뗀다
  if (existing) scrub(repoRoot, existing);
  if (existsSync(path)) scrub(repoRoot, path);

  mkdirSync(dirname(path), { recursive: true });
  git(repoRoot, ['worktree', 'add', '--detach', '-q', path, headSha]);

  return { path, created: true, headSha };
}

/**
 * 안 지운 이유를 식별자로 가른다.
 *
 * `reason`은 사람이 읽을 산문이라 부르는 쪽이 부분 문자열로 긁으면 문장을 손볼 때마다
 * 깨진다. 부르는 쪽은 이 값으로 분기한다.
 *
 * - `removed`  지웠다
 * - `absent`   지울 자리가 없었다 (정리의 목표가 이미 이뤄진 상태다)
 * - `dirty`    커밋 안 된 변경이 있어 일부러 안 지웠다
 * - `diverged` 여기서 커밋한 변경이 있어 일부러 안 지웠다
 * - `stale`    워크트리 등록이 끊기고 디렉토리만 남아, 안을 읽을 수 없어 안 지웠다
 *
 * `stale`을 `dirty`에 얹지 않는 이유는 둘이 다른 상태여서다. `dirty`는 안을 읽어서
 * 커밋 안 된 변경을 확인한 것이고 `stale`은 읽을 방법이 없어 판단을 미룬 것이다.
 * 부르는 쪽은 이 값으로 분기하므로 같은 코드를 주면 "고칠 게 있으니 커밋해라"와
 * "지난 정리가 끊겼으니 안을 확인해라"가 하나로 뭉개진다.
 */
export type CheckoutRemovalStatus = 'removed' | 'absent' | 'dirty' | 'diverged' | 'stale';

export interface CheckoutRemoval {
  path: string;
  removed: boolean;
  status: CheckoutRemovalStatus;
  /** 안 지웠으면 그 이유. 지웠으면 null */
  reason: string | null;
  /** 사라질 뻔한 커밋을 붙잡아 둔 ref. 그런 커밋이 없었으면 null */
  savedRef: string | null;
}

/**
 * `--force`로 지울 때 워크트리 전용 커밋을 붙잡아 둘 ref.
 *
 * 이름에 sha를 실어 바퀴마다 한 칸씩 남긴다. PR당 한 칸이면 두 번째 `--force`가
 * 첫 번째로 구한 커밋을 덮어써서, 그 커밋이 어느 ref도 안 품은 상태가 된다.
 * mutation 검증은 코드를 망가뜨리고 커밋하고 치우기를 여러 바퀴 도는 흐름이라 그 자리를 실제로 밟는다.
 */
function strandedRef(prId: string, sha: string): string {
  return `${CHECKOUT_REF_ROOT}/${prId}/${sha.slice(0, 8)}`;
}

/**
 * 떼어 놓은 워크트리를 지운다.
 *
 * **지울 만하지 않으면 지우지 않는다.** 리뷰어가 mutation 검증 중이면 그 워크트리는
 * 일부러 망가뜨려 놓은 코드다. 여기서 날리면 무엇을 어떻게 망가뜨렸는지가 사라진다.
 * 두 경우를 막는다.
 *
 * - 커밋 안 된 변경 (`dirty`)
 * - 여기서 커밋했는데 어느 ref도 안 품은 커밋 (`diverged`) — 떼어낸 자리는 detached
 *   HEAD라 브랜치 ref가 없고 워크트리 전용 reflog도 함께 죽는다. `git status`는
 *   깨끗하다고 답하므로 미커밋 검사만으로는 이 손실이 안 걸린다.
 *
 * 어느 쪽이든 왜 안 지웠는지 돌려준다. 정말 버릴 참이면 `force`로 다시 부른다. 그때도
 * ref가 안 품은 커밋은 `refs/gestalt/pr-checkout/<prId>/<sha 앞 8자>`로 붙잡아 두고 지운다 —
 * 막는 것과 지우게 두는 것 사이에서, 되돌릴 실마리를 남기는 쪽을 골랐다. 리뷰어가 검증
 * 중간을 커밋해 두는 건 있을 법한 흐름이라 `--force` 한 번에 영영 잃게 둘 수 없다.
 *
 * git이 추적하지 않기로 한 파일(.gitignore에 걸린 node_modules 등)은 변경으로
 * 세지 않는다. `git status --porcelain`이 이미 그것들을 뺀 목록을 준다.
 */
export function removePrCheckout(
  repoRoot: string,
  prId: string,
  options: { force?: boolean; headSha?: string } = {},
): CheckoutRemoval {
  const path = registeredCheckout(repoRoot, prId, worktrees(repoRoot));

  if (!path) {
    const guess = prCheckoutPath(repoRoot, prId);
    git(gitAnchor(repoRoot), ['worktree', 'prune']);

    // 등록이 끊기고 디렉토리만 남은 자리는 지난 정리가 중간에 끊긴 흔적이다. 그 안에
    // 리뷰어가 일부러 깨놓은 코드가 있을 수 있는데 여기서는 읽을 방법이 없다.
    // 지킬 게 있는지 모르면 안 지운다 — force로 뜻을 밝혀야 버린다
    if (existsSync(guess) && !options.force) {
      return {
        path: guess,
        removed: false,
        status: 'stale',
        reason: '등록이 끊긴 디렉토리가 남아 있다. 안을 확인한 뒤 --force로 다시 부른다',
        savedRef: null,
      };
    }

    const had = existsSync(guess);
    rmSync(guess, { recursive: true, force: true });
    return {
      path: guess,
      removed: had,
      status: had ? 'removed' : 'absent',
      reason: had ? null : '떼어 놓은 워크트리가 없다',
      savedRef: null,
    };
  }

  // 속이 깨진 자리는 지킬 변경도 읽을 수 없다. 흔적만 치운다
  const head = headOf(path);
  if (head === null) {
    scrub(repoRoot, path);
    return { path, removed: true, status: 'removed', reason: null, savedRef: null };
  }

  if (!options.force && !isClean(path)) {
    return {
      path,
      removed: false,
      status: 'dirty',
      reason: '커밋 안 된 변경이 있다. 확인한 뒤 --force로 다시 부른다',
      savedRef: null,
    };
  }

  // PR head에서 옮겨갔고 어느 ref도 안 품은 HEAD. 지우면 되짚을 sha를 아는 데가 없다
  const stranded =
    options.headSha !== undefined && head !== options.headSha && !anchoredByRef(repoRoot, head);

  if (stranded && !options.force) {
    return {
      path,
      removed: false,
      status: 'diverged',
      reason: `여기서 커밋한 변경이 있다 (HEAD ${head.slice(0, 8)}). 확인한 뒤 --force로 다시 부른다`,
      savedRef: null,
    };
  }

  const savedRef = stranded ? strandedRef(prId, head) : null;
  if (savedRef) git(repoRoot, ['update-ref', '--', savedRef, head]);

  scrub(repoRoot, path);
  return { path, removed: true, status: 'removed', reason: null, savedRef };
}

/**
 * 이 뿌리 아래 붙어 있는 ref 이름.
 *
 * 패턴에 슬래시를 붙여 넘긴다. `refs/gestalt/pr`은 `refs/gestalt/pr-checkout`의
 * 접두사이기도 해서, 슬래시 없이 훑으면 체크아웃 자국까지 딸려 온다.
 */
export function refsUnder(repoRoot: string, root: string): string[] {
  const out = git(repoRoot, ['for-each-ref', '--format=%(refname)', `${root}/`]);
  return out ? out.split('\n') : [];
}

/** 이 커밋이 저 리비전의 이력에 들어 있는가. 들어 있으면 ref를 놓아도 안 사라진다 */
export function isAncestor(repoRoot: string, sha: string, rev: string): boolean {
  try {
    assertRev(sha, 'sha');
    assertRev(rev, 'rev');
    git(repoRoot, ['merge-base', '--is-ancestor', '--', sha, rev]);
    return true;
  } catch {
    return false;
  }
}

/** ref를 놓는다. 이미 없으면 놓을 것도 없다 */
export function deleteRef(repoRoot: string, ref: string): void {
  try {
    git(repoRoot, ['update-ref', '-d', '--', ref]);
  } catch {
    // 이미 없다
  }
}
