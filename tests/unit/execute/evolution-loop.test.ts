import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { validateSpecPatch } from '#engine/execute/spec-patch-validator.js';
import { applySpecPatch, foldSpecChanges } from '#engine/execute/spec-patch-applier.js';
import { identifyImpactedTasks } from '#engine/execute/impact-identifier.js';
import { checkTermination } from '#engine/execute/termination-detector.js';
import { isOk, isErr } from '#core/core/result.js';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  AcChanges,
  Spec,
  FigureGroundResult,
  ClosureResult,
  ProximityResult,
  ContinuityResult,
  TaskExecutionResult,
  AtomicTask,
  SpecPatch,
  EvolutionGeneration,
  StructuralResult,
  EvaluationResult,
  ProjectMemory,
} from '#core/core/types.js';
import type { ExecuteConfig } from '#core/core/config.js';
import { captureWorkingTreeBaseline } from '#engine/execute/artifact-verifier.js';
import { handleExecutePassthrough } from '../../../src/mcp/tools/execute-passthrough.js';
import { asRequested } from '../../helpers/structural.js';
import { handleEvaluate } from '../../../src/mcp/tools/execute/evaluate.js';
import type { IHostAdapter } from '../../../src/mcp/host-adapter.js';
import type { ExecuteInput } from '../../../src/mcp/schemas.js';
import { buildStatusResponse, type StatusSources } from '../../../src/mcp/tools/status.js';
import { SessionNotFoundError } from '#core/core/errors.js';
import { CODE_EVIDENCE } from '../../helpers/evidence.js';

// 막힘 기록은 홈에 남는다. 워커 홈은 다음 실행까지 이어져서 다른 테스트의 결정 목록에 섞인다
let home: string;
let previousHome: string | undefined;

beforeEach(() => {
  previousHome = process.env['GESTALT_HOME'];
  home = resolve('.gestalt-test', `evolution-loop-${randomUUID()}`);
  process.env['GESTALT_HOME'] = home;
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  if (previousHome === undefined) delete process.env['GESTALT_HOME'];
  else process.env['GESTALT_HOME'] = previousHome;
});

// ─── Test Helpers ─────────────────────────────────────────────

function createTestSpec(): Spec {
  return {
    version: '1.0.0',
    goal: 'Build a user authentication system with JWT tokens',
    constraints: ['Must use JWT', 'Must support OAuth2'],
    acceptanceCriteria: [
      'Users can register with email and password',
      'Users can login and receive JWT token',
      'Token refresh endpoint exists',
    ],
    ontologySchema: {
      entities: [
        { name: 'User', description: 'System user', attributes: ['email', 'password', 'role'] },
        { name: 'Token', description: 'JWT token', attributes: ['accessToken', 'refreshToken'] },
      ],
      relations: [{ from: 'User', to: 'Token', type: 'has_many' }],
    },
    gestaltAnalysis: [
      { principle: 'closure' as const, finding: 'Auth needs token refresh', confidence: 0.9 },
    ],
    metadata: {
      specId: randomUUID(),
      interviewSessionId: randomUUID(),
      resolutionScore: 0.85,
      generatedAt: new Date().toISOString(),
    },
  };
}

function createPlanningSteps() {
  const fgResult: FigureGroundResult = {
    principle: 'figure_ground',
    classifiedACs: [
      {
        acIndex: 0,
        acText: 'Users can register',
        classification: 'figure',
        priority: 'critical',
        reasoning: 'Core',
      },
      {
        acIndex: 1,
        acText: 'Users can login',
        classification: 'figure',
        priority: 'critical',
        reasoning: 'Core',
      },
      {
        acIndex: 2,
        acText: 'Token refresh',
        classification: 'ground',
        priority: 'medium',
        reasoning: 'Nice to have',
      },
    ],
  };
  const closureResult: ClosureResult = {
    principle: 'closure',
    atomicTasks: [
      {
        taskId: 'task-0',
        title: 'Setup user model',
        description: 'Create User model',
        sourceAC: [0],
        isImplicit: false,
        estimatedComplexity: 'low',
        dependsOn: [],
      },
      {
        taskId: 'task-1',
        title: 'Implement registration',
        description: 'Register endpoint',
        sourceAC: [0],
        isImplicit: false,
        estimatedComplexity: 'medium',
        dependsOn: ['task-0'],
      },
      {
        taskId: 'task-2',
        title: 'Implement login',
        description: 'Login endpoint',
        sourceAC: [1],
        isImplicit: false,
        estimatedComplexity: 'medium',
        dependsOn: ['task-0'],
      },
      {
        taskId: 'task-3',
        title: 'Token refresh',
        description: 'Refresh endpoint',
        sourceAC: [2],
        isImplicit: false,
        estimatedComplexity: 'low',
        dependsOn: ['task-2'],
      },
    ],
  };
  const proximityResult: ProximityResult = {
    principle: 'proximity',
    taskGroups: [
      {
        groupId: 'group-0',
        name: 'User Management',
        domain: 'auth',
        taskIds: ['task-0', 'task-1'],
        reasoning: 'User-related',
      },
      {
        groupId: 'group-1',
        name: 'Authentication',
        domain: 'auth',
        taskIds: ['task-2', 'task-3'],
        reasoning: 'Auth-related',
      },
    ],
  };
  const continuityResult: ContinuityResult = {
    principle: 'continuity',
    dagValidation: {
      isValid: true,
      hasCycles: false,
      hasConflicts: false,
      topologicalOrder: ['task-0', 'task-1', 'task-2', 'task-3'],
      criticalPath: ['task-0', 'task-2', 'task-3'],
    },
  };
  return { fgResult, closureResult, proximityResult, continuityResult };
}

function createCompletedTaskResults(): TaskExecutionResult[] {
  return [
    {
      taskId: 'task-0',
      status: 'completed',
      output: 'User model created with email password role fields',
      artifacts: ['src/models/user.ts'],
    },
    {
      taskId: 'task-1',
      status: 'completed',
      output: 'Registration endpoint with validation',
      artifacts: ['src/routes/register.ts'],
    },
    {
      taskId: 'task-2',
      status: 'completed',
      output: 'Login endpoint with JWT token generation',
      artifacts: ['src/routes/login.ts'],
    },
    {
      taskId: 'task-3',
      status: 'completed',
      output: 'Token refresh endpoint implemented',
      artifacts: ['src/routes/refresh.ts'],
    },
  ];
}

let dbPath: string;
let eventStore: EventStore;
let engine: PassthroughExecuteEngine;

// Helper to run through full planning and execution.
// repo를 넘기면 그 레포를 기준점으로 잡고 태스크마다 계획의 files에 적은 파일을 실제로 바꾼다
async function setupCompletedExecution(repo?: string) {
  const spec = createTestSpec();
  const startResult = engine.start(spec);
  if (!isOk(startResult)) throw new Error('start failed');
  const sessionId = startResult.value.session.sessionId;

  const { fgResult, closureResult, proximityResult, continuityResult } = createPlanningSteps();
  const results = createCompletedTaskResults();
  if (repo) {
    closureResult.atomicTasks.forEach((task, i) => (task.files = results[i]!.artifacts));
  }
  engine.planStep(sessionId, fgResult);
  engine.planStep(sessionId, closureResult);
  engine.planStep(sessionId, proximityResult);
  engine.planStep(sessionId, continuityResult);
  engine.planComplete(sessionId);
  const baseline = repo ? await captureWorkingTreeBaseline(repo) : null;
  engine.startExecution(sessionId, baseline ? { repoRoot: repo!, baseline } : undefined);

  for (const tr of results) {
    if (repo) writeRepoFile(repo, tr.artifacts[0]!, `// ${tr.taskId}\n`);
    await engine.submitTaskResult(sessionId, tr);
  }

  return sessionId;
}

function writeRepoFile(repo: string, path: string, text: string): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
}

