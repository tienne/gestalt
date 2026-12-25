import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readOutcomeFile } from '#core/memory/outcome/store.js';
import type { ExecutionRecord } from '#core/memory/outcome/types.js';
import type { ProjectMemory, StructuralCommand } from '#core/core/types.js';
import { answerBlockedTask, listBlockedTasks } from '#engine/execute/blocked-task-pending.js';
import { PassthroughReviewEngine } from '#engine/review/passthrough-engine.js';
import { sessionRecordFolder } from '../../../src/mcp/tools/execute/outcome-record.js';
import { handleReviewPassthrough } from '../../../src/mcp/tools/review-passthrough.js';
import type { ExecuteInput } from '../../../src/mcp/schemas.js';
import {
  createExecuteFixture,
  makeSpec,
  makeTask,
  planningSteps,
  type ExecuteFixture,
} from '../../helpers/execute-fixture.js';
import { cleanupFakeRepos, createFakeRepo, type FakeRepo } from '../../helpers/fake-repo.js';
import { FIXTURE_EVIDENCE } from '../../helpers/evidence.js';
import { EMBEDDING_WARMUP_TIMEOUT, warmDriftEmbedding } from '../../helpers/warm-embedding.js';

beforeAll(warmDriftEmbedding, EMBEDDING_WARMUP_TIMEOUT);

