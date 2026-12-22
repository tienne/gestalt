import { mkdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Decision } from '#core/core/decision.js';
import type { AcCheckCommand } from '#core/core/types.js';
import { commandRecordsPath } from '#engine/execute/command-trust/approvals.js';
import {
  listPendingCommands,
  pendingCommandDecision,
  syncPendingCommands,
} from '#engine/execute/command-trust/pending.js';
import {
  createRepo,
  type FixtureRepo,
  PNPM_PACKAGE_JSON,
} from '../../../packages/engine/tests/unit/execute/command-trust/fixture-repo.js';
import { executeInputSchema } from '../../../src/mcp/schemas.js';
import { runCli } from '../../helpers/cli.js';
import {
  cleanupContractEnvs,
  conductor,
  contractEnv,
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
  });

  it('기다리는 게 없으면 decisions 칸을 안 만든다', async () => {
    expect(await tickDecisions()).toBeUndefined();
  });

  it.each([
    ['approve', 'approved'],
    ['reject', 'rejected'],
  ])('컨덕터의 %s는 gestalt commands와 같은 상태를 남긴다', async (answer, outcome) => {
    const cliId = addPending(SMOKE);
    const cli = await runCli(['commands', answer, cliId], { cwd: env.cwd });
    expect(cli.status).toBe(0);
    const expected = trustState();

    useEnv();
    const id = addPending(SMOKE);
    const r = await conductor(env, ['decision', 'resolve', id, `--${answer}`, '--json']);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ id, outcome, command: SMOKE });
    expect(trustState()).toEqual(expected);
    expect(await tickDecisions()).toBeUndefined();
  });

  it.each(['approve', 'reject'])(
    'CLI가 먼저 %s한 결정은 다음 tick에서 빠지고 늦은 답은 기록을 안 바꾼다',
    async (answer) => {
      const id = addPending(SMOKE);
      const other = addPending(DEPLOY);
      await runCli(['commands', answer, id], { cwd: env.cwd });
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
      expect(r.stderr).toContain('--approve, --reject 중 하나만');
      expect(listPendingCommands()).toHaveLength(1);
    },
  );

  it('대기 목록을 못 읽어도 tick은 끝나고 경고로 알린다', async () => {
    // 파일 자리에 디렉토리가 있으면 읽기가 EISDIR로 던진다
    mkdirSync(`${env.home}/.gestalt/command-trust/pending.json`, { recursive: true });
    const r = await conductor(env, [...TICK, '--json']);
    expect(r.status).toBe(0);
    const report = JSON.parse(r.stdout) as { warnings: string[]; decisions?: unknown };
    expect(report.warnings).toEqual([expect.stringContaining('못 읽었어요')]);
    expect(report.decisions).toBeUndefined();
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
