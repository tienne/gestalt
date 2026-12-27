import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { EventType } from '#core/events/types.js';
import type { ContinuityResult, PlannedStructure, StructuralResult } from '#core/core/types.js';
import { executeInputSchema } from '../../../src/mcp/schemas.js';
import {
  createExecuteFixture,
  linearTasks,
  makeSpec,
  planningSteps,
  type ExecuteFixture,
} from '../../helpers/execute-fixture.js';
import { asRequested } from '../../helpers/structural.js';

interface Reply {
  error?: string;
  status?: string;
  added?: Array<{ name: string; reason: string; addedAt: string }>;
  publicApiAdditions?: Array<{ name: string; reason: string; addedAt: string }>;
  plannedPublicApi?: string[];
  nextAction?: string;
  nextActionParams?: Record<string, unknown>;
  hint?: string;
}

const REASON = '감시 루프가 밖에서 불러야 한다';

let fx: ExecuteFixture;

beforeEach(() => {
  fx = createExecuteFixture('plan-amend');
});

afterEach(() => fx.close());

function planned(plannedStructure?: PlannedStructure): string {
  const { sessionId, spec } = fx.startedSession(makeSpec());
  const [fg, closure, proximity, continuity] = planningSteps(spec, linearTasks);
  const last: ContinuityResult = {
    ...continuity,
    ...(plannedStructure ? { plannedStructure } : {}),
  };
  for (const step of [fg, closure, proximity, last]) {
    const r = fx.engine.planStep(sessionId, step);
    if (!r.ok) throw r.error;
  }
  const done = fx.engine.planComplete(sessionId);
  if (!done.ok) throw done.error;
  return sessionId;
}

function executing(plannedStructure: PlannedStructure = { publicApi: ['greet'] }): string {
  const sessionId = planned(plannedStructure);
  const r = fx.engine.startExecution(sessionId);
  if (!r.ok) throw r.error;
  return sessionId;
}

const amend = (sessionId: string, publicApiAdditions: unknown) =>
  fx.call<Reply>({ action: 'plan_amend', sessionId, publicApiAdditions } as never);

function submitStructural(sessionId: string, draft: StructuralResult) {
  const start = fx.engine.startEvaluation(sessionId, process.cwd());
  const r = fx.engine.submitStructuralResult(sessionId, asRequested(start, draft));
  if (!r.ok) throw r.error;
}

/** 구조 판정 줄이 붙는 자리만 흉내 낸다. 판정 자체는 structure-wiring 테스트가 본다 */
function failStructure(sessionId: string) {
  const start = fx.engine.startEvaluation(sessionId, process.cwd());
  const r = fx.engine.submitStructuralResult(
    sessionId,
    asRequested(start, { commands: [], allPassed: true }),
    {
      structureVerdict: {
        passed: false,
        mismatches: [{ kind: 'unplanned-public-api', name: 'solo#extra' }],
        checked: ['publicApi'],
        base: 'abc1234',
        head: 'worktree',
      },
    },
  );
  if (!r.ok) throw r.error;
}

