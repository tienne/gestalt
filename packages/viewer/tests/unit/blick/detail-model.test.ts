import { describe, expect, it } from 'vitest';
import { GestaltPrinciple, type ExecuteSession } from '#core/core/types.js';
import {
  buildExecuteDetail,
  buildFileTree,
  buildBlickDetails,
} from '#viewer/blick/detail-model.js';
import { buildBlickList } from '#viewer/blick/list-model.js';
import { readExecuteActivity } from '#viewer/blick/store.js';
import {
  REPO_A,
  NOW,
  emptyData,
  makeExecute,
  makeInterview,
  makePlan,
  makeSpec,
  makeTask,
  minutesAgo,
  threeGroupPlan,
} from './fixtures.js';

function running(over: Partial<ExecuteSession> = {}): ExecuteSession {
  const spec = makeSpec('sp-1', { interviewSessionId: 'iv-1' });
  return makeExecute('ex-1', spec, {
    origin: REPO_A,
    executionPlan: threeGroupPlan('sp-1'),
    taskResults: [
      { taskId: 't1', status: 'completed', output: '', artifacts: ['src/a.ts', 'src/lib/b.ts'] },
      { taskId: 't2', status: 'completed', output: '', artifacts: ['src/a.ts', 'README.md'] },
      { taskId: 't5', status: 'failed', output: '', artifacts: ['src/never.ts'] },
    ],
    completedTaskIds: ['t1', 't2'],
    nextTaskId: 't3',
    nextTaskIds: ['t3'],
    subTasks: [
      {
        taskId: 't3-a',
        parentTaskId: 't3',
        title: '쪼갠 태스크',
        description: '',
        inheritedContext: '',
        dependsOn: [],
        status: 'pending',
        createdAt: minutesAgo(3),
      },
    ],
    ...over,
  });
}

const row = (e: ExecuteSession) => ({
  id: e.sessionId,
  title: e.spec.goal,
  statusKey: e.status,
  state: 'running' as const,
  origin: e.origin ?? {},
  updatedAt: e.updatedAt,
});