function submitPassingStructural(sessionId: string): void {
  const evalStart = engine.startEvaluation(sessionId);
  engine.submitStructuralResult(
    sessionId,
    asRequested(evalStart, {
      commands: [{ name: 'build', command: 'build', exitCode: 0, output: 'OK' }],
      allPassed: true,
    }),
  );
}

// ─── Tests ──────────────────────────────────────────────────────

describe('Spec Patch Validator', () => {
  const spec = createTestSpec();

  it('accepts valid L1+L2 patch', () => {
    const patch: SpecPatch = {
      acceptanceCriteria: ['AC 1', 'AC 2'],
      constraints: ['Constraint A'],
    };
    const result = validateSpecPatch(patch, spec);
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it('rejects goal modification attempt', () => {
    const patch = { goal: 'New goal' } as unknown as SpecPatch;
    const result = validateSpecPatch(patch, spec);
    expect(result.valid).toBe(false);
    expect(result.errors[0]!.field).toBe('goal');
  });

  it('rejects empty acceptanceCriteria', () => {
    const patch: SpecPatch = { acceptanceCriteria: [] };
    const result = validateSpecPatch(patch, spec);
    expect(result.valid).toBe(false);
    expect(result.errors[0]!.field).toBe('acceptanceCriteria');
  });

  it('rejects entity deletion in L3', () => {
    const patch: SpecPatch = {
      ontologySchema: {
        entities: [
          // Missing 'User' entity — deletion
          { name: 'Token', description: 'JWT token', attributes: ['accessToken', 'refreshToken'] },
        ],
      },
    };
    const result = validateSpecPatch(patch, spec);
    expect(result.valid).toBe(false);
    expect(result.errors[0]!.message).toContain('User');
  });

  it('allows adding new entities in L3', () => {
    const patch: SpecPatch = {
      ontologySchema: {
        entities: [
          ...spec.ontologySchema.entities,
          { name: 'Session', description: 'Login session', attributes: ['sessionId', 'expiresAt'] },
        ],
      },
    };
    const result = validateSpecPatch(patch, spec);
    expect(result.valid).toBe(true);
  });
});

describe('Spec Patch Applier', () => {
  it('applies L1 patch and computes delta', () => {
    const spec = createTestSpec();
    const patch: SpecPatch = {
      acceptanceCriteria: ['New AC 1', 'New AC 2'],
    };
    const { newSpec, delta } = applySpecPatch(spec, patch, 1);

    expect(newSpec.acceptanceCriteria.map((ac) => ac.criterion)).toEqual(['New AC 1', 'New AC 2']);
    expect(newSpec.goal).toBe(spec.goal); // unchanged
    expect(delta.fieldsChanged).toContain('acceptanceCriteria');
    expect(delta.generation).toBe(1);
    expect(delta.similarity).toBeGreaterThan(0);
    expect(delta.similarity).toBeLessThan(1);
  });

  it('preserves original spec (immutability)', () => {
    const spec = createTestSpec();
    const original = JSON.parse(JSON.stringify(spec));
    applySpecPatch(spec, { constraints: ['new'] }, 1);
    expect(spec.constraints).toEqual(original.constraints);
  });

  it('keeps existing entity fields when the patch omits them', () => {
    const spec = createTestSpec();
    const { newSpec } = applySpecPatch(
      spec,
      { ontologySchema: { entities: [{ name: 'User' }, { name: 'Token' }] } },
      1,
    );

    expect(newSpec.ontologySchema.entities).toEqual(spec.ontologySchema.entities);
  });

  it('does not share the attributes array of an omitted field with the original spec', () => {
    const spec = createTestSpec();
    const original = JSON.parse(JSON.stringify(spec));
    const { newSpec } = applySpecPatch(
      spec,
      { ontologySchema: { entities: [{ name: 'User' }, { name: 'Token' }] } },
      1,
    );

    newSpec.ontologySchema.entities[0]!.attributes!.push('mutated');

    expect(spec.ontologySchema.entities).toEqual(original.ontologySchema.entities);
  });

  it('clears an entity field only when the patch gives an explicit empty value', () => {
    const spec = createTestSpec();
    const { newSpec } = applySpecPatch(
      spec,
      { ontologySchema: { entities: [{ name: 'Token', attributes: [] }] } },
      1,
    );

    expect(newSpec.ontologySchema.entities).toEqual([
      { name: 'Token', description: 'JWT token', attributes: [] },
    ]);
  });

  it('adds a new entity as given and fills nothing in', () => {
    const spec = createTestSpec();
    const { newSpec } = applySpecPatch(
      spec,
      { ontologySchema: { entities: [{ name: 'Session' }] } },
      1,
    );

    expect(newSpec.ontologySchema.entities).toEqual([{ name: 'Session' }]);
  });
});

describe('이어서 낸 패치의 변경 합치기', () => {
  const none: AcChanges = { added: [], removed: [], modified: [] };
  const delta = (acChanges?: Partial<AcChanges>, ...fields: string[]) => ({
    fieldsChanged: [...(acChanges ? ['acceptanceCriteria'] : []), ...fields],
    similarity: 1,
    generation: 1,
    ...(acChanges ? { acChanges: { ...none, ...acChanges } } : {}),
  });

  it('바뀐 필드를 겹치지 않게 모으고 AC를 안 바꿨으면 acChanges가 없다', () => {
    expect(
      foldSpecChanges([
        delta(undefined, 'constraints'),
        delta(undefined, 'constraints', 'ontologySchema.entities'),
      ]),
    ).toEqual({ fieldsChanged: ['constraints', 'ontologySchema.entities'] });
  });

  it.each([
    [
      '더한 뒤 고친 AC는 더한 것',
      [{ added: ['AC-4'] }, { modified: ['AC-4'] }],
      { added: ['AC-4'] },
    ],
    ['더했다가 지운 AC는 없던 일', [{ added: ['AC-4'] }, { removed: ['AC-4'] }], {}],
    [
      '고친 뒤 지운 AC는 지운 것',
      [{ modified: ['AC-2'] }, { removed: ['AC-2'] }],
      { removed: ['AC-2'] },
    ],
  ])('%s으로 본다', (_label, changes, expected) => {
    expect(foldSpecChanges(changes.map((c) => delta(c))).acChanges).toEqual({
      ...none,
      ...expected,
    });
  });

  it('무엇이 바뀌었는지 모르는 옛 패치가 섞이면 acChanges를 비운다', () => {
    expect(
      foldSpecChanges([delta({ modified: ['AC-1'] }), delta(undefined, 'acceptanceCriteria')]),
    ).toEqual({ fieldsChanged: ['acceptanceCriteria'] });
  });
});

describe('Impact Identifier', () => {
  const tasks: AtomicTask[] = [
    {
      taskId: 'task-0',
      title: 'Setup',
      description: '',
      sourceAC: [0],
      isImplicit: false,
      estimatedComplexity: 'low',
      dependsOn: [],
    },
    {
      taskId: 'task-1',
      title: 'Register',
      description: '',
      sourceAC: [0],
      isImplicit: false,
      estimatedComplexity: 'medium',
      dependsOn: ['task-0'],
    },
    {
      taskId: 'task-2',
      title: 'Login',
      description: '',
      sourceAC: [1],
      isImplicit: false,
      estimatedComplexity: 'medium',
      dependsOn: ['task-0'],
    },
    {
      taskId: 'task-3',
      title: 'Implicit setup',
      description: '',
      sourceAC: [],
      isImplicit: true,
      estimatedComplexity: 'low',
      dependsOn: [],
    },
  ];

  it('identifies AC-linked tasks when AC changes', () => {
    const delta = { fieldsChanged: ['acceptanceCriteria'], similarity: 0.8, generation: 1 };
    const result = identifyImpactedTasks(tasks, delta);
    // task-0, task-1, task-2 have sourceAC
    expect(result).toContain('task-0');
    expect(result).toContain('task-1');
    expect(result).toContain('task-2');
  });

  describe('acChanges로 좁히는 재실행 대상', () => {
    // 의존을 끊어 딸려 오는 태스크 없이 직접 고른 것만 본다
    const linked = tasks.map((t) => ({
      ...t,
      dependsOn: [],
      sourceACIds: t.sourceAC.map((i) => `AC-${i + 1}`),
    }));
    const impacted = (acChanges?: AcChanges, list: AtomicTask[] = linked) =>
      identifyImpactedTasks(list, {
        fieldsChanged: ['acceptanceCriteria'],
        similarity: 0.8,
        generation: 1,
        ...(acChanges && { acChanges }),
      });
    const byAc = (acId: string) =>
      linked.filter((t) => t.sourceACIds.includes(acId)).map((t) => t.taskId);
    const allLinked = linked.filter((t) => t.sourceAC.length > 0).map((t) => t.taskId);

    it('removed와 modified만 있으면 그 AC를 맡은 태스크만 고른다', () => {
      expect(byAc('AC-2').length).toBeLessThan(allLinked.length);
      expect(impacted({ added: [], removed: ['AC-2'], modified: [] })).toEqual(byAc('AC-2'));
      expect(impacted({ added: [], removed: [], modified: ['AC-2'] })).toEqual(byAc('AC-2'));
    });

    it('added가 있으면 AC에 연결된 태스크를 전부 고른다', () => {
      expect(impacted({ added: ['AC-9'], removed: ['AC-2'], modified: [] })).toEqual(allLinked);
    });

    it('acChanges가 없는 옛 delta도 전부 고른다', () => {
      expect(impacted()).toEqual(allLinked);
    });

    it('sourceACIds가 없는 옛 태스크는 좁히지 않고 고른다', () => {
      const old = linked.map(({ sourceACIds: _ids, ...t }) => t);
      expect(impacted({ added: [], removed: [], modified: ['AC-2'] }, old)).toEqual(allLinked);
    });

    it('순번만 같은 태스크는 고르지 않는다', () => {
      const shifted: AtomicTask[] = [
        { ...linked[0]!, taskId: 'was-ac-2', sourceAC: [1], sourceACIds: ['AC-2'] },
        { ...linked[0]!, taskId: 'was-ac-3', sourceAC: [2], sourceACIds: ['AC-3'] },
      ];
      expect(impacted({ added: [], removed: [], modified: ['AC-3'] }, shifted)).toEqual([
        'was-ac-3',
      ]);
    });

    describe('맡은 태스크가 계획에 없는 AC', () => {
      it.each<[string, AcChanges]>([
        ['앞 패치로 더한 AC를 고치면', { added: [], removed: [], modified: ['AC-9'] }],
        ['맡은 AC와 섞어 고치면', { added: [], removed: [], modified: ['AC-2', 'AC-9'] }],
      ])('%s AC에 연결된 태스크를 전부 고른다', (_label, changes) => {
        expect(impacted(changes)).toEqual(allLinked);
      });

      it('closure가 어느 태스크에도 안 건 AC를 고치면 전부 고른다', () => {
        const withoutAc2 = linked.filter((t) => !t.sourceACIds.includes('AC-2'));
        const ids = withoutAc2.filter((t) => t.sourceAC.length > 0).map((t) => t.taskId);
        expect(ids.length).toBeGreaterThan(0);
        expect(impacted({ added: [], removed: [], modified: ['AC-2'] }, withoutAc2)).toEqual(ids);
      });

      it('지우기만 하면 구현할 것이 없어 아무것도 안 고른다', () => {
        expect(impacted({ added: [], removed: ['AC-9'], modified: [] })).toEqual([]);
      });
    });

    describe('충족되지 않은 AC', () => {
      const noChange = { fieldsChanged: [], similarity: 1, generation: 1 };

      it('패치가 AC를 안 바꿨어도 그 AC를 맡은 태스크를 고른다', () => {
        expect(identifyImpactedTasks(linked, noChange, ['AC-2'])).toEqual(byAc('AC-2'));
        expect(identifyImpactedTasks(linked, noChange)).toEqual([]);
      });

      it('맡은 태스크가 없으면 AC에 연결된 태스크를 전부 고른다', () => {
        expect(identifyImpactedTasks(linked, noChange, ['AC-9'])).toEqual(allLinked);
      });
    });
  });

  it('identifies implicit tasks when ontology changes', () => {
    const delta = { fieldsChanged: ['ontologySchema.entities'], similarity: 0.9, generation: 1 };
    const result = identifyImpactedTasks(tasks, delta);
    expect(result).toContain('task-3');
  });

  it('온톨로지가 바뀌어도 버그 수정 스펙의 재현 태스크와 거기에 의존하는 수정 태스크는 안 고른다', () => {
    const base = { ...tasks[0]!, sourceAC: [], sourceACIds: [], isImplicit: false };
    const plan = [
      { ...base, taskId: 'repro', dependsOn: [] },
      { ...base, taskId: 'fix', sourceAC: [0], sourceACIds: ['AC-1'], dependsOn: ['repro'] },
    ];
    const delta = { fieldsChanged: ['ontologySchema.entities'], similarity: 0.9, generation: 1 };
    expect(identifyImpactedTasks(plan, delta)).toEqual([]);
  });

  it('고른 태스크에 의존하는 태스크를 끝까지 따라가고 관계없는 태스크는 뺀다', () => {
    const chained: AtomicTask[] = [
      { ...tasks[0]!, taskId: 'a', sourceAC: [0], sourceACIds: ['AC-1'], dependsOn: [] },
      { ...tasks[0]!, taskId: 'b', sourceAC: [1], sourceACIds: ['AC-2'], dependsOn: ['a'] },
      { ...tasks[0]!, taskId: 'c', sourceAC: [2], sourceACIds: ['AC-3'], dependsOn: ['b'] },
      { ...tasks[0]!, taskId: 'other', sourceAC: [3], sourceACIds: ['AC-4'], dependsOn: [] },
    ];
    const delta = { fieldsChanged: [], similarity: 1, generation: 1 };

    expect(identifyImpactedTasks(chained, delta, ['AC-1'])).toEqual(['a', 'b', 'c']);
    expect(identifyImpactedTasks(chained, delta, ['AC-2'])).toEqual(['b', 'c']);
  });
});

describe('Termination Detector', () => {
  it('detects success', () => {
    const result = checkTermination({
      evolutionHistory: [],
      currentScore: 0.9,
      currentGoalAlignment: 0.85,
      structuralFixCount: 0,
      contextualCount: 0,
    });
    expect(result).not.toBeNull();
    expect(result!.reason).toBe('success');
  });

  it('returns null when conditions not met', () => {
    const result = checkTermination({
      evolutionHistory: [],
      currentScore: 0.5,
      currentGoalAlignment: 0.5,
      structuralFixCount: 0,
      contextualCount: 0,
    });
    expect(result).toBeNull();
  });

  it('detects hard cap (structural)', () => {
    const result = checkTermination({
      evolutionHistory: [],
      currentScore: 0.5,
      currentGoalAlignment: 0.5,
      structuralFixCount: 3,
      contextualCount: 0,
    });
    expect(result).not.toBeNull();
    expect(result!.reason).toBe('hard_cap');
  });

  it('detects hard cap (contextual)', () => {
    const result = checkTermination({
      evolutionHistory: [],
      currentScore: 0.5,
      currentGoalAlignment: 0.5,
      structuralFixCount: 0,
      contextualCount: 3,
    });
    expect(result).not.toBeNull();
    expect(result!.reason).toBe('hard_cap');
  });

  it('detects stagnation', () => {
    const history: EvolutionGeneration[] = [
      {
        generation: 0,
        spec: {} as Spec,
        evaluationScore: 0.5,
        goalAlignment: 0.5,
        delta: { fieldsChanged: [], similarity: 1, generation: 0 },
      },
      {
        generation: 1,
        spec: {} as Spec,
        evaluationScore: 0.51,
        goalAlignment: 0.5,
        delta: { fieldsChanged: ['ac'], similarity: 0.9, generation: 1 },
      },
      {
        generation: 2,
        spec: {} as Spec,
        evaluationScore: 0.52,
        goalAlignment: 0.5,
        delta: { fieldsChanged: ['ac'], similarity: 0.9, generation: 2 },
      },
    ];
    const result = checkTermination({
      evolutionHistory: history,
      currentScore: 0.53,
      currentGoalAlignment: 0.5,
      structuralFixCount: 0,
      contextualCount: 3,
    });
    // hard_cap triggers first since contextualCount=3
    expect(result).not.toBeNull();
  });

  it('사람 확인에 막혀 있으면 점수가 높아도 성공이 아니다', () => {
    const input = {
      evolutionHistory: [],
      currentScore: 0.95,
      currentGoalAlignment: 1,
      structuralFixCount: 0,
      contextualCount: 0,
    };
    expect(checkTermination({ ...input, blockedByHumanEye: true })).toBeNull();
    expect(checkTermination({ ...input, blockedByHumanEye: false })!.reason).toBe('success');
  });

  describe('명령 검사에 실패한 AC가 있으면 점수가 높아도 성공이 아니다', () => {
    const generations = (...scores: number[]): EvolutionGeneration[] =>
      scores.map((evaluationScore, generation) => ({
        generation,
        spec: {} as Spec,
        evaluationScore,
        goalAlignment: 1,
        delta: { fieldsChanged: [], similarity: 1, generation },
      }));
    const failed = {
      evolutionHistory: [] as EvolutionGeneration[],
      currentScore: 0.95,
      currentGoalAlignment: 1,
      hasFailedAcCheck: true,
      structuralFixCount: 0,
      contextualCount: 0,
    };

    it('다른 종료 조건이 없으면 안 끝난다', () => {
      expect(checkTermination(failed)).toBeNull();
      expect(checkTermination({ ...failed, hasFailedAcCheck: false })!.reason).toBe('success');
    });

    it.each<[string, Partial<typeof failed>]>([
      ['hard_cap', { contextualCount: 3 }],
      ['hard_cap', { structuralFixCount: 3 }],
      ['stagnation', { evolutionHistory: generations(0.95, 0.95, 0.95) }],
      ['oscillation', { evolutionHistory: generations(0.95, 0.5, 0.95, 0.5) }],
    ])('%s로는 그대로 끝난다', (reason, over) => {
      expect(checkTermination({ ...failed, ...over })!.reason).toBe(reason);
    });
  });
});

describe('Evolution Loop Engine Integration', () => {
  beforeEach(() => {
    dbPath = `.gestalt-test/evolve-${randomUUID()}.db`;
    eventStore = new EventStore(dbPath);
    engine = new PassthroughExecuteEngine(eventStore);
  });

  afterEach(() => {
    eventStore.close();
    if (existsSync(dbPath)) rmSync(dbPath);
  });

  it('structural fix flow: start → fix → re-evaluate', async () => {
    const sessionId = await setupCompletedExecution();

    // Start evaluation
    const evalStart = engine.startEvaluation(sessionId);
    expect(isOk(evalStart)).toBe(true);

    // Submit failing structural result
    const failResult: StructuralResult = {
      commands: [
        { name: 'lint', command: 'npm run lint', exitCode: 1, output: 'Error: unused variable' },
        { name: 'build', command: 'npm run build', exitCode: 0, output: 'Build successful' },
      ],
      allPassed: false,
    };
    engine.submitStructuralResult(sessionId, asRequested(evalStart, failResult));

    // Start structural fix (call 1: get fix context)
    const fixStart = engine.startStructuralFix(sessionId);
    expect(isOk(fixStart)).toBe(true);
    if (isOk(fixStart)) {
      expect(fixStart.value.fixContext).toBeDefined();
      expect(fixStart.value.fixContext!.stage).toBe('fix');
    }

    // Submit fix tasks (call 2)
    const fixSubmit = engine.startStructuralFix(sessionId, [
      {
        taskId: 'fix-1',
        failedCommand: 'npm run lint',
        errorOutput: 'unused var',
        fixDescription: 'Remove unused var',
        artifacts: ['src/routes/login.ts'],
      },
    ]);
    expect(isOk(fixSubmit)).toBe(true);
    if (isOk(fixSubmit)) {
      // Session should be back to executing state for re-evaluation
      expect(fixSubmit.value.session.status).toBe('executing');
    }
  });

  it('contextual evolve flow: evolve → patch → re-execute', async () => {
    const sessionId = await setupCompletedExecution();

    // Run through evaluation
    const evalStart = engine.startEvaluation(sessionId);
    const structural: StructuralResult = {
      commands: [
        { name: 'lint', command: 'npm run lint', exitCode: 0, output: 'OK' },
        { name: 'build', command: 'npm run build', exitCode: 0, output: 'OK' },
        { name: 'test', command: 'npm test', exitCode: 0, output: 'OK' },
      ],
      allPassed: true,
    };
    engine.submitStructuralResult(sessionId, asRequested(evalStart, structural));

    const evalResult: EvaluationResult = {
      verifications: [
        { acIndex: 0, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] },
        {
          acIndex: 1,
          satisfied: false,
          evidence: 'Login partially works',
          gaps: ['Missing rate limiting'],
        },
        {
          acIndex: 2,
          satisfied: false,
          evidence: 'No refresh endpoint',
          gaps: ['Not implemented'],
        },
      ],
      overallScore: 0.5,
      goalAlignment: 0.6,
      recommendations: ['Add rate limiting', 'Implement refresh endpoint'],
    };
    engine.submitEvaluation(sessionId, evalResult);

    // Start contextual evolve
    const evolveStart = engine.startContextualEvolve(sessionId);
    expect(isOk(evolveStart)).toBe(true);
    if (isOk(evolveStart)) {
      expect(evolveStart.value.evolveContext).toBeDefined();
      expect(evolveStart.value.terminated).toBeUndefined();
    }

    // Submit spec patch
    const patch: SpecPatch = {
      acceptanceCriteria: [
        'Users can register with email and password',
        'Users can login and receive JWT token with rate limiting',
        'Token refresh endpoint exists and validates refresh tokens',
      ],
    };
    const patchResult = engine.submitSpecPatch(sessionId, patch);
    expect(isOk(patchResult)).toBe(true);
    if (isOk(patchResult)) {
      expect(patchResult.value.impactedTaskIds.length).toBeGreaterThan(0);
      expect(patchResult.value.session.currentGeneration).toBe(1);
    }
  });

  it('caller-initiated termination', async () => {
    const sessionId = await setupCompletedExecution();

    // Run evaluation
    const evalStart = engine.startEvaluation(sessionId);
    engine.submitStructuralResult(
      sessionId,
      asRequested(evalStart, {
        commands: [{ name: 'lint', command: 'lint', exitCode: 0, output: 'OK' }],
        allPassed: true,
      }),
    );
    engine.submitEvaluation(sessionId, {
      verifications: [
        { acIndex: 0, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] },
        { acIndex: 1, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] },
        { acIndex: 2, satisfied: false, evidence: 'Partial', gaps: ['Missing'] },
      ],
      overallScore: 0.7,
      goalAlignment: 0.7,
      recommendations: [],
    });

    // Caller terminates
    const result = engine.startContextualEvolve(sessionId, 'caller');
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.terminated).toBe(true);
      expect(result.value.terminationReason).toBe('caller');
      expect(result.value.session.status).toBe('failed');
    }
  });

  it('rejects invalid spec patch (goal modification)', async () => {
    const sessionId = await setupCompletedExecution();

    submitPassingStructural(sessionId);
    engine.submitEvaluation(sessionId, {
      verifications: [
        { acIndex: 0, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] },
        { acIndex: 1, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] },
        { acIndex: 2, satisfied: false, evidence: 'No', gaps: ['Missing'] },
      ],
      overallScore: 0.6,
      goalAlignment: 0.6,
      recommendations: [],
    });

    const badPatch = { goal: 'Different goal' } as unknown as SpecPatch;
    const result = engine.submitSpecPatch(sessionId, badPatch);
    expect(isErr(result)).toBe(true);
  });

  it('session state includes evolution fields', () => {
    const spec = createTestSpec();
    const startResult = engine.start(spec);
    expect(isOk(startResult)).toBe(true);
    if (isOk(startResult)) {
      const session = startResult.value.session;
      expect(session.evolutionHistory).toEqual([]);
      expect(session.currentGeneration).toBe(0);
      expect(session.evolveStage).toBeUndefined();
      expect(session.terminationReason).toBeUndefined();
    }
  });

  it('re-execute task result submission flow', async () => {
    const sessionId = await setupCompletedExecution();

    // Evaluate
    submitPassingStructural(sessionId);
    engine.submitEvaluation(sessionId, {
      verifications: [
        { acIndex: 0, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] },
        { acIndex: 1, satisfied: false, evidence: 'Partial', gaps: ['Incomplete'] },
        { acIndex: 2, satisfied: false, evidence: 'No', gaps: ['Missing'] },
      ],
      overallScore: 0.4,
      goalAlignment: 0.5,
      recommendations: [],
    });

    // Evolve & patch
    engine.startContextualEvolve(sessionId);
    const patch: SpecPatch = {
      acceptanceCriteria: [
        'Users can register with email and password',
        'Users can login and receive JWT token (with validation)',
        'Token refresh endpoint exists',
      ],
    };
    const patchResult = engine.submitSpecPatch(sessionId, patch);
    expect(isOk(patchResult)).toBe(true);

    if (isOk(patchResult) && patchResult.value.impactedTaskIds.length > 0) {
      const firstImpacted = patchResult.value.impactedTaskIds[0]!;
      const reExecResult = await engine.submitReExecuteTaskResult(sessionId, {
        taskId: firstImpacted,
        status: 'completed',
        output: 'Re-implemented with updated requirements',
        artifacts: ['src/updated.ts'],
      });
      expect(isOk(reExecResult)).toBe(true);
    }
  });

  it('패치 직후에는 영향 태스크로 좁히고 첫 재실행 제출 뒤에는 좁히지 않는다', async () => {
    const sessionId = await setupCompletedExecution();
    submitPassingStructural(sessionId);
    engine.submitEvaluation(sessionId, {
      verifications: [
        { acIndex: 0, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] },
        { acIndex: 1, satisfied: false, evidence: 'Partial', gaps: ['Incomplete'] },
        { acIndex: 2, satisfied: false, evidence: 'No', gaps: ['Missing'] },
      ],
      overallScore: 0.4,
      goalAlignment: 0.5,
      recommendations: [],
    });
    engine.startContextualEvolve(sessionId);

    const patchResult = engine.submitSpecPatch(sessionId, {
      acceptanceCriteria: [
        'Users can register with email and password',
        'Users can login and receive JWT token (with validation)',
        'Token refresh endpoint exists',
      ],
    });
    if (!isOk(patchResult)) throw patchResult.error;
    const { impactedTaskIds, reExecuteContext, session } = patchResult.value;
    expect(impactedTaskIds.length).toBeGreaterThanOrEqual(2);
    const delta = session.evolutionHistory.at(-1)!.delta;
    const patchSummary = `Fields changed: ${delta.fieldsChanged.join(', ')}`;
    expect(reExecuteContext!.impactedTaskIds).toEqual(impactedTaskIds);
    expect(impactedTaskIds).toContain(reExecuteContext!.currentTask.taskId);
    expect(reExecuteContext!.patchSummary).toBe(patchSummary);

    const reExecResult = await engine.submitReExecuteTaskResult(sessionId, {
      taskId: reExecuteContext!.currentTask.taskId,
      status: 'completed',
      output: 'Re-implemented',
      artifacts: ['src/updated.ts'],
    });
    if (!isOk(reExecResult)) throw reExecResult.error;
    expect(reExecResult.value.reExecuteContext!.impactedTaskIds).toEqual([]);
    expect(reExecResult.value.reExecuteContext!.patchSummary).toBe(patchSummary);
  });
});

