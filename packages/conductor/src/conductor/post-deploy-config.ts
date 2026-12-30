import type { z } from 'zod';
import { postDeployChecksSchema } from '#core/core/config.js';
import { isPlainObject } from '#core/core/json-file.js';
import { log } from '#core/core/log.js';
import type { DeploySignalEnvironment } from './jira.js';
import { defaultBranches, remoteGitEnv, runSoft, type CommandRunner } from './launcher.js';

/**
 * 배포 뒤 확인 설정(`gestalt.json`의 `postDeployChecks`)을 커밋에서 읽는다.
 *
 * 작업 트리의 gestalt.json은 열지 않는다. 열면 리뷰를 거치지 않은 명령이 컨덕터를 띄운 컴퓨터에서 돈다.
 */

const FETCH_TIMEOUT_MS = 15_000;
const LOCAL_GIT_TIMEOUT_MS = 15_000;
const CONFIG_FILE = 'gestalt.json';

type PostDeployChecks = z.infer<typeof postDeployChecksSchema>;

/** 한 환경의 확인 명령과 환경별 덮어쓰기까지 합친 값 */
export type PostDeployCheck = Omit<PostDeployChecks, 'environments'> & { command: string };

/**
 * 확인 설정을 못 읽은 이유.
 * - commit-unreadable: 커밋이나 그 안의 gestalt.json 내용을 git으로 못 읽었다
 * - no-config-file: 그 커밋에 gestalt.json이 없다
 * - no-checks: gestalt.json에 postDeployChecks가 없다
 * - no-environment: postDeployChecks에 그 환경이 없다
 * - invalid: gestalt.json이 JSON 객체가 아니거나 postDeployChecks가 형식에 안 맞는다
 */
export type PostDeployConfigProblem =
  | 'commit-unreadable'
  | 'no-config-file'
  | 'no-checks'
  | 'no-environment'
  | 'invalid';

export interface PostDeployConfigFailure {
  ok: false;
  reason: PostDeployConfigProblem;
  /** reason이 invalid일 때 어느 칸이 틀렸는지. 명령 문자열은 싣지 않는다 */
  detail?: string;
}

export type PostDeployConfigResult = { ok: true; check: PostDeployCheck } | PostDeployConfigFailure;