const PKG = JSON.stringify({ name: 'fixture', scripts: { lint: 'x', build: 'x', test: 'x' } });
const CLEAN_CONSENSUS: Partial<ExecuteInput> = {
  action: 'review_consensus',
  reviewConsensus: {
    mergedIssues: [],
    approvedBy: [],
    blockedBy: [],
    summary: '문제없음',
    overallApproved: true,
  },
};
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
    vi.restoreAllMocks();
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

  function reviewer() {
    const reviewEngine = new PassthroughReviewEngine();
    return (input: Partial<ExecuteInput>) =>
      JSON.parse(
        handleReviewPassthrough(reviewEngine, fx.engine, undefined, input as ExecuteInput),
      ) as Record<string, unknown>;
  }

  /** 워크트리에서 태스크를 계획하고 실행을 시작한다. 태스크마다 AC가 하나씩이다 */
  async function started(cwd?: string, taskCount = 1, origin = worktree): Promise<string> {
    const indexes = Array.from({ length: taskCount }, (_, i) => i);
    const { sessionId } = fx.plannedSession(
      indexes.map((i) => makeTask(`task-${i}`, [], i)),
      makeSpec(indexes.map((i) => `AC${i}`)),
      origin,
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

  async function structurePassed(sessionId: string, cwd?: string): Promise<void> {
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
    expect(fx.engine.getSession(sessionId).structuralResult?.allPassed).toBe(true);
  }

  async function evaluated(
    sessionId: string,
    score: number,
    cwd?: string,
    endsAs = 'completed',
  ): Promise<void> {
    await structurePassed(sessionId, cwd);
    const total = fx.engine.getSession(sessionId).spec.acceptanceCriteria.length;
    const done = await fx.call({
      action: 'evaluate',
      sessionId,
      cwd,
      evaluationResult: {
        verifications: fx.engine
          .getSession(sessionId)
          .spec.acceptanceCriteria.map((_, acIndex) => ({
            acIndex,
            satisfied: score > 0.8 || acIndex < Math.floor(score * total),
            evidence: FIXTURE_EVIDENCE,
            gaps: [],
          })),
        overallScore: score,
        goalAlignment: score,
        recommendations: [],
      },
    });
    expect(done['status']).toBe(endsAs);
  }

  /** start부터 불러 계획까지 마친다. 세션이 아는 레포는 start에 준 값으로만 정해진다 */
  async function plannedByStart(folders: Partial<ExecuteInput>): Promise<string> {
    const spec = makeSpec(['AC0']);
    const { sessionId } = await fx.call<{ sessionId: string }>({
      action: 'start',
      spec,
      ...folders,
    });
    for (const step of planningSteps(spec, [makeTask('task-0', [], 0)])) {
      expect(fx.engine.planStep(sessionId, step).ok).toBe(true);
    }
    expect(fx.engine.planComplete(sessionId).ok).toBe(true);
    return sessionId;
  }

  /** 스펙 패치로 한 세대를 넘기고 태스크를 다시 실행한다 */
  async function reExecuted(sessionId: string): Promise<void> {
    const cwd = worktree;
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
  }

  /** 구조 검사를 lint에서 막히게 제출한다 */
  async function structureFailed(sessionId: string): Promise<void> {
    const cwd = worktree;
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
        commands: call1.structuralContext.commands.map((c, i) => ({
          ...c,
          exitCode: i === 0 ? 1 : 0,
          output: '',
        })),
        allPassed: false,
      },
    });
    expect(fx.engine.getSession(sessionId).structuralResult?.allPassed).toBe(false);
  }

  /** task-1이 막힌 채 0.5를 받고 사람이 직접 했다고 답한다 */
  async function scoredThenAnswered(): Promise<string> {
    const sessionId = await started(worktree, 2);
    await finishTask(sessionId, worktree);
    for (let i = 0; i < 3; i++) {
      await fx.call({
        action: 'execute_task',
        sessionId,
        cwd: worktree,
        taskResult: { taskId: 'task-1', status: 'failed', output: `boom ${i}`, artifacts: [] },
      });
    }
    await evaluated(sessionId, 0.5, worktree);
    answerBlockedTask(listBlockedTasks()[0]!.id, 'manual', { answeredAt: '2099-01-01T00:00:00Z' });
    await fx.call({ action: 'status', sessionId });
    expect(fx.engine.getSession(sessionId).evaluationResult).toBeUndefined();
    return sessionId;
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
    await reExecuted(sessionId);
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

  it('막힌 태스크의 답으로 평가가 지워져도 앞서 받은 점수를 남긴다', async () => {
    const again = await scoredThenAnswered();
    await evaluated(again, 0.95, worktree);
    expect(recordOf(again)).toMatchObject({ firstScore: 0.5, finalScore: 0.95 });
  });

  it('평가가 지워진 채 실행을 끝내도 앞서 받은 점수를 남긴다', async () => {
    const sessionId = await scoredThenAnswered();
    await fx.call({ action: 'evolve', sessionId, cwd: worktree, terminateReason: 'caller' });
    expect(recordOf(sessionId)).toMatchObject({
      status: 'terminated',
      firstScore: 0.5,
      finalScore: 0.5,
      goalAlignment: 0.5,
    });
  });

  it('구조 검사에서 막힌 평가의 0점은 점수로 적지 않는다', async () => {
    const sessionId = await started(worktree);
    await finishTask(sessionId, worktree);
    await structureFailed(sessionId);

    await fx.call({ action: 'evolve', sessionId, cwd: worktree, terminateReason: 'caller' });

    expect(recordOf(sessionId)).toMatchObject({
      status: 'terminated',
      firstScore: null,
      finalScore: null,
      goalAlignment: null,
    });
  });

  it.each([
    ['바로 끝내면', async () => {}],
    [
      '채점 없이 evaluate를 한 번 더 부르고 끝내면',
      async (sessionId: string) => {
        await fx.call({ action: 'evaluate', sessionId, cwd: worktree });
      },
    ],
  ])('구조 검사를 고쳐 통과한 뒤 %s 앞서 막힌 0점을 적지 않는다', async (_, beforeEnd) => {
    const sessionId = await started(worktree);
    await finishTask(sessionId, worktree);
    await structureFailed(sessionId);
    await reExecuted(sessionId);
    await structurePassed(sessionId, worktree);
    await beforeEnd(sessionId);

    await fx.call({ action: 'evolve', sessionId, cwd: worktree, terminateReason: 'caller' });

    expect(recordOf(sessionId)).toMatchObject({
      status: 'terminated',
      firstScore: null,
      finalScore: null,
      goalAlignment: null,
    });
  });

  it('채점해서 받은 0점은 점수로 적는다', async () => {
    const sessionId = await started(worktree);
    await finishTask(sessionId, worktree);
    await evaluated(sessionId, 0, worktree);

    expect(recordOf(sessionId)).toMatchObject({
      status: 'evaluated',
      firstScore: 0,
      finalScore: 0,
      goalAlignment: 0,
    });
  });

  it('구조 검사에서 막힌 세대는 첫 점수로 치지 않는다', async () => {
    const sessionId = await started(worktree);
    await finishTask(sessionId, worktree);
    await structureFailed(sessionId);
    await reExecuted(sessionId);

    await evaluated(sessionId, 0.9, worktree);

    expect(recordOf(sessionId)).toMatchObject({ firstScore: 0.9, finalScore: 0.9 });
  });

  it('구조 검사를 고치며 바꾼 파일도 함께 담는다', async () => {
    const sessionId = await started(worktree);
    await finishTask(sessionId, worktree);
    await structureFailed(sessionId);
    writeFileSync(join(worktree, 'src', 'fix.ts'), 'export {};\n');
    const fixed = await fx.call({
      action: 'evolve_fix',
      sessionId,
      cwd: worktree,
      fixTasks: [
        {
          taskId: 'fix-0',
          failedCommand: 'lint',
          errorOutput: 'x',
          fixDescription: '고쳤다',
          artifacts: ['src/fix.ts'],
        },
      ],
    });
    expect(fixed['error']).toBeUndefined();

    await evaluated(sessionId, 0.95, worktree);

    expect(recordOf(sessionId).files).toEqual(['src/a.ts', 'src/fix.ts']);
  });

  it('사람 확인만 따로 받아 끝난 평가도 기록한다', async () => {
    const { sessionId } = fx.plannedSession(
      [makeTask('task-0', [], 0), makeTask('task-1', [], 1)],
      makeSpec(['AC0', { criterion: '버튼 색이 시안과 같다', verifyBy: 'manual', humanEye: true }]),
      worktree,
    );
    const cwd = worktree;
    await fx.call({ action: 'execute_start', sessionId, cwd });
    await finishTask(sessionId, cwd);
    await fx.call({
      action: 'execute_task',
      sessionId,
      cwd,
      taskResult: {
        taskId: 'task-1',
        status: 'completed',
        output: 'done',
        artifacts: [],
        noCodeChange: true,
      },
    });
    await evaluated(sessionId, 0.95, cwd, 'awaiting_human_check');
    rmSync(outcomesPath());

    await fx.call({
      action: 'evaluate',
      sessionId,
      cwd,
      humanPresent: true,
      humanVerdicts: [{ acId: 'AC-2', passed: true }],
    });

    expect(recordOf(sessionId)).toMatchObject({ status: 'evaluated', finalScore: 0.95 });
  });

  it('워크트리를 지운 뒤 본체에서 평가해도 브랜치와 워크트리 경로를 남긴다', async () => {
    const sessionId = await started(worktree, 1, repo.root);
    await finishTask(sessionId, worktree);
    repo.git('worktree', 'remove', '--force', worktree);
    // 브랜치 조회 결과가 잠깐 캐시된다
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);

    await evaluated(sessionId, 0.95, repo.root);

    expect(recordOf(sessionId)).toMatchObject({
      status: 'evaluated',
      branch: 'feature',
      worktreePath: worktree,
    });
  });

  it('실행 기준점을 잃은 세션을 본체에서 평가해도 브랜치와 워크트리 경로, 파일을 남긴다', async () => {
    const sessionId = await started(worktree, 1, repo.root);
    await finishTask(sessionId, worktree);
    const session = fx.engine.getSession(sessionId);
    session.workingTreeBaseline = undefined;
    session.fixArtifacts = ['src/b.ts'];

    await evaluated(sessionId, 0.95, repo.root);

    expect(recordOf(sessionId)).toMatchObject({
      status: 'evaluated',
      branch: 'feature',
      worktreePath: worktree,
      files: ['src/a.ts', 'src/b.ts'],
    });
  });

  it('실행 기준점을 잃은 세션을 하위 폴더에서 평가하면 상대 경로 산출물을 그 폴더 기준으로 읽는다', async () => {
    const sessionId = await started(worktree, 1, repo.root);
    await finishTask(sessionId, worktree);
    const session = fx.engine.getSession(sessionId);
    session.workingTreeBaseline = undefined;
    session.fixArtifacts = ['b.ts'];

    await evaluated(sessionId, 0.95, join(worktree, 'src'));

    expect(recordOf(sessionId)).toMatchObject({ files: ['src/a.ts', 'src/b.ts'] });
  });

  it('start에만 cwd를 줬으면 서버를 띄운 폴더가 아니라 그 레포에서 시작한 것으로 적는다', async () => {
    const sessionId = await plannedByStart({ cwd: worktree });
    expect(fx.engine.getSession(sessionId).codeGraphRepoRoot).toBeUndefined();

    const res = await fx.call({ action: 'execute_start', sessionId });
    expect(res['error']).toBeUndefined();
    await finishTask(sessionId);
    await evaluated(sessionId, 0.95);

    expect(recordOf(sessionId)).toMatchObject({
      status: 'evaluated',
      branch: 'feature',
      worktreePath: worktree,
      files: ['src/a.ts'],
    });
  });

  it('start에 codeGraphRepoRoot와 cwd를 다 줬으면 codeGraphRepoRoot에서 시작한 것으로 본다', async () => {
    const sessionId = await plannedByStart({ cwd: repo.root, codeGraphRepoRoot: worktree });

    await fx.call({ action: 'execute_start', sessionId });

    expect(fx.engine.getSession(sessionId).workingTreeBaseline?.repoRoot).toBe(worktree);
  });

  it('서버가 레포의 하위 폴더에 떠 있으면 상대 경로 산출물을 그 폴더 기준으로 읽는다', async () => {
    const serverDir = join(worktree, 'packages', 'app');
    mkdirSync(serverDir, { recursive: true });
    vi.spyOn(process, 'cwd').mockReturnValue(serverDir);
    const sessionId = await plannedByStart({});
    await fx.call({ action: 'execute_start', sessionId });
    writeFileSync(join(serverDir, 'a.ts'), 'export {};\n');

    const res = await fx.call({
      action: 'execute_task',
      sessionId,
      taskResult: { taskId: 'task-0', status: 'completed', output: 'done', artifacts: ['a.ts'] },
    });

    expect(res).toMatchObject({ artifactCheck: 'verified' });
  });

  function plainFolder(): string {
    const plain = mkdtempSync(join(tmpdir(), 'gestalt-outcome-plain-'));
    extraDirs.push(plain);
    return plain;
  }

  it('start에 git 아닌 cwd와 codeGraphRepoRoot를 같이 줬으면 그 레포에 적는다', async () => {
    const sessionId = await plannedByStart({ cwd: plainFolder(), codeGraphRepoRoot: worktree });

    await fx.call({ action: 'execute_start', sessionId });

    expect(recordOf(sessionId)).toMatchObject({
      status: 'running',
      worktreePath: worktree,
      branch: 'feature',
    });
  });

  it('레포를 모르는 세션도 execute_start에 준 레포에 평가와 메모리를 적는다', async () => {
    const server = createFakeRepo({ files: { 'package.json': PKG } });
    vi.spyOn(process, 'cwd').mockReturnValue(server.root);
    const sessionId = await plannedByStart({ cwd: plainFolder() });
    await fx.call({ action: 'execute_start', sessionId, cwd: worktree });
    await finishTask(sessionId);

    await evaluated(sessionId, 0.95);

    expect(recordOf(sessionId)).toMatchObject({
      status: 'evaluated',
      worktreePath: worktree,
      files: ['src/a.ts'],
    });
    expect(existsSync(join(worktree, '.gestalt', 'memory.json'))).toBe(true);
    expect(existsSync(join(server.root, '.gestalt'))).toBe(false);
  });

  it('레포를 모르는 세션을 다른 레포에서 평가하면 서버를 띄운 레포의 정보를 섞지 않는다', async () => {
    const server = createFakeRepo({ files: { 'package.json': PKG } });
    vi.spyOn(process, 'cwd').mockReturnValue(server.root);
    const sessionId = await plannedByStart({ cwd: plainFolder() });
    await fx.call({ action: 'execute_start', sessionId });
    const baseline = fx.engine.getSession(sessionId).workingTreeBaseline!;
    expect(baseline).toMatchObject({ repoRoot: server.root, head: expect.any(String) });

    await evaluated(sessionId, 0.95, worktree);

    expect(recordOf(sessionId)).toMatchObject({
      worktreePath: worktree,
      branch: 'feature',
      baselineHead: null,
      startedAt: baseline.capturedAt,
    });
  });

  it('레포를 모르는 세션을 다른 워크트리에서 평가하면 서버를 띄운 본체의 정보를 섞지 않는다', async () => {
    vi.spyOn(process, 'cwd').mockReturnValue(repo.root);
    const sessionId = await plannedByStart({ cwd: plainFolder() });
    await fx.call({ action: 'execute_start', sessionId });
    expect(fx.engine.getSession(sessionId).workingTreeBaseline?.repoRoot).toBe(repo.root);

    await evaluated(sessionId, 0.95, worktree);

    const ranIn = { worktreePath: worktree, branch: 'feature', baselineHead: null };
    expect(recordOf(sessionId)).toMatchObject({ status: 'evaluated', ...ranIn });

    await fx.call({ action: 'evolve', sessionId, terminateReason: 'caller' });

    expect(recordOf(sessionId)).toMatchObject({ status: 'terminated', ...ranIn });
    expect(sessionRecordFolder(fx.engine.getSession(sessionId))).toBe(worktree);
  });

  it('레포를 모르는 세션이 평가받은 워크트리를 지운 뒤 끝나도 같은 기록에 적는다', async () => {
    vi.spyOn(process, 'cwd').mockReturnValue(repo.root);
    const sessionId = await plannedByStart({ cwd: plainFolder() });
    await fx.call({ action: 'execute_start', sessionId });
    await evaluated(sessionId, 0.95, worktree);
    repo.git('worktree', 'remove', '--force', worktree);

    await fx.call({ action: 'evolve', sessionId, terminateReason: 'caller' });

    expect(recordOf(sessionId)).toMatchObject({
      status: 'terminated',
      worktreePath: worktree,
      branch: 'feature',
    });
  });

  it('레포를 아는 세션은 다른 레포에서 평가해도 시작한 워크트리의 정보와 파일을 적는다', async () => {
    const other = createFakeRepo({ files: { 'package.json': PKG } });
    const sessionId = await started(worktree);
    await finishTask(sessionId, worktree);

    await evaluated(sessionId, 0.95, other.root);

    const { executions } = readOutcomeFile(join(other.root, '.gestalt', 'outcomes.json'));
    expect(executions[sessionId]).toMatchObject({
      worktreePath: worktree,
      branch: 'feature',
      files: ['src/a.ts'],
    });
  });

  it.each([
    ['남아 있으면', false],
    ['지워졌으면', true],
  ])(
    '레포를 모르는 세션을 본체에서 평가할 때 시작한 워크트리가 %s 워크트리 정보와 파일이 그대로다',
    async (_, removed) => {
      const sessionId = await plannedByStart({ cwd: plainFolder() });
      await fx.call({ action: 'execute_start', sessionId, cwd: worktree });
      expect(recordOf(sessionId)).toMatchObject({
        worktreePath: worktree,
        baselineHead: repo.head(),
      });
      await finishTask(sessionId, worktree);
      if (removed) {
        repo.git('worktree', 'remove', '--force', worktree);
        // 브랜치 조회 결과가 잠깐 캐시된다
        vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
      }

      await evaluated(sessionId, 0.95, repo.root);

      expect(recordOf(sessionId)).toMatchObject({
        status: 'evaluated',
        worktreePath: worktree,
        branch: 'feature',
        files: ['src/a.ts'],
      });
    },
  );

  it('세션이 레포를 모르면 서버를 띄운 레포에 적지 않는다', async () => {
    const other = await started(worktree);
    vi.spyOn(process, 'cwd').mockReturnValue(repo.root);
    const sessionId = await plannedByStart({ cwd: plainFolder() });

    const res = await fx.call({ action: 'execute_start', sessionId });

    expect(res).toMatchObject({ status: 'executing' });
    expect(fx.engine.getSession(sessionId).workingTreeBaseline?.repoRoot).toBe(repo.root);
    expect(Object.keys(readOutcomeFile(outcomesPath()).executions)).toEqual([other]);
  });

  it('cwd를 execute_start에만 넘겼어도 평가를 같은 레포에 적는다', async () => {
    const other = createFakeRepo({ files: { 'package.json': PKG } });
    const sessionId = await started(worktree, 1, other.root);
    await finishTask(sessionId);
    await evaluated(sessionId, 0.95);

    expect(recordOf(sessionId)).toMatchObject({ status: 'evaluated', finalScore: 0.95 });
    expect(existsSync(join(other.root, '.gestalt', 'outcomes.json'))).toBe(false);
  });

  it('배정한 워크트리, cwd, 시작한 레포, 세션을 만든 폴더 순서로 고르고 지워진 폴더는 건너뛴다', async () => {
    const session = fx.engine.getSession(await started(worktree));
    const [assigned, cwd, baseline, origin] = ['assigned', 'cwd', 'baseline', 'origin'].map(
      (name) => {
        const dir = mkdtempSync(join(tmpdir(), `gestalt-outcome-${name}-`));
        extraDirs.push(dir);
        return dir;
      },
    ) as [string, string, string, string];
    session.assignedWorktree = assigned;
    session.workingTreeBaseline = { ...session.workingTreeBaseline!, repoRoot: baseline };
    session.origin = { ...session.origin!, worktreePath: origin };

    for (const expected of [assigned, cwd, baseline, origin]) {
      expect(sessionRecordFolder(session, cwd)).toBe(expected);
      rmSync(expected, { recursive: true });
    }
    expect(sessionRecordFolder(session, cwd)).toBeUndefined();
  });

  it('gestalt를 무시하지 않는 레포에서도 기록 파일이 커밋 대상에 안 뜬다', async () => {
    await started(worktree);
    expect(repo.git('status', '--porcelain')).not.toContain('.gestalt');
  });

  it('기록 파일이 이미 있어도 무시 설정이 없으면 다음 기록 때 다시 적는다', async () => {
    await started(worktree);
    rmSync(join(repo.root, '.git', 'info', 'exclude'));
    expect(repo.git('status', '--porcelain')).toContain('.gestalt');

    await started(worktree);

    expect(repo.git('status', '--porcelain')).not.toContain('.gestalt');
  });

  it('무시 설정을 못 적어도 기록은 남긴다', async () => {
    const info = join(repo.root, '.git', 'info');
    rmSync(info, { recursive: true, force: true });
    writeFileSync(info, '');

    const sessionId = await started(worktree);

    expect(recordOf(sessionId)).toMatchObject({ status: 'running' });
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
      gateResolution: { optionId: 'abort', decision: '그만둔다', rationale: '범위 밖' },
    });

    expect(recordOf(sessionId)).toMatchObject({ status: 'terminated', finalScore: 0.4 });
    expect(recordOf(sessionId).terminationReason).not.toBeNull();
    const memory = JSON.parse(
      readFileSync(join(worktree, '.gestalt', 'memory.json'), 'utf-8'),
    ) as ProjectMemory;
    expect(memory.architectureDecisions).toHaveLength(1);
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

  it('배정한 워크트리가 지워졌으면 리뷰 합의의 메모리를 cwd에 적는다', async () => {
    const assigned = join(mkdtempSync(join(tmpdir(), 'gestalt-outcome-assigned-')), 'wt');
    extraDirs.push(dirname(assigned));
    repo.git('worktree', 'add', '-q', '-b', 'assigned', assigned);
    const sessionId = await started(worktree);
    const review = reviewer();
    const { reviewSessionId } = review({
      action: 'review_start',
      sessionId,
      repoRoot: worktree,
    }) as { reviewSessionId: string };
    fx.engine.getSession(sessionId).assignedWorktree = assigned;
    repo.git('worktree', 'remove', '--force', assigned);

    review({ ...CLEAN_CONSENSUS, reviewSessionId, cwd: repo.root });

    expect(existsSync(assigned)).toBe(false);
    const memory = JSON.parse(
      readFileSync(join(repo.root, '.gestalt', 'memory.json'), 'utf-8'),
    ) as ProjectMemory;
    expect(memory.architectureDecisions).toHaveLength(1);
  });

  it('리뷰 합의도 cwd 없이 부르면 실행한 레포의 메모리에 적는다', async () => {
    const sessionId = await started(worktree);
    const review = reviewer();
    const { reviewSessionId } = review({
      action: 'review_start',
      sessionId,
      repoRoot: worktree,
    }) as { reviewSessionId: string };

    const res = review({ ...CLEAN_CONSENSUS, reviewSessionId });

    expect(res['error']).toBeUndefined();
    const memory = JSON.parse(
      readFileSync(join(worktree, '.gestalt', 'memory.json'), 'utf-8'),
    ) as ProjectMemory;
    expect(memory.architectureDecisions).toHaveLength(1);
  });
});
