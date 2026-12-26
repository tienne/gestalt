import { describe, it, expect, beforeEach, afterEach, beforeAll, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readActiveSession } from '#engine/execute/rule-writer.js';
import type { IHostAdapter } from '../../../src/mcp/host-adapter.js';
import { handleExecutePassthrough } from '../../../src/mcp/tools/execute-passthrough.js';
import type { ExecuteInput } from '../../../src/mcp/schemas.js';
import type { Spec, StructuralCommand } from '#core/core/types.js';
import * as gitUtils from '#core/utils/git.js';
import { readOutcomeFile, upsertExecutionRecord } from '#core/memory/outcome/store.js';
import { validateDAG } from '#engine/execute/dag-validator.js';
import {
  createExecuteFixture,
  makeSpec,
  makeTask,
  singleGroup,
  RecordingAdapter,
  type ExecuteFixture,
} from '../../helpers/execute-fixture.js';
import {
  DatedRepo,
  day,
  executionRecord,
} from '../../../packages/core/tests/helpers/dated-repo.js';
import { FIXTURE_EVIDENCE } from '../../helpers/evidence.js';
import { EMBEDDING_WARMUP_TIMEOUT, warmDriftEmbedding } from '../../helpers/warm-embedding.js';

vi.mock('#core/utils/git.js', async (importOriginal) => {
  const actual = await importOriginal<typeof gitUtils>();
  return { ...actual, runGitAsync: vi.fn(actual.runGitAsync) };
});

beforeAll(warmDriftEmbedding, EMBEDDING_WARMUP_TIMEOUT);

/**
 * execute_start 핸들러가 엔진 결과 위에 얹는 일을 본다.
 * cwd가 있을 때 룰 파일과 active-session을 쓰고 그게 실패해도 실행은 막지 않는다.
 */

interface ExecuteStartResponse {
  error?: string;
  status?: string;
  sessionId?: string;
  taskContext?: {
    currentTask: { taskId: string; title: string };
    pendingTasks?: Array<Record<string, unknown>>;
    taskPrompt?: string;
    systemPrompt?: string;
    similarityStrategy?: unknown;
    consistencyHint?: unknown;
  } | null;
  nextAction?: string;
  hint?: string;
  commitTrailer?: string;
}

