import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtomicTask } from '#core/core/types.js';
import { validateDAG } from '#engine/execute/dag-validator.js';
import { computeParallelGroups } from '#engine/execute/parallel-groups.js';
import {
  deliverGateDecision,
  inboxDirOf,
  tick,
  writeReport,
  type EngineDeps,
} from '#conductor/conductor/engine.js';
import { resolveGate } from '#conductor/conductor/gates.js';
import { intakeOrder, type JiraTicket, type QueueMessage } from '#conductor/conductor/intake.js';
import type { DeploySignal } from '#conductor/conductor/jira.js';
import type { AccountSwitcher, Launcher, LaunchSpec } from '#conductor/conductor/launcher.js';
import { intakePreparedPlan } from '#conductor/conductor/plan-intake.js';
import { planMetricsPath } from '#conductor/conductor/plan-metrics.js';
import type { PreparedPlan } from '#conductor/conductor/prepared-plan.js';
import type { WatchedPr } from '#conductor/conductor/pr-watch.js';
import { saveSkillCheckpoint, type ShipReader } from '#conductor/conductor/resume.js';
import type { ConductorConfig } from '#conductor/conductor/scheduler.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { PLAN_CHILD_FAILED, type Worker, type WorkerKind } from '#conductor/conductor/types.js';
import type { ShipCheckpoint } from '#engine/ship/checkpoint.js';
import { cleanupStateDirs, clockedStore, order, noShip, tempStateDir } from './fixtures.js';

/**
 * 스펙의 수용 장면을 가짜 어댑터로 끝까지 돌린다.
 * 지라, 슬랙, 원격 PR, 오르카는 전부 테스트 더블이고 실환경 호출은 없다.
 */

afterEach(cleanupStateDirs);

const base: ConductorConfig = {
  workerLimits: { lookup: 10, review: 10, work: 10 },
  pollIntervalSec: 60,
  maxResumeAttempts: 3,
  staleAfterSec: 900,
  rateLimitEscalateAfterSec: 21600,
  waitingEscalateAfterSec: 21600,
  deployWaitMaxSec: 86400,
  orcaReleaseRetryMaxSec: 7200,
  defaultScope: 'approval',
  resultMaxChars: 2000,
  accounts: {},
  repoPaths: {},
  defaultAgent: 'claude',
  repoAgents: {},
  humanOwnedPollSec: 900,
  humanOwnedParkAfterSec: 86400,
};

interface Fake {
  launcher: Launcher;
  started: LaunchSpec[];
  sent: { workerId: string; message: string }[];
  released: string[];
}

function fake(kind: WorkerKind): Fake {
  const f: Fake = { started: [], sent: [], released: [], launcher: undefined as never };
  f.launcher = {
    kind,
    start: async (spec) => {
      f.started.push(spec);
      return { handle: spec.previousHandle ?? `${kind}:${spec.worker.id}` };
    },
    send: async (w: Worker, message: string) => {
      f.sent.push({ workerId: w.id, message });
      return undefined;
    },
    release: async (w) => {
      f.released.push(w.id);
    },
  };
  return f;
}

function harness(over: Partial<EngineDeps> = {}, config: Partial<ConductorConfig> = {}) {
  const c = clockedStore();
  const orca = fake('orca-worktree');
  const git = fake('git-worktree');
  const sub = fake('subagent');
  const jiraMoves: string[] = [];
  const deps: EngineDeps = {
    readShip: noShip,
    config: { ...base, ...config },
    launchers: {
      'orca-worktree': orca.launcher,
      'git-worktree': git.launcher,
      subagent: sub.launcher,
    },
    orcaAvailable: true,
    env: {},
    // 기본 gh 소스가 진짜 GitHub를 조회하지 않게 막는다
    prState: { state: async () => ({ state: 'OPEN' }) },
    jira: { transition: async (key, to) => void jiraMoves.push(`${key}:${to}`) },
    ...over,
  };
  const run = () => tick(c.store, deps, { force: true });
  const report = (workerId: string, raw: Record<string, unknown>) =>
    writeReport(
      inboxDirOf(c.store, deps),
      { workerId, summary: '요약', refs: [], ...raw },
      base.resultMaxChars,
    );
  const workerOf = (orderId: string) => c.store.order(orderId)!.workerId!;
  return { ...c, deps, orca, git, sub, jiraMoves, run, report, workerOf };
}

