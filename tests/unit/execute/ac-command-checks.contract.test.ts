import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Decision } from '#core/core/decision.js';
import type {
  AcceptanceCriterionInput,
  AcCheckCommand,
  AcCheckRun,
  BaselineSkipReason,
  EvaluationResult,
  StructuralCommandResult,
} from '#core/core/types.js';
import { approveCommand } from '#engine/execute/command-trust/approvals.js';
import {
  approvePendingCommand,
  listPendingCommands,
  rejectPendingCommand,
} from '#engine/execute/command-trust/pending.js';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { ExecuteSessionManager } from '#engine/execute/session.js';
import {
  createRepo,
  type FixtureRepo,
  git,
  PNPM_PACKAGE_JSON,
} from '../../../packages/engine/tests/unit/execute/command-trust/fixture-repo.js';
import { executeInputSchema, type ExecuteInput } from '../../../src/mcp/schemas.js';
import {
  createExecuteFixture,
  type ExecuteFixture,
  makeSpec,
  makeTask,
} from '../../helpers/execute-fixture.js';

interface Reply {
  status?: string;
  error?: string;
  stage?: string;
  message?: string;
  hint?: string;
  terminationReason?: string;
  evolveContext?: { evolvePrompt: string };
  nextAction?: string;
  structuralContext?: {
    commands: { name: string; command: string }[];
    acChecks: AcCheckCommand[];
    acCheckCwd?: string;
    downgradedAcs?: AcCheckRun[];
  };
  contextualContext?: {
    evaluatePrompt: string;
    humanChecks?: { acId: string; run: string; exitCode: number; output: string }[];
  };
  evaluationResult?: EvaluationResult;
  acCheckRuns?: AcCheckRun[];
  decisions?: Decision[];
  impactedTaskIds?: string[];
}

const TRUSTED = 'pnpm build';
const UNKNOWN = './scripts/smoke.sh';

function commandAc(
  run: string,
  judge: 'exit-code' | 'human' = 'exit-code',
): AcceptanceCriterionInput {
  return { criterion: `${run} 검사`, verifyBy: 'command', check: { run, judge } };
}

