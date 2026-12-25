import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readOutcomeFile } from '#core/memory/outcome/store.js';
import type { ExecutionRecord } from '#core/memory/outcome/types.js';
import type { ProjectMemory, StructuralCommand } from '#core/core/types.js';
import { answerBlockedTask, listBlockedTasks } from '#engine/execute/blocked-task-pending.js';
import { PassthroughReviewEngine } from '#engine/review/passthrough-engine.js';
import { handleReviewPassthrough } from '../../../src/mcp/tools/review-passthrough.js';
import type { ExecuteInput } from '../../../src/mcp/schemas.js';
import {
  createExecuteFixture,
  makeSpec,
  makeTask,
  type ExecuteFixture,
} from '../../helpers/execute-fixture.js';
import { cleanupFakeRepos, createFakeRepo, type FakeRepo } from '../../helpers/fake-repo.js';
import { FIXTURE_EVIDENCE } from '../../helpers/evidence.js';
import { EMBEDDING_WARMUP_TIMEOUT, warmDriftEmbedding } from '../../helpers/warm-embedding.js';

beforeAll(warmDriftEmbedding, EMBEDDING_WARMUP_TIMEOUT);

const PKG = JSON.stringify({ name: 'fixture', scripts: { lint: 'x', build: 'x', test: 'x' } });
const ALL_PERSONAS = ['multistability', 'simplicity', 'reification', 'invariance'];

