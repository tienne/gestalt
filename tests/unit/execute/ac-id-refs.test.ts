import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EvaluationInput, SpecDelta, SpecPatch } from '#core/core/types.js';
import { EventType } from '#core/events/types.js';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { executionPlanSchema } from '#engine/execute/plan-schema.js';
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
import { CODE_EVIDENCE } from '../../helpers/evidence.js';

// 호스트가 보내는 순번과 저장된 AC id가 evolve 뒤에도 같은 AC를 가리키는지 서버 입력부터 본다.
// 기본 스펙의 AC는 AC0, AC1, AC2이고 id는 AC-1, AC-2, AC-3이다.

interface Reply {
  status?: string;
  error?: string;
  structuralContext?: { commands: { name: string; command: string }[] };
  contextualContext?: {
    evaluatePrompt: string;
    classifiedACs: { acIndex: number; acId: string; acText: string }[];
  };
  evolveContext?: { evolvePrompt?: string };
  lateralContext?: { lateralPrompt?: string };
  impactedTaskIds?: string[];
  unclaimedAcIds?: string[];
  waitingAcIds?: string[];
  reExecuteContext?: { taskPrompt: string; patchSummary: string };
  nextAction?: string;
  hint?: string;
}

type CriteriaPatch = NonNullable<SpecPatch['acceptanceCriteria']>;
type Verification = EvaluationInput['verifications'][number];

const KEEP_1 = { id: 'AC-1', criterion: 'AC0' };
const KEEP_2 = { id: 'AC-2', criterion: 'AC1' };
const KEEP_3 = { id: 'AC-3', criterion: 'AC2' };
const WITH_NEW = [KEEP_1, KEEP_2, KEEP_3, { criterion: '새 기준' }];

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
  evidence: CODE_EVIDENCE,
  gaps: satisfied ? [] : ['빠진 동작'],
});

async function runTasks(sessionId: string, taskIds: string[]) {
  for (const taskId of taskIds) {
    const result = { taskId, status: 'completed' as const, output: 'ok', artifacts: [] };
    const r =
      session(sessionId).evolveStage === 're_executing'
        ? await fx.engine.submitReExecuteTaskResult(sessionId, result)
        : await fx.engine.submitTaskResult(sessionId, result);
    if (!r.ok) throw r.error;
  }
}

