import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { AtomicTask, ExecuteSession, ExecutionPlan } from '#core/core/types.js';
import { validateFinalizedSession, readPreparedPlan } from '#conductor/conductor/prepared-plan.js';
import { validateDAG } from '#engine/execute/dag-validator.js';

const SPEC_ID = 'spec-stored';

// 거절 규칙이 생기기 전에 저장된 스펙이라 AC 칸은 지금의 타입을 따르지 않을 수 있다
function storedSpec(acceptanceCriteria: unknown[]) {
  return {
    version: '1.0',
    goal: '저장된 계획 읽기',
    constraints: [],
    acceptanceCriteria,
    ontologySchema: { entities: [], relations: [] },
    gestaltAnalysis: [],
    metadata: {
      specId: SPEC_ID,
      interviewSessionId: 'interview-1',
      resolutionScore: 0.9,
      generatedAt: '2026-12-01T00:00:00.000Z',
    },
  };
}

function plan(): ExecutionPlan {
  const atomicTasks: AtomicTask[] = [
    {
      taskId: 'task-0',
      title: '태스크',
      description: '설명',
      sourceAC: [],
      isImplicit: true,
      estimatedComplexity: 'low',
      dependsOn: [],
    },
  ];
  const taskGroups = [
    { groupId: 'g', name: 'g', domain: 'core', taskIds: ['task-0'], reasoning: '하나' },
  ];
  return {
    planId: randomUUID(),
    specId: SPEC_ID,
    classifiedACs: [],
    atomicTasks,
    taskGroups,
    dagValidation: validateDAG(atomicTasks, taskGroups),
    parallelGroups: [['task-0']],
    createdAt: '2026-12-01T00:00:00.000Z',
  };
}

const prepared = (acceptanceCriteria: unknown[]) => ({
  version: 1,
  sessionId: randomUUID(),
  repo: 'acme/app',
  spec: storedSpec(acceptanceCriteria),
  plan: plan(),
});

describe('거절 규칙이 생기기 전에 저장한 스펙의 계획', () => {
  it('readPreparedPlan은 check 없는 test AC를 manual로 읽는다', () => {
    const read = readPreparedPlan(prepared([{ id: 'AC-1', criterion: '가', verifyBy: 'test' }]));
    expect(read.spec.acceptanceCriteria).toEqual([
      { id: 'AC-1', criterion: '가', verifyBy: 'manual' },
    ]);
  });

  it('readPreparedPlan은 AC가 빈 스펙도 읽는다', () => {
    expect(readPreparedPlan(prepared([])).spec.acceptanceCriteria).toEqual([]);
  });

  it('validateFinalizedSession은 AC가 빈 세션의 계획을 돌려준다', () => {
    const executionPlan = plan();
    const session = {
      status: 'plan_complete',
      spec: storedSpec([]),
      executionPlan,
    } as unknown as ExecuteSession;
    expect(validateFinalizedSession(session).planId).toBe(executionPlan.planId);
  });
});

it('버전 자리가 표준과 다른 옛 UUID도 읽는다', () => {
  const id = '11111111-1111-1111-1111-111111111111';
  const read = readPreparedPlan({
    ...prepared([]),
    sessionId: id,
    plan: { ...plan(), planId: id },
  });
  expect([read.sessionId, read.plan.planId]).toEqual([id, id]);
});