async function readCommitSha(
  runner: CommandRunner,
  repoPath: string,
  ref: string,
): Promise<string | undefined> {
  const r = await runSoft(
    runner,
    'git',
    ['-C', repoPath, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`],
    { timeoutMs: LOCAL_GIT_TIMEOUT_MS },
  );
  const sha = r.stdout.trim();
  return r.code === 0 && sha ? sha : undefined;
}

/**
 * origin 기본 브랜치의 커밋 SHA. 한 번 fetch해 보고 실패하면 이미 받아 둔 origin ref를 쓴다.
 * 로컬 브랜치(refs/heads)는 푸시하지 않은 커밋이 들어 있을 수 있어 안 본다. 못 찾으면 undefined다
 */
export async function resolveDefaultBranchCommit(
  runner: CommandRunner,
  repoPath: string,
): Promise<string | undefined> {
  const refs = (await defaultBranches(runner, repoPath)).map((name) => ({
    remote: `refs/heads/${name}`,
    tracking: `refs/remotes/origin/${name}`,
  }));
  const findTracked = async () => {
    for (const ref of refs) {
      const sha = await readCommitSha(runner, repoPath, ref.tracking);
      if (sha) return { ...ref, sha };
    }
    return undefined;
  };

  const before = await findTracked();
  // 받아 둔 기본 브랜치가 없으면 이름을 모르니 origin에 설정된 범위를 그대로 받는다
  const refspec = before ? [`+${before.remote}:${before.tracking}`] : [];
  const fetched = await runSoft(
    runner,
    'git',
    ['-C', repoPath, 'fetch', '--quiet', '--no-tags', 'origin', ...refspec],
    { env: await remoteGitEnv(runner, repoPath), timeoutMs: FETCH_TIMEOUT_MS },
  );
  const sha = (await findTracked())?.sha ?? before?.sha;
  if (fetched.code !== 0) {
    // stderr에는 인증 정보가 든 원격 URL이 섞일 수 있어 안 싣는다
    const next = sha ? '받아 둔 origin 커밋을 써요' : '기본 브랜치 커밋을 못 찾았어요';
    log(`conductor post-deploy ${repoPath}: origin을 fetch하지 못했어요. ${next}`);
  }
  return sha;
}

function parseChecks(
  text: string,
): { ok: true; checks: PostDeployChecks } | PostDeployConfigFailure {
  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch {
    // JSON.parse의 오류 문구에는 파일 내용이 섞여 명령이 드러날 수 있어 옮겨 적지 않는다
    return { ok: false, reason: 'invalid', detail: `${CONFIG_FILE}이 JSON으로 안 읽혀요` };
  }
  if (!isPlainObject(config))
    return { ok: false, reason: 'invalid', detail: `${CONFIG_FILE}이 JSON 객체가 아니에요` };
  if (!('postDeployChecks' in config)) return { ok: false, reason: 'no-checks' };
  const parsed = postDeployChecksSchema.safeParse(config['postDeployChecks']);
  if (parsed.success) return { ok: true, checks: parsed.data };
  const detail = parsed.error.issues
    .map((i) => `${['postDeployChecks', ...i.path].join('.')}: ${i.message}`)
    .join(', ');
  return { ok: false, reason: 'invalid', detail };
}

async function readChecksAt(
  runner: CommandRunner,
  repoPath: string,
  commit: string,
): Promise<{ ok: true; checks: PostDeployChecks } | PostDeployConfigFailure> {
  const git = (args: string[]) =>
    runSoft(runner, 'git', ['-C', repoPath, ...args], { timeoutMs: LOCAL_GIT_TIMEOUT_MS });

  // git show의 실패만으로는 파일이 없는지 커밋을 못 읽는지 못 가린다
  const listed = await git(['ls-tree', '--full-tree', '--name-only', commit, '--', CONFIG_FILE]);
  if (listed.code !== 0) return { ok: false, reason: 'commit-unreadable' };
  if (!listed.stdout.trim()) return { ok: false, reason: 'no-config-file' };
  const shown = await git(['show', `${commit}:${CONFIG_FILE}`]);
  if (shown.code !== 0) return { ok: false, reason: 'commit-unreadable' };
  return parseChecks(shown.stdout);
}

/** 커밋에 든 gestalt.json에서 한 환경의 확인 명령과 값을 읽는다. 못 읽으면 이유를 돌려준다 */
export async function readPostDeployChecks(
  runner: CommandRunner,
  repoPath: string,
  commit: string,
  environment: DeploySignalEnvironment,
): Promise<PostDeployConfigResult> {
  const read = await readChecksAt(runner, repoPath, commit);
  if (!read.ok) return read;
  const { environments, ...defaults } = read.checks;
  const own = environments[environment];
  if (!own) return { ok: false, reason: 'no-environment' };
  return { ok: true, check: { ...defaults, ...own } };
}

export interface PostDeployCommand {
  environment: DeploySignalEnvironment;
  command: string;
}

/** 커밋에 든 gestalt.json에서 환경마다 적힌 확인 명령을 모두 읽는다. 못 읽으면 이유를 돌려준다 */
export async function readPostDeployCommands(
  runner: CommandRunner,
  repoPath: string,
  commit: string,
): Promise<{ ok: true; commands: PostDeployCommand[] } | PostDeployConfigFailure> {
  const read = await readChecksAt(runner, repoPath, commit);
  if (!read.ok) return read;
  const { environments } = read.checks;
  const names = Object.keys(environments) as DeploySignalEnvironment[];
  return {
    ok: true,
    commands: names.flatMap((environment) => {
      const own = environments[environment];
      return own ? [{ environment, command: own.command }] : [];
    }),
  };
}
