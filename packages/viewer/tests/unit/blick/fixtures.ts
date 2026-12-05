import type {
  AtomicTask,
  ExecuteSession,
  ExecutionPlan,
  InterviewSession,
  SessionOrigin,
  Spec,
} from '#core/core/types.js';
import type { SpecRecord } from '#engine/spec/repository.js';
import type { BlickData } from '#viewer/blick/store.js';

export const NOW = Date.parse('2026-12-05T12:00:00.000Z');
export const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

export const REPO_A: SessionOrigin = {
  repoRoot: '/work/repo-a',
  worktreePath: '/work/repo-a-wt/feature',
  branch: 'feature-a',
};
export const REPO_B: SessionOrigin = {
  repoRoot: '/work/repo-b',
  worktreePath: '/work/repo-b',
  branch: 'main',
};

export function makeSpec(
  specId: string,
  over: Partial<Spec['metadata']> & { goal?: string } = {},
): Spec {
  const { goal, ...meta } = over;
  return {
    version: '1',
    goal: goal ?? `목표 ${specId}`,
    constraints: [],
    acceptanceCriteria: ['AC 하나', 'AC 둘'],
    ontologySchema: { entities: [], relations: [] },
    gestaltAnalysis: [],
    metadata: {
      specId,
      interviewSessionId: 'text-input',
      resolutionScore: 0.9,
      generatedAt: minutesAgo(30),
      ...meta,
    },
  } as Spec;
}

export function makeSpecRecord(
  spec: Spec,
  origin: SessionOrigin = {},
  generatedAt = minutesAgo(30),
): SpecRecord {
  return { spec, origin, generatedAt };
}

export function makeInterview(
  sessionId: string,
  over: Partial<InterviewSession> = {},
): InterviewSession {
  return {
    sessionId,
    topic: `주제 ${sessionId}`,
    status: 'completed',
    projectType: 'greenfield',
    rounds: [],
    resolutionScore: null,
    createdAt: minutesAgo(60),
    updatedAt: minutesAgo(40),
    ...over,
  } as InterviewSession;
}

export function makeTask(taskId: string, over: Partial<AtomicTask> = {}): AtomicTask {
  return {
    taskId,
    title: `태스크 ${taskId}`,
    description: '',
    sourceAC: [0],
    isImplicit: false,
    estimatedComplexity: 'low',
    dependsOn: [],
    ...over,
  };
}

export function makePlan(specId: string, tasks: AtomicTask[]): ExecutionPlan {
  return {
    planId: `plan-${specId}`,
    specId,
    classifiedACs: [],
    atomicTasks: tasks,
    taskGroups: [
      {
        groupId: 'g1',
        name: '그룹',
        domain: 'core',
        taskIds: tasks.map((t) => t.taskId),
        reasoning: '',
      },
    ],
    dagValidation: {
      isValid: true,
      hasCycles: false,
      hasConflicts: false,
      topologicalOrder: tasks.map((t) => t.taskId),
    },
    parallelGroups: [],
    createdAt: minutesAgo(50),
  } as ExecutionPlan;
}

export function makeExecute(
  sessionId: string,
  spec: Spec,
  over: Partial<ExecuteSession> = {},
): ExecuteSession {
  return {
    sessionId,
    specId: spec.metadata.specId,
    spec,
    status: 'executing',
    currentStep: 4,
    planningSteps: [],
    executionPlan: makePlan(spec.metadata.specId, [makeTask('t1'), makeTask('t2')]),
    taskResults: [],
    completedTaskIds: [],
    nextTaskId: 't1',
    nextTaskIds: ['t1'],
    subTasks: [],
    driftHistory: [],
    evolutionHistory: [],
    currentGeneration: 0,
    lateralTriedPersonas: [],
    lateralAttempts: 0,
    humanGates: [],
    createdAt: minutesAgo(50),
    updatedAt: minutesAgo(5),
    ...over,
  } as ExecuteSession;
}

export function emptyData(): BlickData {
  return { executes: [], interviews: [], specs: [], activity: {} };
}

/** 그룹 셋: g1 → g2, g1 → g3, g2 → g3 */
export function threeGroupPlan(specId: string): ExecutionPlan {
  const tasks = [
    makeTask('t1', { sourceAC: [0] }),
    makeTask('t2', { sourceAC: [0], dependsOn: ['t1'] }),
    makeTask('t3', { sourceAC: [1], dependsOn: ['t1'] }),
    makeTask('t4', { sourceAC: [1], dependsOn: ['t2', 't3'] }),
    makeTask('t5', { sourceAC: [1], dependsOn: ['t3'] }),
  ];
  return {
    planId: `plan-${specId}`,
    specId,
    classifiedACs: [
      {
        acIndex: 0,
        acText: 'AC 하나',
        classification: 'figure',
        priority: 'critical',
        reasoning: '',
      },
      { acIndex: 1, acText: 'AC 둘', classification: 'ground', priority: 'low', reasoning: '' },
    ],
    atomicTasks: tasks,
    taskGroups: [
      { groupId: 'g1', name: '바탕', domain: 'core', taskIds: ['t1', 't2'], reasoning: '' },
      { groupId: 'g2', name: '화면', domain: 'ui', taskIds: ['t3'], reasoning: '' },
      { groupId: 'g3', name: '서버', domain: 'server', taskIds: ['t4', 't5'], reasoning: '' },
    ],
    dagValidation: {
      isValid: true,
      hasCycles: false,
      hasConflicts: false,
      topologicalOrder: tasks.map((t) => t.taskId),
      criticalPath: [],
    },
    parallelGroups: [],
    createdAt: minutesAgo(50),
  } as ExecutionPlan;
}
