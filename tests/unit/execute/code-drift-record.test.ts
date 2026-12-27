import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ExecuteConfig } from '#core/core/config.js';
import { DRIFT_THRESHOLD } from '#core/core/constants.js';
import type { AtomicTask, DriftScore, TaskExecutionResult } from '#core/core/types.js';
import { EventType } from '#core/events/types.js';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import {
  createExecuteFixture,
  makeTask,
  type ExecuteFixture,
} from '../../helpers/execute-fixture.js';

function executeConfig(overrides: Partial<ExecuteConfig>): ExecuteConfig {
  return {
    driftThreshold: DRIFT_THRESHOLD,
    successThreshold: 0.85,
    goalAlignmentThreshold: 0.8,
    ...overrides,
  };
}

// git을 여러 번 띄우므로 부하가 걸린 머신에서는 기본 5초를 넘긴다
describe('바뀐 파일로 내는 이탈 점수', { timeout: 30_000 }, () => {
  interface Reply {
    status: string;
    recorded?: boolean;
    artifactCheck?: string;
    driftScore?: DriftScore;
    message: string;
  }

  const fixtures: ExecuteFixture[] = [];
  let repo: string;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'gestalt-code-drift-'));
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    git('config', 'commit.gpgsign', 'false');
    writeFileSync(join(repo, 'README.md'), '# repo\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
  });

  afterEach(() => {
    for (const fixture of fixtures.splice(0)) fixture.close();
    rmSync(repo, { recursive: true, force: true });
  });

  async function startIn(
    cwd: string,
    config: Partial<ExecuteConfig>,
    planned: AtomicTask[],
  ): Promise<{ fixture: ExecuteFixture; sessionId: string }> {
    const fixture = createExecuteFixture('code-drift', undefined, executeConfig(config));
    fixtures.push(fixture);
    const { sessionId } = fixture.plannedSession(planned);
    await fixture.call({ action: 'execute_start', sessionId, cwd });
    return { fixture, sessionId };
  }

  function submit(
    { fixture, sessionId }: { fixture: ExecuteFixture; sessionId: string },
    taskResult: Partial<TaskExecutionResult>,
  ): Promise<Reply> {
    return fixture.call<Reply>({
      action: 'execute_task',
      sessionId,
      taskResult: {
        taskId: 'task-0',
        status: 'completed',
        output: 'Handler test goal in TypeScript',
        artifacts: [],
        ...taskResult,
      },
    });
  }

  const measuredEvents = ({ fixture, sessionId }: { fixture: ExecuteFixture; sessionId: string }) =>
    fixture.store
      .replay('execute', sessionId)
      .filter((e) => e.eventType === EventType.EXECUTE_DRIFT_MEASURED)
      .map((e) => (e.payload as { driftScore: DriftScore }).driftScore);

  it('이탈 점수는 기록만 하고 기존 판정을 바꾸지 않는다', async () => {
    const tasks = [
      { ...makeTask('task-0', [], 0), files: [] },
      { ...makeTask('task-1', [], 1), files: ['other.ts'] },
      { ...makeTask('task-2', ['task-1'], 2), files: [] },
    ];
    const scored = await startIn(repo, {}, tasks);
    // 태스크 기준점을 끄면 같은 입력에서 점수만 빠진다
    const plain = await startIn(repo, { taskBaseline: 'session' }, tasks);
    for (const name of ['a.ts', 'b.ts']) writeFileSync(join(repo, name), 'export {};\n');

    const refused = await submit(scored, { artifacts: ['a.ts'] });
    expect(refused).toMatchObject({ status: 'verification_failed', recorded: false });
    expect(refused.driftScore).toBeUndefined();
    expect(measuredEvents(scored)).toEqual([]);

    const artifacts = ['a.ts', 'b.ts'];
    const fileReasons = artifacts.map((path) => ({ path, reason: '필요해서' }));
    const withScore = await submit(scored, { artifacts, fileReasons });
    const without = await submit(plain, { artifacts, fileReasons });

    expect(withScore.driftScore).toEqual({
      taskId: 'task-0',
      code: {
        status: 'measured',
        score: 1,
        baselineScope: 'task',
        attribution: 'exclusive',
        counts: { changed: 2, unreported: 1, unplanned: 2, shared: 0, drifted: 2 },
        unreportedFiles: ['b.ts'],
        unplannedFiles: ['a.ts', 'b.ts'],
      },
    });
    expect(without.driftScore).toEqual({
      taskId: 'task-0',
      code: { status: 'skipped', skipped: 'task_baseline_off' },
    });
    expect(withScore.artifactCheck).toBe(without.artifactCheck);
    expect(withScore.message).toBe(without.message);

    expect(measuredEvents(scored)).toEqual([withScore.driftScore]);
    const replayed = new PassthroughExecuteEngine(scored.fixture.store);
    expect(replayed.getSession(scored.sessionId).driftHistory).toEqual([withScore.driftScore]);
  });

  it('스펙과 겹치는 말이 없는 결과와 낮은 driftThreshold에도 경고와 회고를 안 붙인다', async () => {
    const started = await startIn(repo, { driftThreshold: 0.05 }, [
      makeTask('task-0', [], 0),
      makeTask('task-1', [], 1),
    ]);
    writeFileSync(join(repo, 'a.ts'), 'export {};\n');
    const reply = await submit(started, {
      artifacts: ['a.ts'],
      output: '날씨 예보 대시보드에 지도와 차트를 붙였다',
    });
    expect(Object.keys(reply.driftScore!).sort()).toEqual(['code', 'taskId']);
    expect(reply).not.toHaveProperty('retrospectiveContext');
    expect(reply.message).not.toMatch(/drift|retrospective/i);
    expect(started.fixture.store.replay('execute', started.sessionId)).not.toContainEqual(
      expect.objectContaining({ eventType: EventType.EXECUTE_DRIFT_RETROSPECTIVE }),
    );
  });

  it('실패로 낸 태스크는 재지 않는다', async () => {
    const started = await startIn(repo, {}, [makeTask('task-0', [], 0)]);
    writeFileSync(join(repo, 'a.ts'), 'export {};\n');
    const reply = await submit(started, { status: 'failed', output: '빌드 실패' });
    expect(reply.driftScore).toBeUndefined();
    expect(measuredEvents(started)).toEqual([]);
    expect(started.fixture.engine.getSession(started.sessionId).driftHistory).toEqual([]);
  });

  it('계획에 files가 없는 병렬 태스크가 보고를 빠뜨리면 0점이 아니라 사유를 남긴다', async () => {
    const started = await startIn(repo, {}, [makeTask('task-0', [], 0), makeTask('task-1', [], 1)]);
    for (const name of ['a.ts', 'b.ts']) writeFileSync(join(repo, name), 'export {};\n');
    const reply = await submit(started, { artifacts: ['a.ts'] });
    expect(reply.driftScore!.code).toEqual({ status: 'skipped', skipped: 'unattributable' });
    expect(measuredEvents(started)[0]!.code).toEqual(reply.driftScore!.code);
  });

  it('계획에 files가 있으면 옆 태스크 몫이 섞여도 점수를 낸다', async () => {
    const started = await startIn(repo, {}, [
      { ...makeTask('task-0', [], 0), files: ['a.ts'] },
      makeTask('task-1', [], 1),
    ]);
    for (const name of ['a.ts', 'b.ts']) writeFileSync(join(repo, name), 'export {};\n');
    const reply = await submit(started, { artifacts: ['a.ts'] });
    expect(reply.driftScore!.code).toMatchObject({
      status: 'measured',
      score: 0,
      counts: { changed: 2, shared: 1, drifted: 0 },
    });
  });

  it('git 레포가 아니면 0점이 아니라 건너뛴 사유를 남기고 태스크는 기록한다', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'gestalt-code-drift-nogit-'));
    try {
      const started = await startIn(outside, {}, [makeTask('task-0', [], 0)]);
      const reply = await submit(started, { artifacts: ['a.ts'] });
      expect(reply.driftScore!.code).toEqual({ status: 'skipped', skipped: 'no_baseline' });
      expect(measuredEvents(started)[0]!.code).toEqual(reply.driftScore!.code);
      expect(started.fixture.engine.getSession(started.sessionId).completedTaskIds).toEqual([
        'task-0',
      ]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