describe('Evolution Loop Repository Replay', () => {
  beforeEach(() => {
    dbPath = `.gestalt-test/evolve-replay-${randomUUID()}.db`;
    eventStore = new EventStore(dbPath);
    engine = new PassthroughExecuteEngine(eventStore);
  });

  afterEach(() => {
    eventStore.close();
    if (existsSync(dbPath)) rmSync(dbPath);
  });

  it('reconstructs session with evolution state from events', async () => {
    const sessionId = await setupCompletedExecution();

    // Evaluate
    submitPassingStructural(sessionId);
    engine.submitEvaluation(sessionId, {
      verifications: [
        { acIndex: 0, satisfied: true, evidence: CODE_EVIDENCE, gaps: [] },
        { acIndex: 1, satisfied: false, evidence: 'No', gaps: ['Gap'] },
        { acIndex: 2, satisfied: false, evidence: 'No', gaps: ['Gap'] },
      ],
      overallScore: 0.4,
      goalAlignment: 0.5,
      recommendations: [],
    });

    // Evolve
    engine.startContextualEvolve(sessionId);
    engine.submitSpecPatch(sessionId, {
      acceptanceCriteria: ['AC A', 'AC B', 'AC C'],
    });

    // Reconstruct from new engine instance
    const engine2 = new PassthroughExecuteEngine(eventStore);
    const session = engine2.getSession(sessionId);

    expect(session.currentGeneration).toBe(1);
    expect(session.spec.acceptanceCriteria.map((ac) => ac.criterion)).toEqual([
      'AC A',
      'AC B',
      'AC C',
    ]);
    expect(session.evolutionHistory.length).toBeGreaterThan(0);
  });
});

