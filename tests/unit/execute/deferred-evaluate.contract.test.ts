import { describe, it, expect, beforeEach, afterEach, beforeAll, vi } from 'vitest';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { readActiveSession, writeActiveSession } from '#engine/execute/rule-writer.js';
import { codeGraphEngine } from '#code-graph/code-graph/index.js';
import type { BlastRadiusResult } from '#code-graph/code-graph/types.js';
import { PlanRepositoryError } from '#core/core/errors.js';
import type { StructuralCommand } from '#core/core/types.js';
import { handleExecutePassthrough } from '../../../src/mcp/tools/execute-passthrough.js';
import type { ExecuteInput } from '../../../src/mcp/schemas.js';
import {
  createExecuteFixture,
  linearTasks,
  RecordingAdapter,
  type ExecuteFixture,
} from '../../helpers/execute-fixture.js';
import { createFakeRepo, cleanupFakeRepos, type FakeRepo } from '../../helpers/fake-repo.js';
import { EMBEDDING_WARMUP_TIMEOUT, warmDriftEmbedding } from '../../helpers/warm-embedding.js';
import { FIXTURE_EVIDENCE } from '../../helpers/evidence.js';

beforeAll(warmDriftEmbedding, EMBEDDING_WARMUP_TIMEOUT);

/**
 * PR 여러 개로 나눈 계획은 코디네이터가 태스크마다 PR 주소만 남기고(noCodeChange) evaluate를 PR이
 * 다 머지될 때까지 미룬다. 그 세션을 나중에 다른 프로세스에서 이어 받아 평가하는 경로다.
 */

const PKG = JSON.stringify({ name: 'fixture', scripts: { lint: 'x', build: 'x', test: 'x' } });
const PR_URLS = [
  'https://github.com/acme/widget-kit/pull/11',
  'https://github.com/acme/widget-kit/pull/12',
  'https://github.com/acme/widget-kit/pull/13',
];

function fakeBlast(impactedFiles: string[] = []): BlastRadiusResult {
  return { impactedFiles, rankedFiles: [] } as unknown as BlastRadiusResult;
}

function passing(commands: StructuralCommand[]) {
  return {
    commands: commands.map((c) => ({ ...c, exitCode: 0, output: 'ok' })),
    allPassed: true,
  };
}

function allSatisfied(acCount: number) {
  return {
    verifications: Array.from({ length: acCount }, (_, acIndex) => ({
      acIndex,
      satisfied: true,
      evidence: [
        { kind: 'note', text: `merged in ${PR_URLS[acIndex]}` } as const,
        ...FIXTURE_EVIDENCE,
      ],
      gaps: [],
    })),
    overallScore: 0.95,
    goalAlignment: 0.95,
    recommendations: [],
  };
}

async function callWith<T = Record<string, unknown>>(
  engine: PassthroughExecuteEngine,
  input: Partial<ExecuteInput> & { action: ExecuteInput['action'] },
  adapter = new RecordingAdapter(),
): Promise<T> {
  return JSON.parse(await handleExecutePassthrough(engine, input as ExecuteInput, adapter)) as T;
}