describe('장면 1: 레포 둘, 범위 셋, 세 경로로 받은 주문', () => {
  it('말과 지라와 외부 큐로 받은 주문을 계정 맞춰 띄우고 범위대로 사람 확인을 가른다', async () => {
    const switched: string[] = [];
    const accounts: AccountSwitcher = {
      current: async () => 'personal',
      switchTo: async (repo, account) => void switched.push(`${repo}:${account}`),
    };
    const tickets: JiraTicket[] = [
      {
        key: 'BILL-1',
        summary: '결제 버그',
        issueType: 'Bug',
        repo: 'acme/billing',
        scope: 'approval',
      },
    ];
    const queued: QueueMessage[] = [
      { id: 'q1', body: { repo: 'acme/app', title: '로그 정리', scope: 'interview-first' } },
    ];
    const acked: string[] = [];
    let deploy: DeploySignal = { status: 'pending' };
    const h = harness(
      {
        jiraSource: { fetchAssigned: async () => tickets },
        queue: { receive: async () => queued.splice(0), ack: async (id) => void acked.push(id) },
        accounts,
        deploy: { status: async () => deploy },
      },
      { accounts: { 'acme/billing': 'work' } },
    );
    const spoken = intakeOrder(
      h.store,
      { source: 'spoken', repo: 'acme/app', title: '배너 문구', scope: 'merge-through' },
      { defaultScope: 'approval' },
    ).order;

    const first = await h.run();
    expect(first.created).toHaveLength(2);
    expect(first.launched).toHaveLength(3);
    expect(new Set(first.launched.map((l) => l.kind))).toEqual(new Set(['orca-worktree']));
    expect(acked).toEqual(['q1']);
    expect(switched).toEqual(['acme/billing:work']);

    const bill = h.store.orders().find((o) => o.issueKey === 'BILL-1')!;
    const logs = h.store.orders().find((o) => o.title === '로그 정리')!;
    expect([spoken.scope, bill.scope, logs.scope]).toEqual([
      'merge-through',
      'approval',
      'interview-first',
    ]);

    h.report(h.workerOf(spoken.id), {
      status: 'needs',
      need: { kind: 'merge-approval', detail: '머지할까요' },
    });
    h.report(h.workerOf(bill.id), {
      status: 'needs',
      need: { kind: 'merge-approval', detail: '머지할까요' },
    });
    h.report(h.workerOf(logs.id), {
      status: 'needs',
      need: { kind: 'interview-answer', detail: '로그 보존 기간은요?' },
    });
    await h.run();

    expect(h.orca.sent.map((s) => s.workerId)).toEqual([h.workerOf(spoken.id)]);
    expect(
      h.store
        .openGates()
        .map((g) => g.type)
        .sort(),
    ).toEqual(['interview', 'merge']);

    const interview = h.store.openGates(logs.id)[0]!;
    await deliverGateDecision(
      h.store,
      resolveGate(h.store, interview.id, 'approved', '30일'),
      h.deps,
    );
    expect(h.orca.sent.at(-1)).toEqual({
      workerId: h.workerOf(logs.id),
      message: '인터뷰 답: 30일',
    });

    const merge = h.store.openGates(bill.id)[0]!;
    await deliverGateDecision(h.store, resolveGate(h.store, merge.id, 'approved'), h.deps);
    h.report(h.workerOf(bill.id), {
      status: 'progress',
      skill: 'ship',
      summary: 'draft PR 생성',
      prRef: 'acme/billing#7',
    });
    // 같은 ms에 쓴 두 보고는 파일 이름의 난수로 순서가 갈린다. 머지된 주문의 늦은 보고는 무시되므로 tick을 나눈다
    await h.run();
    h.report(h.workerOf(bill.id), { status: 'done', merged: true });
    await h.run();
    expect(h.store.order(bill.id)!.status).toBe('merged');

    deploy = { status: 'success' };
    await h.run();
    expect(h.store.order(bill.id)!.status).toBe('done');
    expect(h.jiraMoves).toEqual(['BILL-1:TODO', 'BILL-1:In Progress', 'BILL-1:PR', 'BILL-1:In-QA']);
  });
});

