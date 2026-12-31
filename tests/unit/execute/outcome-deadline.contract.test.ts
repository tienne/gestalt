import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { ExecuteSession } from '#core/core/types.js';
import { readOutcomeFile } from '#core/memory/outcome/store.js';
import { recordExecutionOutcome } from '../../../src/mcp/tools/execute/outcome-record.js';
import { createExecuteFixture, type ExecuteFixture } from '../../helpers/execute-fixture.js';
import { cleanupFakeRepos, createFakeRepo, type FakeRepo } from '../../helpers/fake-repo.js';

// 브랜치를 읽은 결과가 캐시에 남으면 브랜치 조회를 막아도 git을 안 부른다
vi.mock('#core/utils/session-origin.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#core/utils/session-origin.js')>();
  return { ...actual, resolveSessionOrigin: actual.createOriginResolver({ ttl: 0 }) };
});

const LIMIT_MS = 3_000;
/** 테스트가 끝날 때까지 안 끝나는 git */
const FOREVER_SEC = 60;
const MAX_ATTEMPTS = 3;
const TEST_TIMEOUT_MS = 90_000;
/** 브랜치와 워크트리 경로를 읽는 git에만 붙는 인자 */
const READ_BRANCH = '--abbrev-ref';
const DELAYABLE = ['all', 'check-ignore', 'symbolic-ref', READ_BRANCH] as const;

interface GitDelay {
  /** 느리게 할 git 하위 명령이나 인자. all이면 전부다 */
  command: (typeof DELAYABLE)[number];
  seconds: number;
  /** 이 명령을 부르는 순간 기록 파일의 잠금을 다른 프로세스가 잡은 것처럼 만든다 */
  locks?: boolean;
}

interface StartRun {
  /** 기록 저장을 시작한 때부터 응답까지 걸린 시간 */
  elapsedMs: number;
  sessionId: string;
  response: Record<string, unknown>;
  /** 응답이 온 뒤에도 잠금이 남아 있었는지 */
  lockLeft: boolean;
}

