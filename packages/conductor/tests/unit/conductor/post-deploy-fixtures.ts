import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { devNull } from 'node:os';
import { join, resolve } from 'node:path';
import { fileDeploySource, writeDeploySignal } from '#conductor/conductor/adapters.js';
import { tick, type EngineDeps, type TickReport } from '#conductor/conductor/engine.js';
import type { DeploySignalEnvironment, JiraClient } from '#conductor/conductor/jira.js';
import type { CommandResult, CommandRunner, LaunchSpec } from '#conductor/conductor/launcher.js';
import type { ConductorConfig } from '#conductor/conductor/scheduler.js';
import type { ConductorStore } from '#conductor/conductor/store.js';
import { tickLines } from '#conductor/conductor/tick-output.js';
import type { Order } from '#conductor/conductor/types.js';
import { clockedStore, noShip, order, tempStateDir } from './fixtures.js';

/** 배포 뒤 확인 테스트가 같이 쓰는 임시 레포와 저장소, 가짜 셸 */

export const REPO = 'acme/app';
export const SEC = 1000;
export const MIN = 60 * SEC;
export const DEV_COMMAND = './health.sh dev';
export const STAGE_COMMAND = './health.sh stage';
export const BOTH_ENVIRONMENTS = {
  dev: { command: DEV_COMMAND },
  stage: { command: STAGE_COMMAND },
};
export const RUN1 = 'https://github.com/acme/app/actions/runs/1';
export const RUN2 = 'https://github.com/acme/app/actions/runs/2';

const baseConfig: ConductorConfig = {
  workerLimits: { lookup: 2, review: 2, work: 2 },
  pollIntervalSec: 60,
  maxResumeAttempts: 3,
  staleAfterSec: 900,
  rateLimitEscalateAfterSec: 21600,
  waitingEscalateAfterSec: 21600,
  deployWaitMaxSec: 86400,
  orcaReleaseRetryMaxSec: 7200,
  defaultScope: 'approval',
  resultMaxChars: 2000,
  accounts: {},
  repoPaths: {},
  defaultAgent: 'claude',
  repoAgents: {},
  humanOwnedPollSec: 900,
  humanOwnedParkAfterSec: 86400,
};

export const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf-8' }).trim();

function initRepo(): string {
  const root = resolve(tempStateDir(), 'repo');
  mkdirSync(root, { recursive: true });
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'test');
  git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'config', 'core.excludesFile', devNull);
  return root;
}

/** gestalt.json을 커밋하고 origin 기본 브랜치가 그 커밋을 가리키게 한다. undefined면 파일 없이 커밋한다 */
export function publish(root: string, config: unknown): string {
  if (config !== undefined)
    writeFileSync(
      join(root, 'gestalt.json'),
      typeof config === 'string' ? config : JSON.stringify(config),
    );
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'commit');
  const sha = git(root, 'rev-parse', 'HEAD');
  git(root, 'update-ref', 'refs/remotes/origin/main', sha);
  return sha;
}

export const checksFor = (command: string, over: Record<string, unknown> = {}) => ({
  postDeployChecks: { ...over, environments: { dev: { command } } },
});

export const ok: CommandResult = { code: 0, stdout: 'ok\n', stderr: '' };
export const fail: CommandResult = { code: 1, stdout: '', stderr: 'down\n' };

function fakeShell(first: CommandResult = ok) {
  const calls: {
    cmd: string;
    args: string[];
    cwd?: string;
    timeoutMs?: number;
    killGraceMs?: number;
  }[] = [];
  const shell = { result: first as CommandResult | Error };
  const runner: CommandRunner = async (cmd, args, opts) => {
    const { cwd, timeoutMs, killGraceMs } = opts ?? {};
    calls.push({ cmd, args, cwd, timeoutMs, killGraceMs });
    if (shell.result instanceof Error) throw shell.result;
    return shell.result;
  };
  return { calls, runner, next: (r: CommandResult | Error) => (shell.result = r) };
}

interface SetupOptions {
  config?: unknown;
  shell?: CommandResult;
  repoPaths?: Record<string, string>;
}

export function setup(opts: SetupOptions = {}) {
  const root = initRepo();
  const commit = publish(root, opts.config ?? checksFor(DEV_COMMAND));
  const clock = clockedStore();
  const { store } = clock;
  const deployDir = join(store.dir, 'deploy');
  const home = resolve(store.dir, 'home');
  const shell = fakeShell(opts.shell);
  const moves: { key: string; to: string }[] = [];
  const jira: JiraClient = {
    transition: async (key, to) => {
      moves.push({ key, to });
    },
  };
  const started: LaunchSpec[] = [];
  const deps: EngineDeps = {
    readShip: noShip,
    config: { ...baseConfig, repoPaths: opts.repoPaths ?? { [REPO]: root } },
    launchers: {
      'git-worktree': {
        kind: 'git-worktree',
        start: async (spec) => {
          started.push(spec);
          return { handle: `h-${spec.worker.id}` };
        },
        send: async () => undefined,
        release: async () => undefined,
      },
    },
    orcaAvailable: false,
    env: {},
    prState: { state: async () => ({ state: 'OPEN' }) },
    jira,
    deploy: fileDeploySource(deployDir),
    shellRunner: shell.runner,
    commandStore: { home },
  };
  const merged = (id: string, over: Partial<Order> = {}) =>
    store.addOrder(
      order({
        id,
        repo: REPO,
        status: 'merged',
        issueKey: `APP-${id}`,
        issueType: 'bug',
        prRef: 'acme/app#7',
        mergedAt: '2026-11-01T00:00:00.000Z',
        ...over,
      }),
    );
  const deployed = (id: string, ref?: string, environment?: DeploySignalEnvironment) =>
    writeDeploySignal(deployDir, id, {
      status: 'success',
      ...(ref ? { ref } : {}),
      ...(environment ? { environment, at: clock.now().toISOString() } : {}),
    });
  const run = (target: ConductorStore = store): Promise<TickReport> =>
    tick(target, deps, { force: true });
  /** 시간을 흘리고 tick을 한 번 돈다 */
  const after = (ms: number, target?: ConductorStore) => {
    clock.advance(ms);
    return run(target);
  };
  const dev = (id: string) => store.order(id)!.postDeploy?.dev;
  return {
    ...clock,
    root,
    commit,
    deps,
    home,
    shell,
    moves,
    started,
    deployDir,
    merged,
    deployed,
    run,
    after,
    dev,
  };
}

export const notCheckedLines = (report: TickReport) =>
  tickLines({ report, handoffClose: [] }).filter((l) => l.startsWith('운영 상태 확인 안 함'));