describe('장면 2: 끊긴 워커를 체크포인트부터 다시 띄우기', () => {
  const shipAt =
    (phase: ShipCheckpoint['phase'], round: number): ShipReader =>
    () => ({
      status: 'match',
      checkpoint: { phase, round } as ShipCheckpoint,
      observed: {} as never,
      mismatches: [],
    });

  it('ship 체크포인트의 단계와 라운드로 이어 가고 상한을 넘으면 원인과 체크포인트를 붙여 올린다', async () => {
    const readShip = shipAt('3', 2);
    const h = harness({ readShip, orcaAvailable: false });
    h.store.addOrder(order({ id: 'ord-ship', skillChain: ['solve', 'ship'] }));
    await h.run();
    const first = h.workerOf('ord-ship');

    saveSkillCheckpoint(
      h.store,
      { workerId: first, skill: 'solve', next: '스펙 확정', completedSkills: ['solve'] },
      readShip,
    );
    saveSkillCheckpoint(
      h.store,
      { workerId: first, skill: 'ship', next: '라운드 2 반영', shipDir: '.ship' },
      readShip,
    );
    h.report(first, { status: 'stopped', stopReason: 'rate-limit' });
    const resumed = await h.run();

    expect(resumed.launched).toEqual([
      expect.objectContaining({ orderId: 'ord-ship', resumed: true, kind: 'git-worktree' }),
    ]);
    const spec = h.git.started.at(-1)!;
    expect(spec.previousHandle).toBe(`git-worktree:${first}`);
    expect(spec.prompt).toContain('끝낸 스킬: solve');
    expect(spec.prompt).toContain('남은 체인: ship');
    expect(spec.prompt).toContain('돌던 스킬: ship (단계 3)');
    expect(spec.prompt).toContain('라운드: 2');

    for (let i = 0; i < 3; i++) {
      h.report(h.workerOf('ord-ship'), { status: 'stopped', stopReason: 'account-changed' });
      await h.run();
    }
    expect(h.git.started).toHaveLength(4);
    expect(h.store.order('ord-ship')!.status).toBe('escalated');
    const gate = h.store.openGates('ord-ship')[0]!;
    expect(gate.reason).toContain('재개 불가');
    expect(gate.reason).toContain('account-changed');
    expect(gate.refs.join(' ')).toContain('ship');
  });
});

describe('장면 3: 오르카가 없는 환경', () => {
  it('워크트리가 필요한 주문은 git 워크트리로, 읽기 전용은 서브에이전트로 띄운다', async () => {
    const h = harness({ orcaAvailable: false });
    h.store.addOrder(order({ id: 'ord-orca', workerKind: 'orca-worktree' }));
    h.store.addOrder(order({ id: 'ord-default' }));
    h.store.addOrder(order({ id: 'ord-read', skillChain: ['review'] }));
    const r = await h.run();
    expect(Object.fromEntries(r.launched.map((l) => [l.orderId, l.kind]))).toEqual({
      'ord-orca': 'git-worktree',
      'ord-default': 'git-worktree',
      'ord-read': 'subagent',
    });
    expect(h.orca.started).toEqual([]);
  });
});

