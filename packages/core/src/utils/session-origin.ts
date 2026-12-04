import { execFileSync } from 'node:child_process';
import { dirname, isAbsolute, resolve } from 'node:path';
import type { SessionOrigin } from '../core/types.js';

// 세션을 시작한 레포와 워크트리, 브랜치를 시작 이벤트에 남긴다. 뷰어가 세션을 레포별로 묶을 때 읽는다.
// 세션 하나 만들 때마다 git을 부르면 테스트처럼 세션을 많이 만드는 자리가 느려져서 같은 cwd는 잠깐 캐시한다.

const CACHE_TTL_MS = 5_000;
const EXEC_TIMEOUT_MS = 3_000;

export type OriginExec = (cwd: string) => string;

const defaultExec: OriginExec = (cwd) =>
  execFileSync(
    'git',
    [
      'rev-parse',
      '--path-format=absolute',
      '--show-toplevel',
      '--git-common-dir',
      '--abbrev-ref',
      'HEAD',
    ],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: EXEC_TIMEOUT_MS },
  );

const cache = new Map<string, { at: number; origin: SessionOrigin }>();

/** 시작 이벤트 payload에 펼쳐 넣을 레포 정보. git 레포가 아니거나 git이 실패하면 빈 객체다 */
export function resolveSessionOrigin(cwd?: string, exec: OriginExec = defaultExec): SessionOrigin {
  const dir = resolve(cwd ?? process.cwd());
  const now = Date.now();
  const hit = exec === defaultExec ? cache.get(dir) : undefined;
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.origin;

  let origin: SessionOrigin = {};
  try {
    const [toplevel, commonDir, head] = exec(dir).trim().split('\n');
    if (toplevel && commonDir) {
      const common = isAbsolute(commonDir) ? commonDir : resolve(dir, commonDir);
      origin = {
        // 공용 git 디렉토리의 부모라 같은 레포의 워크트리끼리 같은 값이 나온다
        repoRoot: dirname(common),
        worktreePath: toplevel,
        // detached HEAD면 git이 HEAD를 돌려준다. 브랜치가 아니니 남기지 않는다
        ...(head && head !== 'HEAD' ? { branch: head } : {}),
      };
    }
  } catch {
    origin = {};
  }
  if (exec === defaultExec) cache.set(dir, { at: now, origin });
  return origin;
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
