import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ExecuteSession, InterviewSession, Spec } from '#core/core/types.js';
import { EventStore } from '#core/events/store.js';
import { ExecuteSessionRepository } from '#engine/execute/repository.js';
import { ExecuteSessionManager } from '#engine/execute/session.js';
import { buildOrderStage, type StageInput } from '#conductor/conductor-web/stage.js';
import {
  dbStamp,
  nextWorkerStarts,
  PreloadedExecute,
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

  it('워커가 뜨기 전에 시작한 세션은 같은 워크트리에서 뒤에 바뀌었어도 이 주문 것으로 안 본다', () => {
    const old = execute({ createdAt: '2026-10-31T00:00:00.000Z', updatedAt: LATER });
    const v = buildOrderStage(
      input(order({ id: 'ord-1', status: 'running' }), {
        sessions: sessions({ executes: [old], interviews: [] }),
      }),
    );
    expect(v.canvas.cards.find((c) => c.kind === 'execute')!.execute!.sessionId).toBeNull();
  });

  it('같은 워크트리를 다음 워커가 쓰기 시작한 뒤의 세션은 앞 워커 것으로 안 본다', () => {
    const MID = '2026-11-01T00:30:00.000Z';
    const o = order({ id: 'ord-1', status: 'running' });
    const place = workerPlace(worker(o.id, { id: 'wrk-1', startedAt: AT }), WT, MID);
    const before = execute({ sessionId: 'ex-before', createdAt: AT, updatedAt: LATER });
    const after = execute({ sessionId: 'ex-after', createdAt: LATER, updatedAt: LATER });
    const found = (executes: ExecuteSession[]) =>
      buildOrderStage(
        input(o, { places: [place], sessions: sessions({ executes }) }),
      ).canvas.cards.find((c) => c.kind === 'execute')!.execute!.sessionId;
    expect(found([before, after])).toBe('ex-before');
    expect(found([after])).toBeNull();
    // 상한이 없는 최신 워커는 뒤에 시작한 세션도 제 것으로 본다
    expect(
      buildOrderStage(input(o, { sessions: sessions({ executes: [after] }) })).canvas.cards.find(
        (c) => c.kind === 'execute',
      )!.execute!.sessionId,
    ).toBe('ex-after');
  });

  it('세션은 도는 중이어도 주문이 멈췄으면 주문 상태로 그린다', () => {
    const at = (status: Order['status']) =>
      cards(buildOrderStage(input(order({ id: 'ord-1', status }), { sessions: sessions() })))[2];
    expect(at('running')).toEqual(['execute', 'running']);
    expect(at('failed')).toEqual(['execute', 'failed']);
    expect(at('waiting-gate')).toEqual(['execute', 'gate']);
    expect(at('human-owned')).toEqual(['execute', 'gate']);
  });

  it('계획을 확정해 넘긴 주문은 실행 앞에 인터뷰와 스펙을 끝난 단계로 붙인다', () => {
    const o = order({
      id: 'ord-1',
      status: 'running',
      skillChain: ['execute', 'ship'],
      preparedPlan: { spec: spec() } as Order['preparedPlan'],
    });
    expect(cards(buildOrderStage(input(o)))).toEqual([
      ['interview', 'done'],
      ['spec', 'done'],
      ['execute', 'running'],
      ['ship', 'idle'],
    ]);
  });

  it('체크포인트가 체인에 없는 스킬을 적었으면 어느 카드도 진행 중으로 두지 않는다', () => {
    const cp = {
      orderId: 'ord-1',
      workerId: 'wrk-1',
      skill: 'review-reply',
      next: '답글',
      completedSkills: [],
      refs: [],
      savedAt: LATER,
    } as Checkpoint;
    const v = buildOrderStage(
      input(order({ id: 'ord-1', status: 'running', skillChain: ['execute', 'ship'] }), {
        checkpoint: cp,
      }),
    );
    expect(cards(v)).toEqual([
      ['execute', 'idle'],
      ['ship', 'idle'],
    ]);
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

  it('Blick 주소를 받으면 실행 카드가 찾은 세션의 Blick 상세 주소를 싣는다', () => {
    const exec = (over: Partial<StageInput>) =>
      buildOrderStage(
        input(order({ id: 'ord-1', status: 'running' }), {
          sessions: sessions({ executes: [execute({ sessionId: 'ex 1/a' })] }),
          ...over,
        }),
      ).canvas.cards.find((c) => c.kind === 'execute')!.execute!;
    expect(exec({ blickBase: 'http://127.0.0.1:7931/' }).href).toBe(
      'http://127.0.0.1:7931/#s/ex%201%2Fa',
    );
    expect(exec({}).href).toBeUndefined();
    // 주소로 못 읽는 값이면 링크 없이 세션 id만 둔다
    expect(exec({ blickBase: 'not a url' })).toMatchObject({ sessionId: 'ex 1/a' });
    expect(exec({ blickBase: 'not a url' }).href).toBeUndefined();
  });

  it('세션을 못 찾은 실행 카드는 Blick 주소가 있어도 링크 없이 모름이다', () => {
    const v = buildOrderStage(
      input(order({ id: 'ord-1', status: 'running' }), {
        sessions: sessions({ executes: [], interviews: [] }),
        blickBase: 'http://127.0.0.1:7931/',
      }),
    );
    expect(v.canvas.cards.find((c) => c.kind === 'execute')!.execute).toEqual({
      sessionId: null,
      done: null,
      total: null,
    });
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
      ci: { state: 'failed', at: LATER, prRef: 'acme/app#7' },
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

  it('CI는 아는 값이고 지금 PR에서 남긴 것만 싣는다', () => {
    const ci = (saved: Checkpoint['ci'], prRef: string | null = 'acme/app#7') =>
      buildOrderStage(
        input(order({ id: 'ord-1', status: 'running', ...(prRef ? { prRef } : {}) }), {
          checkpoint: {
            orderId: 'ord-1',
            workerId: 'wrk-1',
            skill: 'ship',
            next: 'ready',
            completedSkills: [],
            refs: [],
            ...(saved ? { ci: saved } : {}),
            savedAt: LATER,
          } as Checkpoint,
        }),
      ).canvas.cards.at(-1)!.ship!.ci;
    expect(ci({ state: 'passed', at: LATER, prRef: 'acme/app#7' })).toBe('passed');
    expect(ci({ state: 'passed', at: LATER, prRef: 'acme/app#6' })).toBeNull();
    // PR이 없을 때 남긴 값은 PR 없는 주문에서만 믿는다. PR이 붙은 뒤에는 그 PR의 결과가 아니다
    expect(ci({ state: 'failed', at: LATER }, null)).toBe('failed');
    expect(ci({ state: 'failed', at: LATER })).toBeNull();
    expect(ci({ state: 'green' as never, at: LATER })).toBeNull();
    expect(ci(undefined)).toBeNull();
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

  it('부모 체인에 ship이 없으면 끝난 주문에서만 대신 그린 ship 카드를 끝으로 둔다', () => {
    const noShip = (status: Order['status']) =>
      buildOrderStage(
        input(
          { ...parent, status, skillChain: ['execute'] },
          { places: [], children: [child('ord-u1', 0, [], 'done')] },
        ),
      ).canvas.cards.at(-1)!;
    expect(noShip('merged')).toMatchObject({ kind: 'ship', state: 'done' });
    expect(noShip('running')).toMatchObject({ kind: 'ship', state: 'idle' });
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

  it('실행 이벤트를 한 번만 읽어도 저장소가 세션마다 읽은 결과와 같다', () => {
    const dir = resolve('.gestalt-test', `stage-sources-${randomUUID()}`);
    mkdirSync(dir, { recursive: true });
    dirs.push(dir);
    const db = join(dir, 'events.db');
    const store = new EventStore(db);
    const m = new ExecuteSessionManager(store);
    const a = m.create(spec('iv-a'));
    m.create(spec('iv-b'));
    m.addTaskResult(a.sessionId, { taskId: 't1', status: 'completed', output: '', artifacts: [] });
    store.close();

    const read = new EventStore(db, { readOnly: true });
    const direct = new ExecuteSessionRepository(read).reconstructAll();
    read.close();
    const got = readStageSessions(db)!;
    expect(direct).toHaveLength(2);
    // 같은 밀리초에 만든 세션은 db의 목록 순서가 정해지지 않아 id 순으로 맞춰 비교한다
    const byId = (xs: ExecuteSession[]) =>
      [...xs].sort((x, y) => x.sessionId.localeCompare(y.sessionId));
    expect(byId(got.executes)).toEqual(byId(direct));
    expect(got.lastEvent.get(a.sessionId)?.lastEventType).toBeTruthy();
  });

  it('저널이 WAL이 아닌 events.db를 읽어도 저널 모드를 바꾸지 않는다', () => {
    const dir = resolve('.gestalt-test', `stage-sources-${randomUUID()}`);
    mkdirSync(dir, { recursive: true });
    dirs.push(dir);
    const db = join(dir, 'events.db');
    const store = new EventStore(db);
    new ExecuteSessionManager(store).create(spec());
    type Raw = { db: { pragma(s: string, o?: { simple: boolean }): unknown } };
    (store as unknown as Raw).db.pragma('journal_mode = DELETE');
    store.close();

    expect(readStageSessions(db)!.executes).toHaveLength(1);
    const read = new EventStore(db, { readOnly: true });
    expect((read as unknown as Raw).db.pragma('journal_mode', { simple: true })).toBe('delete');
    read.close();
    expect(existsSync(`${db}-wal`)).toBe(false);
  });

  it('미리 읽은 실행 이벤트 저장소는 쓰기를 던진다', () => {
    const store = new PreloadedExecute({} as never, new Map());
    expect(() => store.append()).toThrow('읽기 전용');
    expect(() => store.emit()).toThrow('읽기 전용');
  });

  it('같은 워크트리를 다음에 쓰기 시작한 워커의 시각을 다른 주문 워커까지 보고 고른다', () => {
    const paths = new Map<string, Set<string>>();
    const at = (id: string, orderId: string, startedAt: string, p: string[]) => {
      paths.set(id, new Set(p));
      return worker(orderId, { id, startedAt });
    };
    const workers = [
      at('w1', 'ord-a', '2026-11-01T00:00:00.000Z', ['/wt/a', '/real/a']),
      // 링크 경로만 겹친다
      at('w2', 'ord-b', '2026-11-01T02:00:00.000Z', ['/wt/a']),
      // 실경로만 겹치고 w2보다 먼저 떴다
      at('w3', 'ord-c', '2026-11-01T01:00:00.000Z', ['/real/a']),
      // w1과 같은 시각이라 서로 다음 워커가 아니다
      at('w4', 'ord-d', '2026-11-01T00:00:00.000Z', ['/wt/a']),
      at('w5', 'ord-e', '2026-11-01T00:30:00.000Z', ['/wt/other']),
    ];
    const out = nextWorkerStarts(workers, (w) => paths.get(w.id)!);
    expect(out).toEqual(
      new Map([
        ['w1', '2026-11-01T01:00:00.000Z'],
        ['w4', '2026-11-01T02:00:00.000Z'],
      ]),
    );
  });
});