describe('장면 4: PR 두 방향', () => {
  it('내 PR 코멘트는 답글 주문, 리뷰한 PR은 재리뷰 주문, 답만 오면 사람 확인 뒤 재리뷰한다', async () => {
    const authored: WatchedPr[] = [
      {
        ref: 'acme/app#1',
        repo: 'acme/app',
        title: '배너',
        headSha: 'a',
        latestOtherCommentId: 'c1',
        unansweredThreads: 2,
      },
    ];
    const reviewing: WatchedPr[] = [
      {
        ref: 'acme/app#2',
        repo: 'acme/app',
        title: '검색',
        headSha: 'new',
        reviewedHeadSha: 'old',
      },
      {
        ref: 'acme/app#3',
        repo: 'acme/app',
        title: '목록',
        headSha: 'b',
        reviewedHeadSha: 'b',
        repliesSinceReview: 1,
      },
    ];
    const h = harness({
      prSource: { authored: async () => authored, reviewing: async () => reviewing },
    });

    const first = await h.run();
    const chains = first.created.map((id) => [
      h.store.order(id)!.prRef,
      h.store.order(id)!.skillChain.join(),
    ]);
    expect(chains).toEqual([
      ['acme/app#1', 'review-reply'],
      ['acme/app#2', 'review-loop'],
    ]);
    expect(first.counts.unansweredThreads).toBe(2);
    const gate = h.store.openGates().find((g) => g.type === 'review-manual-switch')!;
    expect(gate.refs).toEqual(['acme/app#3']);

    resolveGate(h.store, gate.id, 'approved');
    const next = await h.run();
    expect(next.created.map((id) => h.store.order(id)!.prRef)).toEqual(['acme/app#3']);
    expect(next.launched.map((l) => l.orderId)).toEqual(next.created);
  });
});