describe('plan_amend 저장', () => {
  it('확정한 계획은 그대로 두고 더한 이름을 이유, 시각과 함께 따로 남긴다', async () => {
    const sessionId = planned({ publicApi: ['greet'], modules: ['@acme/util'] });
    const before = structuredClone(fx.engine.getSession(sessionId).executionPlan);

    const res = await amend(sessionId, [{ name: ' farewell ', reason: ` ${REASON} ` }]);

    expect(res.error).toBeUndefined();
    expect(res.status).toBe('plan_amended');
    expect(res.plannedPublicApi).toEqual(['greet']);
    expect(res.added).toEqual([
      { name: 'farewell', reason: REASON, addedAt: expect.stringMatching(/^\d{4}-.*Z$/) },
    ]);
    const session = fx.engine.getSession(sessionId);
    expect(session.executionPlan).toEqual(before);
    expect(session.publicApiAdditions).toEqual(res.added);
    expect(session.status).toBe('plan_complete');
  });

  it('이벤트 하나로 남고 다른 엔진이 세션을 다시 불러와도 같다', async () => {
    const sessionId = executing();
    await amend(sessionId, [{ name: 'farewell', reason: REASON }]);
    await amend(sessionId, [
      { name: 'solo#wave', reason: 'CLI가 쓴다' },
      { name: 'nod', reason: 'MCP가 쓴다' },
    ]);

    const events = fx.store
      .replay('execute', sessionId)
      .filter((e) => e.eventType === EventType.EXECUTE_PUBLIC_API_ADDED);
    expect(events).toHaveLength(2);

    const live = fx.engine.getSession(sessionId);
    const restored = new PassthroughExecuteEngine(fx.store).getSession(sessionId);
    expect(restored.publicApiAdditions?.map((a) => a.name)).toEqual([
      'farewell',
      'solo#wave',
      'nod',
    ]);
    expect(restored.publicApiAdditions).toEqual(live.publicApiAdditions);
    expect(restored.executionPlan?.plannedStructure).toEqual({ publicApi: ['greet'] });
    expect(restored.status).toBe('executing');
  });

  it('status 응답이 더한 이름을 싣는다', async () => {
    const sessionId = executing();
    await amend(sessionId, [{ name: 'farewell', reason: REASON }]);

    const { session } = await fx.call<{ session: Reply }>({ action: 'status', sessionId });

    expect(session.publicApiAdditions).toEqual([
      expect.objectContaining({ name: 'farewell', reason: REASON }),
    ]);
  });
});

