import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Decision } from '#core/core/decision.js';
import { EventStore } from '#core/events/store.js';
import type { LLMAdapter } from '#core/llm/types.js';
import { pendingCommandsPath, syncPendingCommands } from '#engine/execute/command-trust/pending.js';
import {
  answerBlockedTask,
  blockedTasksPath,
  listBlockedTasks,
} from '#engine/execute/blocked-task-pending.js';
import {
  answerHumanEyeCheck,
  humanEyeChecksPath,
  upsertHumanEyeCheck,
} from '#engine/execute/human-eye-pending.js';
import { InterviewEngine } from '#engine/interview/engine.js';
import { PassthroughEngine } from '#engine/interview/passthrough-engine.js';
import { SpecGenerator } from '#engine/spec/generator.js';
import { PassthroughSpecGenerator } from '#engine/spec/passthrough-generator.js';
import {
  createRepo,
  type FixtureRepo,
  git,
} from '../../../packages/engine/tests/unit/execute/command-trust/fixture-repo.js';
import { readActiveSession, writeActiveSession } from '#engine/execute/rule-writer.js';
import { gestaltNotify } from '#core/utils/notifier.js';
import { guardBlockedTasks } from '../../../src/mcp/tools/execute/blocked-tasks.js';
import { pendingDecisionFields } from '../../../src/mcp/tools/pending-decisions.js';
import { handleInterview } from '../../../src/mcp/tools/interview.js';
import { handleInterviewPassthrough } from '../../../src/mcp/tools/interview-passthrough.js';
import { handleSpec } from '../../../src/mcp/tools/spec.js';
import { handleSpecPassthrough } from '../../../src/mcp/tools/spec-passthrough.js';
import {
  createExecuteFixture,
  type ExecuteFixture,
  linearTasks,
  makeSpec,
  makeTask,
  RecordingAdapter,
} from '../../helpers/execute-fixture.js';

vi.mock('#core/utils/notifier.js', async (load) => ({
  ...(await load<typeof import('#core/utils/notifier.js')>()),
  gestaltNotify: vi.fn(),
}));

interface Reply {
  status?: string;
  error?: string;
  decisions?: Decision[];
  decisionsError?: string;
  decisionsOmitted?: number;
  sessionId?: string;
}

const LATER = '2999-01-01T00:00:00.000Z';