describe('execute_start가 결과 기록을 기다리는 시간', () => {
  let fx: ExecuteFixture;
  let repo: FakeRepo;
  let worktree: string;
  let binDir: string;
  let home: string;
  let logs: string[];

  const outcomesPath = () => join(repo.root, '.gestalt', 'outcomes.json');
  const lockPath = () => `${outcomesPath()}.lock`;

  beforeEach(async () => {
    fx = createExecuteFixture('outcome-deadline');
    repo = createFakeRepo();
    worktree = resolve('.gestalt-test', `outcome-deadline-wt-${randomUUID()}`);
    repo.git('worktree', 'add', '-q', '-b', 'feature', worktree);
    home = mkdtempSync(join(tmpdir(), 'gestalt-outcome-home-'));
    vi.stubEnv('GESTALT_HOME', home);
    logs = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    installGitWrapper();
    // 앞선 스펙의 기록이 있어야 자동 수집이 git을 부른다
    await start();
    logs.length = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    fx.close();
    cleanupFakeRepos();
    for (const dir of [worktree, binDir, home]) rmSync(dir, { recursive: true, force: true });
  });

  /** PATH 맨 앞에 놓는 git. 받은 인자(또는 all) 이름의 delay-<인자> 파일이 있으면 그만큼 쉬고 진짜 git을 부른다 */
  function installGitWrapper(): void {
    const realGit = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf-8' }).trim();
    binDir = mkdtempSync(join(tmpdir(), 'gestalt-slow-git-'));
    const script = `#!/bin/sh
for name in all "$@"; do
  case "$name" in */*) continue ;; esac
  if [ -e "${binDir}/lock-$name" ]; then
    mkdir -p "${lockPath()}"
    cp "${binDir}/lock-$name" "${lockPath()}/owner"
  fi
  if [ -e "${binDir}/delay-$name" ]; then
    read -r seconds < "${binDir}/delay-$name"
    [ "$seconds" = ${FOREVER_SEC} ] && exec sleep ${FOREVER_SEC}
    sleep "$seconds"
  fi
done
exec "${realGit}" "$@"
`;
    writeFileSync(join(binDir, 'git'), script);
    chmodSync(join(binDir, 'git'), 0o755);
    vi.stubEnv('PATH', `${binDir}${delimiter}${process.env['PATH']}`);
  }

  /** 살아 있는 프로세스가 쥔 잠금이라 버려진 잠금으로 보지 않아 부수지 않는다 */
  const lockOwner = () => JSON.stringify({ token: 'other', pid: process.pid });

  function holdLock(): void {
    mkdirSync(lockPath(), { recursive: true });
    writeFileSync(join(lockPath(), 'owner'), lockOwner());
    utimesSync(lockPath(), new Date(), new Date());
  }

  function clearObstacles(): void {
    rmSync(lockPath(), { recursive: true, force: true });
    for (const name of DELAYABLE) {
      rmSync(join(binDir, `delay-${name}`), { force: true });
      rmSync(join(binDir, `lock-${name}`), { force: true });
    }
  }

  /**
   * execute_start를 한 번 부른다. 작업 폴더의 시작 상태를 읽는 git은 이 상한과 상관없어서
   * 실행을 시작한 뒤부터 막고 그때부터 시간을 센다
   */
  async function start({
    delays = [],
    locked = false,
    knowsRepo = true,
    cwd = worktree,
  }: StartOptions = {}): Promise<StartRun> {
    const { sessionId } = knowsRepo
      ? fx.plannedSession(undefined, undefined, worktree)
      : plannedOutsideRepo();
    const startExecution = fx.engine.startExecution.bind(fx.engine);
    let startedAt = 0;
    const spy = vi.spyOn(fx.engine, 'startExecution').mockImplementation((...args) => {
      const result = startExecution(...args);
      for (const { command, seconds, locks } of delays) {
        writeFileSync(join(binDir, `delay-${command}`), `${seconds}\n`);
        if (locks) writeFileSync(join(binDir, `lock-${command}`), lockOwner());
      }
      if (locked) holdLock();
      startedAt = performance.now();
      return result;
    });
    try {
      const response = await fx.call({ action: 'execute_start', sessionId, cwd });
      const elapsedMs = performance.now() - startedAt;
      return { elapsedMs, sessionId, response, lockLeft: existsSync(lockPath()) };
    } finally {
      spy.mockRestore();
      clearObstacles();
    }
  }

  interface StartOptions {
    delays?: GitDelay[];
    locked?: boolean;
    /** false면 레포가 아닌 폴더에서 만들어 레포를 모르는 세션으로 시작한다 */
    knowsRepo?: boolean;
    cwd?: string;
  }

  function plannedOutsideRepo(): { sessionId: string } {
    const spy = vi.spyOn(process, 'cwd').mockReturnValue(home);
    try {
      return fx.plannedSession();
    } finally {
      spy.mockRestore();
    }
  }

  /**
   * 상한 안에 든 첫 시도를 돌려준다. PC가 바쁘면 한 번쯤 늦을 수 있지만 상한을 안 지키는 코드는
   * 정해진 대기 시간만으로 넘겨서 몇 번을 불러도 늦는다
   */
  async function startWithinLimit(options: StartOptions): Promise<StartRun> {
    const elapsed: number[] = [];
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      logs.length = 0;
      const run = await start(options);
      expect(run.response).toMatchObject({ status: 'executing' });
      if (run.elapsedMs < LIMIT_MS) return run;
      elapsed.push(Math.round(run.elapsedMs));
    }
    throw new Error(`${MAX_ATTEMPTS}번 다 ${LIMIT_MS}ms를 넘겼다: ${elapsed.join(', ')}`);
  }

  const recordOf = (sessionId: string) => readOutcomeFile(outcomesPath()).executions[sessionId];
  const isRecorded = (sessionId: string) => recordOf(sessionId) !== undefined;
  const outcomeLogs = () => logs.filter((line) => line.includes('[outcome]')).join('\n');

  /** 실행 기준점이 없는 세션을 cwd에서 적는다. 브랜치를 읽는 git이 안 끝나 branch 칸은 빈다 */
  function recordWithoutBranch(cwd: string, limitMs = LIMIT_MS): ExecuteSession {
    const { sessionId } = fx.plannedSession(undefined, undefined, worktree);
    const session = { ...fx.engine.getSession(sessionId), workingTreeBaseline: undefined };
    writeFileSync(join(binDir, `delay-${READ_BRANCH}`), `${FOREVER_SEC}\n`);
    try {
      recordExecutionOutcome(session, cwd, { deadline: Date.now() + limitMs });
    } finally {
      clearObstacles();
    }
    expect(recordOf(sessionId)).toBeDefined();
    expect(recordOf(sessionId)).not.toHaveProperty('branch');
    return session;
  }

  it(
    'git이 안 끝나면 기록을 건너뛰고 로그를 남긴다',
    async () => {
      const { sessionId } = await startWithinLimit({
        delays: [{ command: 'all', seconds: FOREVER_SEC }],
      });

      expect(isRecorded(sessionId)).toBe(false);
      expect(outcomeLogs()).toContain(`execution record failed for ${sessionId}`);
      expect(outcomeLogs()).toContain('시간 안에');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '잠금이 안 풀리면 기록을 건너뛰고 로그를 남긴다',
    async () => {
      const { sessionId } = await startWithinLimit({ locked: true });

      expect(isRecorded(sessionId)).toBe(false);
      expect(outcomeLogs()).toContain('잠겨 있어서');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '무시 여부를 묻는 git이 안 끝나고 잠금도 안 풀리면 기록을 건너뛰고 로그를 남긴다',
    async () => {
      const { sessionId } = await startWithinLimit({
        delays: [{ command: 'check-ignore', seconds: FOREVER_SEC }],
        locked: true,
      });

      expect(isRecorded(sessionId)).toBe(false);
      expect(outcomeLogs()).toContain('잠겨 있어서');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '기록 저장이 시간을 다 쓰면 기록은 남기고 수집을 건너뛴다',
    async () => {
      const before = readOutcomeFile(outcomesPath()).lastCollectAt;
      const { sessionId } = await startWithinLimit({
        delays: [{ command: 'check-ignore', seconds: FOREVER_SEC }],
      });

      expect(isRecorded(sessionId)).toBe(true);
      expect(outcomeLogs()).toContain(`auto collect skipped for ${sessionId}`);
      expect(readOutcomeFile(outcomesPath()).lastCollectAt).toBe(before);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '기록 저장이 쓴 시간만큼 수집이 일찍 멈추고 그 이유가 기록 파일에 남는다',
    async () => {
      const { sessionId } = await startWithinLimit({
        delays: [
          { command: 'check-ignore', seconds: 1 },
          { command: 'symbolic-ref', seconds: FOREVER_SEC },
        ],
      });

      expect(isRecorded(sessionId)).toBe(true);
      expect(outcomeLogs()).toContain(`auto collect failed for ${sessionId}`);
      expect(readOutcomeFile(outcomesPath()).lastCollectError).toContain('시간 안에');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '수집하던 git이 안 끝나고 실패를 적을 잠금까지 잡혀 있어도 상한을 지킨다',
    async () => {
      const { sessionId, lockLeft } = await startWithinLimit({
        delays: [
          { command: 'check-ignore', seconds: 1 },
          { command: 'symbolic-ref', seconds: FOREVER_SEC, locks: true },
        ],
      });

      expect(isRecorded(sessionId)).toBe(true);
      expect(outcomeLogs()).toContain('could not record the collect failure');
      expect(lockLeft).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '레포를 모르는 세션도 git이 안 끝나면 상한 안에 기록을 건너뛴다',
    async () => {
      const { sessionId } = await startWithinLimit({
        delays: [{ command: 'all', seconds: FOREVER_SEC }],
        knowsRepo: false,
      });

      expect(isRecorded(sessionId)).toBe(false);
      expect(outcomeLogs()).toContain(`execution record failed for ${sessionId}`);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '브랜치를 읽는 git이 안 끝나면 branch 칸만 비우고 평가 때 다시 채운다',
    async () => {
      const { sessionId } = await startWithinLimit({
        delays: [{ command: READ_BRANCH, seconds: FOREVER_SEC }],
      });

      expect(recordOf(sessionId)).toMatchObject({ worktreePath: worktree });
      expect(recordOf(sessionId)).not.toHaveProperty('branch');
      expect(outcomeLogs()).toContain('ran out of time reading the branch');

      const session = fx.engine.getSession(sessionId);
      // 본체에서 불러 읽은 브랜치는 실행한 워크트리의 것이 아니다
      recordExecutionOutcome({ ...session, workingTreeBaseline: undefined }, repo.root);
      expect(recordOf(sessionId)).not.toHaveProperty('branch');

      recordExecutionOutcome(session);
      expect(recordOf(sessionId)).toMatchObject({ branch: 'feature' });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '레포를 모르는 세션을 하위 폴더에서 시작하다 브랜치를 못 읽어도 기준점은 남긴다',
    async () => {
      const cwd = join(worktree, 'sub');
      mkdirSync(cwd, { recursive: true });
      const { sessionId } = await startWithinLimit({
        delays: [{ command: READ_BRANCH, seconds: FOREVER_SEC }],
        knowsRepo: false,
        cwd,
      });

      expect(recordOf(sessionId)).toMatchObject({
        worktreePath: worktree,
        baselineHead: repo.git('rev-parse', 'feature').trim(),
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '하위 폴더에서 브랜치를 못 읽은 기록은 다시 적을 때 워크트리 최상위와 브랜치로 바로잡는다',
    () => {
      const cwd = join(worktree, 'sub');
      mkdirSync(cwd, { recursive: true });
      const session = recordWithoutBranch(cwd);

      recordExecutionOutcome(session, cwd);

      expect(recordOf(session.sessionId)).toMatchObject({
        branch: 'feature',
        worktreePath: worktree,
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '브랜치를 읽는 git이 마감 전에 시간 초과로 끊겨도 branch 칸을 비운다',
    () => {
      // git 자체의 상한(3초)이 먼저 걸려서 끊긴 뒤에도 마감까지 한참 남는다
      const session = recordWithoutBranch(worktree, TEST_TIMEOUT_MS);

      expect(outcomeLogs()).toContain('ran out of time reading the branch');
      expect(recordOf(session.sessionId)).toMatchObject({ worktreePath: worktree });
    },
    TEST_TIMEOUT_MS,
  );

  it('마감이 있어도 detached HEAD면 branch를 null로 적는다', () => {
    repo.git('-C', worktree, 'checkout', '-q', '--detach');
    const { sessionId } = fx.plannedSession(undefined, undefined, worktree);

    recordExecutionOutcome(fx.engine.getSession(sessionId), worktree, {
      deadline: Date.now() + TEST_TIMEOUT_MS,
    });

    expect(recordOf(sessionId)).toMatchObject({ branch: null, worktreePath: worktree });
  });

  it(
    '본체 안에 둔 워크트리의 기록을 본체에서 다시 적어도 본체의 브랜치와 경로를 안 적는다',
    () => {
      const nested = join(repo.root, 'worktrees', 'nested');
      repo.git('worktree', 'add', '-q', '-b', 'nested', nested);
      const session = recordWithoutBranch(nested);

      recordExecutionOutcome(session, repo.root);

      expect(recordOf(session.sessionId)).toMatchObject({ worktreePath: nested });
      expect(recordOf(session.sessionId)).not.toHaveProperty('branch');
    },
    TEST_TIMEOUT_MS,
  );
});
