import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EvaluationInput, SpecDelta, SpecPatch } from '#core/core/types.js';
import { EventType } from '#core/events/types.js';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { EXECUTE_AGGREGATE_TYPE, ExecuteSessionRepository } from '#engine/execute/repository.js';
import { executeInputSchema, type ExecuteInput } from '../../../src/mcp/schemas.js';
import {
  createExecuteFixture,
  type ExecuteFixture,
  linearTasks,
  makeSpec,
  makeTask,
  planningSteps,
} from '../../helpers/execute-fixture.js';

// 호스트가 보내는 순번과 저장된 AC id가 evolve 뒤에도 같은 AC를 가리키는지 서버 입력부터 본다.
// 기본 스펙의 AC는 AC0, AC1, AC2이고 id는 AC-1, AC-2, AC-3이다.

interface Reply {
  status?: string;
  error?: string;
  structuralContext?: { commands: { name: string; command: string }[] };
  contextualContext?: { evaluatePrompt: string };
  evolveContext?: { evolvePrompt?: string };
  lateralContext?: { lateralPrompt?: string };
  impactedTaskIds?: string[];
}

type CriteriaPatch = NonNullable<SpecPatch['acceptanceCriteria']>;
type Verification = EvaluationInput['verifications'][number];

const KEEP_1 = { id: 'AC-1', criterion: 'AC0' };
const KEEP_2 = { id: 'AC-2', criterion: 'AC1' };
const KEEP_3 = { id: 'AC-3', criterion: 'AC2' };

let fx: ExecuteFixture;

beforeEach(() => {
  fx = createExecuteFixture('ac-id-refs');
});
afterEach(() => fx.close());

/** 서버가 받는 것처럼 스키마를 거쳐 부른다. 스키마에 없는 칸은 여기서 버려진다 */
function call(input: Record<string, unknown> & { action: ExecuteInput['action'] }) {
  return fx.call<Reply>(executeInputSchema.parse(input));
}

const session = (sessionId: string) => fx.engine.getSession(sessionId);
const replayed = (sessionId: string) =>
  new PassthroughExecuteEngine(fx.store).getSession(sessionId);

const verified = (ref: { acIndex?: number; acId?: string }, satisfied = true): Verification => ({
  ...ref,
  satisfied,
  evidence: '확인함',
  gaps: satisfied ? [] : ['빠진 동작'],
});

async function runTasks(sessionId: string, taskIds: string[]) {
  for (const taskId of taskIds) {
    const result = { taskId, status: 'completed' as const, output: 'ok', artifacts: [] };
    const r =
      session(sessionId).evolveStage === 're_executing'
        ? fx.engine.submitReExecuteTaskResult(sessionId, result)
        : await fx.engine.submitTaskResult(sessionId, result);
    if (!r.ok) throw r.error;
  }
}

/** 구조 검사까지 통과시키고 맥락 평가 프롬프트를 돌려준다 */
async function toContextual(sessionId: string): Promise<string> {
  const first = await call({ action: 'evaluate', sessionId });
  const commands = first.structuralContext!.commands.map((c) => ({
    ...c,
    exitCode: 0,
    output: 'ok',
  }));
  const second = await call({
    action: 'evaluate',
    sessionId,
    structuralResult: { commands, allPassed: true },
  });
  expect(second.error).toBeUndefined();
  return second.contextualContext!.evaluatePrompt;
}

function submitVerifications(sessionId: string, verifications: Verification[], overallScore = 0.5) {
  return call({
    action: 'evaluate',
    sessionId,
    evaluationResult: { verifications, overallScore, goalAlignment: 0.5, recommendations: [] },
  });
}

async function executed(): Promise<string> {
  const { sessionId } = fx.executingSession();
  await runTasks(
    sessionId,
    linearTasks.map((t) => t.taskId),
  );
  return sessionId;
}

/** 세 AC를 다 검증했고 failing에 든 AC만 실패한 세션 */
async function evaluatedOnce(failing: string[] = ['AC-2']): Promise<string> {
  const sessionId = await executed();
  await toContextual(sessionId);
  const res = await submitVerifications(
    sessionId,
    ['AC-1', 'AC-2', 'AC-3'].map((acId) => verified({ acId }, !failing.includes(acId))),
  );
  expect(res.error).toBeUndefined();
  return sessionId;
}

/** 패치를 적용하고 재실행 대상까지 끝내 다시 평가할 수 있게 한다 */
async function patchAndRerun(sessionId: string, acceptanceCriteria: CriteriaPatch) {
  const patched = await call({
    action: 'evolve_patch',
    sessionId,
    specPatch: { acceptanceCriteria },
  });
  expect(patched.error).toBeUndefined();
  await runTasks(sessionId, patched.impactedTaskIds ?? []);
  return patched;
}