describe('deferred evaluate after a multi-PR plan', () => {
  let fx: ExecuteFixture;
  let repo: FakeRepo;

  beforeEach(() => {
    fx = createExecuteFixture('deferred-evaluate');
    repo = createFakeRepo({ files: { 'package.json': PKG, 'pnpm-lock.yaml': '' } });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fx.close();
    cleanupFakeRepos();
  });

  /** 코디네이터 워크트리에서 계획하고 PR 묶음을 다 제출한 세션. 태스크 결과는 PR 주소뿐이다 */
  async function proxySubmittedSession(): Promise<string> {
    const { sessionId } = fx.plannedSession(linearTasks, undefined, repo.root);
    await fx.call({ action: 'execute_start', sessionId, cwd: repo.root });
    for (const [i, task] of linearTasks.entries()) {
      const res = await fx.call({
        action: 'execute_task',
        sessionId,
        cwd: repo.root,
        taskResult: {
          taskId: task.taskId,
          status: 'completed',
          output: `Opened ${PR_URLS[i]}`,
          artifacts: [],
          noCodeChange: true,
        },
      });
      expect(res.error).toBeUndefined();
    }
    return sessionId;
  }

  /** 시간이 지나 새로 뜬 MCP 서버. 같은 이벤트 저장소를 읽는다 */
  function laterEngine(): PassthroughExecuteEngine {
    return new PassthroughExecuteEngine(fx.store, undefined, undefined, undefined, codeGraphEngine);
  }

  function mergePullRequests(count: number): void {
    for (let i = 0; i < count; i++) {
      repo.commit(`Merge pull request #${11 + i}`, { [`src/pr-${11 + i}.ts`]: 'merged' });
    }
  }

  it('keeps the session open for evaluate after every task is submitted without files', async () => {
    const sessionId = await proxySubmittedSession();

    const session = laterEngine().getSession(sessionId);
    expect(session.status).toBe('executing');
    expect(session.evaluateStage).toBeUndefined();
    expect(session.taskResults.map((r) => r.noCodeChange)).toEqual([true, true, true]);
    expect(session.workingTreeBaseline?.head).toBe(repo.head());
  });

  it('feeds every merged PR since the run started to test selection', async () => {
    const sessionId = await proxySubmittedSession();
    mergePullRequests(3);
    vi.spyOn(codeGraphEngine, 'dbExists').mockReturnValue(true);
    const blast = vi.spyOn(codeGraphEngine, 'blastRadius').mockReturnValue(fakeBlast());

    const start = laterEngine().startEvaluation(sessionId);

    expect(start.ok).toBe(true);
    const changedFiles = blast.mock.calls[0]![1]!.changedFiles;
    expect(changedFiles).toEqual(
      expect.arrayContaining(
        ['src/pr-11.ts', 'src/pr-12.ts', 'src/pr-13.ts'].map((f) => resolve(repo.root, f)),
      ),
    );
  });

  it('only sees the merged part when called before every PR merged', async () => {
    // 엔진은 PR을 모른다. 일부만 머지된 채 부르면 그 변경만 보고 평가하므로 머지 확인은 스킬이 먼저 한다
    const sessionId = await proxySubmittedSession();
    mergePullRequests(1);
    vi.spyOn(codeGraphEngine, 'dbExists').mockReturnValue(true);
    const blast = vi.spyOn(codeGraphEngine, 'blastRadius').mockReturnValue(fakeBlast());

    expect(laterEngine().startEvaluation(sessionId).ok).toBe(true);

    const changedFiles = blast.mock.calls[0]![1]!.changedFiles;
    expect(changedFiles).toContain(resolve(repo.root, 'src/pr-11.ts'));
    expect(changedFiles).not.toContain(resolve(repo.root, 'src/pr-12.ts'));
  });

  it('marks proxy submissions in the contextual prompt so the PR links count as evidence', async () => {
    const sessionId = await proxySubmittedSession();
    mergePullRequests(3);
    const engine = laterEngine();

    const call1 = await callWith<{ structuralContext: { commands: StructuralCommand[] } }>(engine, {
      action: 'evaluate',
      sessionId,
    });
    const call2 = await callWith<{ contextualContext: { evaluatePrompt: string } }>(engine, {
      action: 'evaluate',
      sessionId,
      structuralResult: passing(call1.structuralContext.commands),
    });

    const prompt = call2.contextualContext.evaluatePrompt;
    for (const url of PR_URLS) expect(prompt).toContain(url);
    expect(prompt).toContain('artifacts: [] (noCodeChange)');
    expect(prompt).toContain('check the current code for that change');
  });

  it('leaves the note out when no task was submitted without files', async () => {
    const { sessionId } = fx.plannedSession(linearTasks, undefined, repo.root);
    fx.engine.startExecution(sessionId);
    for (const task of linearTasks) {
      await fx.engine.submitTaskResult(sessionId, {
        taskId: task.taskId,
        status: 'completed',
        output: 'done',
        artifacts: [`src/${task.taskId}.ts`],
      });
    }
    const commands = fx.engine.startEvaluation(sessionId);
    if (!commands.ok) throw commands.error;

    const call2 = fx.engine.submitStructuralResult(
      sessionId,
      passing(commands.value.structuralContext!.commands),
    );
    if (!call2.ok) throw call2.error;
    const prompt = call2.value.contextualContext!.evaluatePrompt;
    expect(prompt).not.toContain('(noCodeChange)');
    expect(prompt).not.toContain('check the current code for that change');
  });

  describe('when the planning checkout was removed', () => {
    it('asks for cwd instead of building npm commands from a missing directory', async () => {
      const sessionId = await proxySubmittedSession();
      rmSync(repo.root, { recursive: true, force: true });

      const start = laterEngine().startEvaluation(sessionId);

      expect(start.ok).toBe(false);
      if (!start.ok) {
        expect(start.error).toBeInstanceOf(PlanRepositoryError);
        expect(start.error.message).toContain(repo.root);
        expect((start.error as PlanRepositoryError).nextStep).toContain('cwd');
      }
    });

    it('builds commands from another checkout of the same repository', async () => {
      const sessionId = await proxySubmittedSession();
      rmSync(repo.root, { recursive: true, force: true });
      const other = createFakeRepo({ files: { 'package.json': PKG, 'pnpm-lock.yaml': '' } });

      const start = laterEngine().startEvaluation(sessionId, other.root);

      expect(start.ok).toBe(true);
      if (start.ok) {
        expect(start.value.structuralContext!.commands.map((c) => c.command)).toEqual([
          'pnpm run lint',
          'pnpm run build',
          'pnpm run test',
        ]);
      }
    });

    it('rejects a cwd that checks out a different repository', async () => {
      const sessionId = await proxySubmittedSession();
      rmSync(repo.root, { recursive: true, force: true });
      const other = createFakeRepo({
        owner: 'someone-else',
        files: { 'package.json': PKG, 'pnpm-lock.yaml': '' },
      });

      const start = laterEngine().startEvaluation(sessionId, other.root);

      expect(start.ok).toBe(false);
      if (!start.ok) {
        expect(start.error).toBeInstanceOf(PlanRepositoryError);
        expect(start.error.message).toContain('acme/widget-kit의 체크아웃이 아니에요');
        expect(start.error.message).toContain('someone-else/widget-kit');
      }
    });

    it('근거를 대조할 폴더도 같은 레포의 cwd를 받아 정하고 그 전에는 제출 횟수를 안 쓴다', async () => {
      const sessionId = await proxySubmittedSession();
      const engine = laterEngine();
      const start = engine.startEvaluation(sessionId, repo.root);
      if (!start.ok) throw start.error;
      const ran = engine.submitStructuralResult(
        sessionId,
        passing(start.value.structuralContext!.commands),
      );
      if (!ran.ok) throw ran.error;
      rmSync(repo.root, { recursive: true, force: true });
      const files = { 'package.json': PKG, 'pnpm-lock.yaml': '' };
      const same = createFakeRepo({ files });
      const stranger = createFakeRepo({ owner: 'someone-else', files });
      const result = allSatisfied(linearTasks.length);

      for (const cwd of [undefined, stranger.root]) {
        const refused = engine.submitEvaluation(sessionId, result, [], cwd);
        expect(refused.ok).toBe(false);
        if (!refused.ok) expect(refused.error).toBeInstanceOf(PlanRepositoryError);
      }
      expect(engine.getSession(sessionId).evidenceRejections).toBeUndefined();

      const accepted = engine.submitEvaluation(sessionId, result, [], same.root);
      if (!accepted.ok) throw accepted.error;
      expect(accepted.value.evidenceRejection).toBeUndefined();
      expect(engine.getSession(sessionId).status).toBe('completed');
    });

    it('uses cwd without an origin check when the plan was made outside GitHub', async () => {
      repo = createFakeRepo({
        remote: 'https://gitlab.com/acme/widget-kit.git',
        files: { 'package.json': PKG, 'pnpm-lock.yaml': '' },
      });
      const sessionId = await proxySubmittedSession();
      expect(laterEngine().getSession(sessionId).targetRepository).toBeUndefined();
      rmSync(repo.root, { recursive: true, force: true });
      const other = createFakeRepo({
        remote: 'https://gitlab.com/acme/widget-kit.git',
        files: { 'package.json': PKG, 'pnpm-lock.yaml': '' },
      });

      const start = laterEngine().startEvaluation(sessionId, other.root);

      expect(start.ok).toBe(true);
      if (start.ok) {
        expect(start.value.structuralContext!.commands.map((c) => c.command)).toEqual([
          'pnpm run lint',
          'pnpm run build',
          'pnpm run test',
        ]);
      }
    });
  });

  describe('active session pointer at the end of evaluate', () => {
    async function evaluateToEnd(sessionId: string, adapter: RecordingAdapter): Promise<void> {
      const engine = laterEngine();
      const call1 = await callWith<{ structuralContext: { commands: StructuralCommand[] } }>(
        engine,
        { action: 'evaluate', sessionId, cwd: repo.root },
      );
      await callWith(engine, {
        action: 'evaluate',
        sessionId,
        cwd: repo.root,
        structuralResult: passing(call1.structuralContext.commands),
      });
      const call3 = await callWith<{ status: string }>(
        engine,
        {
          action: 'evaluate',
          sessionId,
          cwd: repo.root,
          evaluationResult: allSatisfied(linearTasks.length),
        },
        adapter,
      );
      expect(call3.status).toBe('completed');
    }

    it('keeps the pointer of a run that started here in the meantime', async () => {
      const sessionId = await proxySubmittedSession();
      writeActiveSession(repo.root, 'newer-session', 'newer-spec');
      const adapter = new RecordingAdapter();

      await evaluateToEnd(sessionId, adapter);

      expect(readActiveSession(repo.root)?.sessionId).toBe('newer-session');
      expect(adapter.cleared).toBe(0);
    });

    it('clears the pointer that names this session', async () => {
      const sessionId = await proxySubmittedSession();
      expect(readActiveSession(repo.root)?.sessionId).toBe(sessionId);
      const adapter = new RecordingAdapter();

      await evaluateToEnd(sessionId, adapter);

      expect(readActiveSession(repo.root)).toBeNull();
      expect(adapter.cleared).toBe(1);
    });
  });
});
