import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { devNull } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileDeploySource, writeDeploySignal } from '#conductor/conductor/adapters.js';
import { tick, type EngineDeps, type TickReport } from '#conductor/conductor/engine.js';
import type { DeploySignalEnvironment, JiraClient } from '#conductor/conductor/jira.js';
import {
  execRunner,
  type CommandResult,
  type CommandRunner,
  type LaunchSpec,
} from '#conductor/conductor/launcher.js';
import type { ConductorConfig } from '#conductor/conductor/scheduler.js';
import { buildStatusReport } from '#conductor/conductor/status-report.js';
import { ConductorStore, EVENTS_FILE } from '#conductor/conductor/store.js';
import { tickLines } from '#conductor/conductor/tick-output.js';
import type { Order } from '#conductor/conductor/types.js';
import { approveCommand, rejectCommand } from '#engine/execute/command-trust/approvals.js';
import {
  approvePendingCommand,
  listPendingCommands,
} from '#engine/execute/command-trust/pending.js';
import { cleanupStateDirs, clockedStore, noShip, order, tempStateDir } from './fixtures.js';

afterEach(cleanupStateDirs);

const REPO = 'acme/app';
const SEC = 1000;
const MIN = 60 * SEC;
const DEV_COMMAND = './health.sh dev';
const STAGE_COMMAND = './health.sh stage';
const BOTH_ENVIRONMENTS = {
  dev: { command: DEV_COMMAND },
  stage: { command: STAGE_COMMAND },
};
const RUN1 = 'https://github.com/acme/app/actions/runs/1';
const RUN2 = 'https://github.com/acme/app/actions/runs/2';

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