function lastDelta(sessionId: string): SpecDelta {
  return session(sessionId).evolutionHistory.at(-1)!.delta;
}

describe('계획 제출', () => {
  const classified = (ref: { acIndex?: number; acId?: string }) => ({
    ...ref,
    acText: '문장',
    classification: 'figure',
    priority: 'high',
    reasoning: 'r',
  });
  const submit = (sessionId: string, stepResult: unknown) =>
    call({ action: 'plan_step', sessionId, stepResult });
  const { sourceAC: _sourceAC, ...bareTask } = makeTask('task-0', [], 0);

  it('acIndex만 든 figure-ground 제출도 항목마다 현재 스펙의 acId를 채워 저장한다', async () => {
    const { sessionId } = fx.startedSession();
    const res = await submit(sessionId, {
      principle: 'figure_ground',
      classifiedACs: [2, 0, 1].map((acIndex) => classified({ acIndex })),
    });
    expect(res.error).toBeUndefined();
    const refs = (s = session(sessionId)) =>
      (
        s.planningSteps[0] as { classifiedACs: { acIndex: number; acId: string }[] }
      ).classifiedACs.map(({ acIndex, acId }) => [acIndex, acId]);
    expect(refs()).toEqual([
      [2, 'AC-3'],
      [0, 'AC-1'],
      [1, 'AC-2'],
    ]);
    expect(refs(replayed(sessionId))).toEqual(refs());
  });

  it('acId만 든 제출도 받아 순번을 채운다', async () => {
    const { sessionId } = fx.startedSession();
    const res = await submit(sessionId, {
      principle: 'figure_ground',
      classifiedACs: ['AC-1', 'AC-2', 'AC-3'].map((acId) => classified({ acId })),
    });
    expect(res.error).toBeUndefined();
    expect(session(sessionId).planningSteps[0]).toMatchObject({
      classifiedACs: [{ acIndex: 0 }, { acIndex: 1 }, { acIndex: 2 }],
    });
  });

  it('acIndex와 acId가 다른 AC를 가리키면 두 값을 적어 거절한다', async () => {
    const { sessionId } = fx.startedSession();
    const res = await submit(sessionId, {
      principle: 'figure_ground',
      classifiedACs: [
        classified({ acIndex: 0 }),
        classified({ acIndex: 1, acId: 'AC-3' }),
        classified({ acIndex: 2 }),
      ],
    });
    expect(res.error).toContain('classifiedACs[1]: acIndex 1 points to AC-2, but acId is "AC-3"');
    expect(session(sessionId).planningSteps).toHaveLength(0);
  });

  it('분류가 빠진 AC가 있으면 그 id를 적어 거절한다', async () => {
    const { sessionId } = fx.startedSession();
    const res = await submit(sessionId, {
      principle: 'figure_ground',
      classifiedACs: [classified({ acIndex: 0 }), classified({ acId: 'AC-3' })],
    });
    expect(res.error).toContain('ACs not classified: AC-2 (index 1)');
  });

  it.each([
    ['sourceAC만', { sourceAC: [0, 2] }],
    ['sourceACIds만', { sourceACIds: ['AC-1', 'AC-3'] }],
  ])('%s 든 closure 제출도 태스크에 순번과 id를 둘 다 저장한다', async (_label, refs) => {
    const spec = makeSpec();
    const { sessionId } = fx.startedSession(spec);
    await submit(sessionId, planningSteps(spec)[0]);
    const res = await submit(sessionId, {
      principle: 'closure',
      atomicTasks: [{ ...bareTask, ...refs }],
    });
    expect(res.error).toBeUndefined();
    const stored = { atomicTasks: [{ sourceAC: [0, 2], sourceACIds: ['AC-1', 'AC-3'] }] };
    expect(session(sessionId).planningSteps[1]).toMatchObject(stored);
    expect(replayed(sessionId).planningSteps[1]).toMatchObject(stored);
  });

  it.each([
    ['현재 스펙에 없는 id', { sourceACIds: ['AC-9'] }, 'acId "AC-9" is not in the current spec'],
    [
      'implicit 태스크의 모르는 id',
      { sourceACIds: ['AC-9'], isImplicit: true },
      'acId "AC-9" is not in the current spec',
    ],
    [
      'sourceAC와 다른 AC',
      { sourceAC: [0], sourceACIds: ['AC-2'] },
      'sourceAC [0] points to [AC-1], but sourceACIds is [AC-2]',
    ],
  ])('sourceACIds가 %s이면 거절한다', async (_label, refs, message) => {
    const spec = makeSpec();
    const { sessionId } = fx.startedSession(spec);
    await submit(sessionId, planningSteps(spec)[0]);
    const res = await submit(sessionId, {
      principle: 'closure',
      atomicTasks: [{ ...bareTask, ...refs }],
    });
    expect(res.error).toContain(`Task "task-0": ${message}`);
    expect(session(sessionId).planningSteps).toHaveLength(1);
  });
});