describe('plan_amend 입력 거절', () => {
  it.each([
    ['빈 이유', [{ name: 'farewell', reason: '' }]],
    ['공백뿐인 이유', [{ name: 'farewell', reason: ' \n\t' }]],
    ['빈 이름', [{ name: '  ', reason: REASON }]],
    ['계획에 이미 있는 이름', [{ name: 'greet', reason: REASON }]],
    [
      '한 번에 두 번 적은 이름',
      [
        { name: 'farewell', reason: REASON },
        { name: 'farewell ', reason: REASON },
      ],
    ],
    ['와일드카드', [{ name: '*', reason: REASON }]],
    ['진입점 와일드카드', [{ name: 'solo#*', reason: REASON }]],
    ['접두어 와일드카드', [{ name: 'fare*', reason: REASON }]],
    ['제네릭 뒤 와일드카드', [{ name: 'E#N.C<T>.*', reason: REASON }]],
    ['물음표', [{ name: 'fare?ell', reason: REASON }]],
    ['쉼표로 묶은 이름', [{ name: 'farewell, wave', reason: REASON }]],
    ['띄어 쓴 이름', [{ name: 'farewell wave', reason: REASON }]],
    ['중괄호 묶음', [{ name: '{farewell,wave}', reason: REASON }]],
    ['세로줄 묶음', [{ name: 'farewell|wave', reason: REASON }]],
    ['진입점까지만 적은 이름', [{ name: 'solo#', reason: REASON }]],
    ['대괄호 묶음', [{ name: '[farewell, shout]', reason: REASON }]],
    ['소괄호 묶음', [{ name: '(farewell, shout)', reason: REASON }]],
    ['JSON 배열', [{ name: '["farewell","shout"]', reason: REASON }]],
    ['홑화살괄호 묶음', [{ name: '<a, b>', reason: REASON }]],
    ['세미콜론 묶음', [{ name: 'farewell;shout', reason: REASON }]],
    ['모점 묶음', [{ name: 'farewell、shout', reason: REASON }]],
    ['전각 쉼표 묶음', [{ name: 'farewell，shout', reason: REASON }]],
    ['괄호로 감싼 와일드카드', [{ name: 'lib#(*)', reason: REASON }]],
    ['대괄호로 감싼 와일드카드', [{ name: 'lib#[*]', reason: REASON }]],
    ['닫는 괄호만 붙인 와일드카드', [{ name: '*)', reason: REASON }]],
    ['닫는 대괄호만 붙인 와일드카드', [{ name: 'solo#*]', reason: REASON }]],
    ['닫는 괄호로 끝낸 여러 이름', [{ name: 'a b c)', reason: REASON }]],
    ['괄호가 붙은 와일드카드', [{ name: '*()', reason: REASON }]],
    ['진입점 뒤의 괄호 붙은 와일드카드', [{ name: 'solo#*()', reason: REASON }]],
    ['빈칸 뒤에 대괄호가 붙은 와일드카드', [{ name: 'solo#* []', reason: REASON }]],
    ['이름 뒤의 괄호 붙은 와일드카드', [{ name: 'fare*()', reason: REASON }]],
    ['글자 뒤에 매개변수 자리가 붙은 와일드카드', [{ name: 'fare*(_:)', reason: REASON }]],
    ['괄호가 붙은 물음표 와일드카드', [{ name: 'solo#?()', reason: REASON }]],
    ['괄호로 끝나는 두 이름', [{ name: 'farewell() shout()', reason: REASON }]],
    ['뒤쪽만 제네릭인 두 이름', [{ name: 'farewell() shout<T>()', reason: REASON }]],
    ['둘 다 제네릭인 두 이름', [{ name: 'farewell<T>() shout<T>()', reason: REASON }]],
    ['세로줄로 이은 괄호 달린 이름', [{ name: 'farewell()|shout()', reason: REASON }]],
    ['괄호로 끝나는 띄어 쓴 이름', [{ name: 'a b c()', reason: REASON }]],
    ['세로줄로 잇고 대괄호로 끝낸 이름', [{ name: 'a|b[]', reason: REASON }]],
    ['줄바꿈이 든 이름', [{ name: 'fare\nwell()', reason: REASON }]],
    ['글자 방향을 바꾸는 문자가 든 이름', [{ name: 'fare\u202ewell', reason: REASON }]],
    ['글자 방향을 바꾸는 문자가 든 이유', [{ name: 'farewell', reason: '밖에서\u202e 쓴다' }]],
    ['빈 목록', []],
  ])('%s은 거절하고 아무것도 안 남긴다', async (_label, additions) => {
    const sessionId = executing();

    const res = await amend(sessionId, additions);

    expect(res.error).toContain('더하지 않았어요');
    expect(fx.engine.getSession(sessionId).publicApiAdditions).toBeUndefined();
  });

  it('목록이 빠지면 어떤 칸이 필요한지 알린다', async () => {
    const res = await amend(executing(), undefined);
    expect(res.error).toContain('publicApiAdditions');
  });

  it('하나라도 틀리면 맞는 이름도 안 더하고 틀린 항목을 모두 알린다', async () => {
    const sessionId = executing();

    const res = await amend(sessionId, [
      { name: 'farewell', reason: REASON },
      { name: 'wave', reason: '  ' },
      { name: 'solo#*', reason: REASON },
    ]);

    expect(res.error).toContain('wave');
    expect(res.error).toContain('solo#*');
    expect(fx.engine.getSession(sessionId).publicApiAdditions).toBeUndefined();
  });

  it('이미 더한 이름은 이유를 바꿔서 다시 못 더한다', async () => {
    const sessionId = executing();
    await amend(sessionId, [{ name: 'farewell', reason: REASON }]);

    const res = await amend(sessionId, [{ name: 'farewell', reason: '다른 이유' }]);

    expect(res.error).toContain('farewell');
    expect(fx.engine.getSession(sessionId).publicApiAdditions).toEqual([
      expect.objectContaining({ name: 'farewell', reason: REASON }),
    ]);
  });

  it.each([
    'M#T.foo (func foo(x: Swift.Int, y: Swift.Int))',
    'E#N.C<T, U>.List<System.String> Find<A>(string, int?)',
    'E#N.C.operator *(N.C, N.C)',
    'M#T.*(_:_:)',
    'E#N.C.this[int, int]',
    'E#N.Pair<T, U>',
    'E#N.C.this[N.Order]',
    'M#T.foo (func foo(x: Swift.Int))',
    'M#T.<(_:_:)',
    '<(_:_:)',
    'crate#a::B',
    './gh.js#runGh',
    'M#*(_:_:)',
    '*(_:_:)',
    'M#*(_:_:) (func * (lhs: V, rhs: V) -> V)',
    'M#T.|(_:_:)',
    'E#N.C.operator |(N.C, N.C)',
    'E#N.C.List<int>? Find<A>(string)',
  ])('시그니처가 든 이름 하나는 받는다 (%s)', async (name) => {
    const sessionId = executing();

    const res = await amend(sessionId, [{ name, reason: REASON }]);

    expect(res.error).toBeUndefined();
    expect(res.added?.[0]?.name).toBe(name);
  });

  it('폭 없는 연결 문자는 이름과 이유에 그대로 남긴다', async () => {
    const addition = { name: 'fare\u200cwell', reason: '\u{1F469}\u200d\u{1F4BB} 도구가 쓴다' };

    const res = await amend(executing(), [addition]);

    expect(res.error).toBeUndefined();
    expect(res.added).toEqual([expect.objectContaining(addition)]);
  });

  it('이유의 줄바꿈은 한 칸으로 줄여 남긴다', async () => {
    const sessionId = executing();

    const res = await amend(sessionId, [{ name: 'farewell', reason: '첫 줄\n  둘째 줄' }]);

    expect(res.added?.[0]?.reason).toBe('첫 줄 둘째 줄');
  });

  it('MCP 스키마는 너무 긴 값과 너무 많은 항목을 거절한다', () => {
    const parse = (publicApiAdditions: unknown) =>
      executeInputSchema.safeParse({ action: 'plan_amend', sessionId: 's', publicApiAdditions })
        .success;
    const items = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ name: `n${i}`, reason: REASON }));

    expect(parse(items(50))).toBe(true);
    expect(parse(items(51))).toBe(false);
    expect(parse([{ name: 'a'.repeat(2001), reason: REASON }])).toBe(false);
    expect(parse([{ name: 'a', reason: '가'.repeat(501) }])).toBe(false);
  });

  it('MCP 스키마도 빈 이유와 모르는 칸을 거절한다', () => {
    const parse = (publicApiAdditions: unknown) =>
      executeInputSchema.safeParse({ action: 'plan_amend', sessionId: 's', publicApiAdditions })
        .success;

    expect(parse([{ name: 'farewell', reason: REASON }])).toBe(true);
    expect(parse([{ name: 'farewell', reason: ' ' }])).toBe(false);
    expect(parse([{ name: 'farewell' }])).toBe(false);
    expect(parse([])).toBe(false);
    expect(parse([{ name: 'farewell', reason: REASON, modules: ['x'] }])).toBe(false);
  });
});