describe('ges_execute execute_start 핸들러', () => {
  let fx: ExecuteFixture;
  let cwd: string;

  beforeEach(() => {
    fx = createExecuteFixture('handlers-execute-start');
    cwd = mkdtempSync(join(tmpdir(), 'gestalt-exec-start-'));
  });
  afterEach(() => {
    fx.close();
    rmSync(cwd, { recursive: true, force: true });
  });

  it('sessionId가 없으면 에러를 돌려준다', async () => {
    const res = await fx.call<ExecuteStartResponse>({ action: 'execute_start' });
    expect(res.error).toContain('sessionId is required');
  });

  it('플래닝이 안 끝난 세션이면 엔진 에러를 그대로 돌려준다', async () => {
    const { sessionId } = fx.startedSession();
    const res = await fx.call<ExecuteStartResponse>({ action: 'execute_start', sessionId });
    expect(res.error).toEqual(expect.any(String));
  });

  it('첫 태스크 컨텍스트와 execute_task 안내를 돌려준다', async () => {
    const { sessionId } = fx.plannedSession();
    const res = await fx.call<ExecuteStartResponse>({ action: 'execute_start', sessionId });

    expect(res.status).toBe('executing');
    expect(res.taskContext?.currentTask.taskId).toBe('task-0');
    expect(res.nextAction).toBe('execute_task');
    expect(res.hint).toContain('Task task-0');
  });

  it('taskContext를 줄여서 내보낸다 (pendingTasks 필드 축소, similarityStrategy 치환)', async () => {
    const { sessionId } = fx.plannedSession();
    const res = await fx.call<ExecuteStartResponse>({ action: 'execute_start', sessionId });

    expect(res.taskContext).not.toHaveProperty('similarityStrategy');
    expect(res.taskContext?.consistencyHint).toBeDefined();
    expect(res.taskContext?.pendingTasks).toHaveLength(2);
    for (const pending of res.taskContext?.pendingTasks ?? []) {
      expect(Object.keys(pending).sort()).toEqual(['dependsOn', 'taskId', 'title']);
    }
  });

  it('verbose=false면 taskPrompt와 systemPrompt를 걷어낸다', async () => {
    const { sessionId } = fx.plannedSession();
    const res = await fx.call<ExecuteStartResponse>({
      action: 'execute_start',
      sessionId,
      verbose: false,
    });

    expect(res.taskContext).not.toHaveProperty('taskPrompt');
    expect(res.taskContext).not.toHaveProperty('systemPrompt');
    expect(res.taskContext?.currentTask.taskId).toBe('task-0');
  });

  it('cwd가 없으면 룰 파일을 안 쓴다', async () => {
    const { sessionId } = fx.plannedSession();
    const adapter = new RecordingAdapter();
    await fx.call({ action: 'execute_start', sessionId }, adapter);

    expect(adapter.written).toHaveLength(0);
  });

  it('cwd가 있으면 목표와 현재 태스크가 담긴 룰을 쓰고 active-session을 남긴다', async () => {
    const { sessionId, spec } = fx.plannedSession();
    const adapter = new RecordingAdapter();
    await fx.call({ action: 'execute_start', sessionId, cwd }, adapter);

    expect(adapter.written).toHaveLength(1);
    expect(adapter.written[0]).toContain(spec.goal);
    expect(adapter.written[0]).toContain('task-0');

    const active = readActiveSession(cwd);
    expect(active?.sessionId).toBe(sessionId);
    expect(active?.specId).toBe(spec.metadata.specId);
  });

  it('client 문자열을 넘기면 cwd 기준 실제 어댑터로 .claude/rules 파일이 생긴다', async () => {
    const { sessionId, spec } = fx.plannedSession();
    await handleExecutePassthrough(
      fx.engine,
      { action: 'execute_start', sessionId, cwd } as ExecuteInput,
      'claude-code',
    );

    const rulePath = join(cwd, '.claude/rules/gestalt-active.md');
    expect(existsSync(rulePath)).toBe(true);
    expect(readFileSync(rulePath, 'utf-8')).toContain(spec.goal);
  });

  it('룰 파일 쓰기가 실패해도 실행은 그대로 시작된다', async () => {
    const { sessionId } = fx.plannedSession();
    const failing: IHostAdapter = {
      writeActiveContext: () => Promise.reject(new Error('disk full')),
      clearActiveContext: () => Promise.resolve(),
    };
    const res = await fx.call<ExecuteStartResponse>(
      { action: 'execute_start', sessionId, cwd },
      failing,
    );

    expect(res.status).toBe('executing');
    expect(fx.engine.getSession(sessionId).status).toBe('executing');
  });

  it('모든 태스크가 끝난 세션이면 evaluate로 안내한다', async () => {
    const { sessionId } = fx.plannedSession();
    const session = fx.engine.getSession(sessionId);
    session.taskResults = session.executionPlan!.atomicTasks.map((t) => ({
      taskId: t.taskId,
      status: 'skipped' as const,
      output: '',
      artifacts: [],
    }));

    const adapter = new RecordingAdapter();
    const res = await fx.call<ExecuteStartResponse>(
      { action: 'execute_start', sessionId, cwd },
      adapter,
    );

    expect(res.status).toBe('all_tasks_completed');
    expect(res.nextAction).toBe('evaluate');
    expect(adapter.written).toHaveLength(0);
  });

  it('이미 저장된 계획의 DAG가 무효면 all_tasks_completed 대신 에러를 낸다', async () => {
    const { sessionId } = fx.startedSession();
    const cyclic = [
      makeTask('task-0', ['task-1'], 0),
      makeTask('task-1', ['task-0'], 1),
      makeTask('task-2', [], 2),
    ];
    const dagValidation = validateDAG(cyclic, singleGroup(cyclic));
    expect(dagValidation.isValid).toBe(false);

    // 게이트가 생기기 전에 확정된 계획을 흉내 낸다 — 엔진 검증을 건너뛰고 바로 저장한다
    fx.engine.getSessionManager().completePlan(sessionId, {
      planId: 'stale-plan',
      specId: fx.engine.getSession(sessionId).specId,
      classifiedACs: [],
      atomicTasks: cyclic,
      taskGroups: singleGroup(cyclic),
      dagValidation,
      parallelGroups: [],
      createdAt: new Date().toISOString(),
    });

    const res = await fx.call<ExecuteStartResponse>({ action: 'execute_start', sessionId });

    expect(res.status).toBeUndefined();
    expect(res.error).toContain('invalid dependency DAG');
    expect(res.error).toContain('task-0');
    expect(fx.engine.getSession(sessionId).status).toBe('plan_complete');
  });

  describe('커밋에 붙일 스펙 줄', () => {
    const oneTask = [makeTask('task-0', [], 0)];

    beforeEach(() => {
      writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'fixture' }));
    });

    /** 실제 스펙처럼 번호가 UUID인 스펙. 픽스처 기본값은 앞에 spec-이 붙는다 */
    function specWithUuid(): { spec: Spec; trailer: string } {
      const spec = makeSpec(['AC0']);
      spec.metadata.specId = randomUUID();
      return { spec, trailer: `Gestalt-Spec: ${spec.metadata.specId}` };
    }

    const finishTask = (sessionId: string, adapter?: IHostAdapter) =>
      fx.call(
        {
          action: 'execute_task',
          sessionId,
          cwd,
          taskResult: {
            taskId: 'task-0',
            status: 'completed',
            output: 'done',
            artifacts: [],
            noCodeChange: true,
          },
        },
        adapter,
      );

    async function checkStructure(
      sessionId: string,
      exitCode: number,
    ): Promise<ExecuteStartResponse> {
      const first = await fx.call<{ structuralContext: { commands: StructuralCommand[] } }>({
        action: 'evaluate',
        sessionId,
        cwd,
      });
      return fx.call<ExecuteStartResponse>({
        action: 'evaluate',
        sessionId,
        cwd,
        structuralResult: {
          commands: first.structuralContext.commands.map((c) => ({
            ...c,
            exitCode,
            output: '',
          })),
          allPassed: exitCode === 0,
        },
      });
    }

    async function evaluate(sessionId: string, satisfied: boolean): Promise<ExecuteStartResponse> {
      await checkStructure(sessionId, 0);
      const score = satisfied ? 0.95 : 0.3;
      return fx.call<ExecuteStartResponse>({
        action: 'evaluate',
        sessionId,
        cwd,
        evaluationResult: {
          verifications: [{ acIndex: 0, satisfied, evidence: FIXTURE_EVIDENCE, gaps: [] }],
          overallScore: score,
          goalAlignment: score,
          recommendations: [],
        },
      });
    }

    it('응답에 커밋에 붙일 스펙 줄을 싣는다', async () => {
      const { spec, trailer } = specWithUuid();
      const { sessionId } = fx.plannedSession(oneTask, spec);

      const start = await fx.call<ExecuteStartResponse>({
        action: 'execute_start',
        sessionId,
        cwd,
      });
      expect(start).toMatchObject({ status: 'executing', commitTrailer: trailer });

      await finishTask(sessionId);
      const done = await evaluate(sessionId, true);
      expect(done).toMatchObject({ status: 'completed', commitTrailer: trailer });
    });

    it('구조 검사에서 멈춘 평가 응답에도 싣는다', async () => {
      const { spec, trailer } = specWithUuid();
      const { sessionId } = fx.plannedSession(oneTask, spec);
      await fx.call({ action: 'execute_start', sessionId, cwd });
      await finishTask(sessionId);

      const failed = await checkStructure(sessionId, 1);
      expect(failed).toMatchObject({
        status: 'completed',
        shortCircuited: true,
        commitTrailer: trailer,
      });
    });

    it('resume 응답과 종료 응답에도 싣는다', async () => {
      const { spec, trailer } = specWithUuid();
      const { sessionId } = fx.plannedSession(oneTask, spec);
      await fx.call({ action: 'execute_start', sessionId, cwd });

      const resumed = await fx.call<ExecuteStartResponse>({ action: 'resume', sessionId, cwd });
      expect(resumed).toMatchObject({ status: 'resume_context', commitTrailer: trailer });

      await finishTask(sessionId);
      await evaluate(sessionId, false);
      const ended = await fx.call<ExecuteStartResponse>({
        action: 'evolve',
        sessionId,
        cwd,
        terminateReason: 'caller',
      });
      expect(ended).toMatchObject({ status: 'terminated', commitTrailer: trailer });
    });

    it('이미 다 끝난 세션의 execute_start 응답에도 싣는다', async () => {
      const { spec, trailer } = specWithUuid();
      const { sessionId } = fx.plannedSession(oneTask, spec);
      fx.engine.getSession(sessionId).taskResults = [
        { taskId: 'task-0', status: 'skipped', output: '', artifacts: [] },
      ];

      const res = await fx.call<ExecuteStartResponse>({ action: 'execute_start', sessionId, cwd });
      expect(res).toMatchObject({ status: 'all_tasks_completed', commitTrailer: trailer });
    });

    it('스펙 번호를 모르는 세션이면 필드를 뺀다', async () => {
      const spec = makeSpec(['AC0']);
      spec.metadata.specId = '';
      const { sessionId } = fx.plannedSession(oneTask, spec);

      const start = await fx.call<ExecuteStartResponse>({
        action: 'execute_start',
        sessionId,
        cwd,
      });
      expect(start.status).toBe('executing');
      expect(start).not.toHaveProperty('commitTrailer');

      await finishTask(sessionId);
      const done = await evaluate(sessionId, true);
      expect(done.status).toBe('completed');
      expect(done).not.toHaveProperty('commitTrailer');
    });

    it('규칙 파일을 다시 쓸 때마다 스펙 줄 지시를 싣는다', async () => {
      const { spec, trailer } = specWithUuid();
      const { sessionId } = fx.plannedSession([...oneTask, makeTask('task-1', [], 0)], spec);
      const adapter = new RecordingAdapter();

      await fx.call({ action: 'execute_start', sessionId, cwd }, adapter);
      await finishTask(sessionId, adapter);
      expect(adapter.written).toHaveLength(2);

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
      await evaluate(sessionId, false);
      await fx.call({ action: 'evolve_patch', sessionId, cwd, specPatch: {} }, adapter);
      expect(adapter.written).toHaveLength(3);

      for (const content of adapter.written) expect(content.split('\n')).toContain(trailer);
    });
  });

  describe('앞선 스펙의 결과 자동 수집', () => {
    const EARLIER = '11111111-1111-4111-8111-111111111111';
    const git = vi.mocked(gitUtils.runGitAsync);
    let repo: DatedRepo;
    let path: string;

    beforeEach(() => {
      repo = new DatedRepo();
      repo.commit(day(0), 'chore: init', ['README.md']);
      path = join(repo.root, '.gestalt', 'outcomes.json');
      git.mockClear();
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
      git.mockReset();
      repo.cleanup();
    });

    /** 앞서 끝난 실행 하나와 그 스펙 줄이 붙은 머지 커밋 */
    function mergeEarlierSpec(): void {
      upsertExecutionRecord(
        path,
        executionRecord({ specId: EARLIER, executeSessionId: 'earlier' }),
      );
      repo.commit(day(2), `feat(a): 작업\n\nGestalt-Spec: ${EARLIER}`, ['a.ts']);
    }

    const start = (sessionId: string): Promise<ExecuteStartResponse> =>
      fx.call<ExecuteStartResponse>({ action: 'execute_start', sessionId, cwd: repo.root });

    /** 진짜 git이 느린 날에도 시간 상한에 안 걸리게 시계를 멈춘다 */
    const stopClock = (): void => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    };

    it('관찰이 끝난 앞선 스펙을 세고 방금 시작한 스펙은 뺀다', async () => {
      mergeEarlierSpec();
      const { sessionId, spec } = fx.plannedSession();
      stopClock();

      expect((await start(sessionId)).status).toBe('executing');

      const file = readOutcomeFile(path);
      expect(file.outcomes?.[EARLIER]).toMatchObject({
        status: 'final',
        windowDays: 14,
        rework: { reverts: 0 },
      });
      expect(file.outcomes).not.toHaveProperty(spec.metadata.specId);
      expect(file.executions).toHaveProperty(sessionId);
    });

    it('설정한 기간으로 관찰하고 아직 관찰 중인 스펙은 수치를 안 센다', async () => {
      const RECENT = '33333333-3333-4333-8333-333333333333';
      mergeEarlierSpec();
      upsertExecutionRecord(path, executionRecord({ specId: RECENT, executeSessionId: 'recent' }));
      const twentyDaysAgo = new Date(Date.now() - 20 * 24 * 60 * 60 * 1_000);
      repo.commit(twentyDaysAgo, `feat(b): 작업\n\nGestalt-Spec: ${RECENT}`, ['b.ts']);
      const { sessionId } = fx.plannedSession();
      writeFileSync(
        join(cwd, 'gestalt.json'),
        JSON.stringify({ outcome: { reworkWindowDays: 30 } }),
      );
      vi.spyOn(process, 'cwd').mockReturnValue(cwd);
      stopClock();

      expect((await start(sessionId)).status).toBe('executing');

      expect(readOutcomeFile(path).outcomes).toMatchObject({
        [EARLIER]: { windowDays: 30, status: 'final' },
        [RECENT]: { windowDays: 30, status: 'observing', rework: null, countedAt: null },
      });
    });

    it('방금 시작한 실행밖에 없으면 수집용 git을 안 부른다', async () => {
      const { sessionId } = fx.plannedSession();

      expect((await start(sessionId)).status).toBe('executing');

      expect(git).not.toHaveBeenCalled();
      expect(readOutcomeFile(path)).not.toHaveProperty('lastCollectAt');
    });

    it('outcome.autoCollect가 false면 안 모은다', async () => {
      mergeEarlierSpec();
      const { sessionId } = fx.plannedSession();
      writeFileSync(join(cwd, 'gestalt.json'), JSON.stringify({ outcome: { autoCollect: false } }));
      vi.spyOn(process, 'cwd').mockReturnValue(cwd);

      expect((await start(sessionId)).status).toBe('executing');

      expect(git).not.toHaveBeenCalled();
      expect(readOutcomeFile(path)).not.toHaveProperty('outcomes');
    });

    it('수집이 실패해도 실행은 시작된다', async () => {
      mergeEarlierSpec();
      const { sessionId } = fx.plannedSession();
      git.mockRejectedValue(new Error('git이 없어요'));

      const res = await start(sessionId);

      expect(res.status).toBe('executing');
      expect(res.taskContext?.currentTask.taskId).toBe('task-0');
      expect(readOutcomeFile(path)).toMatchObject({
        lastCollectAt: expect.any(String),
        lastCollectError: 'git이 없어요',
      });
    });

    it('수집이 시간 상한을 넘으면 멈추고 응답한다', async () => {
      mergeEarlierSpec();
      const first = fx.plannedSession();
      const second = fx.plannedSession();
      stopClock();
      const hung = new Promise<AbortSignal>((resolve) => {
        git.mockImplementation(
          (_cwd, _args, opts) =>
            new Promise((_, reject) => {
              opts!.signal!.addEventListener('abort', () => reject(new Error('aborted')));
              resolve(opts!.signal!);
            }),
        );
      });

      const pending = start(first.sessionId);
      const signal = await hung;
      vi.advanceTimersByTime(2_499);
      expect(signal.aborted).toBe(false);
      vi.advanceTimersByTime(1);
      const res = await pending;

      expect(res.status).toBe('executing');
      expect(res.taskContext?.currentTask.taskId).toBe('task-0');
      expect(readOutcomeFile(path)).toMatchObject({
        lastCollectError: expect.stringContaining('gestalt outcome collect로 이어서'),
      });
      expect(readOutcomeFile(path)).not.toHaveProperty('scannedTip');

      git.mockReset();
      await start(second.sessionId);
      expect(readOutcomeFile(path).outcomes?.[EARLIER]).toMatchObject({ status: 'final' });
      expect(readOutcomeFile(path)).not.toHaveProperty('lastCollectError');
    });
  });
});