describe('시작 응답에 실리는 결정', { timeout: 30_000 }, () => {
  let repo: FixtureRepo;
  let other: FixtureRepo;
  let fx: ExecuteFixture;
  let store: EventStore;
  let home: string;
  let previousHome: string | undefined;

  beforeEach(() => {
    previousHome = process.env['GESTALT_HOME'];
    home = resolve('.gestalt-test', `pending-decisions-${randomUUID()}`);
    mkdirSync(home, { recursive: true });
    process.env['GESTALT_HOME'] = home;
    store = new EventStore(`${home}/events.db`);
    fx = createExecuteFixture('pending-decisions');
    [repo, other] = [createRepo({ 'a.txt': 'a' }), createRepo({ 'a.txt': 'a' })];
    git(repo.root, 'remote', 'add', 'origin', 'https://github.com/acme/fixture.git');
    repo.commit('init');
    other.commit('init');
  });

  afterEach(() => {
    store.close();
    fx.close();
    repo.cleanup();
    other.cleanup();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env['GESTALT_HOME'];
    else process.env['GESTALT_HOME'] = previousHome;
  });

  function addPending(root: string, command = './smoke.sh'): string {
    const [item] = syncPendingCommands(root, {
      add: [
        {
          command,
          acId: 'AC-1',
          sessionId: 's1',
          segments: [command],
          riskPatterns: [],
        },
      ],
      settled: [],
    });
    return item!.id;
  }

  function addHumanEye(root: string, requestedAt: string, sessionId = randomUUID()): string {
    return upsertHumanEyeCheck({
      sessionId,
      repoRoot: root,
      worktreePath: root,
      acIds: ['AC-2'],
      criteria: ['버튼 색이 시안과 같다'],
      requestedAt,
    }).id;
  }

  const noMemory = { search: async () => [] };

  async function specFromInterview(): Promise<string> {
    const engine = new PassthroughEngine(store);
    const start = { action: 'start' as const, topic: '주제', cwd: other.root };
    const { sessionId } = JSON.parse(
      await handleInterviewPassthrough(engine, start, noMemory),
    ) as Reply;
    await handleInterviewPassthrough(
      engine,
      { action: 'respond', sessionId, response: '답', generatedQuestion: '질문' },
      noMemory,
    );
    return handleSpecPassthrough(engine, new PassthroughSpecGenerator(store), {
      sessionId,
      cwd: repo.root,
    });
  }

  async function specFromInterviewNormal(): Promise<string> {
    const engine = new InterviewEngine(llm, store);
    const start = { action: 'start' as const, topic: '주제', cwd: other.root };
    const { sessionId } = JSON.parse(await handleInterview(engine, start, noMemory)) as Reply;
    await handleInterview(engine, { action: 'respond', sessionId, response: '답' }, noMemory);
    await handleInterview(engine, { action: 'complete', sessionId, force: true }, noMemory);
    return handleSpec(engine, new SpecGenerator(llm, store), {
      sessionId,
      force: true,
      cwd: repo.root,
    });
  }

  const llm: LLMAdapter = {
    chat: async () => ({
      content: JSON.stringify({
        question: '무엇을 만드나요?',
        reasoning: 'r',
        goal: '목표',
        constraints: ['제약'],
        acceptanceCriteria: ['가'],
        ontologySchema: {
          entities: [{ name: 'A', description: 'a', attributes: [] }],
          relations: [],
        },
        gestaltAnalysis: [{ principle: 'closure', finding: 'f', confidence: 0.9 }],
      }),
      usage: { inputTokens: 0, outputTokens: 0 },
    }),
  };

  const starts: [string, () => Promise<string> | string][] = [
    [
      '인터뷰 시작',
      () =>
        handleInterviewPassthrough(
          new PassthroughEngine(store),
          { action: 'start', topic: '주제', cwd: repo.root },
          { search: async () => [] },
        ),
    ],
    [
      '인터뷰 시작(normal)',
      () =>
        handleInterview(
          new InterviewEngine(llm, store),
          { action: 'start', topic: '주제', cwd: repo.root },
          { search: async () => [] },
        ),
    ],
    [
      '스펙 생성 시작',
      () =>
        handleSpecPassthrough(new PassthroughEngine(store), new PassthroughSpecGenerator(store), {
          text: '설명',
          cwd: repo.root,
        }),
    ],
    [
      '스펙 생성(normal)',
      () =>
        handleSpec(new InterviewEngine(llm, store), new SpecGenerator(llm, store), {
          text: '설명',
          cwd: repo.root,
        }),
    ],
    ['인터뷰로 스펙 생성 시작', specFromInterview],
    ['인터뷰로 스펙 생성(normal)', specFromInterviewNormal],
    [
      '플랜 시작',
      async () =>
        JSON.stringify(
          await fx.call({ action: 'start', spec: makeSpec(), codeGraphRepoRoot: repo.root }),
        ),
    ],
    [
      '컨덕터에 넘길 플랜 시작',
      async () =>
        JSON.stringify(
          await fx.call({
            action: 'prepare_conductor',
            spec: makeSpec(),
            codeGraphRepoRoot: repo.root,
          }),
        ),
    ],
  ];

  it.each(starts)('%s 응답은 기다리는 명령이 있을 때만 그 레포 것을 싣는다', async (_name, run) => {
    addPending(other.root);
    const empty = JSON.parse(await run()) as Reply;
    expect(empty.error).toBeUndefined();
    expect(empty).not.toHaveProperty('decisions');

    const id = addPending(repo.root);
    const res = JSON.parse(await run()) as Reply;
    expect(res.decisions).toHaveLength(1);
    expect(res.decisions![0]).toMatchObject({ id, kind: 'command-approval', owner: null });
    expect(res.decisions![0]!.onAnswer['approve']).toEqual({
      name: 'approve-command',
      args: { id },
    });
  });

  it('다섯 개까지 최근에 나온 것부터 싣고 나머지는 수만 알린다', async () => {
    const ids: string[] = [];
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      for (let i = 0; i < 6; i += 1) {
        vi.setSystemTime(Date.UTC(2026, 0, 1, 0, i));
        ids.push(addPending(repo.root, `./s${i}.sh`));
        if (i === 4) {
          const full = JSON.parse(await starts[0]![1]()) as Reply;
          expect(full.decisions).toHaveLength(5);
          expect(full).not.toHaveProperty('decisionsOmitted');
        }
      }
      // 먼저 올라온 명령이 다시 나오면 앞으로 온다
      vi.setSystemTime(Date.UTC(2026, 0, 1, 1));
      addPending(repo.root, './s0.sh');
      const res = JSON.parse(await starts[0]![1]()) as Reply;
      expect(res.decisions!.map((d) => d.id)).toEqual([0, 5, 4, 3, 2].map((i) => ids[i]));
      expect(res.decisionsOmitted).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('사람 확인', () => {
    it('명령 승인과 함께 최근에 올라온 것부터 싣고 다른 레포 항목은 뺀다', () => {
      const command = addPending(repo.root);
      const newer = addHumanEye(repo.root, LATER);
      const older = addHumanEye(repo.root, '2000-01-01T00:00:00.000Z');
      addHumanEye(other.root, LATER);

      const { decisions } = pendingDecisionFields(repo.root);

      expect(decisions!.map((d) => [d.id, d.kind])).toEqual([
        [newer, 'human-eye-check'],
        [command, 'command-approval'],
        [older, 'human-eye-check'],
      ]);
      expect(decisions![0]!.question).toContain('버튼 색이 시안과 같다');
    });

    it('답한 항목은 안 싣는다', () => {
      const id = addHumanEye(repo.root, LATER);
      answerHumanEyeCheck(id, 'rejected', { answeredAt: LATER });
      expect(pendingDecisionFields(repo.root)).toEqual({});
    });

    it('올린 폴더가 지워진 항목이 있어도 나머지를 싣는다', () => {
      addHumanEye(resolve(home, 'gone'), LATER);
      const id = addHumanEye(repo.root, LATER);
      expect(pendingDecisionFields(repo.root).decisions!.map((d) => d.id)).toEqual([id]);
    });

    it('목록이 깨지면 이유를 싣고 명령 승인은 그대로 싣는다', () => {
      const command = addPending(repo.root);
      addHumanEye(repo.root, LATER);
      writeFileSync(humanEyeChecksPath(), '{ 깨짐');

      const fields = pendingDecisionFields(repo.root);

      expect(fields.decisions!.map((d) => d.id)).toEqual([command]);
      expect(fields.decisionsError).toContain('읽지 못했어요');
    });
  });

  describe('막힌 태스크', () => {
    interface TaskReply extends Reply {
      nextTaskIds?: string[];
      hint?: string;
      taskAttempts?: Record<string, unknown>;
      blockedTasks?: { taskId: string; decisionId: string; failures: number; lastReason: string }[];
      waitingOnBlockedTaskIds?: string[];
      blockedTaskWarnings?: string[];
      personDecidedTasks?: { taskId: string; choice: string; answeredFrom: string | null }[];
      message?: string;
      resumeContext?: { nextTaskId: string | null; nextTaskIds: string[] };
    }

    const fail = (sessionId: string, taskId = 'task-0') =>
      fx.call<TaskReply>({
        action: 'execute_task',
        sessionId,
        cwd: repo.root,
        taskResult: { taskId, status: 'failed', output: '포트가 이미 쓰이고 있다', artifacts: [] },
      });

    async function blockFirstTask(tasks = [...linearTasks, makeTask('task-3', [], 2)]) {
      const { sessionId } = fx.executingSession(tasks);
      await fail(sessionId);
      const second = await fail(sessionId);
      return { sessionId, second, third: await fail(sessionId) };
    }

    it('막힌 태스크만 선택지 네 개와 함께 결정 목록에 오른다', async () => {
      const { second, third } = await blockFirstTask();

      expect(second).not.toHaveProperty('decisions');
      expect(second.taskAttempts).toEqual({
        taskId: 'task-0',
        consecutiveFailures: 2,
        threshold: 3,
        remaining: 1,
        blocked: false,
      });

      expect(third.taskAttempts).toMatchObject({ consecutiveFailures: 3, blocked: true });
      expect(third.nextTaskIds).toEqual(['task-3']);
      expect(third.waitingOnBlockedTaskIds).toEqual(['task-1', 'task-2']);
      expect(third.decisions).toHaveLength(1);
      const decision = third.decisions![0]!;
      expect(decision).toMatchObject({
        id: third.blockedTasks![0]!.decisionId,
        kind: 'blocked-task',
        owner: null,
      });
      expect(decision.question).toContain('task-0');
      expect(decision.question).toContain('3번 연속 실패');
      expect(decision.question).toContain('포트가 이미 쓰이고 있다');
      expect(decision.options.map((o) => o.id)).toEqual(['retry', 'manual', 'skip', 'abort']);
      expect(Object.values(decision.onAnswer).map((a) => a.name)).toEqual([
        'retry-blocked-task',
        'fix-blocked-task',
        'skip-blocked-task',
        'abort-blocked-session',
      ]);

      expect(pendingDecisionFields(repo.root).decisions!.map((d) => d.id)).toEqual([decision.id]);
      expect(pendingDecisionFields(other.root)).toEqual({});
    });

    it('막힌 태스크를 또 내면 거절하고 항목은 하나로 둔다', async () => {
      vi.mocked(gestaltNotify).mockClear();
      const { sessionId, third } = await blockFirstTask();
      const again = await fail(sessionId);
      const notified = vi.mocked(gestaltNotify).mock.calls.map(([n]) => n);
      expect(notified.filter((n) => n.event === 'task_blocked')).toHaveLength(1);
      expect(again.error).toContain('is blocked after 3 consecutive failures');
      expect(again.decisions!.map((d) => d.id)).toEqual(third.decisions!.map((d) => d.id));
      expect(listBlockedTasks()).toHaveLength(1);
    });

    it('적힌 답은 다음 호출이 반영하고 목록에서 뺀다', async () => {
      const { sessionId, third } = await blockFirstTask();
      answerBlockedTask(third.decisions![0]!.id, 'retry', { answeredAt: LATER });
      const resumed = await fx.call<TaskReply>({ action: 'resume', sessionId, cwd: repo.root });
      expect(resumed).not.toHaveProperty('decisions');
      expect(resumed).not.toHaveProperty('blockedTasks');
      expect(fx.engine.getSession(sessionId).nextTaskIds).toContain('task-0');
      expect(listBlockedTasks()).toEqual([]);
    });

    it('실행 종료로 답하면 상태 조회만 받고 나머지 호출은 돌려보낸다', async () => {
      const { sessionId, third } = await blockFirstTask();
      writeActiveSession(repo.root, sessionId, 'spec-1');
      answerBlockedTask(third.decisions![0]!.id, 'abort', {
        answeredAt: LATER,
        answeredFrom: '/repo/wt',
      });
      const evaluated = await fx.call<TaskReply>({
        action: 'evaluate',
        sessionId,
        cwd: repo.root,
      });
      expect(evaluated.error).toContain('A person ended this session');
      expect(evaluated).not.toHaveProperty('decisions');
      const status = await fx.call<TaskReply>({ action: 'status', sessionId });
      expect(status.error).toBeUndefined();
      // 누가 끝냈는지 사람이 알아볼 수 있게 끝난 뒤의 응답마다 답한 자리를 싣는다
      for (const reply of [evaluated, status]) {
        expect(reply.personDecidedTasks).toEqual([
          { taskId: 'task-0', choice: 'abort', answeredFrom: '/repo/wt' },
        ]);
        expect(reply.hint).toContain('직접 답한 것이 맞는지');
      }
      expect(fx.engine.getSession(sessionId)).toMatchObject({
        status: 'failed',
        terminationReason: 'blocked_task_abort',
      });
      expect(readActiveSession(repo.root)).toBeNull();
    });

    it('핸들러가 도는 사이에 실행 종료로 답해도 활성 세션 기록을 비운다', async () => {
      const { sessionId, third } = await blockFirstTask();
      writeActiveSession(repo.root, sessionId, 'spec-1');
      const adapter = new RecordingAdapter();
      const guard = guardBlockedTasks(
        fx.engine,
        { action: 'status', sessionId, cwd: repo.root },
        adapter,
      );
      answerBlockedTask(third.decisions![0]!.id, 'abort', { answeredAt: LATER });
      guard.finish('{}');
      expect(readActiveSession(repo.root)).toBeNull();
      expect(adapter.cleared).toBe(1);
    });

    it('다른 버전이 쓴 목록이면 경고만 싣고 파일을 그대로 둔다', async () => {
      const { sessionId } = fx.executingSession();
      const raw = '{"version":2,"items":[]}';
      mkdirSync(dirname(blockedTasksPath()), { recursive: true });
      writeFileSync(blockedTasksPath(), raw);
      for (let i = 0; i < 2; i += 1) {
        expect(await fail(sessionId)).not.toHaveProperty('blockedTaskWarnings');
      }
      const third = await fail(sessionId);
      expect(third.taskAttempts).toMatchObject({ blocked: true });
      expect(third.blockedTaskWarnings!.join()).toContain('읽지 못했어요');
      expect(readFileSync(blockedTasksPath(), 'utf-8')).toBe(raw);
    });

    it('안 바뀐 파일을 완료로 세 번 내도 막히고 다음 태스크로 안내한다', async () => {
      const { sessionId } = fx.plannedSession([
        makeTask('task-0', [], 0),
        makeTask('task-2', [], 2),
      ]);
      const baseline = await fx.engine.captureBaseline(sessionId, repo.root);
      expect(fx.engine.startExecution(sessionId, { repoRoot: repo.root, ...baseline }).ok).toBe(
        true,
      );
      const complete = () =>
        fx.call<TaskReply>({
          action: 'execute_task',
          sessionId,
          cwd: repo.root,
          taskResult: {
            taskId: 'task-0',
            status: 'completed',
            output: '끝',
            artifacts: ['a.txt'],
          },
        });
      await complete();
      await complete();
      const third = await complete();
      expect(third).toMatchObject({
        recorded: false,
        nextAction: 'execute_task',
        nextTaskIds: ['task-2'],
        taskAttempts: { blocked: true },
      });
      expect(third.message).toContain('다시 제출하지 마세요');
      const resumed = await fx.call<TaskReply>({ action: 'resume', sessionId, cwd: repo.root });
      expect(resumed.resumeContext).toMatchObject({
        nextTaskId: 'task-2',
        nextTaskIds: ['task-2'],
      });
    });

    it('막힌 태스크만 남았으면 resume이 끝났다고 하지 않고 돌릴 태스크가 없다고 알린다', async () => {
      const { sessionId } = await blockFirstTask([makeTask('task-0', [], 0)]);
      const resumed = await fx.call<TaskReply>({ action: 'resume', sessionId, cwd: repo.root });
      expect(resumed.resumeContext).toMatchObject({ nextTaskId: null, nextTaskIds: [] });
      expect(resumed.message).toContain('No task can run right now.');
      expect(resumed.message).toContain('막힌 태스크: task-0');
    });

    it.each([0, 3])('status는 세션의 차단 기준 %i을 싣는다', async (threshold) => {
      const { sessionId } = fx.executingSession();
      const session = fx.engine.getSession(sessionId);
      session.taskBreakerThreshold = threshold;
      const status = await fx.call<TaskReply>({ action: 'status', sessionId });
      expect(status).toMatchObject({ session: { taskBreakerThreshold: threshold } });
    });

    it('목록이 깨져 있어도 태스크는 막히고 깨진 파일은 옮긴 뒤 다시 올린다', async () => {
      const { sessionId } = fx.executingSession();
      await fail(sessionId);
      await fail(sessionId);
      mkdirSync(dirname(blockedTasksPath()), { recursive: true });
      writeFileSync(blockedTasksPath(), '{ 깨짐');

      const third = await fail(sessionId);

      expect(third.taskAttempts).toMatchObject({ blocked: true });
      expect(third.decisions).toHaveLength(1);
      expect(listBlockedTasks()).toHaveLength(1);
      expect(readdirSync(dirname(blockedTasksPath())).length).toBeGreaterThan(1);
    });
  });

  it.each<[string, () => void, string]>([
    ['내용이 깨져', () => writeFileSync(pendingCommandsPath(), '{ 깨짐'), '읽지 못했어요'],
    [
      '읽을 수 없는 폴더로 바뀌어',
      () => {
        rmSync(pendingCommandsPath());
        mkdirSync(pendingCommandsPath());
      },
      'EISDIR',
    ],
  ])(
    '대기 목록 파일이 %s 있어도 시작 응답은 나가고 못 읽은 이유를 싣는다',
    async (_name, breakFile, reason) => {
      addPending(repo.root);
      breakFile();
      const res = JSON.parse(await starts[0]![1]()) as Reply;
      expect(res.error).toBeUndefined();
      expect(res).not.toHaveProperty('decisions');
      expect(res.decisionsError).toContain(reason);
    },
  );
});