describe('plan_amend를 받는 단계', () => {
  it('계획에 publicApi가 없으면 거절하고 이유를 알린다', async () => {
    for (const structure of [undefined, { modules: ['@acme/util'] }]) {
      const sessionId = planned(structure);

      const res = await amend(sessionId, [{ name: 'farewell', reason: REASON }]);

      expect(res.error).toContain('publicApi');
      expect(fx.engine.getSession(sessionId).publicApiAdditions).toBeUndefined();
    }
  });

  it('계획의 publicApi가 빈 배열이면 더할 수 있다', async () => {
    const res = await amend(planned({ publicApi: [] }), [{ name: 'farewell', reason: REASON }]);
    expect(res.error).toBeUndefined();
  });

  it('계획을 확정하기 전에는 거절하고 plan_submit에 넣으라고 알린다', async () => {
    const { sessionId } = fx.startedSession();
    const res = await amend(sessionId, [{ name: 'farewell', reason: REASON }]);
    expect(res.error).toContain('plan_submit');
  });

  it('구조 검사를 통과해 채점만 남은 단계에서는 거절한다', async () => {
    const sessionId = executing();
    submitStructural(sessionId, { commands: [], allPassed: true });
    expect(fx.engine.getSession(sessionId).evaluateStage).toBe('contextual');

    const res = await amend(sessionId, [{ name: 'farewell', reason: REASON }]);

    expect(res.error).toContain('evaluate');
  });

  it('구조 검사에서 떨어진 뒤 더하면 같은 세션에서 다시 평가할 수 있다', async () => {
    const sessionId = executing();
    failStructure(sessionId);
    expect(fx.engine.getSession(sessionId).status).toBe('completed');

    const res = await amend(sessionId, [{ name: 'extra', reason: REASON }]);

    expect(res.error).toBeUndefined();
    expect(res.nextAction).toBe('evolve_fix');
    expect(res.nextActionParams).toEqual({ sessionId, fixTasks: [] });
    await fx.call({ action: res.nextAction as never, ...res.nextActionParams });
    expect(fx.engine.startEvaluation(sessionId, process.cwd()).ok).toBe(true);
    expect(fx.engine.getSession(sessionId).publicApiAdditions).toHaveLength(1);
  });

  it('구조 검사에서 떨어진 뒤라도 실행을 끝냈으면 거절한다', async () => {
    const sessionId = executing();
    failStructure(sessionId);
    const ended = fx.engine.startContextualEvolve(sessionId, 'caller');
    if (!ended.ok) throw ended.error;

    const res = await amend(sessionId, [{ name: 'extra', reason: REASON }]);

    expect(res.error).toContain('이미 끝낸 실행');
    expect(fx.engine.getSession(sessionId).publicApiAdditions).toBeUndefined();
  });

  it('사람 답을 기다리는 세션은 다른 액션처럼 거절한다', async () => {
    const sessionId = executing();
    fx.engine.getSession(sessionId).status = 'awaiting_human';
    const res = await amend(sessionId, [{ name: 'farewell', reason: REASON }]);
    expect(res.error).toContain('gate_resolve');
  });

  it('컨덕터 주문으로 넘길 계획과 더한 이름이 있는 계획은 서로 섞이지 않는다', async () => {
    const forConductor = planned({ publicApi: ['greet'] });
    fx.engine.getSession(forConductor).conductorPlan = true;
    const direct = fx.engine.addPublicApi(forConductor, [{ name: 'farewell', reason: REASON }]);
    expect(direct.ok).toBe(false);
    if (!direct.ok) expect(direct.error.message).toContain('컨덕터');

    const amended = planned({ publicApi: ['greet'] });
    await amend(amended, [{ name: 'farewell', reason: REASON }]);
    expect(() => fx.engine.getSessionManager().selectConductorPlan(amended)).toThrow('farewell');
  });

  it('컨덕터용으로 고른 계획도 이 세션에서 실행을 시작했으면 더할 수 있다', () => {
    const running = executing();
    const failed = executing();
    failStructure(failed);

    for (const sessionId of [running, failed]) {
      fx.engine.getSession(sessionId).conductorPlan = true;
      const result = fx.engine.addPublicApi(sessionId, [{ name: 'farewell', reason: REASON }]);
      expect(result.ok).toBe(true);
    }
  });

  describe('컨덕터와 나누는 계획', () => {
    let root: string;

    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), 'gestalt-plan-amend-'));
      execFileSync('git', ['init', '-q', root]);
      execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/amend.git'], {
        cwd: root,
      });
    });

    afterEach(() => rmSync(root, { recursive: true, force: true }));

    it('주문을 받은 워커 세션에서는 더할 수 있다', () => {
      const source = fx.engine.getSession(planned({ publicApi: ['greet'] }));
      const worker = fx.engine
        .getSessionManager()
        .restorePreparedPlan(
          randomUUID(),
          source.spec,
          structuredClone(source.executionPlan!),
          root,
          'acme/amend',
        );
      expect(worker.status).toBe('plan_complete');
      expect(worker.conductorPlan).toBeUndefined();

      const result = fx.engine.addPublicApi(worker.sessionId, [
        { name: 'farewell', reason: REASON },
      ]);

      expect(result.ok).toBe(true);
    });

    it('이름을 더한 세션은 Spec으로 찾는 컨덕터 후보에서 빠져서 계획을 새로 세울 수 있다', async () => {
      const spec = makeSpec();
      const { sessionId } = fx.startedSession(spec, root);
      const [fg, closure, proximity, continuity] = planningSteps(spec, linearTasks);
      for (const step of [
        fg,
        closure,
        proximity,
        { ...continuity, plannedStructure: { publicApi: ['greet'] } },
      ]) {
        const r = fx.engine.planStep(sessionId, step);
        if (!r.ok) throw r.error;
      }
      const done = fx.engine.planComplete(sessionId);
      if (!done.ok) throw done.error;
      const prepare = () =>
        fx.call<Reply & { sessionId?: string }>({
          action: 'prepare_conductor',
          spec,
          codeGraphRepoRoot: root,
        });
      await amend(sessionId, [{ name: 'farewell', reason: REASON }]);

      const res = await prepare();

      expect(res.error).toBeUndefined();
      expect(res.nextAction).toBe('plan_submit');
      expect(res.sessionId).not.toBe(sessionId);
    });
  });

  it('세션이 없으면 거절한다', async () => {
    const res = await amend('nope', [{ name: 'farewell', reason: REASON }]);
    expect(res.error).toBeTruthy();
  });
});

