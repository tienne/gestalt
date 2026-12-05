import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ExecuteSession, InterviewSession, Spec } from '#core/core/types.js';
import { buildOrderStage, type StageInput } from '#conductor/conductor-web/stage.js';
import {
  dbStamp,
  readStageSessions,
  workerPlace,
  type StageSessions,
} from '#conductor/conductor/stage-sources.js';
import type { Checkpoint, Order } from '#conductor/conductor/types.js';
import { order, worker } from './fixtures.js';

const WT = '/work/app-wt/ord-1';
const AT = '2026-11-01T00:00:00.000Z';
const LATER = '2026-11-01T01:00:00.000Z';

function spec(interviewSessionId = 'iv-1'): Spec {
  return {
    version: '1',
    goal: '배너 교체',
    constraints: ['색은 토큰만'],
    acceptanceCriteria: ['배너가 바뀐다'],
    ontologySchema: { entities: [], relations: [] },
    gestaltAnalysis: [],
    metadata: { specId: 'sp-1', interviewSessionId, resolutionScore: 0.9, generatedAt: LATER },
  } as Spec;
}

function interview(): InterviewSession {
  return {
    sessionId: 'iv-1',
    topic: '배너',
    status: 'completed',
    projectType: 'brownfield',
    rounds: [{ question: '어디 배너인가요?', userResponse: '홈 배너요' }],
    resolutionScore: null,
    createdAt: AT,
    updatedAt: LATER,
    origin: { worktreePath: WT },
  } as unknown as InterviewSession;
}

function execute(over: Partial<ExecuteSession> = {}): ExecuteSession {
  const s = spec();
  return {
    sessionId: 'ex-1',
    specId: 'sp-1',
    spec: s,
    status: 'executing',
    executionPlan: { atomicTasks: [{ taskId: 't1' }, { taskId: 't2' }] },
    taskResults: [
      { taskId: 't1', status: 'completed', output: '', artifacts: ['src/b.ts', 'src/a.ts'] },
    ],
    completedTaskIds: ['t1'],
    nextTaskId: 't2',
    nextTaskIds: ['t2'],
    createdAt: AT,
    updatedAt: LATER,
    origin: { repoRoot: '/work/app', worktreePath: WT, branch: 'feat/banner' },
    ...over,
  } as unknown as ExecuteSession;
}

function sessions(over: Partial<StageSessions> = {}): StageSessions {
  return {
    executes: [execute()],
    interviews: [interview()],
    specs: [],
    lastEvent: new Map(),
    ...over,
  };
}

function input(o: Order, over: Partial<StageInput> = {}): StageInput {
  return {
    order: o,
    places: [workerPlace(worker(o.id, { id: 'wrk-1', startedAt: AT, branch: 'feat/banner' }), WT)],
    checkpoint: undefined,
    sessions: null,
    rounds: null,
    children: [],
    ...over,
  };
}

const cards = (v: ReturnType<typeof buildOrderStage>) =>
  v.canvas.cards.map((c) => [c.kind, c.state]);

