import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Decision } from '#core/core/decision.js';
import type { AcCheckCommand } from '#core/core/types.js';
import { commandRecordsPath } from '#engine/execute/command-trust/approvals.js';
import {
  listPendingCommands,
  pendingCommandDecision,
  pendingCommandsPath,
  syncPendingCommands,
} from '#engine/execute/command-trust/pending.js';
import { orderOfDecision } from '#conductor/conductor/decisions.js';
import {
  type HumanEyeCheckInput,
  listHumanEyeChecks,
  upsertHumanEyeCheck,
} from '#engine/execute/human-eye-pending.js';
import {
  answerBlockedTask,
  type BlockedTaskInput,
  blockedTasksPath,
  listBlockedTasks,
  replaceBlockedTasks,
} from '#engine/execute/blocked-task-pending.js';
import { runGit } from '#core/utils/git.js';
import {
  createRepo,
  type FixtureRepo,
  PNPM_PACKAGE_JSON,
} from '../../../packages/engine/tests/unit/execute/command-trust/fixture-repo.js';
import { executeInputSchema } from '../../../src/mcp/schemas.js';
import {
  cleanupContractEnvs,
  conductor,
  contractEnv,
  gestalt,
  skipDailyArchive,
  type ContractEnv,
} from '../../helpers/conductor-contract.js';
import {
  createExecuteFixture,
  type ExecuteFixture,
  makeSpec,
  makeTask,
} from '../../helpers/execute-fixture.js';

const TICK = ['tick', '--force', '--no-pr-watch', '--no-queue'];
const SMOKE = './scripts/smoke.sh';
const DEPLOY = 'curl https://example.com/health';
const RECOVERY = /다음 평가나 배포 뒤 확인이 이 파일을 옆에 옮겨 두고 목록을 새로 만들어요/;