describe('evolve 뒤 재평가의 프로젝트 메모리 기록', () => {
  let cwd: string;

  beforeEach(() => {
    dbPath = `.gestalt-test/evolve-memory-${randomUUID()}.db`;
    eventStore = new EventStore(dbPath);
    engine = new PassthroughExecuteEngine(eventStore);
    // evaluate 핸들러는 process.cwd()에서 레포 루트를 찾아 memory.json을 쓴다
    cwd = resolve(`.gestalt-test/evolve-memory-cwd-${randomUUID()}`);
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(cwd, 'package.json'), '{\n  "name": "fixture"\n}\n');
    vi.spyOn(process, 'cwd').mockReturnValue(cwd);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    eventStore.close();
    if (existsSync(dbPath)) rmSync(dbPath);
    rmSync(cwd, { recursive: true, force: true });
  });

  async function evaluate(sessionId: string, overallScore: number): Promise<void> {
    submitPassingStructural(sessionId);
    const evaluationResult: EvaluationResult = {
      verifications: [0, 1, 2].map((acIndex) => ({
        acIndex,
        satisfied: overallScore >= 0.85,
        evidence: CODE_EVIDENCE,
        gaps: [],
      })),
      overallScore,
      goalAlignment: overallScore,
      recommendations: [],
    };
    const res = JSON.parse(
      await handleEvaluate(
        engine,
        { action: 'evaluate', sessionId, evaluationResult, cwd } as ExecuteInput,
        {} as IHostAdapter,
      ),
    ) as { error?: string };
    expect(res.error).toBeUndefined();
  }

  function readExecutionHistory(): ProjectMemory['executionHistory'] {
    const memory = JSON.parse(
      readFileSync(join(cwd, '.gestalt', 'memory.json'), 'utf-8'),
    ) as ProjectMemory;
    return memory.executionHistory;
  }

  it('같은 세션을 다시 평가하면 실행 기록이 새 점수로 바뀐다', async () => {
    const sessionId = await setupCompletedExecution();
    await evaluate(sessionId, 0.4);
    expect(readExecutionHistory().map((e) => e.resultSummary)).toEqual([
      'Score: 0.40, goalAlignment: 0.40',
    ]);

    engine.startContextualEvolve(sessionId);
    const patchResult = engine.submitSpecPatch(sessionId, {
      acceptanceCriteria: [
        'Users can register with email and password',
        'Users can login and receive JWT token (with validation)',
        'Token refresh endpoint exists',
      ],
    });
    if (!isOk(patchResult)) throw new Error('patch failed');
    const impacted = patchResult.value.impactedTaskIds;
    const reExecuted: string[] = [];
    let next = patchResult.value.reExecuteContext;
    while (next) {
      reExecuted.push(next.currentTask.taskId);
      if (reExecuted.length > impacted.length) throw new Error('re-execute loop did not terminate');
      const res = await engine.submitReExecuteTaskResult(sessionId, {
        taskId: next.currentTask.taskId,
        status: 'completed',
        output: 'Re-implemented',
        artifacts: [],
      });
      if (!isOk(res)) throw new Error('re-execute failed');
      next = res.value.reExecuteContext;
    }
    expect([...reExecuted].sort()).toEqual([...impacted].sort());

    await evaluate(sessionId, 0.9);
    const history = readExecutionHistory();
    expect(history).toHaveLength(1);
    expect(history[0]!.executeSessionId).toBe(sessionId);
    expect(history[0]!.resultSummary).toBe('Score: 0.90, goalAlignment: 0.90');
  });
});