describe('단일 주문 단계 캔버스', () => {
  it('solve는 인터뷰, 스펙, 실행 셋으로 펼치고 세션의 질문 답변과 진행을 싣는다', () => {
    const v = buildOrderStage(
      input(order({ id: 'ord-1', status: 'running' }), { sessions: sessions() }),
    );
    expect(cards(v)).toEqual([
      ['interview', 'done'],
      ['spec', 'done'],
      ['execute', 'running'],
      ['ship', 'idle'],
    ]);
    const [iv, sp, ex] = v.canvas.cards;
    expect(iv!.qa).toEqual({
      key: 'interview',
      items: [{ question: '어디 배너인가요?', answer: '홈 배너요' }],
    });
    expect(sp!.qa!.items!.length).toBeGreaterThan(0);
    expect(ex!.execute).toEqual({ sessionId: 'ex-1', done: 1, total: 2 });
    expect(v.files).toEqual(['src/a.ts', 'src/b.ts']);
    expect(v.activity).toMatchObject({ activeTaskIds: ['t2'] });
    expect(v.origin).toEqual({ repoRoot: '/work/app', worktreePath: WT, branch: 'feat/banner' });
  });

  it('events.db를 못 읽었으면 질문 답변과 세션, 파일을 모름으로 둔다', () => {
    const v = buildOrderStage(input(order({ id: 'ord-1', status: 'running' })));
    const [iv, sp, ex, ship] = v.canvas.cards;
    expect(iv!.qa).toEqual({ key: 'interview', items: null });
    expect(sp!.qa).toEqual({ key: 'spec', items: null });
    expect(ex!.execute).toEqual({ sessionId: null, done: null, total: null });
    expect(ship!.ship).toEqual({ rounds: null, ci: null });
    expect(v.files).toBeNull();
    expect(v.activity).toBeNull();
    // 세션을 못 찾은 채 solve가 돌면 처음 단계만 진행 중으로 둔다
    expect(cards(v)).toEqual([
      ['interview', 'running'],
      ['spec', 'idle'],
      ['execute', 'idle'],
      ['ship', 'idle'],
    ]);
  });

  it('solve가 멈춘 상태도 펼친 세 카드 중 다음 단계 하나에만 붙인다', () => {
    const gate = order({ id: 'ord-1', status: 'waiting-gate' });
    expect(cards(buildOrderStage(input(gate)))).toEqual([
      ['interview', 'gate'],
      ['spec', 'idle'],
      ['execute', 'idle'],
      ['ship', 'idle'],
    ]);
    // 스펙까지 나왔고 실행 세션이 아직 없으면 실행 카드가 다음 단계다
    const v = buildOrderStage(
      input(gate, {
        sessions: sessions({
          executes: [],
          specs: [{ spec: spec(), origin: { worktreePath: WT }, generatedAt: LATER }],
        }),
      }),
    );
    expect(cards(v)).toEqual([
      ['interview', 'done'],
      ['spec', 'done'],
      ['execute', 'gate'],
      ['ship', 'idle'],
    ]);
  });

  it('워커가 뜨기 전에 끝난 세션은 같은 워크트리여도 이 주문 것으로 안 본다', () => {
    const old = execute({ updatedAt: '2026-10-31T00:00:00.000Z' });
    const v = buildOrderStage(
      input(order({ id: 'ord-1', status: 'running' }), {
        sessions: sessions({ executes: [old], interviews: [] }),
      }),
    );
    expect(v.canvas.cards.find((c) => c.kind === 'execute')!.execute!.sessionId).toBeNull();
  });

  it('계획 주문은 conductor-<워커 id> 세션을 먼저 찾는다', () => {
    const named = execute({ sessionId: 'conductor-wrk-1', origin: {} });
    const v = buildOrderStage(
      input(order({ id: 'ord-1', status: 'running', skillChain: ['execute', 'ship'] }), {
        sessions: sessions({ executes: [execute(), named] }),
      }),
    );
    expect(v.canvas.cards.find((c) => c.kind === 'execute')!.execute!.sessionId).toBe(
      'conductor-wrk-1',
    );
  });

  it('텍스트로 만든 스펙이면 인터뷰 카드를 그리지 않는다', () => {
    const e = execute({ spec: spec('text-input') });
    const v = buildOrderStage(
      input(order({ id: 'ord-1', status: 'running' }), {
        sessions: sessions({ executes: [e], interviews: [] }),
      }),
    );
    expect(v.canvas.cards.map((c) => c.kind)).toEqual(['spec', 'execute', 'ship']);
  });

  it('ship 카드는 리뷰 라운드와 체크포인트의 CI를 싣는다', () => {
    const cp = {
      orderId: 'ord-1',
      workerId: 'wrk-1',
      skill: 'ship',
      next: 'ready',
      completedSkills: ['solve'],
      refs: [],
      ci: { state: 'failed', at: LATER },
      savedAt: LATER,
    } as Checkpoint;
    const v = buildOrderStage(
      input(order({ id: 'ord-1', status: 'running', prRef: 'acme/app#7' }), {
        checkpoint: cp,
        rounds: [{ round: 1, verdict: 'approve', comments: 2 }],
      }),
    );
    const ship = v.canvas.cards.at(-1)!;
    expect(ship.state).toBe('running');
    expect(ship.ship).toEqual({
      rounds: [{ round: 1, verdict: 'approve', comments: 2 }],
      ci: 'failed',
      ciAt: LATER,
      prRef: 'acme/app#7',
    });
    // 체크포인트가 solve를 끝냈다고 적었으니 solve의 세 단계는 끝이다
    expect(cards(v).slice(0, 3)).toEqual([
      ['interview', 'done'],
      ['spec', 'done'],
      ['execute', 'done'],
    ]);
  });

  it('끝난 주문은 모든 단계를 끝으로 그린다', () => {
    const v = buildOrderStage(input(order({ id: 'ord-1', status: 'merged' })));
    expect(new Set(v.canvas.cards.map((c) => c.state))).toEqual(new Set(['done']));
  });
});

