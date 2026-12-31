import { dirname, isAbsolute, resolve } from 'node:path';
import type { SessionOrigin } from '../core/types.js';
import { isGitTimeout, runGit, type GitDeadline } from './git.js';

// 세션을 시작한 레포와 워크트리, 브랜치를 시작 이벤트에 남긴다. 뷰어가 세션을 레포별로 묶을 때 읽는다.
// 세션 하나 만들 때마다 git을 부르면 테스트처럼 세션을 많이 만드는 자리가 느려져서 같은 cwd는 잠깐 캐시한다.
// 그래서 같은 프로세스에서 브랜치를 바꾸고 바로 세션을 만들면 ttl 동안은 이전 브랜치가 남을 수 있다.

const DEFAULT_TTL_MS = 5_000;
// 레포가 아니라는 판정은 금방 바뀌지 않아서 성공보다 길게 둔다
const NOT_A_REPO_TTL_MS = 60_000;
const EXEC_TIMEOUT_MS = 3_000;
// 뷰어는 이벤트에 적힌 경로마다 부르므로 상한이 없으면 경로 수만큼 쌓인다
export const CACHE_MAX_ENTRIES = 256;
// git rev-parse가 레포 밖에서 끝나는 종료 코드
const GIT_NOT_A_REPO_STATUS = 128;

export type OriginExec = (cwd: string, limit?: GitDeadline) => string;

const defaultExec: OriginExec = (cwd, limit) =>
  runGit(
    cwd,
    [
      'rev-parse',
      '--path-format=absolute',
      '--show-toplevel',
      '--git-common-dir',
      '--abbrev-ref',
      'HEAD',
    ],
    { stdio: ['ignore', 'pipe', 'ignore'], timeout: EXEC_TIMEOUT_MS, ...limit },
  );

function parseOrigin(dir: string, output: string): SessionOrigin {
  const [toplevel, commonDir, head] = output.trim().split('\n');
  if (!toplevel || !commonDir) return {};
  const common = isAbsolute(commonDir) ? commonDir : resolve(dir, commonDir);
  return {
    // 공용 git 디렉토리의 부모라 같은 레포의 워크트리끼리 같은 값이 나온다
    repoRoot: dirname(common),
    worktreePath: toplevel,
    // detached HEAD면 git이 HEAD를 돌려준다. 브랜치가 아니니 남기지 않는다
    ...(head && head !== 'HEAD' ? { branch: head } : {}),
  };
}

// 타임아웃은 느린 파일시스템이나 락 경합처럼 잠깐 생긴 일이다. 이걸 캐시하면 origin이 시작 이벤트에
// 한 번만 기록되는 구조라 그동안 만든 세션이 origin 없이 남는다
function isNotARepo(err: unknown): boolean {
  if (err === null || typeof err !== 'object') return false;
  const e = err as { code?: unknown; signal?: unknown; status?: unknown };
  if (e.code === 'ETIMEDOUT' || e.signal) return false;
  return e.status === GIT_NOT_A_REPO_STATUS;
}

export interface OriginResolverOptions {
  exec?: OriginExec;
  /** 성공 결과를 캐시하는 시간(ms). 0이면 캐시하지 않는다 */
  ttl?: number;
}

/** git이 실패하면 빈 객체다. `deadline`을 줬는데 시간이 넘어 끊겼으면 그 에러를 던진다 */
export type OriginResolver = (cwd?: string, limit?: GitDeadline) => SessionOrigin;

export function createOriginResolver(opts: OriginResolverOptions = {}): OriginResolver {
  const exec = opts.exec ?? defaultExec;
  const ttl = opts.ttl ?? DEFAULT_TTL_MS;
  const cache = new Map<string, { expiresAt: number; origin: SessionOrigin }>();
  const remember = (dir: string, origin: SessionOrigin, ms: number, now: number) => {
    if (ms <= 0) return;
    if (cache.size >= CACHE_MAX_ENTRIES) cache.clear();
    cache.set(dir, { expiresAt: now + ms, origin });
  };

  return (cwd, limit) => {
    const dir = resolve(cwd ?? process.cwd());
    const now = Date.now();
    const hit = cache.get(dir);
    if (hit && now < hit.expiresAt) return hit.origin;

    try {
      const origin = parseOrigin(dir, exec(dir, limit));
      remember(dir, origin, ttl, now);
      return origin;
    } catch (err) {
      if (limit?.deadline !== undefined && isGitTimeout(err)) throw err;
      if (isNotARepo(err)) remember(dir, {}, ttl > 0 ? NOT_A_REPO_TTL_MS : 0, now);
      return {};
    }
  };
}

/**
 * 시작 이벤트 payload에 펼쳐 넣을 레포 정보. git 레포가 아니거나 git이 실패하면 빈 객체다.
 * `deadline`을 줬는데 시간이 넘어 끊겼으면 던진다
 */
export const resolveSessionOrigin: OriginResolver = createOriginResolver();

export function hasOrigin(origin: SessionOrigin | undefined): origin is SessionOrigin {
  return origin !== undefined && Object.keys(origin).length > 0;
}

/** 세션 객체에 펼쳐 넣을 origin 필드. 비었으면 필드를 아예 만들지 않는다 */
export function originField(origin: SessionOrigin): { origin?: SessionOrigin } {
  return hasOrigin(origin) ? { origin } : {};
}

/** 이벤트 payload에서 레포 정보를 읽는다. 옛 이벤트에는 없으니 빈 객체가 나온다 */
export function readSessionOrigin(payload: unknown): SessionOrigin {
  if (payload === null || typeof payload !== 'object') return {};
  const p = payload as Record<string, unknown>;
  const pick = (key: string) =>
    typeof p[key] === 'string' && p[key] !== '' ? (p[key] as string) : undefined;
  const repoRoot = pick('repoRoot');
  const worktreePath = pick('worktreePath');
  const branch = pick('branch');
  return {
    ...(repoRoot ? { repoRoot } : {}),
    ...(worktreePath ? { worktreePath } : {}),
    ...(branch ? { branch } : {}),
  };
}