/** 구조 검사까지 통과시키고 맥락 평가 컨텍스트를 돌려준다 */
async function toContextual(sessionId: string): Promise<NonNullable<Reply['contextualContext']>> {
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
  return second.contextualContext!;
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
    const { evaluatePrompt, classifiedACs } = await toContextual(sessionId);
    expect(evaluatePrompt).toContain('[1] AC-3 (manual) AC2 — (figure/high)');
    expect(classifiedACs.map((c) => [c.acIndex, c.acId, c.acText])).toEqual([
      [0, 'AC-1', 'AC0'],
      [1, 'AC-3', 'AC2'],
    ]);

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
    const { evaluatePrompt } = await toContextual(sessionId);
    expect(evaluatePrompt).toContain('[3] AC-4 (manual) 새 기준 — (unclassified)');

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
    const { classifiedACs } = await toContextual(sessionId);
    expect(classifiedACs[1]).toMatchObject({ acIndex: 1, acId: 'AC-2', acText: 'AC1 고침' });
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
      // 충족되지 않은 AC도 재실행 대상이라 점수만 낮춘다. 여기서는 패치가 고르는 것만 본다
      [0, 1, 2].map((acIndex) => verified({ acIndex })),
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

describe('충족되지 않은 AC의 자동 재실행', () => {
  /** 의존이 없는 태스크로 실행하고 failing에 든 AC만 미충족으로 평가까지 마친 세션 */
  async function unmet(
    failing: string[],
    tasks = [0, 1, 2].map((i) => makeTask(`task-${i}`, [], i)),
  ) {
    const { sessionId } = fx.executingSession(tasks);
    await runTasks(
      sessionId,
      tasks.map((t) => t.taskId),
    );
    session(sessionId).driftHistory = [];
    await toContextual(sessionId);
    const res = await submitVerifications(
      sessionId,
      ['AC-1', 'AC-2', 'AC-3'].map((acId) => verified({ acId }, !failing.includes(acId))),
    );
    expect(res.error).toBeUndefined();
    return sessionId;
  }
  const patch = (sessionId: string, specPatch: SpecPatch = {}) =>
    call({ action: 'evolve_patch', sessionId, specPatch });

  it('스펙을 안 바꾼 패치도 충족되지 않은 AC의 태스크를 다시 돌리고 빈 곳을 프롬프트에 싣는다', async () => {
    const sessionId = await unmet(['AC-2']);
    const res = await patch(sessionId);
    expect(res).toMatchObject({
      status: 're_executing',
      impactedTaskIds: ['task-1'],
      nextAction: 'evolve_re_execute',
    });
    expect(res).not.toHaveProperty('unclaimedAcIds');
    expect(res).not.toHaveProperty('waitingAcIds');
    expect(res.reExecuteContext!.patchSummary).toBe('Fields changed: (none)');
    const prompt = res.reExecuteContext!.taskPrompt;
    expect(prompt).toContain(
      '[1] AC-2 (manual) AC1\n    status: not met in the last evaluation\n    gaps: 빠진 동작',
    );
    expect(prompt).not.toContain('AC-1 (manual)');
  });

  it('제약만 바꾼 패치도 충족되지 않은 AC의 태스크를 고른다', async () => {
    const sessionId = await unmet(['AC-3']);
    const res = await patch(sessionId, { constraints: ['TypeScript', '의존성 추가 금지'] });
    expect(res.impactedTaskIds).toEqual(['task-2']);
  });

  it('바뀐 AC의 태스크와 충족되지 않은 AC의 태스크를 함께 고르고 각자의 AC만 싣는다', async () => {
    const sessionId = await unmet(['AC-3']);
    const res = await patch(sessionId, {
      acceptanceCriteria: [{ id: 'AC-1', criterion: 'AC0 고침' }, KEEP_2, KEEP_3],
    });
    expect(res.impactedTaskIds!.sort()).toEqual(['task-0', 'task-2']);
    const first = res.reExecuteContext!.taskPrompt;
    expect(first).toContain('[0] AC-1 (manual) AC0 고침\n    status: changed');
    expect(first).not.toContain('AC-3 (manual)');

    // 이어 받은 세션도 다음 태스크에 같은 내용을 싣는다
    const next = await new PassthroughExecuteEngine(fx.store).submitReExecuteTaskResult(sessionId, {
      taskId: 'task-0',
      status: 'completed',
      output: 'ok',
      artifacts: [],
    });
    if (!next.ok) throw next.error;
    expect(next.value.reExecuteContext!.taskPrompt).toContain(
      '[2] AC-3 (manual) AC2\n    status: not met in the last evaluation',
    );
  });

  it('충족되지 않은 AC를 지우면 맡았던 태스크에 지워졌다고 알린다', async () => {
    const sessionId = await unmet(['AC-2']);
    const res = await patch(sessionId, { acceptanceCriteria: [KEEP_1, KEEP_3] });
    expect(res.impactedTaskIds).toEqual(['task-1']);
    expect(res.reExecuteContext!.taskPrompt).toContain('AC-2 was removed from the Spec');
    expect(res.reExecuteContext!.taskPrompt).not.toContain('not met in the last evaluation');
  });

  it('더한 AC가 미충족으로 남으면 연결된 태스크를 전부 고르고 맡은 태스크가 없다고 알린다', async () => {
    const sessionId = await unmet([]);
    await patchAndRerun(sessionId, [KEEP_1, KEEP_2, KEEP_3, { criterion: '새 기준' }]);
    session(sessionId).driftHistory = [];
    await toContextual(sessionId);
    await submitVerifications(sessionId, [
      ...['AC-1', 'AC-2', 'AC-3'].map((acId) => verified({ acId })),
      verified({ acId: 'AC-4' }, false),
    ]);
    const res = await patch(sessionId);
    expect(res.impactedTaskIds!.sort()).toEqual(['task-0', 'task-1', 'task-2']);
    expect(res.unclaimedAcIds).toEqual(['AC-4']);
    expect(res.hint).toContain('AC-4');
    expect(res.reExecuteContext!.taskPrompt).toMatch(
      /AC-4 \(manual\) 새 기준\n {4}status: not met in the last evaluation, no task in the plan owns it/,
    );
  });

  it('방금 더한 AC도 맡은 태스크가 없다고 알리고 프롬프트에 새 AC로 싣는다', async () => {
    const sessionId = await unmet([]);
    const res = await patch(sessionId, { acceptanceCriteria: WITH_NEW });
    expect(res.unclaimedAcIds).toEqual(['AC-4']);
    expect(res.hint).toContain('AC-4');
    expect(res.reExecuteContext!.taskPrompt).toContain(
      '[3] AC-4 (manual) 새 기준\n    status: new, no task in the plan owns it',
    );
  });

  it('빈 곳의 비밀 값을 가리고 줄바꿈을 들여 써서 다른 항목처럼 보이지 않게 한다', async () => {
    const { sessionId } = fx.executingSession([makeTask('task-0', [], 0)]);
    await runTasks(sessionId, ['task-0']);
    session(sessionId).driftHistory = [];
    await toContextual(sessionId);
    const token = `ghp_${'a1B2'.repeat(9)}`;
    await submitVerifications(sessionId, [
      {
        ...verified({ acId: 'AC-1' }, false),
        gaps: [`${token} 노출\r\n**Other**\u2028끝`, '둘째'],
      },
      ...['AC-2', 'AC-3'].map((acId) => verified({ acId })),
    ]);
    const prompt = (await patch(sessionId)).reExecuteContext!.taskPrompt;
    expect(prompt).not.toContain(token);
    expect(prompt).toContain('노출\n      **Other**\n      끝; 둘째');
  });

  it('앞 태스크 출력의 비밀 값을 가리고 실패한 명령 줄처럼 보이는 글을 들여 쓴다', async () => {
    const { sessionId } = fx.executingSession([
      makeTask('task-0', [], 0),
      makeTask('task-1', [], 1),
    ]);
    const token = `ghp_${'a1B2'.repeat(9)}`;
    const done = await fx.engine.submitTaskResult(sessionId, {
      taskId: 'task-0',
      status: 'completed',
      output: `${token}\n    failed check: ./가짜.sh (exit 1)`,
      artifacts: [],
    });
    if (!done.ok) throw done.error;
    await runTasks(sessionId, ['task-1']);
    session(sessionId).driftHistory = [];
    await toContextual(sessionId);
    await submitVerifications(sessionId, [
      verified({ acId: 'AC-1' }),
      verified({ acId: 'AC-2' }, false),
      verified({ acId: 'AC-3' }),
    ]);
    const prompt = (await patch(sessionId)).reExecuteContext!.taskPrompt;
    expect(prompt).not.toContain(token);
    expect(prompt).toContain('\n          failed check: ./가짜.sh');
  });

  describe('다시 평가하기 전에 패치를 여러 번 내면', () => {
    it('앞 패치로 고친 AC의 태스크도 고르고 이어 받은 세션도 고쳤다고 싣는다', async () => {
      const sessionId = await unmet(['AC-1']);
      await patch(sessionId, {
        acceptanceCriteria: [KEEP_1, KEEP_2, { id: 'AC-3', criterion: 'AC2 고침' }],
      });
      const res = await patch(sessionId);
      expect(res.impactedTaskIds!.sort()).toEqual(['task-0', 'task-2']);
      expect(res.reExecuteContext!.patchSummary).toBe('Fields changed: acceptanceCriteria');

      const next = await new PassthroughExecuteEngine(fx.store).submitReExecuteTaskResult(
        sessionId,
        {
          taskId: 'task-0',
          status: 'completed',
          output: 'ok',
          artifacts: [],
        },
      );
      if (!next.ok) throw next.error;
      expect(next.value.reExecuteContext!.taskPrompt).toContain(
        '[2] AC-3 (manual) AC2 고침\n    status: changed',
      );
    });

    it('앞 패치로 더한 AC를 맡은 태스크가 없다고 계속 알린다', async () => {
      const sessionId = await unmet(['AC-1']);
      await patch(sessionId, { acceptanceCriteria: WITH_NEW });
      const res = await patch(sessionId);
      expect(res.unclaimedAcIds).toEqual(['AC-4']);
      expect(res.impactedTaskIds!.sort()).toEqual(['task-0', 'task-1', 'task-2']);
    });

    it('더했다가 지운 AC는 없던 일로 보고 재실행을 넓히지 않는다', async () => {
      const sessionId = await unmet(['AC-1']);
      await patch(sessionId, { acceptanceCriteria: WITH_NEW });
      const res = await patch(sessionId, { acceptanceCriteria: [KEEP_1, KEEP_2, KEEP_3] });
      expect(res).not.toHaveProperty('unclaimedAcIds');
      expect(res.impactedTaskIds).toEqual(['task-0']);
      expect(res.reExecuteContext!.taskPrompt).not.toContain('AC-4');
    });

    it('다시 평가하고 나면 그 전 패치는 더 보지 않는다', async () => {
      const sessionId = await unmet(['AC-1']);
      await patchAndRerun(sessionId, [KEEP_1, KEEP_2, { id: 'AC-3', criterion: 'AC2 고침' }]);
      session(sessionId).driftHistory = [];
      await toContextual(sessionId);
      await submitVerifications(
        sessionId,
        ['AC-1', 'AC-2', 'AC-3'].map((acId) => verified({ acId }, acId !== 'AC-1')),
      );
      expect(session(sessionId).evaluatedGeneration).toBe(1);
      expect(replayed(sessionId).evaluatedGeneration).toBe(1);
      expect((await patch(sessionId)).impactedTaskIds).toEqual(['task-0']);
    });

    it('구조 검사에서 끊긴 평가도 평가로 센다', async () => {
      const sessionId = await unmet(['AC-1']);
      await patchAndRerun(sessionId, [KEEP_1, KEEP_2, { id: 'AC-3', criterion: 'AC2 고침' }]);
      const { structuralContext } = await call({ action: 'evaluate', sessionId });
      const commands = structuralContext!.commands.map((c) => ({ ...c, exitCode: 1, output: '' }));
      const structuralResult = { commands, allPassed: false };
      expect(await call({ action: 'evaluate', sessionId, structuralResult })).toMatchObject({
        stage: 'complete',
      });
      expect(session(sessionId).evaluatedGeneration).toBe(1);
      expect(replayed(sessionId).evaluatedGeneration).toBe(1);
    });
  });

  it('AC에 연결된 태스크가 하나도 없으면 직접 구현한 뒤 평가하라고 안내한다', async () => {
    const setup = { ...makeTask('task-0', [], 0), sourceAC: [], isImplicit: true };
    const sessionId = await unmet(['AC-2'], [setup]);
    const res = await patch(sessionId);
    expect(res).toMatchObject({
      status: 'patch_applied',
      impactedTaskIds: [],
      unclaimedAcIds: ['AC-2'],
      nextAction: 'evaluate',
    });
    expect(res.hint).toContain('직접 구현');
  });

  it('성공 점수로 끝난 세션은 미충족 AC가 있어도 다시 열지 않는다', async () => {
    const sessionId = await executed();
    session(sessionId).driftHistory = [];
    await toContextual(sessionId);
    await call({
      action: 'evaluate',
      sessionId,
      evaluationResult: {
        verifications: ['AC-1', 'AC-2', 'AC-3'].map((acId) => verified({ acId }, acId !== 'AC-2')),
        overallScore: 0.95,
        goalAlignment: 0.95,
        recommendations: [],
      },
    });
    const res = await patch(sessionId);
    expect(res).toMatchObject({ status: 'patch_applied', impactedTaskIds: [] });
    expect(res).not.toHaveProperty('nextAction');
    expect(session(sessionId).status).toBe('completed');
  });

  it('호출자가 끝낸 세션은 다시 열지 않는다', async () => {
    const sessionId = await unmet(['AC-2']);
    await call({ action: 'evolve', sessionId, terminateReason: 'caller' });
    const before = session(sessionId).status;
    expect(await patch(sessionId)).toMatchObject({ impactedTaskIds: [] });
    expect(session(sessionId).status).toBe(before);
  });

  it('사람의 답을 기다리는 게이트를 건너뛰지 않는다', async () => {
    const sessionId = await unmet(['AC-2']);
    session(sessionId).lateralTriedPersonas = [
      'multistability',
      'simplicity',
      'reification',
      'invariance',
    ];
    expect(await call({ action: 'evolve_lateral', sessionId })).toMatchObject({
      status: 'awaiting_human',
    });
    expect((await patch(sessionId)).error).toContain('gate_resolve');

    const direct = fx.engine.submitSpecPatch(sessionId, {});
    if (!direct.ok) throw direct.error;
    expect(direct.value).toMatchObject({ impactedTaskIds: [], unclaimedAcIds: [] });
    expect(session(sessionId).status).toBe('awaiting_human');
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

  describe('번호가 빈 스펙', () => {
    // 순번에서 짐작한 id는 AC-1, AC-2라서 스펙으로 바로잡지 않으면 티가 난다
    const gapped = makeSpec([
      { id: 'AC-1', criterion: 'AC0' },
      { id: 'AC-3', criterion: 'AC2' },
    ]);
    const tasks = [makeTask('task-0', [], 0), makeTask('task-1', [], 1)];
    const steps = planningSteps(gapped, tasks);
    const plan = {
      planId: randomUUID(),
      specId: gapped.metadata.specId,
      classifiedACs: steps[0].classifiedACs,
      atomicTasks: tasks,
      taskGroups: steps[2].taskGroups,
      dagValidation: steps[3].dagValidation,
      parallelGroups: [['task-0', 'task-1']],
      createdAt: new Date().toISOString(),
    };

    function restore(events: [EventType, Record<string, unknown>][], started = {}) {
      const sessionId = `legacy-${randomUUID()}`;
      fx.store.append(EXECUTE_AGGREGATE_TYPE, sessionId, EventType.EXECUTE_SESSION_STARTED, {
        specId: gapped.metadata.specId,
        goal: gapped.goal,
        spec: gapped,
        ...started,
      });
      for (const [type, payload] of events)
        fx.store.append(EXECUTE_AGGREGATE_TYPE, sessionId, type, payload);
      return new ExecuteSessionRepository(fx.store).reconstruct(sessionId)!;
    }

    it('AC-1을 지운 뒤에도 계획과 평가의 id를 그때의 스펙으로 채운다', () => {
      const s = restore([
        [EventType.EXECUTE_PLANNING_STEP_COMPLETED, { stepResult: steps[0] }],
        [EventType.EXECUTE_PLANNING_STEP_COMPLETED, { stepResult: steps[1] }],
        [EventType.EXECUTE_PLAN_COMPLETED, { executionPlan: plan }],
        [
          EventType.EXECUTE_EVALUATION_COMPLETED,
          {
            evaluationResult: {
              verifications: [verified({ acIndex: 0 }), verified({ acIndex: 1 }, false)],
              overallScore: 0.5,
              goalAlignment: 0.5,
              recommendations: [],
            },
          },
        ],
        [
          EventType.EVOLVE_SPEC_PATCHED,
          {
            generation: 1,
            spec: { ...gapped, acceptanceCriteria: gapped.acceptanceCriteria.slice(1) },
            delta: { fieldsChanged: ['acceptanceCriteria'], similarity: 0.9, generation: 1 },
          },
        ],
      ]);
      expect(s.spec.acceptanceCriteria.map((ac) => ac.id)).toEqual(['AC-3']);
      const [figure, closure] = s.planningSteps as unknown as [
        { classifiedACs: { acId: string }[] },
        { atomicTasks: { sourceACIds: string[] }[] },
      ];
      expect(figure.classifiedACs.map((c) => c.acId)).toEqual(['AC-1', 'AC-3']);
      expect(closure.atomicTasks.map((t) => t.sourceACIds)).toEqual([['AC-1'], ['AC-3']]);
      expect(s.executionPlan!.classifiedACs.map((c) => c.acId)).toEqual(['AC-1', 'AC-3']);
      expect(s.executionPlan!.atomicTasks.map((t) => t.sourceACIds)).toEqual([['AC-1'], ['AC-3']]);
      expect(s.evaluationResult!.verifications.map((v) => v.acId)).toEqual(['AC-1', 'AC-3']);
    });

    it('준비된 계획을 읽으며 짐작한 id를 바로잡는다', () => {
      const guessed = executionPlanSchema.parse(plan);
      expect(guessed.atomicTasks[1]!.sourceACIds).toEqual(['AC-2']);
      const s = restore([], { preparedPlan: guessed });
      expect(s.executionPlan!.classifiedACs.map((c) => c.acId)).toEqual(['AC-1', 'AC-3']);
      expect(s.executionPlan!.atomicTasks[1]!.sourceACIds).toEqual(['AC-3']);
    });

    it('구조 검사에서 끊긴 평가의 id도 채운다', () => {
      const s = restore([
        [
          EventType.EVALUATE_SHORT_CIRCUITED,
          {
            reason: 'lint 실패',
            evaluationResult: {
              verifications: [verified({ acIndex: 0 }, false), verified({ acIndex: 1 }, false)],
              overallScore: 0,
              goalAlignment: 0,
              recommendations: [],
            },
          },
        ],
      ]);
      expect(s.evaluationResult!.verifications.map((v) => v.acId)).toEqual(['AC-1', 'AC-3']);
    });
  });
});