describe('buildExecuteDetail', () => {
  const activity = {
    lastEventType: 'execute.task.completed',
    lastEventAt: minutesAgo(1),
    taskGeneration: { t4: 2 },
  };
  const interview = makeInterview('iv-1', {
    resolutionScore: { overall: 0.86 } as never,
  });

  it('카드 수는 그룹 수, 의존 선 수는 그룹 사이 의존 수와 같다', () => {
    const d = buildExecuteDetail(row(running()), running(), interview, activity);
    expect(d.cards.map((c) => c.groupId)).toEqual(['g1', 'g2', 'g3']);
    expect(d.edges).toEqual([
      { from: 'g1', to: 'g2' },
      { from: 'g1', to: 'g3' },
      { from: 'g2', to: 'g3' },
    ]);
  });

  it('카드마다 원리 태그와 완료/전체, 고친 파일 수를 적는다', () => {
    const d = buildExecuteDetail(row(running()), running(), interview, activity);
    const [g1, g2, g3] = d.cards;
    expect(g1).toMatchObject({ principle: 'figure', done: 2, total: 2, files: 3, state: 'done' });
    // 쪼갠 태스크가 부모 그룹에 붙어 전체가 2다
    expect(g2).toMatchObject({
      principle: 'ground',
      done: 0,
      total: 2,
      files: 0,
      state: 'running',
    });
    expect(g2!.active).toBe(true);
    expect(g3).toMatchObject({ done: 0, total: 2, files: 0, state: 'failed', active: false });
  });

  it('행 수가 그룹 태스크 수와 같고 Spawned와 Gen N을 표시한다', () => {
    const d = buildExecuteDetail(row(running()), running(), interview, activity);
    for (const card of d.cards) expect(card.tasks).toHaveLength(card.total);
    const g2 = d.cards[1]!;
    expect(g2.tasks.map((t) => [t.taskId, t.spawned])).toEqual([
      ['t3', false],
      ['t3-a', true],
    ]);
    const t4 = d.cards[2]!.tasks.find((t) => t.taskId === 't4')!;
    expect(t4.generation).toBe(2);
    expect(d.cards[0]!.tasks.every((t) => t.generation === undefined)).toBe(true);
  });

  it('파일 집합은 완료된 태스크 artifacts의 중복 없는 합집합이다', () => {
    const d = buildExecuteDetail(row(running()), running(), interview, activity);
    expect(d.files).toEqual(['README.md', 'src/a.ts', 'src/lib/b.ts']);
    expect(d.files).not.toContain('src/never.ts');
  });

  it('활동 패널에 마지막 이벤트와 진행 중 태스크, 평가 점수를 싣는다', () => {
    const d = buildExecuteDetail(row(running()), running(), interview, activity);
    expect(d.activity).toMatchObject({
      lastEventType: 'execute.task.completed',
      activeTaskIds: ['t3'],
    });
    expect(d.activity.score).toBeUndefined();

    const evaluated = running({
      status: 'completed',
      terminationReason: 'success',
      evaluationResult: {
        verifications: [],
        overallScore: 0.912,
        goalAlignment: 0.9,
        recommendations: [],
      },
    });
    const e = buildExecuteDetail(row(evaluated), evaluated, interview, activity);
    expect(e.activity).toMatchObject({ score: '0.91', scoreRole: 'success', activeTaskIds: [] });
  });

  it('알약 다섯 개에 요약 수치를 붙인다', () => {
    const d = buildExecuteDetail(row(running()), running(), interview, activity);
    expect(d.pills.map((p) => p.name)).toEqual(['Interview', 'Spec', 'Plan', 'Execute', 'Evolve']);
    expect(d.pills.map((p) => p.metric)).toEqual([
      '해상도 0.86',
      'AC 2개',
      '3그룹 5태스크',
      '40%',
      '',
    ]);
    expect(d.pills.map((p) => p.mark)).toEqual(['done', 'done', 'done', 'active', '']);
  });

  it('text-input 스펙이면 Interview 알약을 비운다', () => {
    const spec = makeSpec('sp-t');
    const e = makeExecute('ex-t', spec, { executionPlan: threeGroupPlan('sp-t') });
    const d = buildExecuteDetail(row(e), e, undefined, undefined);
    expect(d.pills[0]).toMatchObject({ mark: '', metric: '텍스트 입력' });
    expect(d.activity.lastEventType).toBe('executing');
  });

  it('단계 세부에 인터뷰 라운드 전부와 스펙의 목표, 제약, AC를 순서대로 싣는다', () => {
    const rounds = [1, 2, 3].map((n) => ({
      roundNumber: n,
      question: `질문 ${n}`,
      userResponse: n === 3 ? null : `답 ${n}`,
      gestaltFocus: GestaltPrinciple.CLOSURE,
      timestamp: minutesAgo(50 - n),
    }));
    const base = running();
    const e = { ...base, spec: { ...base.spec, constraints: ['제약 하나'] } };
    const d = buildExecuteDetail(row(e), e, makeInterview('iv-1', { rounds }), activity);
    expect(d.stages.map((s) => s.key)).toEqual(['interview', 'spec']);
    expect(d.stages[0]!.items).toEqual([
      { question: '질문 1', answer: '답 1' },
      { question: '질문 2', answer: '답 2' },
      { question: '질문 3' },
    ]);
    expect(d.stages[1]!.items).toEqual([
      { question: '목표', answer: '목표 sp-1' },
      { question: '제약 1', answer: '제약 하나' },
      { question: 'AC 1', answer: 'AC 하나' },
      { question: 'AC 2', answer: 'AC 둘' },
    ]);
  });

  it('인터뷰 세션을 못 찾으면 인터뷰 단계를 모름으로 두고 텍스트 입력 스펙이면 인터뷰 단계를 뺀다', () => {
    const missing = buildExecuteDetail(row(running()), running(), undefined, activity);
    expect(missing.stages[0]).toEqual({ key: 'interview', items: null });
    const spec = makeSpec('sp-t');
    const e = makeExecute('ex-t', spec, { executionPlan: threeGroupPlan('sp-t') });
    const text = buildExecuteDetail(row(e), e, undefined, undefined);
    expect(text.stages.map((s) => s.key)).toEqual(['spec']);
  });

  it('의존 깊이에 따라 카드를 열로 놓는다', () => {
    const d = buildExecuteDetail(row(running()), running(), interview, activity);
    const [g1, g2, g3] = d.cards;
    expect(g1!.x).toBeLessThan(g2!.x);
    expect(g2!.x).toBeLessThan(g3!.x);
    expect(d.width).toBeGreaterThanOrEqual(g3!.x);
  });
});

