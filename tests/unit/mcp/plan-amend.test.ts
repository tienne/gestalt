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
    'crate#a::B',
    './gh.js#runGh',
  ])('시그니처가 든 이름 하나는 받는다 (%s)', async (name) => {
    const sessionId = executing();

    const res = await amend(sessionId, [{ name, reason: REASON }]);

    expect(res.error).toBeUndefined();
    expect(res.added?.[0]?.name).toBe(name);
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

  it('plan_complete 전에는 거절한다', async () => {
    const { sessionId } = fx.startedSession();
    const res = await amend(sessionId, [{ name: 'farewell', reason: REASON }]);
    expect(res.error).toContain('plan_complete');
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

    const amended = planned({ publicApi: ['greet'] });
    await amend(amended, [{ name: 'farewell', reason: REASON }]);
    expect(() => fx.engine.getSessionManager().selectConductorPlan(amended)).toThrow('farewell');
  });

  it('세션이 없으면 거절한다', async () => {
    const res = await amend('nope', [{ name: 'farewell', reason: REASON }]);
    expect(res.error).toBeTruthy();
  });
});