describe('실행 기록', () => {
  let fx: ExecuteFixture;
  let repo: FakeRepo;
  let worktree: string;
  let extraDirs: string[];

  beforeEach(() => {
    fx = createExecuteFixture('outcome-record');
    repo = createFakeRepo({ files: { 'package.json': PKG, 'pnpm-lock.yaml': '' } });
    worktree = resolve('.gestalt-test', `outcome-wt-${randomUUID()}`);
    repo.git('worktree', 'add', '-q', '-b', 'feature', worktree);
    extraDirs = [worktree];
    vi.stubEnv('GESTALT_HOME', mkdtempSync(join(tmpdir(), 'gestalt-outcome-home-')));
    extraDirs.push(process.env['GESTALT_HOME']!);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fx.close();
    cleanupFakeRepos();
    for (const dir of extraDirs) rmSync(dir, { recursive: true, force: true });
  });

  const outcomesPath = () => join(repo.root, '.gestalt', 'outcomes.json');

  function recordOf(sessionId: string): ExecutionRecord {
    const record = readOutcomeFile(outcomesPath()).executions[sessionId];
    if (!record) throw new Error(`${sessionId} 기록이 없다`);
    return record;
  }

  /** 워크트리에서 태스크 하나를 계획하고 실행을 시작한다 */
  async function started(cwd?: string): Promise<string> {
    const { sessionId } = fx.plannedSession(
      [makeTask('task-0', [], 0)],
      makeSpec(['AC0']),
      worktree,
    );
    const res = await fx.call({ action: 'execute_start', sessionId, cwd });
    expect(res['error']).toBeUndefined();
    return sessionId;
  }

  async function finishTask(sessionId: string, cwd?: string): Promise<void> {
    mkdirSync(join(worktree, 'src'), { recursive: true });
    writeFileSync(join(worktree, 'src', 'a.ts'), 'export {};\n');
    const res = await fx.call({
      action: 'execute_task',
      sessionId,
      cwd,
      taskResult: {
        taskId: 'task-0',
        status: 'completed',
        output: 'done',
        artifacts: [join(worktree, 'src', 'a.ts')],
      },
    });
    expect(res['error']).toBeUndefined();
  }

  async function evaluated(sessionId: string, score: number, cwd?: string): Promise<void> {
    const call1 = await fx.call<{ structuralContext: { commands: StructuralCommand[] } }>({
      action: 'evaluate',
      sessionId,
      cwd,
    });
    await fx.call({
      action: 'evaluate',
      sessionId,
      cwd,
      structuralResult: {
        commands: call1.structuralContext.commands.map((c) => ({ ...c, exitCode: 0, output: '' })),
        allPassed: true,
      },
    });
    const done = await fx.call({
      action: 'evaluate',
      sessionId,
      cwd,
      evaluationResult: {
        verifications: [
          { acIndex: 0, satisfied: score > 0.8, evidence: FIXTURE_EVIDENCE, gaps: [] },
        ],
        overallScore: score,
        goalAlignment: score,
        recommendations: [],
      },
    });
    expect(done['status']).toBe('completed');
  }

  it('평가하지 않은 실행도 시작 때 기록된다', async () => {
    const sessionId = await started(worktree);

    expect(recordOf(sessionId)).toMatchObject({
      executeSessionId: sessionId,
      goal: 'Handler test goal',
      resolutionScore: 0.85,
      status: 'running',
      finalScore: null,
      evolveGenerations: 0,
      worktreePath: worktree,
      branch: 'feature',
      baselineHead: repo.head(),
      files: [],
    });
  });

  it('워크트리를 지워도 거기서 돌린 실행 기록이 남는다', async () => {
    const sessionId = await started(worktree);
    await finishTask(sessionId, worktree);
    await evaluated(sessionId, 0.95, worktree);
    expect(existsSync(join(worktree, '.gestalt', 'outcomes.json'))).toBe(false);

    repo.git('worktree', 'remove', '--force', worktree);

    expect(recordOf(sessionId)).toMatchObject({
      status: 'evaluated',
      finalScore: 0.95,
      completedTaskCount: 1,
      failedTaskCount: 0,
      files: ['src/a.ts'],
    });
  });

  it('cwd 없이 불러도 세션의 레포에 쓴다', async () => {
    const sessionId = await started();
    expect(recordOf(sessionId).status).toBe('running');

    await finishTask(sessionId);
    await evaluated(sessionId, 0.95);

    expect(recordOf(sessionId)).toMatchObject({ status: 'evaluated', worktreePath: worktree });
    const memory = JSON.parse(
      readFileSync(join(worktree, '.gestalt', 'memory.json'), 'utf-8'),
    ) as ProjectMemory;
    expect(memory.executionHistory.map((e) => e.executeSessionId)).toEqual([sessionId]);
  });

  it('evolve를 거쳐 끝난 실행은 횟수와 첫 점수, 끝난 이유까지 남는다', async () => {
    const sessionId = await started(worktree);
    await finishTask(sessionId, worktree);
    await evaluated(sessionId, 0.5, worktree);
    const cwd = worktree;
    await fx.call({ action: 'evolve', sessionId, cwd });
    const patched = await fx.call({ action: 'evolve_patch', sessionId, cwd, specPatch: {} });
    expect(patched['error']).toBeUndefined();
    const redone = await fx.call({
      action: 'evolve_re_execute',
      sessionId,
      cwd,
      reExecuteTaskResult: {
        taskId: 'task-0',
        status: 'completed',
        output: 'again',
        artifacts: [],
        noCodeChange: true,
      },
    });
    expect(redone['error']).toBeUndefined();
    await evaluated(sessionId, 0.95, worktree);
    expect(recordOf(sessionId)).toMatchObject({ status: 'evaluated', evolveGenerations: 1 });

    expect(await fx.call({ action: 'evolve', sessionId, cwd })).toMatchObject({
      status: 'terminated',
    });

    expect(recordOf(sessionId)).toMatchObject({
      status: 'terminated',
      terminationReason: 'success',
      evolveGenerations: 1,
      firstScore: 0.5,
      finalScore: 0.95,
      resolutionScore: 0.85,
    });
  });

  it('lateral이 성공으로 끝내도 기록한다', async () => {
    const sessionId = await started(worktree);
    await finishTask(sessionId, worktree);
    await evaluated(sessionId, 0.95, worktree);

    await fx.call({ action: 'evolve_lateral', sessionId, cwd: worktree });

    expect(recordOf(sessionId)).toMatchObject({
      status: 'terminated',
      terminationReason: 'success',
    });
  });

  it('사람이 게이트에서 그만두면 기록한다', async () => {
    const sessionId = await started(worktree);
    await finishTask(sessionId, worktree);
    await evaluated(sessionId, 0.4, worktree);
    fx.engine.getSession(sessionId).lateralTriedPersonas = [...ALL_PERSONAS];
    await fx.call({ action: 'evolve_lateral', sessionId, cwd: worktree });
    expect(recordOf(sessionId).status).toBe('evaluated');

    await fx.call({
      action: 'gate_resolve',
      sessionId,
      cwd: worktree,
      gateResolution: { optionId: 'abort', decision: '그만둔다', rationale: '범위 밖' },
    });

    expect(recordOf(sessionId)).toMatchObject({ status: 'terminated', finalScore: 0.4 });
    expect(recordOf(sessionId).terminationReason).not.toBeNull();
  });

  it('막힌 태스크의 답이 실행 종료면 기록한다', async () => {
    const sessionId = await started(worktree);
    for (let i = 0; i < 3; i++) {
      await fx.call({
        action: 'execute_task',
        sessionId,
        cwd: worktree,
        taskResult: { taskId: 'task-0', status: 'failed', output: `boom ${i}`, artifacts: [] },
      });
    }
    answerBlockedTask(listBlockedTasks()[0]!.id, 'abort', { answeredAt: '2099-01-01T00:00:00Z' });

    await fx.call({ action: 'status', sessionId });

    expect(recordOf(sessionId)).toMatchObject({
      status: 'terminated',
      terminationReason: 'blocked_task_abort',
      failedTaskCount: 1,
    });
  });

  it('git 레포가 아니거나 기록 파일을 못 써도 응답은 그대로다', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'gestalt-outcome-plain-'));
    extraDirs.push(plain);
    const outside = fx.plannedSession().sessionId;
    expect(
      await fx.call({ action: 'execute_start', sessionId: outside, cwd: plain }),
    ).toMatchObject({ status: 'executing' });
    expect(existsSync(join(plain, '.gestalt', 'outcomes.json'))).toBe(false);

    // 파일 자리에 폴더가 있으면 읽기부터 실패한다
    mkdirSync(outcomesPath(), { recursive: true });
    const { sessionId } = fx.plannedSession(undefined, undefined, worktree);
    expect(await fx.call({ action: 'execute_start', sessionId, cwd: worktree })).toMatchObject({
      status: 'executing',
    });
  });

  it('리뷰 합의도 cwd 없이 부르면 실행한 레포의 메모리에 적는다', async () => {
    const sessionId = await started(worktree);
    const reviewEngine = new PassthroughReviewEngine();
    const review = (input: Partial<ExecuteInput>) =>
      JSON.parse(
        handleReviewPassthrough(reviewEngine, fx.engine, undefined, input as ExecuteInput),
      ) as Record<string, unknown>;
    const { reviewSessionId } = review({
      action: 'review_start',
      sessionId,
      repoRoot: worktree,
    }) as { reviewSessionId: string };

    const res = review({
      action: 'review_consensus',
      reviewSessionId,
      reviewConsensus: {
        mergedIssues: [],
        approvedBy: [],
        blockedBy: [],
        summary: '문제없음',
        overallApproved: true,
      },
    });

    expect(res['error']).toBeUndefined();
    const memory = JSON.parse(
      readFileSync(join(worktree, '.gestalt', 'memory.json'), 'utf-8'),
    ) as ProjectMemory;
    expect(memory.architectureDecisions).toHaveLength(1);
  });
});