describe('분할 부모 단계 캔버스', () => {
  const parent = order({
    id: 'ord-plan',
    status: 'waiting-gate',
    skillChain: ['execute', 'ship'],
    planSplit: { unit: 'stream', sharedBranch: 'feat/plan-abcd1234', children: 3 },
  });
  const child = (id: string, index: number, dependsOn: string[], status: Order['status']) =>
    input(
      order({
        id,
        status,
        title: `단위 ${index}`,
        parentOrderId: 'ord-plan',
        skillChain: ['execute'],
        planUnit: {
          index,
          taskIds: [],
          sharedBranch: 'feat/plan-abcd1234',
          dependsOn,
          retries: 0,
        },
      }),
      { places: [] },
    );

  it('자식은 dependsOn 순으로 놓고 오른쪽 끝에 부모의 ship 카드를 하나만 둔다', () => {
    const v = buildOrderStage(
      input(parent, {
        places: [],
        children: [
          child('ord-u1', 0, [], 'done'),
          child('ord-u2', 1, [], 'running'),
          child('ord-u3', 2, ['ord-u1', 'ord-u2'], 'queued'),
        ],
      }),
    );
    expect(v.canvas.cards.map((c) => [c.id, c.kind, c.state])).toEqual([
      ['ord-u1', 'order', 'done'],
      ['ord-u2', 'order', 'running'],
      ['ord-u3', 'order', 'idle'],
      ['ord-plan:1', 'ship', 'idle'],
    ]);
    const x = (id: string) => v.canvas.cards.find((c) => c.id === id)!.x;
    expect(x('ord-u1')).toBe(x('ord-u2'));
    expect(x('ord-u3')).toBeGreaterThan(x('ord-u1'));
    expect(x('ord-plan:1')).toBeGreaterThan(x('ord-u3'));
    expect(v.canvas.cards.find((c) => c.id === 'ord-u3')!.order!.href).toBe('#order/ord-u3');
    expect(v.canvas.cards.filter((c) => c.kind === 'execute')).toHaveLength(0);
    expect(v.origin.branch).toBe('feat/plan-abcd1234');
  });

  it('자식 실행 세션을 하나도 못 찾았으면 파일과 활동을 모름으로 둔다', () => {
    const v = buildOrderStage(
      input(parent, {
        places: [],
        sessions: sessions(),
        children: [child('ord-u1', 0, [], 'running')],
      }),
    );
    expect(v.files).toBeNull();
    expect(v.activity).toBeNull();
  });
});

describe('단계 캔버스 출처', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('events.db가 없으면 만들지 않고 null과 빈 스탬프를 돌려준다', () => {
    const dir = resolve('.gestalt-test', `stage-sources-${randomUUID()}`);
    mkdirSync(dir, { recursive: true });
    dirs.push(dir);
    const db = join(dir, 'events.db');
    expect(readStageSessions(db)).toBeNull();
    expect(dbStamp(db)).toBe(dbStamp(join(dir, 'other.db')));
    expect(existsSync(db)).toBe(false);
    expect(existsSync(`${db}-wal`)).toBe(false);
  });
});