describe('evolve 뒤 평가', () => {
  it('AC-2를 지운 뒤 acIndex 0과 1로 낸 평가는 AC-1과 AC-3으로 기록된다', async () => {
    const sessionId = await evaluatedOnce();
    await patchAndRerun(sessionId, [KEEP_1, KEEP_3]);
    const prompt = await toContextual(sessionId);
    expect(prompt).toContain('[1] AC-3 (manual) AC2 — (figure/high)');

    const res = await submitVerifications(sessionId, [
      verified({ acIndex: 0 }),
      verified({ acIndex: 1 }),
    ]);
    expect(res.error).toBeUndefined();
    const refs = (s = session(sessionId)) =>
      s.evaluationResult!.verifications.map((v) => [v.acIndex, v.acId]);
    expect(refs()).toEqual([
      [0, 'AC-1'],
      [1, 'AC-3'],
    ]);
    expect(refs(replayed(sessionId))).toEqual(refs());
  });

  it('더한 AC는 id와 함께 (unclassified)로 실리고 그 AC까지 검증해야 통과한다', async () => {
    const sessionId = await evaluatedOnce();
    await patchAndRerun(sessionId, [KEEP_1, KEEP_2, KEEP_3, { criterion: '새 기준' }]);
    const prompt = await toContextual(sessionId);
    expect(prompt).toContain('[3] AC-4 (manual) 새 기준 — (unclassified)');

    const old = [verified({ acIndex: 0 }), verified({ acIndex: 1 }), verified({ acIndex: 2 })];
    const missing = await submitVerifications(sessionId, old);
    expect(missing.error).toContain('ACs not verified: AC-4 (index 3)');

    const res = await submitVerifications(sessionId, [...old, verified({ acId: 'AC-4' })]);
    expect(res.error).toBeUndefined();
    expect(session(sessionId).evaluationResult!.verifications.at(-1)).toMatchObject({
      acIndex: 3,
      acId: 'AC-4',
    });
  });

  it('acIndex와 acId가 다른 AC를 가리키는 평가는 거절한다', async () => {
    const sessionId = await executed();
    await toContextual(sessionId);
    const res = await submitVerifications(sessionId, [
      verified({ acIndex: 0, acId: 'AC-2' }),
      verified({ acIndex: 1 }),
      verified({ acIndex: 2 }),
    ]);
    expect(res.error).toContain('verifications[0]: acIndex 0 points to AC-1, but acId is "AC-2"');
    expect(session(sessionId).evaluationResult).toBeUndefined();
  });

  it('AC-2의 문장을 바꾸면 검증 기록은 AC-2로 남고 다음 evolve와 lateral 프롬프트에 새 문장이 실린다', async () => {
    const sessionId = await evaluatedOnce();
    await patchAndRerun(sessionId, [KEEP_1, { id: 'AC-2', criterion: 'AC1 고침' }, KEEP_3]);
    await toContextual(sessionId);
    await submitVerifications(sessionId, [
      verified({ acIndex: 0 }),
      verified({ acIndex: 1 }, false),
      verified({ acIndex: 2 }),
    ]);
    expect(session(sessionId).evaluationResult!.verifications[1]!.acId).toBe('AC-2');

    const evolve = await call({ action: 'evolve', sessionId });
    expect(unsatisfied(evolve.evolveContext!.evolvePrompt!)).toEqual([
      '[1] AC-2 (manual) AC1 고침',
    ]);
    const lateral = await call({ action: 'evolve_lateral', sessionId });
    expect(unsatisfied(lateral.lateralContext!.lateralPrompt!)).toEqual([
      '[1] AC-2 (manual) AC1 고침',
    ]);
  });

  it('가운데 AC를 지운 직후의 evolve 프롬프트에 당겨진 다른 AC의 문장이 안 실린다', async () => {
    // 지운 AC의 옛 검증이 남아 있는 동안 순번 1로 찾으면 AC-3의 문장이 나온다
    const sessionId = await evaluatedOnce(['AC-2']);
    const patched = await call({
      action: 'evolve_patch',
      sessionId,
      specPatch: { acceptanceCriteria: [KEEP_1, KEEP_3] },
    });
    expect(patched.error).toBeUndefined();
    const evolve = await call({ action: 'evolve', sessionId });
    expect(unsatisfied(evolve.evolveContext!.evolvePrompt!)).toEqual([
      'AC-2 (removed from the spec)',
    ]);
  });

  it('가운데 AC를 지운 뒤에도 뒤쪽 AC의 실패는 제 문장으로 실린다', async () => {
    const sessionId = await evaluatedOnce(['AC-3']);
    await call({
      action: 'evolve_patch',
      sessionId,
      specPatch: { acceptanceCriteria: [KEEP_1, KEEP_3] },
    });
    const evolve = await call({ action: 'evolve', sessionId });
    expect(unsatisfied(evolve.evolveContext!.evolvePrompt!)).toEqual(['[1] AC-3 (manual) AC2']);
  });
});