describe('재실행 단계의 연속 실패 차단', () => {
  beforeEach(() => {
    dbPath = `.gestalt-test/evolve-breaker-${randomUUID()}.db`;
    eventStore = new EventStore(dbPath);
    engine = new PassthroughExecuteEngine(eventStore);
  });

  afterEach(() => {
    eventStore.close();
    if (existsSync(dbPath)) rmSync(dbPath);
  });

  /** 평가 미달 뒤 스펙을 고쳐 모든 태스크를 재실행 대상으로 만든다 */
  async function startReExecution() {
    const sessionId = await setupCompletedExecution();
    submitPassingStructural(sessionId);
    engine.submitEvaluation(sessionId, {
      verifications: [0, 1, 2].map((acIndex) => ({
        acIndex,
        satisfied: false,
        evidence: [],
        gaps: ['부족'],
      })),
      overallScore: 0.4,
      goalAlignment: 0.4,
      recommendations: [],
    });
    engine.startContextualEvolve(sessionId);
    const patched = engine.submitSpecPatch(sessionId, {
      acceptanceCriteria: ['AC A', 'AC B', 'AC C'],
    });
    if (!isOk(patched)) throw patched.error;
    return { sessionId, first: patched.value.reExecuteContext!.currentTask.taskId };
  }

  async function submit(sessionId: string, taskId: string, status: 'completed' | 'failed') {
    const result = await engine.submitReExecuteTaskResult(sessionId, {
      taskId,
      status,
      output: `${taskId} ${status}`,
      artifacts: [],
    });
    if (!isOk(result)) throw result.error;
    return result.value;
  }

  it('재실행에서 3번 연속 실패한 태스크는 다시 돌려주지 않는다', async () => {
    const { sessionId, first } = await startReExecution();
    await submit(sessionId, first, 'completed');
    // task-1과 task-2는 task-0에만 의존한다
    for (let i = 0; i < 2; i++) {
      expect(
        (await submit(sessionId, 'task-1', 'failed')).reExecuteContext!.currentTask.taskId,
      ).toBe('task-1');
    }
    const blocked = await submit(sessionId, 'task-1', 'failed');
    expect(blocked.session.taskBlocks).toMatchObject([{ taskId: 'task-1', failures: 3 }]);
    expect(blocked.reExecuteContext!.currentTask.taskId).toBe('task-2');

    const refused = await engine.submitReExecuteTaskResult(sessionId, {
      taskId: 'task-1',
      status: 'completed',
      output: '다시',
      artifacts: [],
    });
    expect(isErr(refused)).toBe(true);

    let next = await submit(sessionId, 'task-2', 'completed');
    while (next.reExecuteContext) {
      expect(next.reExecuteContext.currentTask.taskId).not.toBe('task-1');
      next = await submit(sessionId, next.reExecuteContext.currentTask.taskId, 'completed');
    }
    expect(next.allTasksCompleted).toBe(true);
  });

  it('스펙 패치로 다시 돌게 된 태스크는 연속 실패를 0부터 센다', async () => {
    const { sessionId, first } = await startReExecution();
    await submit(sessionId, first, 'failed');
    await submit(sessionId, first, 'failed');
    submitPassingStructural(sessionId);
    engine.submitEvaluation(sessionId, {
      verifications: [0, 1, 2].map((acIndex) => ({
        acIndex,
        satisfied: false,
        evidence: [],
        gaps: ['부족'],
      })),
      overallScore: 0.6,
      goalAlignment: 0.6,
      recommendations: [],
    });
    engine.startContextualEvolve(sessionId);
    const again = engine.submitSpecPatch(sessionId, {
      acceptanceCriteria: ['AC D', 'AC E', 'AC F'],
    });
    if (!isOk(again)) throw again.error;
    expect(again.value.impactedTaskIds).toContain(first);
    expect(engine.getSession(sessionId).taskFailures?.[first]).toBeUndefined();
    await submit(sessionId, first, 'failed');
    expect(engine.getSession(sessionId).taskBlocks).toBeUndefined();
  });
});