describe('buildBlickDetails', () => {
  it('목록 행마다 상세를 하나씩 만든다', () => {
    const spec = makeSpec('sp-alone');
    const data = {
      ...emptyData(),
      executes: [running()],
      specs: [{ spec, origin: REPO_A, generatedAt: minutesAgo(2) }],
      interviews: [makeInterview('iv-1', { origin: REPO_A })],
    };
    const list = buildBlickList(data, { now: NOW });
    const details = buildBlickDetails(data, list);
    expect(details.map((d) => d.id)).toEqual(list.rows.map((r) => r.id));
    const specDetail = details.find((d) => d.id === 'sp-alone')!;
    expect(specDetail.cards).toEqual([]);
    expect(specDetail.pills[1]).toMatchObject({ mark: 'done', metric: 'AC 2개' });
    expect(specDetail.stages.map((s) => s.key)).toEqual(['spec']);
  });

  it('실행 전 스펙 행의 인터뷰 세션을 못 찾으면 인터뷰 단계를 모름으로 싣는다', () => {
    const spec = makeSpec('sp-x', { interviewSessionId: 'iv-missing' });
    const data = {
      ...emptyData(),
      specs: [{ spec, origin: REPO_A, generatedAt: minutesAgo(2) }],
    };
    const [detail] = buildBlickDetails(data, buildBlickList(data, { now: NOW }));
    expect(detail!.stages.map((s) => s.key)).toEqual(['interview', 'spec']);
    expect(detail!.stages[0]).toEqual({ key: 'interview', items: null });
  });

  it('목록 행의 주문 링크를 실행 상세와 실행 전 상세에 그대로 넘기고 링크가 없으면 비워 둔다', () => {
    const spec = makeSpec('sp-alone');
    const data = {
      ...emptyData(),
      executes: [running()],
      specs: [{ spec, origin: REPO_A, generatedAt: minutesAgo(2) }],
    };
    const list = buildBlickList(data, { now: NOW });
    const href = (id: string) => `http://127.0.0.1:4100/#order/${id}`;
    const linked = {
      ...list,
      rows: list.rows.map((r) => ({ ...r, orderLink: { href: href(r.id) } })),
    };
    const details = buildBlickDetails(data, linked);
    const executeDetail = details.find((d) => d.cards.length > 0)!;
    const summaryDetail = details.find((d) => d.id === 'sp-alone')!;
    expect(executeDetail.orderLink).toEqual({ href: href(executeDetail.id) });
    expect(summaryDetail.orderLink).toEqual({ href: href('sp-alone') });

    for (const d of buildBlickDetails(data, list)) expect(d).not.toHaveProperty('orderLink');
  });

  it('인터뷰만 있는 행은 인터뷰 단계만, 실행 전 스펙 행은 두 단계를 싣는다', () => {
    const spec = makeSpec('sp-iv', { interviewSessionId: 'iv-2' });
    const data = {
      ...emptyData(),
      specs: [{ spec, origin: REPO_A, generatedAt: minutesAgo(2) }],
      interviews: [
        makeInterview('iv-2', { origin: REPO_A }),
        makeInterview('iv-alone', { origin: REPO_A, status: 'in_progress' }),
      ],
    };
    const details = buildBlickDetails(data, buildBlickList(data, { now: NOW }));
    const byId = (id: string) => details.find((d) => d.id === id)!;
    expect(byId('iv-alone').stages).toEqual([{ key: 'interview', items: [] }]);
    expect(byId('sp-iv').stages.map((s) => s.key)).toEqual(['interview', 'spec']);
    expect(byId('sp-iv').stages[1]!.items).toHaveLength(3);
  });

  it('그룹 의존이 순환이어도 던지지 않고 카드를 놓는다', () => {
    // 같은 그룹 안의 의존은 선으로 안 잇기 때문에 서로 다른 그룹에 둬야 순환 가드를 탄다
    const plan = makePlan('sp-cycle', [
      makeTask('t1', { dependsOn: ['t2'] }),
      makeTask('t2', { dependsOn: ['t1'] }),
    ]);
    plan.taskGroups = [
      { groupId: 'g1', name: '앞', domain: 'core', taskIds: ['t1'], reasoning: '' },
      { groupId: 'g2', name: '뒤', domain: 'ui', taskIds: ['t2'], reasoning: '' },
    ];
    const e = makeExecute('ex-cycle', makeSpec('sp-cycle'), {
      origin: REPO_A,
      executionPlan: plan,
    });
    const data = { ...emptyData(), executes: [e] };
    const list = buildBlickList(data, { now: NOW });
    let details: ReturnType<typeof buildBlickDetails> = [];
    expect(() => {
      details = buildBlickDetails(data, list);
    }).not.toThrow();
    const cards = details.find((d) => d.id === 'ex-cycle')!.cards;
    expect(cards).toHaveLength(2);
    for (const c of cards) expect(Number.isFinite(c.x)).toBe(true);
  });
});

describe('readExecuteActivity', () => {
  it('마지막 이벤트와 재실행 세대를 뽑는다', () => {
    const ev = (eventType: string, payload: unknown, i: number) => ({
      id: String(i),
      aggregateType: 'execute',
      aggregateId: 'ex-1',
      eventType,
      payload,
      timestamp: minutesAgo(10 - i),
      createdAt: minutesAgo(10 - i),
    });
    const out = readExecuteActivity(
      new Map([
        [
          'ex-1',
          [
            ev('execute.session.started', {}, 0),
            ev('evolve.spec.patched', { generation: 1 }, 1),
            ev('evolve.re.execution.started', { taskIds: ['t1', 't2'] }, 2),
            ev('evolve.spec.patched', { generation: 2 }, 3),
            ev('evolve.re.execution.started', { taskIds: ['t2'] }, 4),
            ev('evolve.task.completed', { taskId: 't2' }, 5),
          ],
        ],
      ]),
    );
    expect(out['ex-1']).toEqual({
      lastEventType: 'evolve.task.completed',
      lastEventAt: minutesAgo(5),
      taskGeneration: { t1: 1, t2: 2 },
    });
  });
});

describe('buildFileTree', () => {
  it('디렉토리를 먼저 놓고 이름순으로 묶는다', () => {
    const tree = buildFileTree(['src/a.ts', 'README.md', 'src/lib/b.ts']);
    expect(tree.map((n) => n.name)).toEqual(['src', 'README.md']);
    expect(tree[0]!.children.map((n) => n.name)).toEqual(['lib', 'a.ts']);
  });
});