describe('plan_amend가 알려 주는 다음 단계', () => {
  const add = (sessionId: string, name = 'farewell') =>
    amend(sessionId, [{ name, reason: REASON }]);

  async function completeTasks(sessionId: string) {
    for (const { taskId } of linearTasks) {
      const r = await fx.engine.submitTaskResult(sessionId, {
        taskId,
        status: 'completed',
        output: 'ok',
        artifacts: [],
      });
      if (!r.ok) throw r.error;
    }
  }

  it('실행 전이면 execute_start, 실행 중이면 execute_task, 태스크를 다 냈으면 evaluate다', async () => {
    const sessionId = planned({ publicApi: ['greet'] });
    expect(await add(sessionId, 'a')).toMatchObject({
      nextAction: 'execute_start',
      nextActionParams: { sessionId },
    });

    const started = fx.engine.startExecution(sessionId);
    if (!started.ok) throw started.error;
    const running = await add(sessionId, 'b');
    expect(running).toMatchObject({
      nextAction: 'execute_task',
      nextActionParams: { sessionId },
    });
    expect(running.hint).toContain(linearTasks[0]!.taskId);

    await completeTasks(sessionId);
    const finished = await add(sessionId, 'c');
    expect(finished.nextAction).toBe('evaluate');
    expect(finished.nextActionParams).toEqual({ sessionId });
  });

  it.each([
    ['켰을 때', 3],
    ['껐을 때', 0],
  ])(
    '태스크를 다시 돌리는 중이면 차단기를 %s 모두 evolve_re_execute로 돌려보낸다',
    async (_label, taskBreakerThreshold) => {
      fx.close();
      fx = createExecuteFixture('plan-amend', undefined, { taskBreakerThreshold });
      const sessionId = executing();
      await completeTasks(sessionId);
      const last = linearTasks.at(-1)!.taskId;
      fx.engine.getSessionManager().startReExecution(sessionId, [last]);

      const res = await add(sessionId, 'a');
      expect(res).toMatchObject({
        nextAction: 'evolve_re_execute',
        nextActionParams: { sessionId },
      });
      expect(res.hint).toContain(last);

      const done = await fx.engine.submitReExecuteTaskResult(sessionId, {
        taskId: last,
        status: 'completed',
        output: 'ok',
        artifacts: [],
      });
      if (!done.ok) throw done.error;
      expect((await add(sessionId, 'b')).nextAction).toBe('evaluate');
    },
  );

  it('관점을 바꿔 보는 중이면 evolve_lateral_result로 돌려보낸다', async () => {
    const sessionId = executing();
    await completeTasks(sessionId);
    fx.engine.getSessionManager().startLateral(sessionId, 'simplicity', 'spinning');

    expect(await add(sessionId)).toMatchObject({
      nextAction: 'evolve_lateral_result',
      nextActionParams: { sessionId },
    });
  });

  it('고칠 내용을 아직 안 냈으면 evolve_fix, 낸 뒤면 evaluate다', async () => {
    const sessionId = executing();
    await completeTasks(sessionId);
    failStructure(sessionId);
    await fx.call({ action: 'evolve_fix', sessionId });

    expect(await add(sessionId, 'a')).toMatchObject({
      nextAction: 'evolve_fix',
      nextActionParams: { sessionId },
    });

    await fx.call({ action: 'evolve_fix', sessionId, fixTasks: [] });
    expect((await add(sessionId, 'b')).nextAction).toBe('evaluate');
  });

  it('재평가의 구조 검사를 시작했으면 앞 단계로 되돌리지 않는다', async () => {
    const sessionId = executing();
    await completeTasks(sessionId);
    fx.engine.getSessionManager().startLateral(sessionId, 'simplicity', 'spinning');
    fx.engine.startEvaluation(sessionId, process.cwd());

    expect((await add(sessionId)).nextAction).toBe('evaluate');
  });
});