describe('워커 10개 동시', () => {
  it('상한 10을 넘는 주문은 큐에 남고 자리가 나는 만큼 띄운다', async () => {
    const h = harness();
    for (let i = 0; i < 12; i++)
      h.store.addOrder(
        order({
          id: `ord-${String(i).padStart(2, '0')}`,
          repo: i % 2 ? 'acme/app' : 'acme/billing',
        }),
      );
    const first = await h.run();
    expect(first.launched).toHaveLength(10);
    expect(first.counts).toMatchObject({ queued: 2, activeWorkers: 10 });

    for (const id of ['ord-00', 'ord-01', 'ord-02']) h.report(h.workerOf(id), { status: 'done' });
    const second = await h.run();
    expect(second.launched).toHaveLength(2);
    expect(second.counts).toMatchObject({ queued: 0, activeWorkers: 9 });
    expect(h.orca.released).toHaveLength(3);
  });

  it('10개가 도는 중에도 섞어 받은 주문이 범위대로 끝 자리까지 가고 넘친 주문은 자리가 나면 뜬다', async () => {
    let deploy: DeploySignal = { status: 'pending' };
    const queued: QueueMessage[] = [
      { id: 'q1', body: { repo: 'acme/app', title: '로그 정리', scope: 'interview-first' } },
    ];
    const h = harness({
      jiraSource: {
        fetchAssigned: async () => [
          { key: 'BILL-1', summary: '결제 버그', issueType: 'Bug', repo: 'acme/billing' },
        ],
      },
      queue: { receive: async () => queued.splice(0), ack: async () => {} },
      deploy: { status: async () => deploy },
    });
    for (let i = 0; i < 7; i++) h.store.addOrder(order({ id: `ord-bg-${i}` }));
    const spoken = intakeOrder(
      h.store,
      { source: 'spoken', repo: 'acme/app', title: '배너 문구', scope: 'merge-through' },
      { defaultScope: 'approval' },
    ).order;
    h.store.addOrder(order({ id: 'ord-late', createdAt: '2099-01-01T00:00:00.000Z' }));

    const first = await h.run();
    expect(first.counts).toMatchObject({ activeWorkers: 10, queued: 1 });
    const bill = h.store.orders().find((o) => o.issueKey === 'BILL-1')!;
    const logs = h.store.orders().find((o) => o.title === '로그 정리')!;
    const waiting = [spoken, bill, logs, h.store.order('ord-late')!].filter(
      (o) => !h.store.order(o.id)!.workerId,
    );
    expect(waiting).toHaveLength(1);

    // 배경 주문 하나를 끝내 자리를 만들면 기다리던 주문이 떠서 다시 10개가 돈다
    h.report(h.workerOf('ord-bg-0'), { status: 'done' });
    await h.run();
    for (const o of [spoken, bill, logs, h.store.order('ord-late')!])
      expect(h.store.order(o.id)!.workerId).toBeDefined();
    expect(h.store.activeWorkers()).toHaveLength(10);

    const ask = (id: string, kind: string, detail: string) =>
      h.report(h.workerOf(id), { status: 'needs', need: { kind, detail } });
    ask(spoken.id, 'merge-approval', '머지할까요');
    ask(bill.id, 'merge-approval', '머지할까요');
    ask(logs.id, 'interview-answer', '보존 기간은요?');
    await h.run();
    expect(
      h.store
        .openGates()
        .map((g) => `${g.orderId}:${g.type}`)
        .sort(),
    ).toEqual([`${bill.id}:merge`, `${logs.id}:interview`].sort());

    await deliverGateDecision(
      h.store,
      resolveGate(h.store, h.store.openGates(logs.id)[0]!.id, 'approved', '30일'),
      h.deps,
    );
    await deliverGateDecision(
      h.store,
      resolveGate(h.store, h.store.openGates(bill.id)[0]!.id, 'approved'),
      h.deps,
    );
    ask(logs.id, 'merge-approval', '머지할까요');
    await h.run();
    await deliverGateDecision(
      h.store,
      resolveGate(h.store, h.store.openGates(logs.id)[0]!.id, 'approved'),
      h.deps,
    );

    h.report(h.workerOf(spoken.id), { status: 'done', merged: true });
    h.report(h.workerOf(bill.id), {
      status: 'progress',
      skill: 'ship',
      summary: 'draft PR 생성',
      prRef: 'acme/billing#7',
    });
    // 같은 ms에 쓴 두 보고는 순서가 갈린다. 머지된 주문의 늦은 보고는 무시되므로 tick을 나눈다
    await h.run();
    h.report(h.workerOf(bill.id), { status: 'done', merged: true });
    h.report(h.workerOf(logs.id), { status: 'done', merged: true });
    await h.run();
    expect(h.store.order(spoken.id)!.status).toBe('done');
    expect(h.store.order(logs.id)!.status).toBe('done');
    expect(h.store.order(bill.id)!.status).toBe('merged');

    deploy = { status: 'success' };
    await h.run();
    expect(h.store.order(bill.id)!.status).toBe('done');
    expect(h.jiraMoves).toEqual(['BILL-1:TODO', 'BILL-1:In Progress', 'BILL-1:PR', 'BILL-1:In-QA']);
    expect(h.store.openGates()).toEqual([]);
  });
});