describe('텍스트 드리프트 점수가 남은 옛 세션의 재실행 대상', () => {
  const ALL_TASKS = ['task-0', 'task-1', 'task-2', 'task-3'];
  // 이 설정이 남은 사용자도 그대로 돌아야 한다
  const LEGACY_CONFIG: ExecuteConfig = {
    driftThreshold: 0.05,
    successThreshold: 0.85,
    goalAlignmentThreshold: 0.8,
  };

  beforeEach(() => {
    dbPath = `.gestalt-test/evolve-legacy-drift-${randomUUID()}.db`;
    eventStore = new EventStore(dbPath);
    engine = new PassthroughExecuteEngine(eventStore, undefined, undefined, LEGACY_CONFIG);
  });

  afterEach(() => {
    eventStore.close();
    if (existsSync(dbPath)) rmSync(dbPath);
  });

  /** 모든 태스크가 임계값을 넘었다고 적힌 옛 이벤트를 넣고 다른 프로세스에서 이어 받는다 */
  async function patchLegacySession(patch: SpecPatch, satisfied: boolean[]) {
    const sessionId = await setupCompletedExecution();
    for (const taskId of ALL_TASKS) {
      const spec = {
        overall: 0.9,
        dimensions: [{ name: 'goal' as const, score: 0.9, detail: 'd' }],
        thresholdExceeded: true,
      };
      const driftScore = { taskId, ...spec, status: 'CRITICAL', threshold: 0.6, hint: 'h' };
      eventStore.append('execute', sessionId, EventType.EXECUTE_DRIFT_MEASURED, {
        taskId,
        ...spec,
        driftScore,
      });
      eventStore.append('execute', sessionId, EventType.EXECUTE_DRIFT_RETROSPECTIVE, {
        taskId,
        driftScore,
      });
    }
    engine = new PassthroughExecuteEngine(eventStore, undefined, undefined, LEGACY_CONFIG);
    const legacy = engine.getSession(sessionId).driftHistory.filter((d) => d.thresholdExceeded);
    expect(legacy.map((d) => d.taskId)).toEqual(ALL_TASKS);

    submitPassingStructural(sessionId);
    engine.submitEvaluation(sessionId, {
      verifications: satisfied.map((ok, acIndex) => ({
        acIndex,
        satisfied: ok,
        evidence: ok ? CODE_EVIDENCE : [],
        gaps: ok ? [] : ['부족'],
      })),
      overallScore: 0.4,
      goalAlignment: 0.5,
      recommendations: [],
    });
    engine.startContextualEvolve(sessionId);
    const patched = engine.submitSpecPatch(sessionId, patch);
    if (!isOk(patched)) throw patched.error;
    return { sessionId, ...patched.value };
  }

  it('AC를 다 채웠고 제약만 바꾸면 다시 돌릴 태스크가 없고 바로 재평가할 수 있다', async () => {
    const { sessionId, impactedTaskIds } = await patchLegacySession(
      { constraints: ['Must use JWT', 'Must support OAuth2', 'Must rate limit login'] },
      [true, true, true],
    );
    expect(impactedTaskIds).toEqual([]);
    expect(isOk(engine.startEvaluation(sessionId))).toBe(true);
  });

  it('채우지 못한 AC를 맡은 태스크와 그 뒤 태스크만 골라 재실행을 끝낸다', async () => {
    const { sessionId, impactedTaskIds, reExecuteContext } = await patchLegacySession({}, [
      true,
      false,
      true,
    ]);
    expect(impactedTaskIds).toEqual(['task-2', 'task-3']);

    let next = reExecuteContext;
    const ran: string[] = [];
    while (next) {
      const { taskId } = next.currentTask;
      ran.push(taskId);
      const result = await engine.submitReExecuteTaskResult(sessionId, {
        taskId,
        status: 'completed',
        output: '다시 했다',
        artifacts: [],
      });
      if (!isOk(result)) throw result.error;
      next = result.value.reExecuteContext ?? undefined;
    }
    expect(ran).toEqual(['task-2', 'task-3']);
    expect(isOk(engine.startEvaluation(sessionId))).toBe(true);
  });

  it('바꾼 AC를 맡은 태스크를 고른다', async () => {
    const { impactedTaskIds } = await patchLegacySession(
      {
        acceptanceCriteria: [
          { id: 'AC-1', criterion: 'Users can register with email and password' },
          { id: 'AC-2', criterion: 'Users can login and receive JWT token' },
          { id: 'AC-3', criterion: 'Token refresh endpoint rotates the refresh token' },
        ],
      },
      [true, true, true],
    );
    expect(impactedTaskIds).toEqual(['task-3']);
  });
});

