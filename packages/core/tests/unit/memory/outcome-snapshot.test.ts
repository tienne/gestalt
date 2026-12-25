import { describe, expect, it } from 'vitest';
import {
  buildExecutionRecord,
  type ExecutionSnapshotInput,
} from '#core/memory/outcome/snapshot.js';

function input(overrides: Partial<ExecutionSnapshotInput> = {}): ExecutionSnapshotInput {
  return {
    executeSessionId: 'e1',
    specId: 's1',
    goal: '로그인 화면을 만든다',
    resolutionScore: 0.85,
    startedAt: '2026-01-01T00:00:00.000Z',
    evolveGenerations: 0,
    previousScores: [],
    taskStatuses: [],
    worktreePath: '/repo',
    files: [],
    snapshotAt: '2026-01-02T00:00:00.000Z',
    ...overrides,
  };
}

describe('buildExecutionRecord', () => {
  it('evolve 뒤 재평가한 세션의 횟수와 점수를 담는다', () => {
    const record = buildExecutionRecord(
      input({
        evolveGenerations: 1,
        previousScores: [0.6],
        evaluation: { overallScore: 0.9, goalAlignment: 0.95 },
      }),
    );

    expect(record).toMatchObject({
      status: 'evaluated',
      evolveGenerations: 1,
      firstScore: 0.6,
      finalScore: 0.9,
      goalAlignment: 0.95,
      resolutionScore: 0.85,
    });
  });

  it('한 번만 평가했으면 첫 점수와 최종 점수가 같다', () => {
    const record = buildExecutionRecord(
      input({ evaluation: { overallScore: 0.7, goalAlignment: 0.8 } }),
    );

    expect(record).toMatchObject({ firstScore: 0.7, finalScore: 0.7 });
  });

  it('평가 전이면 running이고 점수 칸은 null이다', () => {
    expect(buildExecutionRecord(input({ resolutionScore: undefined }))).toMatchObject({
      status: 'running',
      resolutionScore: null,
      firstScore: null,
      finalScore: null,
      goalAlignment: null,
      terminationReason: null,
      branch: null,
      baselineHead: null,
    });
  });

  it('evolve_fix나 막힌 태스크의 답으로 평가가 지워진 스냅샷에는 앞 세대의 첫 점수만 담긴다', () => {
    const record = buildExecutionRecord(
      input({ evolveGenerations: 1, previousScores: [0.5], terminationReason: 'caller' }),
    );

    expect(record).toMatchObject({
      status: 'terminated',
      terminationReason: 'caller',
      firstScore: 0.5,
      finalScore: null,
    });
  });

  it('완료와 실패 태스크를 따로 센다', () => {
    const record = buildExecutionRecord(
      input({ taskStatuses: ['completed', 'failed', 'completed', 'skipped'] }),
    );

    expect(record).toMatchObject({ completedTaskCount: 2, failedTaskCount: 1 });
  });

  it('목표는 한 줄로 접어 200자까지, 파일은 겹친 걸 빼고 200개까지 담는다', () => {
    const files = Array.from({ length: 250 }, (_, i) => `src/${i}.ts`);
    const record = buildExecutionRecord(
      input({ goal: ` 첫 줄\n\n  둘째 줄 ${'😀'.repeat(300)}`, files: ['src/0.ts', ...files] }),
    );

    expect(record.goal.startsWith('첫 줄 둘째 줄 😀')).toBe(true);
    expect(Array.from(record.goal)).toHaveLength(200);
    expect(record.goal.endsWith('😀')).toBe(true);
    expect(record.files).toEqual(files.slice(0, 200));
    expect(record.fileCount).toBe(250);
  });
});