describe('저장소만으로 복원', () => {
  it('컨덕터 세션이 다시 떠도 로그를 재생해 같은 상태에서 이어 간다', async () => {
    const h = harness();
    h.store.addOrder(order({ id: 'ord-a', scope: 'approval' }));
    h.store.addOrder(order({ id: 'ord-b' }));
    await h.run();
    h.report(h.workerOf('ord-a'), {
      status: 'needs',
      need: { kind: 'merge-approval', detail: '머지할까요' },
    });
    await h.run();

    const reopened = ConductorStore.open(h.dir, { now: h.now });
    expect(reopened.snapshot).toEqual(h.store.snapshot);
    expect(reopened.order('ord-a')!.status).toBe('waiting-gate');
    expect(reopened.openGates('ord-a').map((g) => g.type)).toEqual(['merge']);

    // 간격 안이면 새 세션도 tick을 다시 돌지 않는다
    expect((await tick(reopened, h.deps)).skipped).toBe(true);
    h.report(h.workerOf('ord-b'), { status: 'done', merged: true });
    await tick(reopened, h.deps, { force: true });
    expect(reopened.order('ord-b')!.status).toBe('done');
  });
});

describe('장면 5: 확정 계획을 쪼개 공용 브랜치 하나로 끝내기', () => {
  // 계획 접수는 계획 id마다 GESTALT_HOME 아래에 접수한 저장소를 남긴다
  beforeEach(() => vi.stubEnv('GESTALT_HOME', resolve(tempStateDir())));
  afterEach(() => vi.unstubAllEnvs());

  const PLAN_ID = 'feed0123-1111-2222-3333-444444444444';
  const BRANCH = 'feat/plan-feed0123';

  function prepared(deps: Record<string, string[]>): PreparedPlan {
    const atomicTasks: AtomicTask[] = Object.entries(deps).map(([taskId, dependsOn]) => ({
      taskId,
      title: taskId,
      description: taskId,
      sourceAC: [0],
      isImplicit: false,
      estimatedComplexity: 'low',
      dependsOn,
    }));
    const ids = atomicTasks.map((t) => t.taskId);
    const dag = validateDAG(atomicTasks, [
      { groupId: 'g', name: 'g', domain: 'd', taskIds: ids, reasoning: '' },
    ]);
    // 접수는 계획 모양만, 지시서는 Spec ID와 계획 ID만 읽는다
    return {
      repo: 'acme/app',
      sessionId: 'exec-1',
      spec: { goal: '계획 실행', metadata: { specId: 'spec-1', interviewSessionId: 'int-1' } },
      plan: {
        planId: PLAN_ID,
        atomicTasks,
        parallelGroups: computeParallelGroups(atomicTasks, dag.topologicalOrder),
      },
    } as unknown as PreparedPlan;
  }

  function accept(h: ReturnType<typeof harness>, deps: Record<string, string[]>) {
    h.deps.planTokens = () => 10;
    const out = intakePreparedPlan(
      h.store,
      {
        source: 'spoken',
        repo: 'acme/app',
        title: '계획 실행',
        description: '확정된 Spec과 계획으로 구현한다.',
        issueKey: 'APP-7',
        preparedPlan: prepared(deps),
      },
      { defaultScope: 'approval' },
      { trusted: true },
    );
    if (!('order' in out.parent)) throw new Error('부모가 없어요');
    return {
      parent: out.parent.order,
      children: out.children.map((c) => c.id),
      unit: out.decision.unit,
    };
  }

  const launched = async (h: ReturnType<typeof harness>) =>
    (await h.run()).launched.map((l) => l.orderId);
  const pushed = (h: ReturnType<typeof harness>, id: string) =>
    h.report(h.workerOf(id), { status: 'done', refs: [`${BRANCH}@${'b'.repeat(40)}`] });
  const failed = (h: ReturnType<typeof harness>, id: string) =>
    h.report(h.workerOf(id), { status: 'failed', summary: '푸시 충돌이 안 풀렸어요' });
  const allGates = (h: ReturnType<typeof harness>) => Object.values(h.store.snapshot.gates);

  it('층 두 개 계획을 층 순서대로 돌리고 부모가 ship해 머지 게이트 하나로 끝낸다', async () => {
    const h = harness();
    const { parent, children, unit } = accept(h, { a: [], b: ['a'], c: ['a'] });
    const [a, b, c] = children as [string, string, string];
    expect(unit).toBe('layer-task');
    expect(h.store.orders()).toHaveLength(4);
    expect(allGates(h)).toEqual([]);

    expect(await launched(h)).toEqual([a]);
    expect(h.orca.started.map((s) => s.order.id)).toEqual([a]);
    pushed(h, a);
    expect(await launched(h)).toEqual([b, c]);
    pushed(h, b);
    expect(await launched(h)).toEqual([]);
    pushed(h, c);
    expect(await launched(h)).toEqual([parent.id]);
    expect(h.store.order(parent.id)!.skillChain).toEqual(['ship']);
    expect(allGates(h)).toEqual([]);

    h.report(h.workerOf(parent.id), {
      status: 'needs',
      need: { kind: 'merge-approval', detail: '머지할까요' },
    });
    await h.run();
    const [merge] = h.store.openGates();
    expect(merge).toMatchObject({ orderId: parent.id, type: 'merge' });
    await deliverGateDecision(h.store, resolveGate(h.store, merge!.id, 'approved'), h.deps);
    h.report(h.workerOf(parent.id), {
      status: 'progress',
      skill: 'ship',
      summary: 'draft PR 생성',
      prRef: 'acme/app#9',
    });
    await h.run();
    h.report(h.workerOf(parent.id), { status: 'done', merged: true });
    await h.run();

    expect(h.store.order(parent.id)!.mergedAt).toBeDefined();
    // 접수 승인은 운영 채팅이 받았고 사람에게 묻는 자리는 머지 한 번뿐이다
    expect(allGates(h).map((g) => g.type)).toEqual(['merge']);
    expect(h.jiraMoves).toEqual(['APP-7:TODO', 'APP-7:In Progress', 'APP-7:PR']);
    expect(existsSync(planMetricsPath(h.store.dir, PLAN_ID))).toBe(true);
  });

  it('자식이 한 번 실패하면 다시 띄워 끝내고 사람에게 묻지 않는다', async () => {
    const h = harness();
    const { parent, children } = accept(h, { a: [], b: [] });
    const [first, second] = children as [string, string];
    expect(await launched(h)).toEqual([first, second]);

    failed(h, first);
    pushed(h, second);
    expect(await launched(h)).toEqual([first]);
    expect(h.store.order(first)!.planUnit!.retries).toBe(1);
    pushed(h, first);
    expect(await launched(h)).toEqual([parent.id]);
    expect(allGates(h)).toEqual([]);
  });

  it('다시 돌려도 실패하면 실패 게이트 하나만 열고 부모는 띄우지 않는다', async () => {
    const h = harness();
    const { parent, children } = accept(h, { a: [], b: [] });
    const [first, second] = children as [string, string];
    await h.run();
    failed(h, first);
    pushed(h, second);
    await h.run();
    failed(h, first);
    expect(await launched(h)).toEqual([]);

    expect(allGates(h)).toHaveLength(1);
    expect(h.store.openGates()[0]).toMatchObject({
      orderId: first,
      payload: { kind: PLAN_CHILD_FAILED },
    });
    expect(h.store.order(parent.id)!.status).toBe('queued');
    expect(h.store.workersOf(parent.id)).toEqual([]);
  });

  it('일직선 계획은 쪼개지 않고 주문 하나로 지금처럼 돈다', async () => {
    const h = harness();
    const { parent, children, unit } = accept(h, { a: [], b: ['a'] });
    expect(unit).toBe('single');
    expect(children).toEqual([]);
    expect(h.store.orders()).toHaveLength(1);
    expect(parent.planSplit).toBeUndefined();
    expect(parent.skillChain).not.toEqual(['ship']);
    expect(await launched(h)).toEqual([parent.id]);
    pushed(h, parent.id);
    await h.run();
    expect(h.store.order(parent.id)!.status).toBe('done');
    expect(existsSync(planMetricsPath(h.store.dir, PLAN_ID))).toBe(false);
  });
});