describe('evolve 재실행 뒤 재평가가 성공하면 상태에 마지막 세대가 남는다', () => {
  // 재평가 성공 응답은 다음 action 없이 끝나서 호출부가 evolve를 다시 부르지 않는다.
  // 그래서 evolveStage가 re_executing으로 남고 scoreProgression에 마지막 점수가 빠졌었다
  beforeEach(() => {
    dbPath = `.gestalt-test/evolve-final-${randomUUID()}.db`;
    eventStore = new EventStore(dbPath);
    engine = new PassthroughExecuteEngine(eventStore);
  });

  afterEach(() => {
    eventStore.close();
    if (existsSync(dbPath)) rmSync(dbPath);
  });

  function evaluation(score: number, alignment: number): EvaluationResult {
    return {
      verifications: [0, 1, 2].map((acIndex) => ({
        acIndex,
        satisfied: score >= 0.85,
        evidence: CODE_EVIDENCE,
        gaps: [],
      })),
      overallScore: score,
      goalAlignment: alignment,
      recommendations: [],
    };
  }

  async function reExecuteAndPass(sessionId: string, impactedTaskIds: string[]): Promise<void> {
    for (const taskId of impactedTaskIds) {
      await engine.submitReExecuteTaskResult(sessionId, {
        taskId,
        status: 'completed',
        output: `re-executed ${taskId}`,
        artifacts: [],
      });
    }
    submitPassingStructural(sessionId);
    engine.submitEvaluation(sessionId, evaluation(1, 0.95));
  }

  function statusDetail(sessionId: string) {
    const sources: StatusSources = {
      listInterviewSessions: () => [],
      getInterviewSession: (id) => {
        throw new SessionNotFoundError(id);
      },
      listExecuteSessions: () => engine.listSessions(),
      getExecuteSession: (id) => engine.getSession(id),
      executeDetailTaskProgress: 'counts',
    };
    return JSON.parse(buildStatusResponse(sources, { sessionType: 'execute', sessionId })) as {
      session: {
        status: string;
        evolveStage: string | null;
        evolution: { scoreProgression: { generation: number; score: number }[] } | null;
      };
    };
  }

  it('Flow B(evolve → evolve_patch → evolve_re_execute → evaluate)', async () => {
    const sessionId = await setupCompletedExecution();
    submitPassingStructural(sessionId);
    engine.submitEvaluation(sessionId, evaluation(0.5, 0.6));

    engine.startContextualEvolve(sessionId);
    const patched = engine.submitSpecPatch(sessionId, {
      acceptanceCriteria: ['AC A', 'AC B', 'AC C'],
    });
    if (!isOk(patched)) throw new Error('patch failed');
    expect(patched.value.impactedTaskIds.length).toBeGreaterThan(0);
    await reExecuteAndPass(sessionId, patched.value.impactedTaskIds);

    const live = engine.getSession(sessionId);
    expect(live.status).toBe('completed');
    expect(live.evolveStage).toBeUndefined();

    const replayed = new PassthroughExecuteEngine(eventStore).getSession(sessionId);
    expect(replayed.evolveStage).toBeUndefined();

    const detail = statusDetail(sessionId).session;
    expect(detail.evolveStage).toBeNull();
    expect(detail.evolution?.scoreProgression.map((g) => [g.generation, g.score])).toEqual([
      [0, 0.5],
      [1, 1],
    ]);
  });

  it('lateral(evolve_lateral_result → evolve_re_execute → evaluate)', async () => {
    const sessionId = await setupCompletedExecution();
    submitPassingStructural(sessionId);
    engine.submitEvaluation(sessionId, evaluation(0.5, 0.6));

    const lateral = engine.submitLateralResult(sessionId, {
      persona: 'multistability',
      specPatch: { acceptanceCriteria: ['AC A', 'AC B', 'AC C'] },
      description: 'reframed',
    });
    if (!isOk(lateral)) throw new Error('lateral failed');
    expect(lateral.value.impactedTaskIds.length).toBeGreaterThan(0);
    await reExecuteAndPass(sessionId, lateral.value.impactedTaskIds);

    expect(engine.getSession(sessionId).evolveStage).toBeUndefined();
    const detail = statusDetail(sessionId).session;
    expect(detail.evolveStage).toBeNull();
    expect(detail.evolution?.scoreProgression.map((g) => g.score)).toEqual([0.5, 1]);
  });

  it('패치만 하고 재평가 전이면 이전 평가 점수를 새 세대로 붙이지 않는다', async () => {
    const sessionId = await setupCompletedExecution();
    submitPassingStructural(sessionId);
    engine.submitEvaluation(sessionId, evaluation(0.5, 0.6));
    engine.startContextualEvolve(sessionId);
    engine.submitSpecPatch(sessionId, { acceptanceCriteria: ['AC A', 'AC B', 'AC C'] });

    const detail = statusDetail(sessionId).session;
    expect(detail.evolveStage).toBe('re_executing');
    expect(detail.evolution?.scoreProgression.map((g) => [g.generation, g.score])).toEqual([
      [0, 0.5],
    ]);
  });
});