const git = (cwd: string, ...args: string[]) =>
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
function publish(root: string, config: unknown): string {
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

const checksFor = (command: string, over: Record<string, unknown> = {}) => ({
  postDeployChecks: { ...over, environments: { dev: { command } } },
});

const ok: CommandResult = { code: 0, stdout: 'ok\n', stderr: '' };
const fail: CommandResult = { code: 1, stdout: '', stderr: 'down\n' };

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

function setup(opts: SetupOptions = {}) {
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

const notCheckedLines = (report: TickReport) =>
  tickLines({ report, handoffClose: [] }).filter((l) => l.startsWith('운영 상태 확인 안 함'));

// 묶음마다 git을 여러 번 띄우므로 부하가 걸린 머신에서는 기본 5초를 넘긴다
describe('배포 뒤 운영 상태 확인', { timeout: 60_000 }, () => {
  it('첫 배포 성공에서 지라는 바로 옮기고 주문은 열어둔다', async () => {
    const t = setup();
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');

    const r = await t.run();

    expect(r.errors).toEqual([]);
    expect(t.moves).toEqual([{ key: 'APP-ord-a', to: 'In-QA' }]);
    const a = t.store.order('ord-a')!;
    expect(a).toMatchObject({ status: 'merged', deployedAt: r.at });
    expect(a.postDeploy!.dev).toMatchObject({
      state: 'watching',
      holdsOrder: true,
      ref: RUN1,
      signalAt: '2026-11-01T00:00:00.000Z',
      commit: t.commit,
      durationSec: 1800,
      intervalSec: 300,
      failureThreshold: 2,
      timeoutSec: 60,
      checks: 1,
      consecutiveFailures: 0,
      lastExitCode: 0,
      lastTimedOut: false,
    });
    expect(t.shell.calls).toEqual([
      {
        cmd: 'sh',
        args: ['-c', DEV_COMMAND],
        cwd: t.root,
        timeoutMs: 60 * SEC,
        killGraceMs: 5 * SEC,
      },
    ]);
    // 처리한 환경별 신호가 남으면 다음 tick이 같은 배포를 다시 읽는다
    expect(await t.deps.deploy!.envSignals!('ord-a')).toEqual([]);
    expect(notCheckedLines(r)).toEqual([]);
  });

  it('확인하지 않는 경우는 기존처럼 끝내고 이유를 남긴다', async () => {
    const cases: [string, SetupOptions, DeploySignalEnvironment | undefined, string][] = [
      ['환경 없는 신호', {}, undefined, '배포 신호에 환경 없음'],
      ['경로 없는 레포', { repoPaths: {} }, 'dev', 'repoPaths에 레포 경로 없음'],
      ['블록 없는 레포', { config: {} }, 'dev', 'postDeployChecks 없음'],
      ['그 환경 명령 없음', {}, 'stage', '이 환경의 확인 명령 없음'],
    ];
    const reasons = new Set<string>();
    for (const [label, opts, environment, reason] of cases) {
      const t = setup(opts);
      t.merged('ord-a');
      t.deployed('ord-a', RUN1, environment);

      const r = await t.run();

      const key = environment ?? 'unknown';
      const a = t.store.order('ord-a')!;
      expect(a, label).toMatchObject({ status: 'done', deployedAt: r.at });
      expect(a.postDeploy, label).toEqual({
        [key]: expect.objectContaining({ state: 'not-checked', reason, checks: 0 }),
      });
      expect(t.moves, label).toHaveLength(1);
      expect(notCheckedLines(r), label).toEqual([`운영 상태 확인 안 함: ord-a ${key} (${reason})`]);
      expect(r.warnings, label).toEqual([]);
      expect(t.shell.calls, label).toEqual([]);
      reasons.add(reason);
    }
    expect(reasons.size).toBe(cases.length);
  });

  it('설정 형식이 틀리거나 커밋을 못 읽으면 경고로도 알린다', async () => {
    const invalid = setup({ config: checksFor(DEV_COMMAND, { timeoutSec: 999 }) });
    const unreadable = setup();
    git(unreadable.root, 'update-ref', '-d', 'refs/remotes/origin/main');
    for (const [t, reason] of [
      [invalid, 'postDeployChecks 형식이 틀림'],
      [unreadable, '커밋을 못 읽음'],
    ] as const) {
      t.merged('ord-a');
      t.deployed('ord-a', RUN1, 'dev');
      const r = await t.run();
      expect(t.dev('ord-a')).toMatchObject({ state: 'not-checked', reason });
      expect(t.store.order('ord-a')!.status).toBe('done');
      expect(r.warnings).toEqual([expect.stringContaining(reason)]);
      expect(r.warnings[0]).not.toContain(DEV_COMMAND);
    }
  });

  it('확인하는 동안에는 배포 신호를 다시 읽지 않는다', async () => {
    const t = setup();
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    const { at } = await t.run();
    const source = t.deps.deploy!;
    const asked: string[] = [];
    t.deps.deploy = {
      ...source,
      status: async (o) => {
        asked.push(o.id);
        return source.status(o);
      },
    };
    await t.after(5 * MIN);
    expect(asked).toEqual([]);
    expect(t.store.order('ord-a')).toMatchObject({ status: 'merged', deployedAt: at });
    expect(t.moves).toHaveLength(1);
  });

  it('이미 처리한 신호를 다시 읽어도 확인을 또 시작하지 않는다', async () => {
    const t = setup();
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    const signal = join(t.deployDir, 'ord-a.dev.json');
    const raw = readFileSync(signal, 'utf-8');
    await t.run();
    await t.after(30 * MIN);
    const done = t.dev('ord-a');
    expect(done!.state).toBe('passed');
    const calls = t.shell.calls.length;

    // 신호를 지우기 전에 끊긴 것과 같은 상태
    t.store.updateOrder('ord-a', { status: 'merged' });
    writeFileSync(signal, raw);
    await t.after(MIN);
    expect(t.dev('ord-a')).toEqual(done);
    expect(t.shell.calls).toHaveLength(calls);
    expect(t.store.order('ord-a')!.status).toBe('done');
  });

  it('환경별 신호를 못 읽어도 지라 이동과 주문 정산은 끝난다', async () => {
    const t = setup();
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    t.deps.deploy!.envSignals = async () => {
      throw new Error('EACCES');
    };
    const r = await t.run();
    expect(r.errors).toEqual(['ord-a: 배포 뒤 운영 상태 확인을 시작하지 못했어요: EACCES']);
    expect(t.moves).toEqual([{ key: 'APP-ord-a', to: 'In-QA' }]);
    expect(t.store.order('ord-a')!.status).toBe('done');
  });

  it('성공이 아닌 환경별 신호와 깨진 파일은 확인 없이 지운다', async () => {
    const t = setup();
    t.merged('ord-a');
    writeDeploySignal(t.deployDir, 'ord-a', {
      status: 'failed',
      environment: 'stage',
      at: '2026-10-31T00:00:00.000Z',
    });
    writeFileSync(join(t.deployDir, 'ord-a.prod.json'), '{깨짐');
    t.deployed('ord-a', RUN1, 'dev');

    await t.run();

    expect(Object.keys(t.store.order('ord-a')!.postDeploy!)).toEqual(['dev']);
    expect(await t.deps.deploy!.envSignals!('ord-a')).toEqual([]);
  });

  it.each([
    ['dev', 'stage'],
    ['stage', 'dev'],
  ] as const)(
    '%s만 확인하고 %s는 확인하지 않아도 확인이 끝날 때까지 주문을 열어둔다',
    async (checked, unchecked) => {
      const t = setup({
        config: { postDeployChecks: { environments: { [checked]: { command: DEV_COMMAND } } } },
      });
      t.merged('ord-a');
      t.deployed('ord-a', RUN1, checked);
      t.deployed('ord-a', RUN1, unchecked);

      await t.run();
      const held = t.store.order('ord-a')!;
      expect(held.postDeploy?.[checked]?.state).toBe('watching');
      expect(held.postDeploy?.[unchecked]?.state).toBe('not-checked');
      expect(held.status).toBe('merged');

      await t.after(31 * MIN);
      const ended = t.store.order('ord-a')!;
      expect(ended.postDeploy?.[checked]?.state).toBe('passed');
      expect(ended.status).toBe('done');
    },
  );

  it('신호 파일의 배포 주소를 못 믿으면 정리하거나 없는 것으로 다룬다', async () => {
    const cases: [string, unknown, string | undefined][] = [
      ['숫자', 7, undefined],
      ['제어 문자만', '\u0000\u001b\n', undefined],
      ['너무 긴 값', 'a'.repeat(3 * 1024), undefined],
      ['제어 문자가 섞인 값', `${RUN1}\n\u001b[31m위조`, `${RUN1} [31m위조`],
    ];
    for (const [label, ref, stored] of cases) {
      const t = setup({ shell: fail });
      for (const id of ['ord-a', 'ord-b']) {
        t.merged(id);
        t.deployed(id, RUN1, 'dev');
        writeFileSync(
          join(t.deployDir, `${id}.dev.json`),
          JSON.stringify({ status: 'success', ref, environment: 'dev', at: t.now().toISOString() }),
        );
      }
      const first = await t.run();
      expect(first.errors, label).toEqual([]);
      expect(t.dev('ord-a')!.ref, label).toBe(stored);
      await t.after(5 * MIN);
      const gates = Object.values(t.store.snapshot.gates);
      expect(gates, label).toHaveLength(stored === undefined ? 2 : 1);
      // eslint-disable-next-line no-control-regex
      for (const gate of gates) expect(gate.reason, label).not.toMatch(/[\u0000-\u001f]/);
    }
  });

  it('지라 배포 대기 대상이 아닌 주문은 환경이 실린 신호가 와도 기록을 남기지 않는다', async () => {
    const t = setup();
    t.merged('ord-a', { issueType: 'story' });
    t.deployed('ord-a', RUN1, 'dev');
    const r = await t.run();
    expect(t.store.order('ord-a')!.status).toBe('done');
    expect(t.store.order('ord-a')!.postDeploy).toBeUndefined();
    expect(r.postDeployNotChecked).toEqual([]);
    expect(t.shell.calls).toEqual([]);
  });

  it('간격이 지나야 돌리고 밀린 확인은 한 번만 돌린다', async () => {
    const t = setup({ config: checksFor(DEV_COMMAND, { durationSec: 86400 }) });
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    expect(t.shell.calls).toHaveLength(1);
    await t.after(MIN);
    expect(t.shell.calls).toHaveLength(1);
    await t.after(4 * MIN);
    expect(t.shell.calls).toHaveLength(2);
    await t.after(60 * MIN);
    expect(t.shell.calls).toHaveLength(3);
    expect(t.dev('ord-a')).toMatchObject({ checks: 3, state: 'watching' });
  });

  it('확인 시간이 끝나면 통과로 끝내고 마지막이 실패면 이어 확인한다', async () => {
    const t = setup();
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    await t.after(30 * MIN);
    expect(t.dev('ord-a')!.state).toBe('passed');
    expect(t.store.order('ord-a')!.status).toBe('done');

    const f = setup();
    f.merged('ord-a');
    f.deployed('ord-a', RUN1, 'dev');
    await f.run();
    f.shell.next(fail);
    await f.after(30 * MIN);
    expect(f.store.order('ord-a')!.status).toBe('merged');
    expect(f.dev('ord-a')).toMatchObject({ state: 'watching', consecutiveFailures: 1 });
    f.shell.next(ok);
    await f.after(5 * MIN);
    expect(f.dev('ord-a')).toMatchObject({ state: 'passed', consecutiveFailures: 0, checks: 3 });
    expect(f.store.order('ord-a')!.status).toBe('done');
    // 끝난 주문의 옛 신호를 다시 읽어 새로 시작하지 않는다
    await f.after(5 * MIN);
    expect(f.shell.calls).toHaveLength(3);
  });

  it('시간 초과와 실행 실패도 실패로 세고 통과하면 되돌린다', async () => {
    const t = setup({ config: checksFor(DEV_COMMAND, { failureThreshold: 10 }), shell: fail });
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    expect(t.dev('ord-a')).toMatchObject({ consecutiveFailures: 1, lastExitCode: 1 });

    t.shell.next({ code: 1, stdout: '', stderr: '', timedOut: true });
    await t.after(5 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ consecutiveFailures: 2, lastTimedOut: true });
    expect(t.dev('ord-a')).not.toHaveProperty('lastExitCode');

    t.shell.next(new Error(`spawn ${DEV_COMMAND} ENOENT`));
    const thrown = await t.after(5 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ consecutiveFailures: 3, lastTimedOut: false });
    expect(JSON.stringify(thrown)).not.toContain(DEV_COMMAND);

    t.shell.next(ok);
    await t.after(5 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ consecutiveFailures: 0, lastExitCode: 0, checks: 4 });
  });

  it('execRunner는 시간 초과만 timedOut으로 알린다', async () => {
    const slow = await execRunner('sh', ['-c', 'exec sleep 5'], { timeoutMs: 100 });
    expect(slow).toMatchObject({ code: 1, timedOut: true });
    expect(await execRunner('sh', ['-c', 'exit 3'])).toEqual({ code: 3, stdout: '', stderr: '' });
    const flood = await execRunner(process.execPath, [
      '-e',
      'process.stdout.write("x".repeat(33 * 1024 * 1024))',
    ]);
    expect(flood.code).toBe(1);
    expect(flood).not.toHaveProperty('timedOut');
  });

  it('execRunner는 유예를 받으면 멈추라는 신호를 무시하는 명령도 끝낸다', async () => {
    const limits = { timeoutMs: 100, killGraceMs: 200 };
    const started = Date.now();
    const stubborn = await execRunner('sh', ['-c', 'trap "" TERM; sleep 20; sleep 20'], limits);
    expect(stubborn).toMatchObject({ code: 1, timedOut: true });
    expect(Date.now() - started).toBeLessThan(10 * SEC);

    // 신호를 받고 0으로 끝내도 제시간에 못 끝낸 것이다
    const polite = 'process.on("SIGTERM", () => process.exit(0)); setTimeout(() => {}, 20000)';
    const graceful = await execRunner(process.execPath, ['-e', polite], {
      timeoutMs: 2 * SEC,
      killGraceMs: 5 * SEC,
    });
    expect(graceful).toMatchObject({ code: 1, timedOut: true });
    expect(await execRunner('sh', ['-c', 'exit 3'], limits)).toMatchObject({ code: 3 });
  });

  it('execRunner는 제시간에 끝난 명령 뒤에 강제 종료 타이머를 남기지 않는다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const limits = { timeoutMs: 60 * SEC, killGraceMs: 5 * SEC };
      const running = execRunner('sh', ['-c', 'exit 0'], limits);
      expect(vi.getTimerCount()).toBe(1);
      expect(await running).toMatchObject({ code: 0 });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('세션이 끊겼다 돌아와도 확인을 이어간다', async () => {
    const t = setup({ shell: fail, config: checksFor(DEV_COMMAND, { failureThreshold: 3 }) });
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    // 확인하는 동안 기본 브랜치가 앞서 가도 고정한 커밋의 명령을 돌린다
    publish(t.root, checksFor('./other.sh'));

    const reopened = ConductorStore.open(t.dir, { now: t.now });
    t.advance(MIN);
    await t.run(reopened);
    expect(t.shell.calls).toHaveLength(1);
    await t.after(4 * MIN, reopened);
    expect(t.shell.calls.map((c) => c.args[1])).toEqual([DEV_COMMAND, DEV_COMMAND]);
    expect(reopened.order('ord-a')!.postDeploy!.dev).toMatchObject({
      commit: t.commit,
      checks: 2,
      consecutiveFailures: 2,
      state: 'watching',
    });
  });

  it('한 배포의 주문 여럿은 명령을 한 번만 돌린다', async () => {
    const t = setup({ shell: fail });
    for (const id of ['ord-a', 'ord-b']) {
      t.merged(id);
      t.deployed(id, RUN1, 'dev');
    }
    await t.run();
    expect(t.shell.calls).toHaveLength(1);
    expect(t.dev('ord-a')).toMatchObject({ checks: 1, consecutiveFailures: 1 });
    expect(t.dev('ord-b')).toEqual(t.dev('ord-a'));

    const n = setup();
    for (const id of ['ord-a', 'ord-b']) {
      n.merged(id);
      n.deployed(id, undefined, 'dev');
    }
    await n.run();
    expect(n.shell.calls).toHaveLength(2);
    for (const id of ['ord-a', 'ord-b'])
      expect(n.dev(id), id).toMatchObject({ state: 'watching', checks: 1 });
  });

  it('환경이나 레포가 다르면 같은 배포라도 따로 확인하고 서로 끝내지 않는다', async () => {
    const other = 'acme/other';
    const config = { postDeployChecks: { environments: BOTH_ENVIRONMENTS } };
    for (const second of [RUN1, RUN2]) {
      const env = setup({ config });
      env.merged('ord-a');
      env.deployed('ord-a', RUN1, 'dev');
      env.advance(MIN);
      env.deployed('ord-a', second, 'stage');
      await env.run();
      expect(env.store.order('ord-a')!.postDeploy, second).toMatchObject({
        dev: { state: 'watching', checks: 1 },
        stage: { state: 'watching', checks: 1 },
      });
      expect(env.shell.calls.map((c) => c.args[1]).sort(), second).toEqual([
        DEV_COMMAND,
        STAGE_COMMAND,
      ]);

      const repo = setup();
      repo.deps.config.repoPaths = { [REPO]: repo.root, [other]: repo.root };
      repo.merged('ord-a');
      repo.merged('ord-b', { repo: other });
      repo.deployed('ord-a', RUN1, 'dev');
      repo.advance(MIN);
      repo.deployed('ord-b', second, 'dev');
      await repo.run();
      expect(repo.shell.calls, second).toHaveLength(2);
      for (const id of ['ord-a', 'ord-b'])
        expect(repo.dev(id), `${second} ${id}`).toMatchObject({ state: 'watching', checks: 1 });
    }
  });

  it('늦게 들어온 같은 배포의 주문은 진행 값을 이어받는다', async () => {
    const t = setup();
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    t.advance(MIN);
    t.merged('ord-b');
    t.deployed('ord-b', RUN1, 'dev');
    await t.run();
    expect(t.shell.calls).toHaveLength(1);
    expect(t.dev('ord-b')).toEqual({
      ...t.dev('ord-a'),
      signalAt: '2026-11-01T00:01:00.000Z',
    });
  });

  it('같은 환경에 새 배포가 오면 앞 확인을 넘긴다', async () => {
    const t = setup();
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    t.advance(MIN);
    t.merged('ord-b');
    t.deployed('ord-b', RUN2, 'dev');
    await t.run();
    expect(t.dev('ord-a')!.state).toBe('superseded');
    expect(t.store.order('ord-a')!.status).toBe('done');
    expect(t.dev('ord-b')!.state).toBe('watching');
    expect(t.store.order('ord-b')!.status).toBe('merged');

    const f = setup({ shell: fail });
    f.merged('ord-a');
    f.deployed('ord-a', RUN1, 'dev');
    await f.run();
    await f.after(5 * MIN);
    expect(f.dev('ord-a')!.state).toBe('alerted');
    f.merged('ord-b');
    f.deployed('ord-b', RUN2, 'dev');
    await f.after(MIN);
    expect(f.dev('ord-a')!.state).toBe('alerted');
    expect(f.store.order('ord-a')!.status).toBe('merged');
    expect(f.dev('ord-b')!.state).toBe('watching');
  });

  it('한 tick에 두 배포가 같이 와도 나중 배포만 확인한다', async () => {
    const t = setup();
    t.merged('ord-new');
    t.merged('ord-old');
    t.deployed('ord-old', RUN1, 'dev');
    t.advance(MIN);
    t.deployed('ord-new', RUN2, 'dev');
    await t.run();
    expect(t.dev('ord-old')!.state).toBe('superseded');
    expect(t.store.order('ord-old')!.status).toBe('done');
    expect(t.dev('ord-new')!.state).toBe('watching');
    expect(t.shell.calls).toHaveLength(1);
  });

  it('이미 새 배포에 밀린 환경이 있어도 남은 환경의 확인이 주문을 붙잡는다', async () => {
    const both = { config: { postDeployChecks: { environments: BOTH_ENVIRONMENTS } } };
    const t = setup(both);
    t.merged('ord-new');
    t.merged('ord-old');
    t.deployed('ord-old', RUN1, 'dev');
    t.deployed('ord-old', RUN1, 'stage');
    t.advance(MIN);
    t.deployed('ord-new', RUN2, 'dev');
    await t.run();
    expect(t.store.order('ord-old')).toMatchObject({
      status: 'merged',
      postDeploy: { dev: { state: 'superseded' }, stage: { state: 'watching', checks: 1 } },
    });
    await t.after(30 * MIN);
    expect(t.store.order('ord-old')).toMatchObject({
      status: 'done',
      postDeploy: { stage: { state: 'passed' } },
    });

    // 남은 환경까지 확인할 게 없으면 바로 끝낸다
    const n = setup();
    n.merged('ord-new');
    n.merged('ord-old');
    n.deployed('ord-old', RUN1, 'dev');
    n.deployed('ord-old', RUN1, 'stage');
    n.advance(MIN);
    n.deployed('ord-new', RUN2, 'dev');
    await n.run();
    expect(n.store.order('ord-old')).toMatchObject({
      status: 'done',
      postDeploy: { dev: { state: 'superseded' }, stage: { state: 'not-checked' } },
    });
  });

  it('늦게 보고된 옛 배포는 새 배포의 확인을 끝내지 않는다', async () => {
    const t = setup();
    for (const [id, ref] of [
      ['ord-a', RUN1],
      ['ord-b', RUN2],
      ['ord-c', RUN1],
    ] as const) {
      t.merged(id);
      t.deployed(id, ref, 'dev');
      await t.after(MIN);
    }
    expect(t.dev('ord-b')!.state).toBe('watching');
    expect(t.dev('ord-c')!.state).toBe('superseded');
    expect(t.store.order('ord-c')!.status).toBe('done');

    // 새 배포의 확인이 끝난 뒤에 와도 옛 배포는 확인하지 않는다
    await t.after(30 * MIN);
    expect(t.dev('ord-b')!.state).toBe('passed');
    const calls = t.shell.calls.length;
    t.merged('ord-d');
    t.deployed('ord-d', RUN1, 'dev');
    await t.after(MIN);
    expect(t.dev('ord-d')!.state).toBe('superseded');
    expect(t.shell.calls).toHaveLength(calls);
  });

  it('같은 배포의 늦은 보고가 한 tick에 섞여도 처음 신호로 앞뒤를 가른다', async () => {
    const t = setup();
    for (const id of ['ord-a', 'ord-c', 'ord-b']) t.merged(id);
    t.deployed('ord-a', RUN1, 'dev');
    t.advance(MIN);
    t.deployed('ord-b', RUN2, 'dev');
    t.advance(MIN);
    t.deployed('ord-c', RUN1, 'dev');
    await t.run();
    expect(t.dev('ord-a')!.state).toBe('superseded');
    expect(t.dev('ord-c')!.state).toBe('superseded');
    expect(t.dev('ord-b')!.state).toBe('watching');
  });

  it('확인 중인 주문은 슬롯과 뒤 주문에 영향이 없다', async () => {
    const t = setup();
    t.deps.config = { ...t.deps.config, workerLimits: { lookup: 1, review: 1, work: 1 } };
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    expect(t.dev('ord-a')!.state).toBe('watching');

    t.store.addOrder(order({ id: 'ord-next', after: ['ord-a'], workerKind: 'git-worktree' }));
    const r = await t.after(MIN);
    expect(r.launched.map((l) => l.orderId)).toEqual(['ord-next']);
    expect(t.started).toHaveLength(1);
    expect(t.store.order('ord-a')!.status).toBe('merged');
  });

  it('못 믿는 명령은 안 돌리고 승인 목록에 올린다', async () => {
    for (const command of [
      './health.sh "$HEALTH_TOKEN"',
      'curl -fsS https://example.com/health',
      './health.sh dev || true',
    ]) {
      const t = setup({ config: checksFor(command) });
      t.merged('ord-a');
      t.deployed('ord-a', RUN1, 'dev');
      const r = await t.run();
      expect(r.warnings, command).toEqual([]);
      expect(t.shell.calls, command).toEqual([]);
      expect(t.dev('ord-a'), command).toMatchObject({
        state: 'watching',
        checks: 0,
        consecutiveFailures: 0,
        reason: '명령 승인 대기',
      });
      await t.after(5 * MIN);
      const pending = listPendingCommands({ home: t.home });
      expect(pending, command).toEqual([
        expect.objectContaining({
          command,
          acIds: ['post-deploy:dev'],
          sessionIds: ['ord-a'],
        }),
      ]);

      approvePendingCommand(pending[0]!.id, { home: t.home });
      await t.after(5 * MIN);
      expect(
        t.shell.calls.map((c) => c.args[1]),
        command,
      ).toEqual([command]);
      expect(t.dev('ord-a'), command).toMatchObject({ checks: 1 });
      expect(t.dev('ord-a'), command).not.toHaveProperty('reason');
    }

    const waiting = setup({ config: checksFor('curl -fsS https://example.com/health') });
    waiting.merged('ord-a');
    waiting.deployed('ord-a', RUN1, 'dev');
    await waiting.run();
    const ended = await waiting.after(30 * MIN);
    expect(waiting.dev('ord-a')).toMatchObject({ state: 'not-checked', reason: '명령 승인 대기' });
    expect(waiting.store.order('ord-a')!.status).toBe('done');
    expect(waiting.store.openGates()).toEqual([]);
    expect(notCheckedLines(ended)).toEqual(['운영 상태 확인 안 함: ord-a dev (명령 승인 대기)']);

    const rejected = setup();
    rejectCommand(rejected.root, DEV_COMMAND, { home: rejected.home });
    rejected.merged('ord-a');
    rejected.deployed('ord-a', RUN1, 'dev');
    await rejected.run();
    expect(listPendingCommands({ home: rejected.home })).toEqual([]);
    expect(rejected.shell.calls).toEqual([]);
    await rejected.after(30 * MIN);
    expect(rejected.dev('ord-a')).toMatchObject({ state: 'not-checked', reason: '거절한 명령' });
    expect(rejected.store.openGates()).toEqual([]);
  });

  it.each([
    ['기본 기준 2', {}, 2],
    ['레포에서 바꾼 기준 3', { failureThreshold: 3 }, 3],
  ])('연속 실패가 기준에 닿으면 주문 없는 게이트 하나만 연다 (%s)', async (_l, over, threshold) => {
    const t = setup({ config: checksFor(DEV_COMMAND, over), shell: fail });
    for (const id of ['ord-a', 'ord-b']) {
      t.merged(id);
      t.deployed(id, RUN1, 'dev');
    }
    await t.run();
    // 끝난 주문도 같은 묶음에 섞일 수 있다
    t.store.updateOrder('ord-b', {
      status: 'done',
      postDeploy: { dev: { ...t.dev('ord-b')!, holdsOrder: false } },
    });
    for (let i = 1; i < threshold; i += 1) {
      expect(t.store.openGates()).toEqual([]);
      await t.after(5 * MIN);
    }

    const [gate, ...rest] = t.store.openGates();
    expect(rest).toEqual([]);
    expect(gate).toMatchObject({
      type: 'no-procedure',
      payload: {
        kind: 'post-deploy-health',
        repo: REPO,
        environment: 'dev',
        ref: RUN1,
        orders: 'ord-a,ord-b',
      },
    });
    expect(gate!.orderId).toBeUndefined();
    expect(gate!.reason).toContain(`dev 확인 명령이 ${threshold}번 연달아 실패했어요`);
    expect(gate!.reason).not.toMatch(/\(1\)/);

    const reports = [await t.after(5 * MIN), await t.after(60 * MIN)];
    expect(t.shell.calls).toHaveLength(threshold);
    expect(t.store.openGates().map((g) => g.id)).toEqual([gate!.id]);
    expect(reports.flatMap((r) => r.escalated)).toEqual([]);
    for (const [id, status] of [
      ['ord-a', 'merged'],
      ['ord-b', 'done'],
    ] as const) {
      expect(t.store.order(id)!.status, id).toBe(status);
      expect(t.dev(id), id).toMatchObject({ state: 'alerted', gateId: gate!.id });
    }
  });

  it.each(['approved', 'rejected'] as const)(
    '알림 게이트에 %s로 답하면 확인을 넘기고 주문을 끝낸다',
    async (decision) => {
      const t = setup({ shell: fail, config: checksFor(DEV_COMMAND, { failureThreshold: 1 }) });
      t.merged('ord-a');
      t.deployed('ord-a', RUN1, 'dev');
      const r = await t.run();
      const [gate] = t.store.openGates();
      expect(r.escalated).toEqual([gate!.id]);
      t.store.append({
        type: 'gate-resolved',
        at: t.store.timestamp(),
        gateId: gate!.id,
        decision,
        answer: '확인했어요',
      } as Parameters<typeof t.store.append>[0]);
      await t.after(MIN);
      expect(t.dev('ord-a')).toMatchObject({ state: 'skipped', gateId: gate!.id });
      expect(t.store.order('ord-a')!.status).toBe('done');
      expect(t.shell.calls).toHaveLength(1);
    },
  );

  it('확인하던 중에 설정을 못 읽게 되면 처음 한 번만 경고한다', async () => {
    const t = setup();
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    t.deps.gitRunner = async () => ({ code: 128, stdout: '', stderr: 'fatal' });
    const first = await t.after(5 * MIN);
    expect(first.warnings).toEqual([expect.stringContaining('ord-a: dev 운영 상태를 확인하지')]);
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', checks: 1 });
    expect((await t.after(5 * MIN)).warnings).toEqual([]);
  });

  it('넘겨받거나 취소한 주문의 확인은 거기서 끝난다', async () => {
    for (const status of ['human-owned', 'cancelled'] as const) {
      const t = setup();
      t.merged('ord-a');
      t.deployed('ord-a', RUN1, 'dev');
      await t.run();
      t.store.updateOrder('ord-a', { status });
      await t.after(5 * MIN);
      expect(t.dev('ord-a')!.state, status).toBe('skipped');
      expect(t.store.order('ord-a')!.status, status).toBe(status);
      expect(t.shell.calls, status).toHaveLength(1);
    }
  });

  it('명령이 도는 사이 주문이 취소되면 주문 상태를 덮지 않는다', async () => {
    const t = setup({ config: checksFor(DEV_COMMAND, { durationSec: 60, intervalSec: 60 }) });
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    const other = ConductorStore.open(t.dir, { now: t.now });
    t.deps.shellRunner = async () => {
      other.reload();
      other.updateOrder('ord-a', { status: 'cancelled' });
      return ok;
    };
    await t.after(MIN);
    expect(t.store.order('ord-a')!.status).toBe('cancelled');
  });

  it('명령이 도는 사이 다른 쪽이 기록만 바꿔도 덮지 않는다', async () => {
    const t = setup();
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    const other = ConductorStore.open(t.dir, { now: t.now });
    const replaced = { ...t.dev('ord-a')!, state: 'superseded' as const };
    t.deps.shellRunner = async () => {
      other.reload();
      other.updateOrder('ord-a', { postDeploy: { dev: replaced } });
      return ok;
    };
    await t.after(5 * MIN);
    expect(t.dev('ord-a')).toEqual(replaced);
  });

  it('기준에 닿은 채 끊겼으면 명령을 또 안 돌리고 알림부터 연다', async () => {
    const t = setup({ shell: fail });
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    t.store.updateOrder('ord-a', {
      postDeploy: { dev: { ...t.dev('ord-a')!, consecutiveFailures: 2 } },
    });
    await t.after(5 * MIN);
    expect(t.shell.calls).toHaveLength(1);
    expect(Object.values(t.store.snapshot.gates)).toHaveLength(1);
    expect(t.dev('ord-a')!.state).toBe('alerted');
  });

  it('묶음의 일부만 알린 상태로 끊겼으면 나머지도 같은 게이트에 붙인다', async () => {
    const t = setup({ shell: fail });
    for (const id of ['ord-a', 'ord-b']) {
      t.merged(id);
      t.deployed(id, RUN1, 'dev');
    }
    await t.run();
    await t.after(5 * MIN);
    const alerted = t.dev('ord-a')!;
    expect(alerted.state).toBe('alerted');
    const { gateId: _gateId, ...rest } = t.dev('ord-b')!;
    t.store.updateOrder('ord-b', { postDeploy: { dev: { ...rest, state: 'watching' } } });

    await t.after(5 * MIN);
    expect(t.dev('ord-b')).toMatchObject({ state: 'alerted', gateId: alerted.gateId });
    expect(Object.values(t.store.snapshot.gates)).toHaveLength(1);
    expect(t.shell.calls).toHaveLength(2);
  });

  it('실패한 명령의 출력만 파일로 남긴다', async () => {
    const t = setup();
    const log = join(t.dir, 'post-deploy', 'ord-a.dev.log');
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    expect(existsSync(log)).toBe(false);
    t.shell.next(fail);
    await t.after(5 * MIN);
    t.shell.next(ok);
    await t.after(5 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ checks: 3, consecutiveFailures: 0 });
    expect(readFileSync(log, 'utf-8')).toBe(fail.stderr);
  });

  it('파일 이름으로 못 쓰는 주문 id면 출력을 파일로 남기지 않는다', async () => {
    const t = setup({ shell: fail });
    const id = '../escaped';
    t.merged(id);
    t.deps.deploy = {
      status: async () => ({ status: 'success', ref: RUN1, environment: 'dev' }),
    };
    await t.run();
    expect(t.dev(id)).toMatchObject({ checks: 1, consecutiveFailures: 1 });
    const files = readdirSync(t.dir, { recursive: true, encoding: 'utf-8' });
    expect(files.filter((f) => f.includes('escaped'))).toEqual([]);
  });

  it('명령 출력과 명령 문자열은 상태와 알림에 남기지 않는다', async () => {
    const outputMark = 'OUTPUT-MARK-7f3a';
    const commandMark = 'COMMAND-MARK-91bc';
    const command = `./health.sh ${commandMark}`;
    const t = setup({
      config: checksFor(command),
      shell: { code: 7, stdout: '가'.repeat(5000), stderr: `${outputMark}!\n` },
    });
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    const reports = [await t.run(), await t.after(5 * MIN), await t.after(5 * MIN)];
    const gates = Object.values(t.store.snapshot.gates);
    expect(gates).toHaveLength(1);

    const status = buildStatusReport(
      { store: t.store, config: t.deps.config },
      { json: true, all: true },
    );
    const visible = [
      readFileSync(join(t.dir, EVENTS_FILE), 'utf-8'),
      JSON.stringify(gates),
      JSON.stringify(reports),
      reports.flatMap((report) => notCheckedLines(report)).join('\n'),
      JSON.stringify(status),
    ].join('\n');
    expect(visible).not.toContain(outputMark);
    expect(visible).not.toContain(commandMark);

    const log = join(t.dir, 'post-deploy', 'ord-a.dev.log');
    expect(gates[0]!.reason).toContain(log);
    const text = readFileSync(log, 'utf-8');
    expect(text).toContain(outputMark);
    expect(text).not.toContain('\uFFFD');
    expect(statSync(log).size).toBeLessThanOrEqual(8 * 1024);
    expect(statSync(log).mode & 0o777).toBe(0o600);
  });

  it('승인 기록이 있어도 다른 문자열의 명령은 돌리지 않는다', async () => {
    const t = setup({ config: checksFor('curl -fsS https://example.com/b') });
    approveCommand(t.root, 'curl -fsS https://example.com/a', { home: t.home });
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    expect(t.shell.calls).toEqual([]);
  });
});
