import { existsSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { EventStore } from '#core/events/store.js';
import { validateDAG } from '#engine/execute/dag-validator.js';
import { handleExecutePassthrough } from '../../src/mcp/tools/execute-passthrough.js';
import type { ExecuteInput } from '../../src/mcp/schemas.js';
import type { IHostAdapter } from '../../src/mcp/host-adapter.js';
import type { RoleAgentRegistry } from '#engine/agent/role-agent-registry.js';
import type {
  AcceptanceCriterionInput,
  Spec,
  AtomicTask,
  TaskGroup,
  PlanningStepInput,
  ClosureResult,
  ProximityResult,
  ContinuityResult,
} from '#core/core/types.js';
import { normalizeAcceptanceCriteria } from '#core/core/acceptance-criteria.js';

/** 문자열 AC는 옛 스펙처럼 AC-<순번+1>, manual 레코드로 바뀐다 */
export function makeSpec(
  acceptanceCriteria: AcceptanceCriterionInput[] = ['AC0', 'AC1', 'AC2'],
): Spec {
  return {
    version: '1.0',
    goal: 'Handler test goal',
    constraints: ['TypeScript'],
    acceptanceCriteria: normalizeAcceptanceCriteria(acceptanceCriteria),
    ontologySchema: {
      entities: [{ name: 'Task', description: 'A task', attributes: ['taskId'] }],
      relations: [{ from: 'Task', to: 'Task', type: 'depends_on' }],
    },
    gestaltAnalysis: [{ principle: 'closure', finding: 'fixture', confidence: 0.9 }],
    metadata: {
      specId: `spec-${randomUUID()}`,
      interviewSessionId: `interview-${randomUUID()}`,
      resolutionScore: 0.85,
      generatedAt: new Date().toISOString(),
    },
  };
}

export function makeTask(taskId: string, dependsOn: string[], acIndex: number): AtomicTask {
  return {
    taskId,
    title: `Task ${taskId}`,
    description: `Implement ${taskId}`,
    sourceAC: [acIndex],
    isImplicit: false,
    estimatedComplexity: 'low',
    dependsOn,
  };
}

/** task-0 → task-1 → task-2, AC 하나에 태스크 하나 */
export const linearTasks: AtomicTask[] = [
  makeTask('task-0', [], 0),
  makeTask('task-1', ['task-0'], 1),
  makeTask('task-2', ['task-1'], 2),
];

export function singleGroup(tasks: AtomicTask[]): TaskGroup[] {
  return [
    {
      groupId: 'group-0',
      name: 'All',
      domain: 'core',
      taskIds: tasks.map((t) => t.taskId),
      reasoning: 'single group',
    },
  ];
}

/** acIndex만 보내는 옛 호스트의 제출 꼴 */
export function figureGround(
  spec: Spec,
): Extract<PlanningStepInput, { principle: 'figure_ground' }> {
  return {
    principle: 'figure_ground',
    classifiedACs: spec.acceptanceCriteria.map((ac, acIndex) => ({
      acIndex,
      acText: ac.criterion,
      classification: 'figure' as const,
      priority: 'high' as const,
      reasoning: 'Core',
    })),
  };
}

export function planningSteps(spec: Spec, tasks: AtomicTask[] = linearTasks) {
  const groups = singleGroup(tasks);
  const closure: ClosureResult = { principle: 'closure', atomicTasks: tasks };
  const proximity: ProximityResult = { principle: 'proximity', taskGroups: groups };
  const continuity: ContinuityResult = {
    principle: 'continuity',
    dagValidation: validateDAG(tasks, groups),
  };
  return [figureGround(spec), closure, proximity, continuity] as const;
}

/** 파일에 아무것도 안 쓰고 호출 횟수만 센다 */
export class RecordingAdapter implements IHostAdapter {
  written: string[] = [];
  cleared = 0;
  async writeActiveContext(content: string): Promise<void> {
    this.written.push(content);
  }
  async clearActiveContext(): Promise<void> {
    this.cleared += 1;
  }
}

export interface ExecuteFixture {
  store: EventStore;
  engine: PassthroughExecuteEngine;
  dbPath: string;
  /** 핸들러를 거쳐 호출하고 JSON 응답을 파싱해 돌려준다 */
  call<T = Record<string, unknown>>(
    input: Partial<ExecuteInput> & { action: ExecuteInput['action'] },
    adapter?: IHostAdapter,
  ): Promise<T>;
  /** 엔진 메서드로 start만 마친 세션 */
  startedSession(spec?: Spec, codeGraphRepoRoot?: string): { sessionId: string; spec: Spec };
  /** 플래닝 4단계와 plan_complete까지 마친 세션 */
  plannedSession(
    tasks?: AtomicTask[],
    spec?: Spec,
    codeGraphRepoRoot?: string,
  ): { sessionId: string; spec: Spec };
  /** 실행까지 시작한 세션 */
  executingSession(tasks?: AtomicTask[], spec?: Spec): { sessionId: string; spec: Spec };
  close(): void;
}

export function createExecuteFixture(
  name: string,
  roleAgentRegistry?: RoleAgentRegistry,
  executeConfig?: ConstructorParameters<typeof PassthroughExecuteEngine>[3],
): ExecuteFixture {
  const dbPath = `.gestalt-test/${name}-${randomUUID()}.db`;
  const store = new EventStore(dbPath);
  const engine = new PassthroughExecuteEngine(store, undefined, roleAgentRegistry, executeConfig);

  const fixture: ExecuteFixture = {
    store,
    engine,
    dbPath,
    async call(input, adapter) {
      const raw = await handleExecutePassthrough(
        engine,
        input as ExecuteInput,
        adapter ?? new RecordingAdapter(),
      );
      return JSON.parse(raw);
    },
    startedSession(spec = makeSpec(), codeGraphRepoRoot) {
      const r = engine.start(spec, { codeGraphRepoRoot });
      if (!r.ok) throw r.error;
      return { sessionId: r.value.session.sessionId, spec };
    },
    plannedSession(tasks = linearTasks, spec = makeSpec(), codeGraphRepoRoot) {
      const { sessionId } = fixture.startedSession(spec, codeGraphRepoRoot);
      for (const step of planningSteps(spec, tasks)) {
        const r = engine.planStep(sessionId, step);
        if (!r.ok) throw r.error;
      }
      const done = engine.planComplete(sessionId);
      if (!done.ok) throw done.error;
      return { sessionId, spec };
    },
    executingSession(tasks = linearTasks, spec = makeSpec()) {
      const planned = fixture.plannedSession(tasks, spec);
      const r = engine.startExecution(planned.sessionId);
      if (!r.ok) throw r.error;
      return planned;
    },
    close() {
      store.close();
      for (const suffix of ['', '-wal', '-shm']) {
        if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix);
      }
    },
  };
  return fixture;
}