// git을 여러 번 띄우므로 부하가 걸린 머신에서는 기본 5초를 넘긴다
describe('재실행 완료 보고 대조', { timeout: 30_000 }, () => {
  interface Reply {
    status: string;
    error?: string;
    recorded?: boolean;
    baselineScope?: string;
    artifactCheck?: string;
    nextAction?: string;
    problems?: { path: string; status: string }[];
    reasonRequired?: { path: string; cause: string; reported: boolean }[];
    taskAttempts?: { consecutiveFailures: number; remaining: number; blocked?: boolean };
    impactedTaskIds?: string[];
    reExecuteContext?: { currentTask: { taskId: string } };
  }

  const PATHS = Object.fromEntries(
    createCompletedTaskResults().map((r) => [r.taskId, r.artifacts[0]!]),
  );
  let repo: string;

  beforeEach(() => {
    dbPath = `.gestalt-test/evolve-verify-${randomUUID()}.db`;
    eventStore = new EventStore(dbPath);
    engine = new PassthroughExecuteEngine(eventStore);
    repo = mkdtempSync(join(tmpdir(), 'gestalt-reexec-'));
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    git('config', 'commit.gpgsign', 'false');
    writeRepoFile(repo, 'README.md', '# repo\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
  });

  afterEach(() => {
    eventStore.close();
    if (existsSync(dbPath)) rmSync(dbPath);
    rmSync(repo, { recursive: true, force: true });
  });

  async function call(input: Record<string, unknown>, via = engine): Promise<Reply> {
    const raw = await handleExecutePassthrough(via, input as ExecuteInput, 'claude-code');
    return JSON.parse(raw) as Reply;
  }

  async function reExecute(
    sessionId: string,
    result: Partial<TaskExecutionResult> & { taskId: string },
    via = engine,
  ): Promise<Reply> {
    return call(
      {
        action: 'evolve_re_execute',
        sessionId,
        reExecuteTaskResult: { status: 'completed', output: '다시 함', artifacts: [], ...result },
      },
      via,
    );
  }

  const SPEC_PATCH = { acceptanceCriteria: ['AC A', 'AC B', 'AC C'] };

  async function failedEvaluation(): Promise<string> {
    const sessionId = await setupCompletedExecution(repo);
    submitPassingStructural(sessionId);
    engine.submitEvaluation(sessionId, {
      verifications: [0, 1, 2].map((acIndex) => ({
        acIndex,
        satisfied: false,
        evidence: [],
        gaps: ['부족'],
      })),
      overallScore: 0.4,
      goalAlignment: 0.4,
      recommendations: [],
    });
    return sessionId;
  }

  async function startReExecution(): Promise<string> {
    const sessionId = await failedEvaluation();
    engine.startContextualEvolve(sessionId);
    const patched = await call({ action: 'evolve_patch', sessionId, specPatch: SPEC_PATCH });
    expect(patched.impactedTaskIds).toContain('task-0');
    return sessionId;
  }

  const recorded = (sessionId: string, taskId: string) =>
    engine.getSession(sessionId).taskResults.find((r) => r.taskId === taskId);

  it('재실행 완료 보고도 대조하고 걸리면 기록하지 않는다', async () => {
    const sessionId = await startReExecution();

    // 앞 실행이 바꾼 파일은 재실행의 변경이 아니다
    const same = await reExecute(sessionId, { taskId: 'task-0', artifacts: [PATHS['task-0']!] });
    expect(same).toMatchObject({
      status: 'verification_failed',
      recorded: false,
      baselineScope: 'task',
      problems: [{ path: PATHS['task-0'], status: 'unchanged' }],
      taskAttempts: { consecutiveFailures: 1, remaining: 2 },
      nextAction: 'evolve_re_execute',
    });
    expect(recorded(sessionId, 'task-0')).toBeUndefined();

    writeRepoFile(repo, PATHS['task-0']!, '// 다시 고침\n');
    writeRepoFile(repo, 'src/extra.ts', '');
    const missing = await reExecute(sessionId, { taskId: 'task-0', artifacts: [PATHS['task-0']!] });
    expect(missing).toMatchObject({
      status: 'verification_failed',
      recorded: false,
      reasonRequired: [{ path: 'src/extra.ts', cause: 'unreported', reported: false }],
      taskAttempts: { consecutiveFailures: 2, remaining: 1 },
    });
    expect(recorded(sessionId, 'task-0')).toBeUndefined();

    const passed = await reExecute(sessionId, {
      taskId: 'task-0',
      artifacts: [PATHS['task-0']!, 'src/extra.ts'],
      fileReasons: [{ path: 'src/extra.ts', reason: '공용 타입을 뺐다' }],
    });
    expect(passed).toMatchObject({
      status: 're_executing',
      artifactCheck: 'verified',
      baselineScope: 'task',
    });
    expect(recorded(sessionId, 'task-0')).toMatchObject({
      fileReasons: [{ path: 'src/extra.ts', reason: '공용 타입을 뺐다' }],
    });
    expect(engine.getSession(sessionId).taskFailures?.['task-0']).toBeUndefined();

    const replayed = new PassthroughExecuteEngine(eventStore).getSession(sessionId);
    const live = engine.getSession(sessionId);
    expect(replayed.taskResults).toEqual(live.taskResults);
    expect(replayed.taskCheckpointIds).toEqual(live.taskCheckpointIds);
  });

  it('앞 재실행이 끝나 새로 열린 재실행 태스크는 그때 기준점을 받는다', async () => {
    const sessionId = await startReExecution();
    writeRepoFile(repo, PATHS['task-0']!, '// 다시 고침\n');
    await reExecute(sessionId, { taskId: 'task-0', artifacts: [PATHS['task-0']!] });
    expect(
      await reExecute(sessionId, { taskId: 'task-1', artifacts: [PATHS['task-0']!] }),
    ).toMatchObject({
      status: 'verification_failed',
      baselineScope: 'task',
      problems: [{ path: PATHS['task-0'], status: 'unchanged' }],
    });
  });

  it('반려가 이어져 막히면 막히지 않은 재실행 태스크로 넘어간다', async () => {
    const refuse = async (sessionId: string, taskId: string): Promise<Reply> => {
      let reply: Reply | undefined;
      for (let i = 0; i < 3; i++) reply = await reExecute(sessionId, { taskId });
      return reply!;
    };
    const sessionId = await startReExecution();
    writeRepoFile(repo, PATHS['task-0']!, '// 다시 고침\n');
    await reExecute(sessionId, { taskId: 'task-0', artifacts: [PATHS['task-0']!] });
    expect(await refuse(sessionId, 'task-1')).toMatchObject({
      status: 'verification_failed',
      taskAttempts: { consecutiveFailures: 3, blocked: true },
      nextAction: 'evolve_re_execute',
      reExecuteContext: { currentTask: { taskId: 'task-2' } },
    });

    const stuck = await refuse(await startReExecution(), 'task-0');
    expect(stuck).toMatchObject({ taskAttempts: { blocked: true }, nextAction: 'evaluate' });
    expect(stuck.reExecuteContext).toBeUndefined();
  });

  it('바꿀 파일이 없던 재실행은 noCodeChange로 받고 빈 보고만으로는 받지 않는다', async () => {
    const sessionId = await startReExecution();
    expect((await reExecute(sessionId, { taskId: 'task-0' })).status).toBe('verification_failed');
    expect(await reExecute(sessionId, { taskId: 'task-0', noCodeChange: true })).toMatchObject({
      status: 're_executing',
      artifactCheck: 'no_code_change',
    });
  });

  it('계획을 세운 작업 폴더가 지워졌으면 재실행을 대조 없이 받고 그 사실을 드러낸다', async () => {
    const sessionId = await startReExecution();
    rmSync(repo, { recursive: true, force: true });
    const reply = await reExecute(sessionId, { taskId: 'task-0', artifacts: [PATHS['task-0']!] });
    expect(reply).toMatchObject({ status: 're_executing', artifactCheck: 'worktree_missing' });
    expect(reply.baselineScope).toBeUndefined();
    expect(recorded(sessionId, 'task-0')).toMatchObject({ status: 'completed' });
  });

  it('lateral 패치로 시작한 재실행도 새 기준점으로 대조한다', async () => {
    const sessionId = await failedEvaluation();
    const applied = await call({
      action: 'evolve_lateral_result',
      sessionId,
      lateralResult: { persona: 'multistability', specPatch: SPEC_PATCH, description: '다시 봄' },
    });
    expect(applied.impactedTaskIds).toContain('task-0');
    expect(
      await reExecute(sessionId, { taskId: 'task-0', artifacts: [PATHS['task-0']!] }),
    ).toMatchObject({ status: 'verification_failed', baselineScope: 'task' });
  });
});