/** 컨덕터 주문이 하나도 없는 저장소에서 `~/.gestalt` 대기 목록의 결정을 띄우고 답하는 계약 */
describe('컨덕터의 명령 승인 결정', { timeout: 30_000 }, () => {
  let env: ContractEnv;
  let repo: FixtureRepo;
  let previousHome: string | undefined;

  beforeEach(() => {
    previousHome = process.env['GESTALT_HOME'];
    useEnv();
    repo = createRepo({ 'package.json': PNPM_PACKAGE_JSON, 'pnpm-lock.yaml': '' });
    repo.commit('init');
  });

  afterEach(() => {
    repo.cleanup();
    cleanupContractEnvs();
    if (previousHome === undefined) delete process.env['GESTALT_HOME'];
    else process.env['GESTALT_HOME'] = previousHome;
  });

  /** 새 임시 홈과 컨덕터 저장소로 바꾼다. 테스트가 직접 부르는 함수도 같은 홈을 본다 */
  function useEnv(): void {
    env = contractEnv();
    skipDailyArchive(env, new Date());
    process.env['GESTALT_HOME'] = env.home;
  }

  function addPending(command: string, acId = 'AC-1'): string {
    const [item] = syncPendingCommands(repo.root, {
      add: [{ command, acId, sessionId: 's1', segments: [command], riskPatterns: [] }],
      settled: [],
    });
    return item!.id;
  }

  async function tickDecisions(): Promise<Decision[] | undefined> {
    const r = await conductor(env, [...TICK, '--json']);
    expect(r).toMatchObject({ status: 0, stderr: '' });
    return (JSON.parse(r.stdout) as { decisions?: Decision[] }).decisions;
  }

  /** 시각만 다르고 나머지가 같은지 보려고 두 파일을 읽어 시각을 지운다 */
  function trustState(): unknown {
    const records = JSON.parse(
      readFileSync(commandRecordsPath(), 'utf-8').replace(
        /"decidedAt": "[^"]+"/g,
        '"decidedAt": "<시각>"',
      ),
    ) as unknown;
    return { records, pending: listPendingCommands() };
  }

  it('주문이 없어도 대기 항목마다 owner 없는 결정을 싣고 여러 번 돌려도 id가 같다', async () => {
    const ids = [addPending(SMOKE), addPending(DEPLOY, 'AC-2')];
    const first = await tickDecisions();
    expect(first).toEqual(listPendingCommands().map(pendingCommandDecision));
    expect(first!.map((d) => [d.id, d.kind, d.owner])).toEqual(
      ids.map((id) => [id, 'command-approval', null]),
    );
    expect(await tickDecisions()).toEqual(first);
  });

  it('사람이 읽는 출력은 결정마다 질문과 답하는 명령을 한 줄로 낸다', async () => {
    const id = addPending(SMOKE);
    const { stdout } = await conductor(env, TICK);
    const line = stdout.split('\n').find((l) => l.startsWith('결정: '))!;
    expect(line).toContain(SMOKE);
    expect(line).toContain(`gestalt conductor decision resolve ${id} --approve`);
  });

  it('감시 간격 안이라 건너뛴 tick에도 결정을 싣는다', async () => {
    await conductor(env, TICK);
    const id = addPending(SMOKE);
    const r = await conductor(env, ['tick', '--no-pr-watch', '--no-queue', '--json']);
    expect(JSON.parse(r.stdout)).toMatchObject({ skipped: true, decisions: [{ id }] });
    const text = await conductor(env, ['tick', '--no-pr-watch', '--no-queue']);
    expect(text.stdout).toContain('건너뛰었어요');
    expect(text.stdout).toContain(`결정: ${id}`);
  });

  it('기다리는 게 없으면 decisions 칸을 안 만든다', async () => {
    expect(await tickDecisions()).toBeUndefined();
  });

  it.each([
    ['approve', 'approved'],
    ['reject', 'rejected'],
  ])('컨덕터의 %s는 gestalt commands와 같은 상태를 남긴다', async (answer, outcome) => {
    const cliId = addPending(SMOKE);
    const cli = await gestalt(env, ['commands', answer, cliId]);
    expect(cli.status).toBe(0);
    const expected = trustState();

    useEnv();
    const id = addPending(SMOKE);
    const r = await conductor(env, ['decision', 'resolve', id, `--${answer}`, '--json']);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({
      id,
      outcome,
      repo: realpathSync(repo.root),
      command: SMOKE,
      ...(answer === 'approve' ? { exact: false } : {}),
    });
    expect(trustState()).toEqual(expected);
    expect(await tickDecisions()).toBeUndefined();
  });

  it.each(['approve', 'reject'])(
    'CLI가 먼저 %s한 결정은 다음 tick에서 빠지고 늦은 답은 기록을 안 바꾼다',
    async (answer) => {
      const id = addPending(SMOKE);
      const other = addPending(DEPLOY);
      await gestalt(env, ['commands', answer, id]);
      expect((await tickDecisions())!.map((d) => d.id)).toEqual([other]);

      const before = trustState();
      const late = answer === 'approve' ? '--reject' : '--approve';
      const json = await conductor(env, ['decision', 'resolve', id, late, '--json']);
      expect(json.status).toBe(0);
      expect(JSON.parse(json.stdout)).toEqual({ id, outcome: 'not-pending' });
      const text = await conductor(env, ['decision', 'resolve', id, late]);
      expect(text).toMatchObject({ status: 0, stderr: '' });
      expect(text.stdout).toContain('이미 처리된 결정');
      expect(trustState()).toEqual(before);
    },
  );

  it.each([[[]], [['--approve', '--reject']]])(
    '답이 하나가 아니면 거절하고 항목을 남긴다: %j',
    async (flags) => {
      const id = addPending(SMOKE);
      const r = await conductor(env, ['decision', 'resolve', id, ...flags]);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('--approve, --reject, --choose, --discard 중 하나만');
      expect(listPendingCommands()).toHaveLength(1);
    },
  );

  it.each([
    ['approve', SMOKE, '이 레포에서 이 명령을 믿어요'],
    ['approve', DEPLOY, '이 레포에서 글자까지 똑같은 명령만 믿어요'],
    ['reject', SMOKE, '이름이 겹치는 다른 명령도 승인받기 전에는 안 돌려요'],
    ['reject', '$CMD', '다른 명령도 모두 승인받기 전에는 안 돌리고'],
  ])('%s %s의 범위를 gestalt commands와 같은 문장으로 알린다', async (answer, command, scope) => {
    const cli = await gestalt(env, ['commands', answer, addPending(command)]);
    const note = cli.stdout.trimEnd().split('\n').at(-1)!;
    expect(note).toContain(scope);

    useEnv();
    const id = addPending(command);
    const decision = (await tickDecisions())![0]!;
    expect(decision.question).toContain(note);
    const r = await conductor(env, ['decision', 'resolve', id, `--${answer}`]);
    expect(r.stdout.trimEnd().split('\n')).toEqual([
      `${id}를 ${answer === 'approve' ? '승인' : '거절'}했어요: ${command} (${realpathSync(repo.root)})`,
      note,
    ]);
  });

  it.each<[string, (path: string) => void, RegExp]>([
    ['읽기가 실패하면', (path) => mkdirSync(path, { recursive: true }), /EISDIR/],
    ['JSON이 깨졌으면', (path) => writeFileSync(path, '{broken'), RECOVERY],
    ['모르는 버전이면', (path) => writeFileSync(path, '{"version":2,"items":[]}'), RECOVERY],
  ])(
    '대기 목록 %s tick과 wait는 끝까지 돌고 못 읽었다고 알린다',
    async (_name, breakFile, detail) => {
      mkdirSync(dirname(pendingCommandsPath()), { recursive: true });
      breakFile(pendingCommandsPath());
      const warning = '승인을 기다리는 명령 목록을 못 읽었어요';

      const json = await conductor(env, [...TICK, '--json']);
      expect(json.status).toBe(0);
      const report = JSON.parse(json.stdout) as { warnings: string[]; decisions?: unknown };
      expect(report.warnings).toEqual([expect.stringContaining(warning)]);
      expect(report.warnings[0]).toMatch(detail);
      expect(report.decisions).toBeUndefined();

      // 건너뛴 tick의 사람용 출력에서도 빠지면 기다리는 결정이 없는 것처럼 보인다
      const skipped = await conductor(env, ['tick', '--no-pr-watch', '--no-queue']);
      expect(skipped).toMatchObject({ status: 0 });
      expect(skipped.stdout).toContain('건너뛰었어요');
      expect(skipped.stdout).toContain(`경고: ${warning}`);

      const wait = await conductor(env, ['wait', '--no-pr-watch', '--no-queue', '--json']);
      expect(wait.status).toBe(0);
      expect(JSON.parse(wait.stdout)).toMatchObject({ reason: 'attention', reasons: ['warnings'] });
    },
  );

  it('이미 보여 준 결정은 대기 목록을 못 읽은 wait가 끼어도 복구된 뒤 다시 깨우지 않는다', async () => {
    addPending(SMOKE);
    const pending = readFileSync(pendingCommandsPath(), 'utf-8');
    const wait = async () => {
      const args = ['wait', '--no-pr-watch', '--no-queue', '--max-wait-sec', '1', '--json'];
      return JSON.parse((await conductor(env, args)).stdout) as unknown;
    };
    expect(await wait()).toMatchObject({ reasons: ['decisions'] });
    writeFileSync(pendingCommandsPath(), '{broken');
    expect(await wait()).toMatchObject({ reasons: ['warnings'] });
    writeFileSync(pendingCommandsPath(), pending);
    expect(await wait()).toMatchObject({ reason: 'timeout' });
  });

  it('대기 목록이 깨졌으면 답하는 명령도 복구 안내를 함께 낸다', async () => {
    const id = addPending(SMOKE);
    writeFileSync(pendingCommandsPath(), '{broken');
    const r = await conductor(env, ['decision', 'resolve', id, '--approve']);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(RECOVERY);
  });

  describe('사람 확인', () => {
    function addCheck(over: Partial<HumanEyeCheckInput> = {}): string {
      return upsertHumanEyeCheck({
        sessionId: 's1',
        repoRoot: repo.root,
        worktreePath: repo.root,
        acIds: ['AC-2'],
        criteria: ['버튼 색이 시안과 같다'],
        requestedAt: '2026-11-01T00:00:00.000Z',
        ...over,
      }).id;
    }

    it('명령 승인과 함께 나오고 주문이 없으면 owner가 null이다', async () => {
      const command = addPending(SMOKE);
      const eye = addCheck();
      expect((await tickDecisions())!.map((d) => [d.id, d.kind, d.owner])).toEqual([
        [command, 'command-approval', null],
        [eye, 'human-eye-check', null],
      ]);
    });

    it.each([
      ['approve', 'approved'],
      ['reject', 'rejected'],
    ])('--%s는 답과 그때의 커밋을 남기고 명령 승인 파일은 안 바꾼다', async (flag, answer) => {
      addPending(SMOKE);
      const before = readFileSync(pendingCommandsPath(), 'utf-8');
      const eye = addCheck();
      const r = await conductor(env, ['decision', 'resolve', eye, `--${flag}`, '--json']);
      expect(r.status).toBe(0);
      const head = runGit(repo.root, ['rev-parse', 'HEAD']).trim();
      expect(listHumanEyeChecks()).toMatchObject([{ id: eye, answer, confirmedCommit: head }]);
      expect(readFileSync(pendingCommandsPath(), 'utf-8')).toBe(before);
      expect((await tickDecisions())!.map((d) => d.kind)).toEqual(['command-approval']);
    });

    it('repoPaths에 없는 레포는 origin 주소와 브랜치로 주문을 찾는다', () => {
      runGit(repo.root, ['remote', 'add', 'origin', 'git@github.com:acme/app.git']);
      addCheck({ branch: 'feat/a' });
      const [item] = listHumanEyeChecks();
      const place = { startedAt: '2026-11-01T00:00:00.000Z', branch: 'feat/a' };
      expect(
        orderOfDecision(item!, [
          { ...place, orderId: 'ord-other', repo: 'acme/other' },
          { ...place, orderId: 'ord-1', repo: 'acme/app' },
        ]),
      ).toBe('ord-1');
    });
  });

  describe('막힌 태스크', () => {
    function addBlocked(over: Partial<BlockedTaskInput> = {}): string {
      const input: BlockedTaskInput = {
        id: 'block-000000000001',
        sessionId: 's1',
        repoRoot: repo.root,
        worktreePath: repo.root,
        taskId: 'task-0',
        title: '로그인 화면',
        failures: 3,
        reason: '포트가 이미 쓰이고 있다',
        blockedAt: '2026-12-01T00:00:00.000Z',
        ...over,
      };
      replaceBlockedTasks(input.sessionId, [input]);
      return input.id;
    }

    const resolveWith = (id: string, ...flags: string[]) =>
      conductor(env, ['decision', 'resolve', id, ...flags]);

    it('다른 결정과 함께 나오고 답하는 명령을 사람용 출력에 적는다', async () => {
      const command = addPending(SMOKE);
      const id = addBlocked();
      expect((await tickDecisions())!.map((d) => [d.id, d.kind, d.owner])).toEqual([
        [command, 'command-approval', null],
        [id, 'blocked-task', null],
      ]);
      const text = await conductor(env, TICK);
      expect(text.stdout).toContain('막힌 태스크');
      expect(text.stdout).toContain('--choose <retry|manual|skip|abort>');
    });

    it.each(['retry', 'manual', 'skip', 'abort'])(
      '--choose %s는 답만 적고 다음 tick에서 뺀다',
      async (choice) => {
        const id = addBlocked();
        const r = await resolveWith(id, '--choose', choice, '--json');
        expect(r.status).toBe(0);
        expect(JSON.parse(r.stdout)).toMatchObject({
          id,
          outcome: 'answered',
          choice,
          sessionId: 's1',
          taskId: 'task-0',
        });
        expect(listBlockedTasks()).toMatchObject([
          { id, answer: choice, answeredFrom: realpathSync(env.cwd) },
        ]);
        expect(await tickDecisions()).toBeUndefined();
      },
    );

    it.each<[string, string[]]>([
      ['승인', ['--approve']],
      ['거절', ['--reject']],
      ['없는 선택지', ['--choose', 'later']],
      ['두 가지 답', ['--choose', 'retry', '--discard']],
    ])('%s으로 답하면 거절하고 항목을 남긴다', async (_name, flags) => {
      const id = addBlocked();
      expect((await resolveWith(id, ...flags)).status).toBe(1);
      expect(listBlockedTasks({ unansweredOnly: true }).map((i) => i.id)).toEqual([id]);
    });

    it.each([['--choose', 'skip'], ['--discard']])(
      '워커 세션이 %s로 답하면 거절하고 항목을 그대로 둔다',
      async (...flags) => {
        const id = addBlocked();
        const r = await conductor(env, ['decision', 'resolve', id, ...flags], {
          GESTALT_CONDUCTOR_WORKER_ID: 'w-1',
        });
        expect(r.status).not.toBe(0);
        expect(r.stdout + r.stderr).toContain('w-1');
        expect(listBlockedTasks({ unansweredOnly: true }).map((i) => i.id)).toEqual([id]);
      },
    );

    it('--choose는 막힌 태스크가 아닌 결정에 안 먹힌다', async () => {
      const id = addPending(SMOKE);
      expect((await resolveWith(id, '--choose', 'skip')).status).toBe(1);
      expect(listPendingCommands()).toHaveLength(1);
    });

    it('이미 답한 막힘에 늦게 온 답은 앞 답을 안 바꾼다', async () => {
      const id = addBlocked();
      answerBlockedTask(id, 'skip', { answeredAt: '2026-12-01T01:00:00.000Z' });
      const late = await resolveWith(id, '--choose', 'abort', '--json');
      expect(late.status).toBe(0);
      expect(JSON.parse(late.stdout)).toEqual({ id, outcome: 'not-pending' });
      expect(listBlockedTasks()).toMatchObject([{ id, answer: 'skip' }]);
    });

    it('--discard는 다시 부를 일이 없는 세션의 항목을 지운다', async () => {
      const id = addBlocked();
      expect((await resolveWith(id, '--discard')).status).toBe(0);
      expect(listBlockedTasks()).toEqual([]);
    });

    it('목록이 깨지면 경고를 싣고 다른 결정은 그대로 띄운다', async () => {
      const command = addPending(SMOKE);
      addBlocked();
      writeFileSync(blockedTasksPath(), '{broken');
      const r = await conductor(env, [...TICK, '--json']);
      const report = JSON.parse(r.stdout) as { warnings: string[]; decisions: Decision[] };
      expect(report.warnings).toEqual([expect.stringContaining('막힌 태스크 목록')]);
      expect(report.decisions.map((d) => d.id)).toEqual([command]);
    });
  });

  describe('컨덕터 없이 돌린 execute', () => {
    let fx: ExecuteFixture;
    beforeEach(() => {
      fx = createExecuteFixture('conductor-decisions');
    });
    afterEach(() => fx.close());

    async function evaluate(): Promise<AcCheckCommand[]> {
      const spec = makeSpec([
        {
          criterion: '스모크 검사',
          verifyBy: 'command',
          check: { run: SMOKE, judge: 'exit-code' },
        },
      ]);
      const { sessionId } = fx.plannedSession([makeTask('task-0', [], 0)], spec, repo.root);
      const started = fx.engine.startExecution(
        sessionId,
        await fx.engine.captureBaseline(sessionId, repo.root),
      );
      if (!started.ok) throw started.error;
      const reply = await fx.call<{ structuralContext: { acChecks: AcCheckCommand[] } }>(
        executeInputSchema.parse({ action: 'evaluate', sessionId, cwd: repo.root }),
      );
      return reply.structuralContext.acChecks;
    }

    it('평가가 올린 명령을 tick이 띄우고 승인하면 다음 평가가 종료 코드 검사로 요청한다', async () => {
      expect(await evaluate()).toEqual([]);
      const decisions = await tickDecisions();
      expect(decisions).toHaveLength(1);
      await conductor(env, ['decision', 'resolve', decisions![0]!.id, '--approve']);
      expect(await evaluate()).toEqual([{ acId: 'AC-1', run: SMOKE, judge: 'exit-code' }]);
      expect(await tickDecisions()).toBeUndefined();
    });

    it('거절하면 다음 평가에서도 검사를 요청하지 않고 결정도 다시 안 뜬다', async () => {
      await evaluate();
      const [decision] = (await tickDecisions())!;
      await conductor(env, ['decision', 'resolve', decision!.id, '--reject']);
      expect(await evaluate()).toEqual([]);
      expect(await tickDecisions()).toBeUndefined();
    });
  });
});