describe('command AC 판정', { timeout: 30_000 }, () => {
  let repo: FixtureRepo;
  let fx: ExecuteFixture;
  let home: string;
  let previousHome: string | undefined;

  beforeEach(() => {
    previousHome = process.env['GESTALT_HOME'];
    home = resolve('.gestalt-test', `ac-checks-${randomUUID()}`);
    mkdirSync(home, { recursive: true });
    process.env['GESTALT_HOME'] = home;
    repo = createRepo({ 'package.json': PNPM_PACKAGE_JSON, 'pnpm-lock.yaml': '' });
    git(repo.root, 'remote', 'add', 'origin', 'https://github.com/acme/fixture.git');
    repo.commit('init');
    fx = createExecuteFixture('ac-checks');
  });

  afterEach(() => {
    fx.close();
    repo.cleanup();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env['GESTALT_HOME'];
    else process.env['GESTALT_HOME'] = previousHome;
  });

  /** 서버가 받는 것처럼 스키마를 거쳐 부른다. 스키마에 없는 칸은 여기서 버려진다 */
  function call(input: Record<string, unknown> & { action: ExecuteInput['action'] }) {
    return fx.call<Reply>(executeInputSchema.parse(input));
  }

  async function executing(acs: AcceptanceCriterionInput[], skipped?: BaselineSkipReason) {
    const tasks = acs.map((_, i) => makeTask(`task-${i}`, [], i));
    const { sessionId, spec } = fx.plannedSession(tasks, makeSpec(acs), repo.root);
    const capture = skipped
      ? { repoRoot: repo.root, skipped }
      : await fx.engine.captureBaseline(sessionId, repo.root);
    const started = fx.engine.startExecution(sessionId, capture);
    if (!started.ok) throw started.error;
    return { sessionId, spec };
  }

  function evaluate(sessionId: string, humanPresent?: boolean) {
    return call({
      action: 'evaluate',
      sessionId,
      cwd: repo.root,
      ...(humanPresent === undefined ? {} : { humanPresent }),
    });
  }

  function structural(
    reply: Reply,
    acChecks: { acId: string; run: string; exitCode: number; output: string }[],
  ) {
    const commands: StructuralCommandResult[] = reply.structuralContext!.commands.map((c) => ({
      name: c.name as StructuralCommandResult['name'],
      command: c.command,
      exitCode: 0,
      output: 'ok',
    }));
    return { commands, allPassed: true, acChecks };
  }

  function reported(reply: Reply, exitCodes: Record<string, number> = {}) {
    return reply.structuralContext!.acChecks.map(({ acId, run }) => ({
      acId,
      run,
      exitCode: exitCodes[acId] ?? 0,
      output: `${acId} 출력`,
    }));
  }

  function verdict(count: number, overallScore = 1): EvaluationResult {
    return {
      verifications: Array.from({ length: count }, (_, acIndex) => ({
        acIndex,
        satisfied: true,
        evidence: '확인함',
        gaps: [],
      })),
      overallScore,
      goalAlignment: 1,
      recommendations: [],
    };
  }

  /** 평가를 끝까지 돌리고 완료 응답을 돌려준다 */
  async function finish(
    sessionId: string,
    first: Reply,
    exitCodes?: Record<string, number>,
    overallScore?: number,
  ) {
    const second = await call({
      action: 'evaluate',
      sessionId,
      structuralResult: structural(first, reported(first, exitCodes)),
    });
    expect(second.stage).toBe('contextual');
    const count = fx.engine.getSession(sessionId).spec.acceptanceCriteria.length;
    return call({
      action: 'evaluate',
      sessionId,
      cwd: repo.root,
      evaluationResult: verdict(count, overallScore),
    });
  }

  const runs = (sessionId: string) => fx.engine.getSession(sessionId).acCheckRuns!;

  it('믿는 명령은 acChecks에 싣고 종료 코드로 판정해 AC id와 기록한다', async () => {
    const { sessionId } = await executing([commandAc(TRUSTED), commandAc('pnpm test'), '수동 AC']);
    const first = await evaluate(sessionId);
    expect(first.structuralContext!.acChecks).toEqual([
      { acId: 'AC-1', run: TRUSTED, judge: 'exit-code' },
      { acId: 'AC-2', run: 'pnpm test', judge: 'exit-code' },
    ]);
    expect(first.structuralContext!.acCheckCwd).toBeTruthy();
    expect(first.structuralContext).not.toHaveProperty('downgradedAcs');

    const done = await finish(sessionId, first, { 'AC-2': 1 });
    expect(done.acCheckRuns).toEqual([
      {
        acId: 'AC-1',
        run: TRUSTED,
        effectiveVerifyBy: 'command',
        judgedBy: 'exit-code',
        exitCode: 0,
        result: 'passed',
      },
      {
        acId: 'AC-2',
        run: 'pnpm test',
        effectiveVerifyBy: 'command',
        judgedBy: 'exit-code',
        exitCode: 1,
        result: 'failed',
      },
    ]);
    expect(done).not.toHaveProperty('decisions');
  });

  it('종료 코드로 실패한 AC는 호스트가 통과라고 해도 실패로 남고 점수가 내려간다', async () => {
    const { sessionId } = await executing([commandAc(TRUSTED), '수동 AC']);
    const done = await finish(sessionId, await evaluate(sessionId), { 'AC-1': 2 });
    expect(done.evaluationResult!.verifications[0]).toMatchObject({ satisfied: false });
    expect(done.evaluationResult!.verifications[0]!.gaps[0]).toContain('exit 2');
    expect(done.evaluationResult!.verifications[1]).toMatchObject({ satisfied: true });
    expect(done.evaluationResult!.overallScore).toBe(0.5);
    expect(done.evaluationResult!.scoreAdjustment).toEqual({
      reportedScore: 1,
      appliedScore: 0.5,
      overriddenAcIds: ['AC-1'],
    });
    expect(done.nextAction).toBe('evolve');
  });

  it.each([
    ['빠뜨린', () => []],
    ['바꾼', () => [{ acId: 'AC-1', run: 'true', exitCode: 0, output: '' }]],
    [
      '요청하지 않은',
      () => [
        { acId: 'AC-1', run: TRUSTED, exitCode: 0, output: '' },
        { acId: 'AC-2', run: UNKNOWN, exitCode: 0, output: '' },
      ],
    ],
    [
      '두 번 보고한',
      () => [
        { acId: 'AC-1', run: TRUSTED, exitCode: 1, output: '' },
        { acId: 'AC-1', run: TRUSTED, exitCode: 0, output: '' },
      ],
    ],
  ])('명령을 %s 보고는 거절하고 단계를 넘기지 않는다', async (_name, acChecks) => {
    const { sessionId } = await executing([commandAc(TRUSTED), commandAc(UNKNOWN)]);
    const first = await evaluate(sessionId);
    const rejected = await call({
      action: 'evaluate',
      sessionId,
      structuralResult: structural(first, acChecks()),
    });
    expect(rejected.error).toContain('Submitted acChecks do not match the requested ones');
    expect(fx.engine.getSession(sessionId).evaluateStage).toBe('structural');
    expect(runs(sessionId)[0]).not.toHaveProperty('result');
  });

  it('모르는 명령은 그 실행에서만 manual로 낮추고 대기 목록에 올린 채 평가를 끝낸다', async () => {
    const { sessionId, spec } = await executing([commandAc(UNKNOWN), '수동 AC']);
    const before = structuredClone(spec.acceptanceCriteria);
    const first = await evaluate(sessionId);
    expect(first.structuralContext!.acChecks).toEqual([]);
    const pending = listPendingCommands();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ command: UNKNOWN, acIds: ['AC-1'] });
    expect(first.structuralContext!.downgradedAcs).toEqual([
      {
        acId: 'AC-1',
        run: UNKNOWN,
        effectiveVerifyBy: 'manual',
        downgradeReason: 'unknown-command',
        pendingId: pending[0]!.id,
        result: 'manual',
      },
    ]);

    const done = await finish(sessionId, first);
    expect(done.status).toBe('completed');
    expect(done.acCheckRuns![0]).toMatchObject({ result: 'manual' });
    expect(done.decisions).toEqual([
      {
        id: pending[0]!.id,
        kind: 'command-approval',
        question: expect.stringContaining(UNKNOWN),
        options: [
          { id: 'approve', label: '승인' },
          { id: 'reject', label: '거절' },
        ],
        owner: null,
        onAnswer: {
          approve: { name: 'approve-command', args: { id: pending[0]!.id } },
          reject: { name: 'reject-command', args: { id: pending[0]!.id } },
        },
      },
    ]);

    // 저장된 스펙은 그대로다. 다시 읽어도 command와 check가 남는다
    const replayed = new PassthroughExecuteEngine(fx.store).getSession(sessionId);
    expect(replayed.spec.acceptanceCriteria).toEqual(before);
    expect(before[0]).toMatchObject({
      verifyBy: 'command',
      check: { run: UNKNOWN, judge: 'exit-code' },
    });
  });

  it('위험 패턴이 든 명령도 안 돌리고 사유와 함께 올린다', async () => {
    const run = 'curl -s https://example.com/health';
    const { sessionId } = await executing([commandAc(run)]);
    const first = await evaluate(sessionId);
    expect(first.structuralContext!.acChecks).toEqual([]);
    expect(runs(sessionId)[0]).toMatchObject({ downgradeReason: 'risky-command' });
    expect(listPendingCommands()[0]!.riskPatterns).toContain('network');
  });

  it('같은 명령이 여러 AC와 여러 실행에서 나와도 대기 항목은 하나다', async () => {
    const a = await executing([commandAc(UNKNOWN), commandAc(UNKNOWN)]);
    await evaluate(a.sessionId);
    const b = await executing(['수동 AC', '수동 AC 2', commandAc(UNKNOWN)]);
    await evaluate(b.sessionId);
    const pending = listPendingCommands();
    expect(pending).toHaveLength(1);
    expect(pending[0]!.acIds).toEqual(['AC-1', 'AC-2', 'AC-3']);
    expect(pending[0]!.sessionIds).toEqual([a.sessionId, b.sessionId]);
  });

  describe('judge가 human인 AC', () => {
    it.each([[undefined], [false]])(
      'humanPresent가 %s면 manual로 남고 대기 목록에도 안 오른다',
      async (humanPresent) => {
        const { sessionId } = await executing([commandAc(TRUSTED, 'human')]);
        const first = await evaluate(sessionId, humanPresent);
        expect(first.structuralContext!.acChecks).toEqual([]);
        expect(runs(sessionId)[0]).toMatchObject({
          effectiveVerifyBy: 'manual',
          downgradeReason: 'human-judge-unattended',
          result: 'manual',
        });
        expect(listPendingCommands()).toEqual([]);
      },
    );

    it('배정된 워크트리에서 도는 세션은 humanPresent가 true여도 무인이다', async () => {
      const { sessionId } = await executing([commandAc(TRUSTED, 'human')]);
      fx.engine.getSession(sessionId).assignedWorktree = repo.root;
      const first = await evaluate(sessionId, true);
      expect(first.error).toBeUndefined();
      expect(first.structuralContext!.acChecks).toEqual([]);
      expect(runs(sessionId)[0]).toMatchObject({ downgradeReason: 'human-judge-unattended' });
    });

    it.each([
      [true, 1, 'passed'],
      [false, 0, 'failed'],
    ])('사람이 %s로 답하면 종료 코드 %i과 무관하게 %s다', async (passed, exitCode, result) => {
      const { sessionId } = await executing([commandAc(TRUSTED, 'human')]);
      const first = await evaluate(sessionId, true);
      expect(first.structuralContext!.acChecks).toEqual([
        { acId: 'AC-1', run: TRUSTED, judge: 'human' },
      ]);
      const second = await call({
        action: 'evaluate',
        sessionId,
        structuralResult: structural(first, reported(first, { 'AC-1': exitCode })),
      });
      expect(second.contextualContext!.humanChecks).toEqual([
        expect.objectContaining({ acId: 'AC-1', run: TRUSTED, exitCode, output: 'AC-1 출력' }),
      ]);
      expect(second.message).toContain('humanVerdicts');
      expect(runs(sessionId)[0]).not.toHaveProperty('result');

      const missing = await call({
        action: 'evaluate',
        sessionId,
        evaluationResult: verdict(1),
      });
      expect(missing.error).toContain('AC-1: missing human verdict');
      const alone = await call({
        action: 'evaluate',
        sessionId,
        humanVerdicts: [{ acId: 'AC-1', passed }],
      });
      expect(alone.error).toContain('together with evaluationResult');

      const done = await call({
        action: 'evaluate',
        sessionId,
        evaluationResult: verdict(1),
        humanVerdicts: [{ acId: 'AC-1', passed }],
      });
      expect(done.acCheckRuns![0]).toMatchObject({ exitCode, result });
      expect(done.evaluationResult!.verifications[0]!.satisfied).toBe(passed);
    });

    it('기다리지 않는 AC의 판정을 내면 거절한다', async () => {
      const { sessionId } = await executing([commandAc(TRUSTED)]);
      const first = await evaluate(sessionId, true);
      await call({
        action: 'evaluate',
        sessionId,
        structuralResult: structural(first, reported(first, { 'AC-1': 1 })),
      });
      const res = await call({
        action: 'evaluate',
        sessionId,
        evaluationResult: verdict(1),
        humanVerdicts: [{ acId: 'AC-1', passed: true }],
      });
      expect(res.error).toContain('AC-1: not waiting for a human verdict');
      expect(runs(sessionId)[0]).toMatchObject({ result: 'failed' });
    });
  });

  it('승인한 뒤 같은 스펙으로 다시 평가하면 acChecks에 실려 종료 코드로 판정한다', async () => {
    const acs = [commandAc(UNKNOWN)];
    await evaluate((await executing(acs)).sessionId);
    approvePendingCommand(listPendingCommands()[0]!.id);
    expect(listPendingCommands()).toEqual([]);

    const { sessionId } = await executing(acs);
    const first = await evaluate(sessionId);
    expect(first.structuralContext!.acChecks).toEqual([
      { acId: 'AC-1', run: UNKNOWN, judge: 'exit-code' },
    ]);
    const done = await finish(sessionId, first);
    expect(done.acCheckRuns![0]).toMatchObject({ exitCode: 0, result: 'passed' });
    expect(done).not.toHaveProperty('decisions');
  });

  it('거절한 명령은 다시 평가해도 manual로 남고 다시 안 오른다', async () => {
    const acs = [commandAc(UNKNOWN)];
    await evaluate((await executing(acs)).sessionId);
    rejectPendingCommand(listPendingCommands()[0]!.id);

    const { sessionId } = await executing(acs);
    const first = await evaluate(sessionId);
    expect(first.structuralContext!.acChecks).toEqual([]);
    expect(runs(sessionId)[0]).toMatchObject({
      downgradeReason: 'rejected-command',
      result: 'manual',
    });
    expect(listPendingCommands()).toEqual([]);
  });

  describe('시작 커밋을 못 잡은 세션', () => {
    it.each<[string, (id: string) => void]>([
      ['workingTreeBaseline이 없으면', (id) => delete fx.engine.getSession(id).workingTreeBaseline],
      [
        'head가 null이면',
        (id) => {
          fx.engine.getSession(id).workingTreeBaseline!.head = null;
        },
      ],
      [
        'workingTreeBaselineSkipped면',
        (id) => {
          fx.engine.getSession(id).workingTreeBaselineSkipped = 'baseline_truncated';
        },
      ],
    ])('%s 로컬 승인 기록만 믿는다', async (_name, breakBaseline) => {
      approveCommand(repo.root, UNKNOWN);
      const { sessionId } = await executing([commandAc(TRUSTED), commandAc(UNKNOWN)]);
      breakBaseline(sessionId);
      const first = await evaluate(sessionId);
      expect(first.structuralContext!.acChecks.map((c) => c.run)).toEqual([UNKNOWN]);
      expect(runs(sessionId)[0]).toMatchObject({ downgradeReason: 'unknown-command' });
      expect(listPendingCommands().map((p) => p.command)).toEqual([TRUSTED]);
    });

    it('기준 트리를 못 잡고 시작한 세션은 다시 읽어도 같은 판정이다', async () => {
      const { sessionId } = await executing([commandAc(TRUSTED)], 'baseline_failed');
      const first = await evaluate(sessionId);
      expect(first.structuralContext!.acChecks).toEqual([]);
      const replayed = new PassthroughExecuteEngine(fx.store).getSession(sessionId);
      expect(replayed.acCheckRuns).toEqual(runs(sessionId));
    });
  });

  it('실행 중에 package.json에 더한 스크립트는 믿지 않는다', async () => {
    const { sessionId } = await executing([commandAc('pnpm smoke')]);
    repo.write('package.json', JSON.stringify({ name: 'fixture', scripts: { smoke: 'true' } }));
    repo.commit('smoke');
    const first = await evaluate(sessionId);
    expect(first.structuralContext!.acChecks).toEqual([]);
    expect(runs(sessionId)[0]).toMatchObject({ downgradeReason: 'unknown-command' });
  });

  it('다른 프로세스가 이벤트로 되살린 세션도 검사 기록이 같다', async () => {
    const { sessionId } = await executing([
      commandAc(TRUSTED),
      commandAc(UNKNOWN),
      commandAc('pnpm test', 'human'),
    ]);
    const replay = () => new PassthroughExecuteEngine(fx.store).getSession(sessionId).acCheckRuns;
    const first = await evaluate(sessionId, true);
    expect(replay()).toEqual(runs(sessionId));
    await call({
      action: 'evaluate',
      sessionId,
      structuralResult: structural(first, reported(first)),
    });
    expect(replay()).toEqual(runs(sessionId));
    expect(replay()![2]).toMatchObject({ exitCode: 0, output: 'AC-3 출력' });
    await call({
      action: 'evaluate',
      sessionId,
      evaluationResult: verdict(3),
      humanVerdicts: [{ acId: 'AC-3', passed: true }],
    });
    expect(replay()).toEqual(runs(sessionId));
    expect(replay()!.map((r) => r.result)).toEqual(['passed', 'manual', 'passed']);
  });

  it('구조 검사가 실패해 끊긴 평가도 검사 기록과 결정을 싣는다', async () => {
    const { sessionId } = await executing([commandAc(TRUSTED), commandAc(UNKNOWN)]);
    const first = await evaluate(sessionId);
    const result = structural(first, reported(first));
    result.commands[0]!.exitCode = 1;
    const res = await call({
      action: 'evaluate',
      sessionId,
      cwd: repo.root,
      structuralResult: result,
    });
    expect(res.acCheckRuns!.map((r) => r.result)).toEqual(['passed', 'manual']);
    expect(res.decisions).toHaveLength(1);
  });

  describe('성공 판정', () => {
    const TEN = [commandAc(TRUSTED), ...Array.from({ length: 9 }, (_, i) => `수동 AC ${i}`)];

    /** AC 하나를 고친 패치를 넣고 영향받은 태스크를 다시 끝낸다 */
    async function patchAndRedo(sessionId: string) {
      const patched = await call({
        action: 'evolve_patch',
        sessionId,
        specPatch: {
          acceptanceCriteria: [
            { id: 'AC-1', ...(commandAc(TRUSTED) as object), criterion: '빌드가 끝까지 된다' },
            ...TEN.slice(1).map((criterion, i) => ({ id: `AC-${i + 2}`, criterion })),
          ],
        },
      });
      expect(patched.error).toBeUndefined();
      for (const taskId of patched.impactedTaskIds!) {
        const r = fx.engine.submitReExecuteTaskResult(sessionId, {
          taskId,
          status: 'completed',
          output: 'ok',
          artifacts: [],
        });
        if (!r.ok) throw r.error;
      }
    }

    it('10개 중 하나만 검사에 실패해 점수가 0.9여도 성공이 아니고 다음 평가에서 통과하면 성공이다', async () => {
      const { sessionId } = await executing(TEN);
      const failed = await finish(sessionId, await evaluate(sessionId), { 'AC-1': 1 });
      expect(failed.evaluationResult!.overallScore).toBe(0.9);
      expect(failed.nextAction).toBe('evolve');
      expect(failed.hint).toContain(`AC-1: ${TRUSTED}`);

      const evolving = await call({ action: 'evolve', sessionId });
      expect(evolving.terminationReason).toBeUndefined();
      expect(JSON.stringify(evolving)).toContain(`exit 1로 실패했다(${TRUSTED})`);

      await patchAndRedo(sessionId);
      const passed = await finish(sessionId, await evaluate(sessionId));
      expect(passed.acCheckRuns![0]).toMatchObject({ result: 'passed' });
      expect(passed).not.toHaveProperty('nextAction');
      expect((await call({ action: 'evolve', sessionId })).terminationReason).toBe('success');
    });

    it('재평가를 시작만 하고 evolve를 불러도 앞 평가의 점수로 성공하지 않는다', async () => {
      const { sessionId } = await executing(TEN);
      await finish(sessionId, await evaluate(sessionId), { 'AC-1': 1 });
      await call({ action: 'evolve', sessionId });
      await patchAndRedo(sessionId);
      await evaluate(sessionId);
      expect(runs(sessionId)[0]).not.toHaveProperty('result');
      const res = await call({ action: 'evolve', sessionId });
      expect(res.terminationReason).not.toBe('success');
    });

    it('사람이 실패로 판정한 AC도 성공을 막는다', async () => {
      const { sessionId } = await executing([commandAc(TRUSTED, 'human'), ...TEN.slice(1)]);
      const first = await evaluate(sessionId, true);
      await call({
        action: 'evaluate',
        sessionId,
        structuralResult: structural(first, reported(first)),
      });
      const done = await call({
        action: 'evaluate',
        sessionId,
        evaluationResult: verdict(10),
        humanVerdicts: [{ acId: 'AC-1', passed: false }],
      });
      expect(done.evaluationResult!.overallScore).toBe(0.9);
      expect(done.nextAction).toBe('evolve');
      expect((await call({ action: 'evolve', sessionId })).terminationReason).toBeUndefined();
    });

    it('manual로 낮춘 명령만 있으면 막지 않는다', async () => {
      const { sessionId } = await executing([commandAc(UNKNOWN), ...TEN.slice(1)]);
      const done = await finish(sessionId, await evaluate(sessionId), {}, 0.9);
      expect(done.acCheckRuns!.map((r) => r.result)).toEqual(['manual']);
      expect(done).not.toHaveProperty('nextAction');
      expect((await call({ action: 'evolve', sessionId })).terminationReason).toBe('success');
    });

    it('검사 기록이 없던 예전 세션은 점수로만 판정한다', async () => {
      const { sessionId } = await executing(['수동 AC']);
      await finish(sessionId, await evaluate(sessionId), {}, 0.9);
      delete fx.engine.getSession(sessionId).acCheckRuns;
      expect((await call({ action: 'evolve', sessionId })).terminationReason).toBe('success');
    });
  });

  describe('패치 뒤 재평가', () => {
    const patch = {
      acceptanceCriteria: [
        { id: 'AC-1', criterion: '빌드', verifyBy: 'command', check: { run: './new-check.sh' } },
        { criterion: '새 AC', verifyBy: 'command', check: { run: './added.sh' } },
      ],
    };

    async function failedOnce(): Promise<string> {
      const { sessionId } = await executing([commandAc(TRUSTED)]);
      await finish(sessionId, await evaluate(sessionId), { 'AC-1': 1 });
      return sessionId;
    }

    async function expectRejudged(sessionId: string, impacted: string[]) {
      for (const taskId of impacted) {
        const r = fx.engine.submitReExecuteTaskResult(sessionId, {
          taskId,
          status: 'completed',
          output: 'ok',
          artifacts: [],
        });
        if (!r.ok) throw r.error;
      }
      const again = await evaluate(sessionId);
      expect(again.error).toBeUndefined();
      expect(again.structuralContext!.acChecks).toEqual([]);
      expect(
        again.structuralContext!.downgradedAcs!.map((r) => [r.acId, r.downgradeReason]),
      ).toEqual([
        ['AC-1', 'unknown-command'],
        ['AC-2', 'unknown-command'],
      ]);
      expect(listPendingCommands().map((p) => p.command)).toEqual(['./new-check.sh', './added.sh']);
    }

    it('evolve가 바꾸거나 더한 명령을 다시 판정한다', async () => {
      const sessionId = await failedOnce();
      await call({ action: 'evolve', sessionId });
      const patched = await call({ action: 'evolve_patch', sessionId, specPatch: patch });
      expect(patched.error).toBeUndefined();
      await expectRejudged(sessionId, patched.impactedTaskIds!);
    });

    it('lateral이 바꾸거나 더한 명령을 다시 판정한다', async () => {
      const sessionId = await failedOnce();
      const patched = await call({
        action: 'evolve_lateral_result',
        sessionId,
        lateralResult: { persona: 'simplicity', specPatch: patch, description: '다시 봄' },
      });
      expect(patched.error).toBeUndefined();
      await expectRejudged(sessionId, patched.impactedTaskIds!);
    });

    it('AC를 지우고 더한 뒤에도 검사 결과와 검증 기록이 같은 AC를 같은 id로 가리킨다', async () => {
      const { sessionId } = await executing([
        commandAc(TRUSTED),
        '지울 AC',
        commandAc('pnpm test'),
      ]);
      await finish(sessionId, await evaluate(sessionId), { 'AC-1': 1 });
      const keep = (id: string, run: string) => ({ id, ...(commandAc(run) as object) });
      const patched = await call({
        action: 'evolve_patch',
        sessionId,
        specPatch: {
          acceptanceCriteria: [
            keep('AC-1', TRUSTED),
            keep('AC-3', 'pnpm test'),
            { criterion: '새 AC' },
          ],
        },
      });
      expect(patched.error).toBeUndefined();
      for (const taskId of patched.impactedTaskIds!) {
        const r = fx.engine.submitReExecuteTaskResult(sessionId, {
          taskId,
          status: 'completed',
          output: 'ok',
          artifacts: [],
        });
        if (!r.ok) throw r.error;
      }

      // 실패한 AC-3의 순번은 이제 1이다. 순번을 id로 잘못 옮기면 다른 AC가 실패로 바뀐다
      const done = await finish(sessionId, await evaluate(sessionId), { 'AC-3': 1 });
      expect(done.error).toBeUndefined();
      const { verifications, scoreAdjustment } = done.evaluationResult!;
      expect(done.acCheckRuns!.map((r) => [r.acId, r.result])).toEqual([
        ['AC-1', 'passed'],
        ['AC-3', 'failed'],
      ]);
      expect(verifications.map((v) => [v.acId, v.satisfied])).toEqual([
        ['AC-1', true],
        ['AC-3', false],
        ['AC-4', true],
      ]);
      expect(scoreAdjustment!.overriddenAcIds).toEqual(['AC-3']);
    });

    describe('재실행할 태스크가 없을 때', () => {
      const constraintsOnly = { constraints: ['빌드는 5분 안에 끝난다'] };

      function patchConstraints(sessionId: string) {
        return call({ action: 'evolve_patch', sessionId, specPatch: constraintsOnly });
      }

      async function patchedAfterFailure(): Promise<string> {
        const sessionId = await failedOnce();
        await call({ action: 'evolve', sessionId });
        const patched = await patchConstraints(sessionId);
        expect(patched).toMatchObject({ impactedTaskIds: [], nextAction: 'evaluate' });
        return sessionId;
      }

      async function expectRefused(sessionId: string) {
        const patched = await patchConstraints(sessionId);
        expect(patched).toMatchObject({ status: 'patch_applied', impactedTaskIds: [] });
        expect(patched).not.toHaveProperty('nextAction');
        expect((await evaluate(sessionId)).error).toContain('Cannot start evaluation');
        const replayed = new PassthroughExecuteEngine(fx.store).startEvaluation(
          sessionId,
          repo.root,
        );
        expect(replayed.ok).toBe(false);
      }

      it('다시 평가해 검사가 통과하면 성공이다', async () => {
        const sessionId = await patchedAfterFailure();
        const passed = await finish(sessionId, await evaluate(sessionId));
        expect(passed.acCheckRuns![0]).toMatchObject({ result: 'passed' });
        expect((await call({ action: 'evolve', sessionId })).terminationReason).toBe('success');
      });

      it('다시 평가해도 검사가 실패하면 성공이 아니다', async () => {
        const sessionId = await patchedAfterFailure();
        const failed = await finish(sessionId, await evaluate(sessionId), { 'AC-1': 1 });
        expect(failed.nextAction).toBe('evolve');
        expect((await call({ action: 'evolve', sessionId })).terminationReason).not.toBe('success');
      });

      it('AC 목록을 그대로 실은 패치 뒤에도 다시 평가한다', async () => {
        const sessionId = await failedOnce();
        await call({ action: 'evolve', sessionId });
        const patched = await call({
          action: 'evolve_patch',
          sessionId,
          specPatch: {
            acceptanceCriteria: [{ id: 'AC-1', ...(commandAc(TRUSTED) as object) }],
          },
        });
        expect(patched).toMatchObject({ impactedTaskIds: [], nextAction: 'evaluate' });
        const passed = await finish(sessionId, await evaluate(sessionId));
        expect(passed.acCheckRuns![0]).toMatchObject({ result: 'passed' });
        expect((await call({ action: 'evolve', sessionId })).terminationReason).toBe('success');
      });

      it('이벤트로 다시 읽은 세션도 재평가를 받는다', async () => {
        const sessionId = await patchedAfterFailure();
        const reloaded = new PassthroughExecuteEngine(fx.store);
        const { status, evolveStage } = fx.engine.getSession(sessionId);
        expect(reloaded.getSession(sessionId)).toMatchObject({ status, evolveStage });
        const started = reloaded.startEvaluation(sessionId, repo.root);
        expect(started.ok && started.value.stage).toBe('structural');
      });

      it('패치하지 않은 completed 세션은 평가를 거절한다', async () => {
        const sessionId = await failedOnce();
        expect((await evaluate(sessionId)).error).toContain('Cannot start evaluation');
      });

      it('성공 기준을 넘긴 세션은 evolve로 닫기 전에도 닫은 뒤에도 거절한다', async () => {
        const { sessionId } = await executing([commandAc(TRUSTED)]);
        await finish(sessionId, await evaluate(sessionId));
        await expectRefused(sessionId);

        const { sessionId: closed } = await executing([commandAc(TRUSTED)]);
        await finish(closed, await evaluate(closed));
        expect((await call({ action: 'evolve', sessionId: closed })).terminationReason).toBe(
          'success',
        );
        await expectRefused(closed);
      });

      it('호출자가 그만둔 세션은 거절한다', async () => {
        const sessionId = await failedOnce();
        await call({ action: 'evolve', sessionId, terminateReason: 'caller' });
        await expectRefused(sessionId);
      });

      it('hard cap으로 끝난 세션은 거절한다', async () => {
        const sessionId = await failedOnce();
        new ExecuteSessionManager(fx.store).terminate(sessionId, 'hard_cap');
        const reloaded = new PassthroughExecuteEngine(fx.store);
        const patched = reloaded.submitSpecPatch(sessionId, constraintsOnly);
        expect(patched.ok && patched.value.impactedTaskIds).toEqual([]);
        expect(reloaded.startEvaluation(sessionId, repo.root).ok).toBe(false);
      });
    });

    it('evolve를 그만둔 응답에도 기다리는 결정이 실린다', async () => {
      const { sessionId } = await executing([commandAc(UNKNOWN), commandAc(TRUSTED)]);
      await finish(sessionId, await evaluate(sessionId), { 'AC-2': 1 });
      const res = await call({
        action: 'evolve',
        sessionId,
        cwd: repo.root,
        terminateReason: 'caller',
      });
      expect(res.status).toBe('terminated');
      expect(res.decisions).toHaveLength(1);
    });
  });
});
