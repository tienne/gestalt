import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import {
  createInitialExecuteSession,
  EXECUTE_AGGREGATE_TYPE,
  ExecuteSessionRepository,
} from '#engine/execute/repository.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import type { ExecutionPlan, Spec } from '#core/core/types.js';

const createSpec = (): Spec => ({
  version: '1.0',
  goal: 'initial session goal',
  constraints: [],
  acceptanceCriteria: ['AC0'],
  ontologySchema: { entities: [], relations: [] },
  gestaltAnalysis: [],
  metadata: {
    specId: `spec-${randomUUID()}`,
    interviewSessionId: `interview-${randomUUID()}`,
    resolutionScore: 0.9,
    generatedAt: new Date().toISOString(),
  },
});

const createPlan = (specId: string): ExecutionPlan => ({
  planId: randomUUID(),
  specId,
  classifiedACs: [],
  atomicTasks: [],
  taskGroups: [],
  dagValidation: {
    isValid: true,
    hasCycles: false,
    hasConflicts: false,
    topologicalOrder: [],
    criticalPath: [],
  },
  createdAt: new Date().toISOString(),
});

const baseInput = (spec: Spec) => ({
  sessionId: randomUUID(),
  specId: spec.metadata.specId,
  spec,
  origin: {},
  timestamp: '2026-12-14T00:00:00.000Z',
});

describe('createInitialExecuteSession', () => {
  it('preparedPlan이 없으면 planning 1단계에서 시작한다', () => {
    const spec = createSpec();
    const session = createInitialExecuteSession({ ...baseInput(spec), codeGraphRepoRoot: '/repo' });

    expect(session.status).toBe('planning');
    expect(session.currentStep).toBe(1);
    expect('executionPlan' in session).toBe(false);
    expect('assignedWorktree' in session).toBe(false);
    expect(session.codeGraphRepoRoot).toBe('/repo');
  });

  it('preparedPlan이 있으면 plan_complete 5단계에서 시작하고 워크트리를 배정한다', () => {
    const spec = createSpec();
    const plan = createPlan(spec.metadata.specId);
    const session = createInitialExecuteSession({
      ...baseInput(spec),
      preparedPlan: plan,
      codeGraphRepoRoot: '/repo',
    });

    expect(session.status).toBe('plan_complete');
    expect(session.currentStep).toBe(5);
    expect(session.executionPlan).toBe(plan);
    expect(session.assignedWorktree).toBe('/repo');
  });

  it('conductorPlan이 true일 때만 키를 둔다', () => {
    const spec = createSpec();

    expect(
      createInitialExecuteSession({ ...baseInput(spec), conductorPlan: true }).conductorPlan,
    ).toBe(true);
    expect('conductorPlan' in createInitialExecuteSession(baseInput(spec))).toBe(false);
    expect(
      'conductorPlan' in createInitialExecuteSession({ ...baseInput(spec), conductorPlan: false }),
    ).toBe(false);
  });

  it('origin이 비었으면 키를 두지 않고 시작 시각을 createdAt과 updatedAt에 쓴다', () => {
    const spec = createSpec();
    const session = createInitialExecuteSession(baseInput(spec));

    expect('origin' in session).toBe(false);
    expect(session.createdAt).toBe('2026-12-14T00:00:00.000Z');
    expect(session.updatedAt).toBe('2026-12-14T00:00:00.000Z');
  });
});

describe('ExecuteSessionRepository — 시작 이벤트 하나로 복원', () => {
  let store: EventStore | undefined;
  let dbPath = '';

  afterEach(() => {
    store?.close();
    store = undefined;
    for (const p of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
      if (p && existsSync(p)) rmSync(p);
    }
  });

  it('시작 이벤트의 conductorPlan을 복원한 세션에 그대로 둔다', () => {
    dbPath = `.gestalt-test/initial-session-${randomUUID()}.db`;
    store = new EventStore(dbPath);
    const spec = createSpec();
    const sessionId = randomUUID();
    store.append(EXECUTE_AGGREGATE_TYPE, sessionId, EventType.EXECUTE_SESSION_STARTED, {
      specId: spec.metadata.specId,
      goal: spec.goal,
      spec,
      conductorPlan: true,
    });

    const session = new ExecuteSessionRepository(store).reconstruct(sessionId);

    expect(session?.conductorPlan).toBe(true);
    expect(session?.status).toBe('planning');
    expect(session?.currentStep).toBe(1);
  });
});