/** 프롬프트에서 미충족 AC 줄만 고른다. gaps는 그 AC 줄의 다음 줄에 찍힌다 */
function unsatisfied(prompt: string): string[] {
  const lines = prompt.split('\n');
  return lines.flatMap((line, i) =>
    line.includes('gaps: 빠진 동작') ? [lines[i - 1]!.trim()] : [],
  );
}

describe('acChanges와 재실행 대상', () => {
  it('added, removed, modified를 id로 기록하고 재생해도 같다', async () => {
    const sessionId = await evaluatedOnce();
    await patchAndRerun(sessionId, [
      KEEP_1,
      { id: 'AC-3', criterion: 'AC2', verifyBy: 'command', check: 'pnpm test' },
      { criterion: '새 기준' },
    ]);
    const acChanges = { added: ['AC-4'], removed: ['AC-2'], modified: ['AC-3'] };
    expect(lastDelta(sessionId).acChanges).toEqual(acChanges);
    expect(replayed(sessionId).evolutionHistory.at(-1)!.delta.acChanges).toEqual(acChanges);
  });

  /** 의존이 없어 직접 고른 태스크만 재실행 대상으로 나온다 */
  async function impactedBy(acceptanceCriteria: CriteriaPatch) {
    const tasks = [0, 1, 2].map((i) => makeTask(`task-${i}`, [], i));
    const { sessionId } = fx.executingSession(tasks);
    await runTasks(
      sessionId,
      tasks.map((t) => t.taskId),
    );
    // drift로 고른 태스크가 섞이지 않게 비운다
    session(sessionId).driftHistory = [];
    await toContextual(sessionId);
    await submitVerifications(
      sessionId,
      [0, 1, 2].map((acIndex) => verified({ acIndex }, false)),
    );
    const res = await call({
      action: 'evolve_patch',
      sessionId,
      specPatch: { acceptanceCriteria },
    });
    expect(res.error).toBeUndefined();
    return [...(res.impactedTaskIds ?? [])].sort();
  }

  it.each<[string, CriteriaPatch, string[]]>([
    ['AC를 지우면 그 AC의 태스크만', [KEEP_1, KEEP_3], ['task-1']],
    [
      '문장을 바꾸면 그 AC의 태스크만',
      [KEEP_1, KEEP_2, { id: 'AC-3', criterion: 'AC2 고침' }],
      ['task-2'],
    ],
    [
      'AC를 더하면 AC에 연결된 태스크 전부',
      [KEEP_1, KEEP_2, KEEP_3, { criterion: '새 기준' }],
      ['task-0', 'task-1', 'task-2'],
    ],
  ])('%s 다시 돌린다', async (_label, patch, expected) => {
    expect(await impactedBy(patch)).toEqual(expected);
  });
});

describe('acId가 없는 옛 세션', () => {
  function appendLegacy(verifications: Verification[]): string {
    const sessionId = `legacy-${randomUUID()}`;
    const spec = { ...makeSpec(), acceptanceCriteria: ['AC0', 'AC1', 'AC2'] };
    const append = (type: EventType, payload: Record<string, unknown>) =>
      fx.store.append(EXECUTE_AGGREGATE_TYPE, sessionId, type, payload);
    append(EventType.EXECUTE_SESSION_STARTED, {
      specId: 'legacy-spec',
      goal: spec.goal,
      acCount: 3,
      spec,
    });
    append(EventType.EXECUTE_EVALUATION_COMPLETED, {
      evaluationResult: {
        verifications,
        overallScore: 0.5,
        goalAlignment: 0.5,
        recommendations: [],
      },
    });
    return sessionId;
  }

  it('평가 결과를 예외 없이 읽고 순번이 가리키던 AC의 id를 채운다', () => {
    const sessionId = appendLegacy([verified({ acIndex: 0 }), verified({ acIndex: 1 }, false)]);
    const s = new ExecuteSessionRepository(fx.store).reconstruct(sessionId)!;
    expect(s.evaluationResult!.verifications.map((v) => v.acId)).toEqual(['AC-1', 'AC-2']);
  });

  it('스펙에 없는 순번은 acId 없이 남고 그대로 읽힌다', () => {
    const sessionId = appendLegacy([verified({ acIndex: 7 }, false)]);
    const s = new ExecuteSessionRepository(fx.store).reconstruct(sessionId)!;
    expect(s.evaluationResult!.verifications[0]).toMatchObject({ acIndex: 7 });
    expect(s.evaluationResult!.verifications[0]).not.toHaveProperty('acId');
  });
});
