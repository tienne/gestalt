import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCli } from '../../../src/cli/index.js';
import { loadConfig } from '#core/core/config.js';
import { changeBotOwner } from '#conductor/conductor/bot-owner.js';
import { tick } from '#conductor/conductor/engine.js';
import { isAwaitingDeploy } from '#conductor/conductor/jira.js';
import { buildWorkerPrompt, chooseWorkerKind } from '#conductor/conductor/launcher.js';
import {
  prepareOrderPlan,
  preparedPlanSourceRef,
  readPreparedPlan,
} from '#conductor/conductor/prepared-plan.js';
import type { Spec } from '#core/core/types.js';
import { EventType } from '#core/events/types.js';
import { claimPlanDestination, readPlanDestination } from '#engine/execute/plan-destination.js';
import { gestaltPath } from '#core/core/home.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { EventStore } from '#core/events/store.js';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { handleExecutePassthrough } from '../../../src/mcp/tools/execute-passthrough.js';
import { executeInputSchema } from '../../../src/mcp/schemas.js';
import { ExecuteSessionManager } from '#engine/execute/session.js';
import type { Order } from '#conductor/conductor/types.js';
import {
  createExecuteFixture,
  makeSpec,
  makeTask,
  type ExecuteFixture,
} from '../../helpers/execute-fixture.js';
import {
  cleanupStateDirs,
  noShip,
  order as fixtureOrder,
  tempStateDir,
  worker,
} from '../../../packages/conductor/tests/unit/conductor/fixtures.js';

const owner = { botId: 'ops', name: 'Conductor', chatId: 'ops-home' };
const outside = { botId: 'other', name: 'Other', chatId: 'other-home' };
vi.mock('#conductor/conductor/launcher.js', async (original) => ({
  ...(await original<typeof import('#conductor/conductor/launcher.js')>()),
  detectOrca: () => 'test-orca',
  execRunner: vi.fn(),
}));

import { execRunner } from '#conductor/conductor/launcher.js';

describe('공식 실행 계획의 컨덕터 접수', () => {
  let fx: ExecuteFixture;
  let stateDir: string;
  let dir: string;
  let cwd: string;
  let lines: string[];
  let acceptMail: boolean;
  let failDelivery: boolean;
  let oldBotCli: boolean;
  let failAfterAccept: boolean;
  let orcaWorktree: string;
  const cli = async (...args: string[]) => createCli().parseAsync(args, { from: 'user' });
  const last = () => JSON.parse(lines.at(-1)!) as Record<string, unknown>;
  const orders = () => ConductorStore.open(stateDir).orders();
  const submit = (sessionId: string, ...opts: string[]) =>
    cli('conductor', 'plan', 'submit', sessionId, '--state-dir', stateDir, '--json', ...opts);

  /** 주문을 맡은 워커와 그 워커의 워크트리를 만든다 */
  const assignWorker = (order: Order) => {
    const worktree = join(dir, 'assigned-worktree');
    mkdirSync(worktree);
    execFileSync('git', ['init', '-q', worktree]);
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/app.git'], {
      cwd: worktree,
    });
    const assigned = worker(order.id, { kind: 'git-worktree', handle: worktree });
    const store = ConductorStore.open(stateDir);
    store.startWorker(assigned);
    store.updateOrder(order.id, { workerId: assigned.id, status: 'running' });
    return { worktree, assigned };
  };

  beforeEach(() => {
    cwd = process.cwd();
    dir = resolve(tempStateDir());
    stateDir = resolve(tempStateDir());
    execFileSync('git', ['init', '-q', dir]);
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/app.git'], {
      cwd: dir,
    });
    process.chdir(dir);
    fx = createExecuteFixture('prepared-plan');
    vi.stubEnv('GESTALT_HOME', dir);
    vi.stubEnv('GESTALT_DB_PATH', resolve(fx.dbPath));
    vi.stubEnv('GESTALT_CONDUCTOR_WORKER_ID', undefined);
    vi.stubEnv('ORCA_AGENT_SESSION_ID', undefined);
    vi.stubEnv('ORCA_AGENT_SESSION_TOOL_TOKEN', undefined);
    vi.mocked(execRunner).mockClear();
    lines = [];
    acceptMail = true;
    failDelivery = false;
    oldBotCli = false;
    failAfterAccept = false;
    orcaWorktree = dir;
    vi.spyOn(console, 'log').mockImplementation((value: unknown) => lines.push(String(value)));
    vi.spyOn(console, 'error').mockImplementation((value: unknown) => lines.push(String(value)));
    vi.spyOn(process, 'exit').mockImplementation(((code: number) => {
      throw new Error(`exit ${code}`);
    }) as never);

    vi.mocked(execRunner).mockImplementation(async (_command, args) => {
      const ok = (result: unknown) => ({
        code: 0,
        stderr: '',
        stdout: JSON.stringify({ ok: true, result }),
      });
      if (args[0] === 'bot' && args[1] === 'list')
        return ok({
          bots: [owner, outside].map((bot) => ({ id: bot.botId, name: bot.name, paused: false })),
        });
      if (args[0] === 'bot' && args[1] === 'chats') {
        const caller = args.includes('--bot')
          ? owner
          : process.env['ORCA_AGENT_SESSION_ID'] === owner.chatId
            ? owner
            : outside;
        return ok({
          bot: caller.name,
          chats: [{ id: caller.chatId, closed: false, self: !args.includes('--bot') }],
        });
      }

      if (args[0] === 'orchestration' && args[1] === 'worker-show') {
        expect(args[2]).toBe('--dispatch=test-dispatch');
        return ok({ workspace: `repo::${orcaWorktree}` });
      }
      expect(args.slice(0, 8)).toEqual([
        'orchestration',
        'send',
        '--environment',
        'local',
        '--to',
        'bot:ops',
        '--chat',
        'ops-home',
      ]);
      if (failDelivery) return { code: 1, stdout: '', stderr: 'transport unavailable' };
      const body = args[args.indexOf('--body') + 1]!;
      const planId = body.match(/order add --prepared-plan ([\da-f-]+)/)?.[1];
      expect(planId).toBeTruthy();
      const issueFlags = body.match(/--issue-key \S+ --issue-type \S+/)?.[0].split(' ') ?? [];
      if (acceptMail) {
        vi.stubEnv('ORCA_AGENT_SESSION_ID', owner.chatId);
        try {
          await cli(
            'conductor',
            'order',
            'add',
            '--prepared-plan',
            planId!,
            ...(oldBotCli ? [] : issueFlags),
            '--state-dir',
            stateDir,
            '--json',
          );
        } finally {
          vi.stubEnv('ORCA_AGENT_SESSION_ID', undefined);
        }
      }
      if (failAfterAccept) return { code: 1, stdout: '', stderr: 'transport unavailable' };
      return ok({ delivered: true });
    });
  });

  afterEach(() => {
    process.exitCode = 0;
    process.chdir(dir);
    fx.close();
    process.chdir(cwd);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    cleanupStateDirs();
  });

  it('등록된 운영 채팅이 승인 범위 주문을 받고 배정된 워크트리에 원본 계획을 복원한다', async () => {
    changeBotOwner(stateDir, undefined, owner);
    const { sessionId, spec } = fx.plannedSession(undefined, undefined, dir);
    const plan = fx.engine.getSession(sessionId).executionPlan!;
    await submit(sessionId, '--repo', 'acme/app');
    const [order] = orders() as [Order];
    expect(last()).toMatchObject({
      status: 'accepted',
      orderId: order.id,
      scope: 'approval',
      planId: plan.planId,
    });
    // 한 줄로 이어진 계획은 쪼갤 이득이 없어 지금처럼 단일 주문 하나로 받는다
    expect(last()).not.toHaveProperty('split');
    expect(order.planSplit).toBeUndefined();
    expect(order).toMatchObject({
      repo: 'acme/app',
      title: spec.goal,
      scope: 'approval',
      skillChain: ['execute', 'ship'],
      preparedPlan: { sessionId, spec, plan },
    });
    expect(chooseWorkerKind(order, { orcaAvailable: true })).toBe('orca-worktree');
    expect(chooseWorkerKind(order, { orcaAvailable: false })).toBe('git-worktree');
    expect(fx.engine.getSession(sessionId).status).toBe('plan_complete');

    const { worktree, assigned } = assignWorker(order);
    expect(buildWorkerPrompt(order, assigned, undefined, { stateDir })).toContain(
      `plan load ${order.id}`,
    );
    expect(buildWorkerPrompt(order, assigned)).toContain('머지는 별도 승인 게이트');
    await expect(
      cli('conductor', 'plan', 'load', order.id, '--state-dir', stateDir),
    ).rejects.toThrow('exit 1');

    process.chdir(worktree);
    const newDb = join(worktree, 'worker.db');
    vi.stubEnv('GESTALT_DB_PATH', newDb);
    await cli('conductor', 'plan', 'load', order.id, '--state-dir', stateDir);
    const executionId = last()['sessionId'] as string;
    expect(last()).toMatchObject({ cwd: process.cwd(), planId: plan.planId });
    await cli('conductor', 'plan', 'load', order.id, '--state-dir', stateDir);
    expect(last()['sessionId']).toBe(executionId);
    const events = new EventStore(newDb);
    try {
      const restored = new ExecuteSessionManager(events).get(executionId);
      const workerEngine = new PassthroughExecuteEngine(events);
      const call = async (action: 'execute_start' | 'evaluate', workdir?: string) =>
        JSON.parse(
          await handleExecutePassthrough(
            workerEngine,
            executeInputSchema.parse({ action, sessionId: executionId, cwd: workdir }),
          ),
        );
      await expect(call('execute_start', dir)).resolves.toMatchObject({
        error: expect.stringContaining('배정된 워크트리'),
      });
      await expect(call('execute_start')).resolves.toMatchObject({
        status: 'executing',
        artifactCheck: { repoRoot: worktree },
      });
      await expect(call('evaluate', dir)).resolves.toMatchObject({
        error: expect.stringContaining('배정된 워크트리'),
      });
      execFileSync('git', ['remote', 'set-url', 'origin', 'https://github.com/acme/other.git'], {
        cwd: worktree,
      });
      await expect(call('evaluate')).resolves.toMatchObject({
        error: expect.stringContaining('acme/other'),
      });
      expect(new ExecuteSessionManager(events).get(executionId).planBoundaryError).toContain(
        'acme/other',
      );

      expect(restored).toMatchObject({
        executionPlan: plan,
        spec,
        codeGraphRepoRoot: process.cwd(),
        status: 'plan_complete',
      });
    } finally {
      events.close();
    }
    process.chdir(dir);
  });

  it.each([0, 5])('계획을 복원한 세션도 설정한 차단 기준 %i을 쓴다', async (threshold) => {
    changeBotOwner(stateDir, undefined, owner);
    const { sessionId } = fx.plannedSession(undefined, undefined, dir);
    await submit(sessionId, '--repo', 'acme/app');
    const [order] = orders() as [Order];
    const dbPath = resolve(fx.dbPath);
    vi.stubEnv('GESTALT_TASK_BREAKER_THRESHOLD', String(threshold));
    process.chdir(assignWorker(order).worktree);
    await cli('conductor', 'plan', 'load', order.id, '--state-dir', stateDir);
    const events = new EventStore(dbPath);
    try {
      const restored = new ExecuteSessionManager(events).get(String(last()['sessionId']));
      expect(restored.taskBreakerThreshold).toBe(threshold);
    } finally {
      events.close();
    }
  });

  it('Orca가 실제 배정한 위치만 워커 계획 복원을 허용한다', async () => {
    changeBotOwner(stateDir, undefined, owner);
    const { sessionId } = fx.plannedSession(undefined, undefined, dir);
    await submit(sessionId, '--repo', 'acme/app');
    const [order] = orders() as [Order];
    const worktree = join(dir, `${order.id}-1`);
    execFileSync('git', [
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.com',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '--allow-empty',
      '-qm',
      'base',
    ]);
    execFileSync('git', ['worktree', 'add', '-qb', 'fixture-worker', worktree]);
    const assigned = worker(order.id, { kind: 'orca-worktree', handle: 'test-dispatch' });
    const store = ConductorStore.open(stateDir);
    store.startWorker(assigned);
    store.updateOrder(order.id, { workerId: assigned.id, status: 'running' });
    process.chdir(worktree);
    const load = () => cli('conductor', 'plan', 'load', order.id, '--state-dir', stateDir);
    await expect(load()).rejects.toThrow('exit 1');
    orcaWorktree = worktree;
    await load();
    expect(last()).toMatchObject({ cwd: process.cwd(), sessionId: `conductor-${assigned.id}` });
  });

  it('줄기가 둘인 계획은 부모와 자식으로 받고 자식은 부모 계획으로 맡은 태스크만 복원한다', async () => {
    changeBotOwner(stateDir, undefined, owner);
    const tasks = [
      makeTask('task-0', [], 0),
      makeTask('task-1', [], 1),
      makeTask('task-2', ['task-0'], 2),
    ];
    const { sessionId } = fx.plannedSession(tasks, undefined, dir);
    const plan = fx.engine.getSession(sessionId).executionPlan!;
    await submit(sessionId, '--repo', 'acme/app');
    const parent = orders().find((o) => o.planSplit)!;
    const children = orders()
      .filter((o) => o.parentOrderId === parent.id)
      .sort((a, b) => a.planUnit!.index - b.planUnit!.index);
    const sharedBranch = `feat/plan-${plan.planId.slice(0, 8)}`;
    expect(last()).toMatchObject({
      status: 'accepted',
      orderId: parent.id,
      split: {
        unit: 'stream',
        sharedBranch,
        expected: 2,
        children: children.map((c) => c.id),
        missing: [],
      },
    });
    expect(parent).toMatchObject({
      skillChain: ['ship'],
      planSplit: { unit: 'stream', children: 2 },
    });
    expect(children.map((c) => c.planUnit!.taskIds)).toEqual([['task-0', 'task-2'], ['task-1']]);

    // 같은 계획을 다시 넘겨도 주문이 늘지 않는다
    await submit(sessionId, '--repo', 'acme/app');
    expect(orders()).toHaveLength(3);

    const child = children[1]!;
    const worktree = join(dir, 'child-worktree');
    mkdirSync(worktree);
    execFileSync('git', ['init', '-q', worktree]);
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/app.git'], {
      cwd: worktree,
    });
    const assigned = worker(child.id, { kind: 'git-worktree', handle: worktree });
    const store = ConductorStore.open(stateDir);
    store.startWorker(assigned);
    store.updateOrder(child.id, { workerId: assigned.id, status: 'running' });
    process.chdir(worktree);
    vi.stubEnv('GESTALT_DB_PATH', join(worktree, 'worker.db'));
    await cli('conductor', 'plan', 'load', child.id, '--state-dir', stateDir);
    expect(last()).toMatchObject({
      sessionId: `conductor-${assigned.id}`,
      planId: plan.planId,
      taskIds: ['task-1'],
      sharedBranch,
    });
    process.chdir(dir);
  });

  it('플랜 검증 실패, 운영권 부재, 워커 호출, 미확인 전달에서는 주문을 만들지 않는다', async () => {
    const incomplete = fx.startedSession();
    await expect(submit(incomplete.sessionId, '--repo', 'acme/app')).rejects.toThrow('exit 1');
    expect(vi.mocked(execRunner)).not.toHaveBeenCalled();
    const { sessionId } = fx.plannedSession(undefined, undefined, dir);
    const planId = fx.engine.getSession(sessionId).executionPlan!.planId;
    await submit(sessionId, '--repo', 'acme/app');
    expect(last()).toMatchObject({ status: 'unconfirmed', planId, sessionId });
    expect(orders()).toHaveLength(0);
    changeBotOwner(stateDir, undefined, owner);
    vi.stubEnv('GESTALT_CONDUCTOR_WORKER_ID', 'wrk-blocked');
    await submit(sessionId, '--repo', 'acme/app');
    expect(last()).toMatchObject({ status: 'unconfirmed', planId });
    expect(orders()).toHaveLength(0);
    vi.stubEnv('GESTALT_CONDUCTOR_WORKER_ID', undefined);
    failDelivery = true;
    await submit(sessionId, '--repo', 'acme/app');
    expect(last()).toMatchObject({ status: 'unconfirmed', planId });
    expect(orders()).toHaveLength(0);
    await submit(sessionId, '--repo', 'acme/app', '--check');
    expect(last()).toMatchObject({ status: 'unconfirmed' });
    failDelivery = false;
    await submit(sessionId, '--repo', 'acme/app');
    expect(last()).toMatchObject({ status: 'accepted', planId });
    expect(orders()).toHaveLength(1);
  });

  it('동시 도착과 재시도는 한 주문이고 다른 채팅에서는 접수할 수 없다', async () => {
    changeBotOwner(stateDir, undefined, owner);
    const { sessionId } = fx.plannedSession(undefined, undefined, dir);
    const planId = fx.engine.getSession(sessionId).executionPlan!.planId;
    failDelivery = true;
    await submit(sessionId, '--repo', 'acme/app');
    const accept = () =>
      cli('conductor', 'order', 'add', '--prepared-plan', planId, '--state-dir', stateDir);
    await expect(accept()).rejects.toThrow('exit 1');
    vi.stubEnv('ORCA_AGENT_SESSION_ID', outside.chatId);
    await expect(accept()).rejects.toThrow('exit 1');
    expect(orders()).toHaveLength(0);
    vi.stubEnv('ORCA_AGENT_SESSION_ID', owner.chatId);
    await Promise.all([accept(), accept()]);
    expect(orders()).toHaveLength(1);
    const orderId = orders()[0]!.id;
    expect(last()).toMatchObject({ status: 'accepted', orderId });
    await submit(sessionId, '--repo', 'acme/app', '--check');
    expect(last()).toMatchObject({ status: 'accepted', orderId });
  });

  it.each([['--after', 'ord-a'], ['--comment-only']])(
    '%s는 --prepared-plan과 같이 못 쓴다',
    async (...flag) => {
      await expect(
        cli(
          'conductor',
          'order',
          'add',
          '--prepared-plan',
          'plan-x',
          '--state-dir',
          stateDir,
          ...flag,
        ),
      ).rejects.toThrow(`${flag[0]}는 --prepared-plan과 함께 쓸 수 없어요`);
      expect(orders()).toHaveLength(0);
    },
  );

  it.each([
    ['--model', 'opus'],
    ['--effort', 'high'],
    ['--model-source', 'user'],
    ['--model-reason', '이유'],
  ])('%s는 계획 주문에 못 준다', async (...flag) => {
    await expect(
      cli(
        'conductor',
        'order',
        'add',
        '--prepared-plan',
        'plan-x',
        '--state-dir',
        stateDir,
        ...flag,
      ),
    ).rejects.toThrow('모델과 effort는 --prepared-plan과 함께 정할 수 없어요');
    expect(orders()).toHaveLength(0);
  });

  it('전달 뒤 로컬 실행을 시작했으면 새 운영 접수 프로세스도 주문을 만들지 못한다', async () => {
    changeBotOwner(stateDir, undefined, owner);
    const { sessionId } = fx.plannedSession(undefined, undefined, dir);
    const planId = fx.engine.getSession(sessionId).executionPlan!.planId;
    failDelivery = true;
    await submit(sessionId, '--repo', 'acme/app');
    expect(fx.engine.startExecution(sessionId).ok).toBe(true);
    vi.stubEnv('ORCA_AGENT_SESSION_ID', owner.chatId);
    await expect(
      cli('conductor', 'order', 'add', '--prepared-plan', planId, '--state-dir', stateDir),
    ).rejects.toThrow('exit 1');
    expect(orders()).toHaveLength(0);
  });

  it('먼저 접수한 계획은 저장소를 다시 열어도 원본 로컬 실행을 시작할 수 없다', async () => {
    changeBotOwner(stateDir, undefined, owner);
    const { sessionId } = fx.plannedSession(undefined, undefined, dir);
    await submit(sessionId, '--repo', 'acme/app');
    expect(orders()).toHaveLength(1);
    const events = new EventStore(fx.dbPath);
    try {
      const engine = new PassthroughExecuteEngine(events);
      const result = engine.startExecution(sessionId);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.message).toContain('다른 컨덕터 접수');
      expect(engine.getSession(sessionId).status).toBe('plan_complete');
    } finally {
      events.close();
    }
  });

  it.each(['accept', 'check'])(
    '이미 기록된 주문을 %s로 확인하면 로컬 착수 방지 기록을 복구한다',
    async (route) => {
      changeBotOwner(stateDir, undefined, owner);
      const { sessionId } = fx.plannedSession(undefined, undefined, dir);
      const prepared = prepareOrderPlan(fx.engine.getSession(sessionId), 'acme/app');
      failDelivery = true;
      await submit(sessionId, '--repo', 'acme/app');
      const prior = fixtureOrder({
        sourceRef: preparedPlanSourceRef(prepared.plan.planId),
        scope: 'approval',
        preparedPlan: prepared,
      });
      ConductorStore.open(stateDir).append({
        type: 'order-added',
        at: prior.createdAt,
        order: prior,
      });
      if (route === 'accept') {
        vi.stubEnv('ORCA_AGENT_SESSION_ID', owner.chatId);
        await cli(
          'conductor',
          'order',
          'add',
          '--prepared-plan',
          prepared.plan.planId,
          '--state-dir',
          stateDir,
        );
      } else {
        await submit(sessionId, '--repo', 'acme/app', '--check');
      }
      expect(last()).toMatchObject({ status: 'accepted', orderId: prior.id });
      expect(orders()).toHaveLength(1);
      const restarted = new PassthroughExecuteEngine(fx.store);
      expect(restarted.startExecution(sessionId).ok).toBe(false);
    },
  );

  describe('AC id를 저장하기 전의 계획을 담은 주문', () => {
    interface LegacyPlan {
      classifiedACs: { acId?: string }[];
      atomicTasks: { title: string; sourceACIds?: string[] }[];
    }

    function legacyPlanOrder(spec?: Spec, rewrite: (plan: LegacyPlan) => void = () => {}) {
      changeBotOwner(stateDir, undefined, owner);
      const { sessionId } = fx.plannedSession(undefined, spec, dir);
      const prepared = prepareOrderPlan(fx.engine.getSession(sessionId), 'acme/app');
      const legacy = structuredClone(prepared) as unknown as { plan: LegacyPlan };
      for (const c of legacy.plan.classifiedACs) delete c.acId;
      for (const t of legacy.plan.atomicTasks) delete t.sourceACIds;
      rewrite(legacy.plan);
      const prior = fixtureOrder({
        sourceRef: preparedPlanSourceRef(prepared.plan.planId),
        scope: 'approval',
        preparedPlan: legacy as never,
      });
      ConductorStore.open(stateDir).append({
        type: 'order-added',
        at: prior.createdAt,
        order: prior,
      });
      return { sessionId, prior, prepared, legacy };
    }

    it.each([
      ['번호가 이어진 스펙', undefined],
      [
        '번호가 빈 스펙',
        makeSpec([
          { id: 'AC-1', criterion: 'AC0' },
          { id: 'AC-2', criterion: 'AC1' },
          { id: 'AC-9', criterion: 'AC2' },
        ]),
      ],
    ])('%s의 같은 계획이면 그 주문을 찾는다', async (_label, spec) => {
      const { sessionId, prior, prepared, legacy } = legacyPlanOrder(spec);
      expect(readPreparedPlan(legacy)).toEqual(prepared);
      await submit(sessionId, '--repo', 'acme/app', '--check');
      expect(last()).toMatchObject({ status: 'accepted', orderId: prior.id });
    });

    it('계획 내용이 다르면 같은 주문으로 보지 않는다', async () => {
      const { sessionId } = legacyPlanOrder(undefined, (plan) => {
        plan.atomicTasks[0]!.title = '다른 태스크';
      });
      await submit(sessionId, '--repo', 'acme/app', '--check');
      expect(last()).toMatchObject({
        status: 'unconfirmed',
        error: expect.stringContaining('같은 계획 ID가 다른 주문에 이미 연결돼 있어요'),
      });
    });
  });

  it.each(['start-first', 'concurrent'])(
    '기존 주문이 %s로 복구 조회보다 먼저 성립했으면 새 로컬 실행을 막는다',
    async (timing) => {
      changeBotOwner(stateDir, undefined, owner);
      const { sessionId } = fx.plannedSession(undefined, undefined, dir);
      const prepared = prepareOrderPlan(fx.engine.getSession(sessionId), 'acme/app');
      failDelivery = true;
      await submit(sessionId, '--repo', 'acme/app');
      const prior = fixtureOrder({
        sourceRef: preparedPlanSourceRef(prepared.plan.planId),
        scope: 'approval',
        preparedPlan: prepared,
      });
      ConductorStore.open(stateDir).addOrder(prior);
      const moduleUrl = new URL(
        '../../../packages/engine/src/execute/passthrough-engine.ts',
        import.meta.url,
      ).href;
      const storeUrl = new URL('../../../packages/core/src/events/store.ts', import.meta.url).href;
      const runLocal = () =>
        promisify(execFile)(
          process.execPath,
          [
            '--import',
            'tsx',
            '--input-type=module',
            '-e',
            `import { PassthroughExecuteEngine } from ${JSON.stringify(moduleUrl)};
              import { EventStore } from ${JSON.stringify(storeUrl)};
              const store = new EventStore(process.env.GESTALT_DB_PATH);
              try {
                const result = new PassthroughExecuteEngine(store).startExecution(${JSON.stringify(sessionId)});
                console.log(JSON.stringify({ started: result.ok, error: result.error?.message }));
              } finally { store.close(); }`,
          ],
          { cwd },
        ).then(({ stdout }) => JSON.parse(stdout.trim()));
      const check = () => submit(sessionId, '--repo', 'acme/app', '--check');
      const start =
        timing === 'concurrent' ? (await Promise.all([runLocal(), check()]))[0] : await runLocal();
      if (timing === 'start-first') await check();
      expect(start).toMatchObject({
        started: false,
        error: expect.stringContaining('다른 컨덕터 접수'),
      });
      expect(last()).toMatchObject({ status: 'accepted', orderId: prior.id });
      expect(fx.engine.getSession(sessionId).status).toBe('plan_complete');
      expect(orders()).toHaveLength(1);
    },
  );

  it.each(['default', 'custom'])(
    '%s 저장소의 접수 기록은 원본 엔진을 다시 열거나 설정을 바꿔도 같은 주문으로 복구된다',
    async (location) => {
      vi.stubEnv('GESTALT_CONDUCTOR_STATE_DIR', undefined);
      const originalStore = location === 'default' ? gestaltPath('conductor') : stateDir;
      const { sessionId } = fx.plannedSession(undefined, undefined, dir);
      const prepared = prepareOrderPlan(fx.engine.getSession(sessionId), 'acme/app');
      const prior = ConductorStore.open(originalStore).addOrder(
        fixtureOrder({
          sourceRef: preparedPlanSourceRef(prepared.plan.planId),
          scope: 'approval',
          preparedPlan: prepared,
        }),
      );
      const otherStore = resolve(tempStateDir());
      vi.stubEnv('GESTALT_CONDUCTOR_STATE_DIR', otherStore);
      const events = new EventStore(fx.dbPath);
      try {
        const result = new PassthroughExecuteEngine(events).startExecution(sessionId);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.message).toContain('다른 컨덕터 접수');
      } finally {
        events.close();
      }
      await cli('conductor', 'plan', 'submit', sessionId, '--check', '--json');
      expect(last()).toMatchObject({ status: 'accepted', orderId: prior.id });
      expect(ConductorStore.open(otherStore).orders()).toHaveLength(0);
    },
  );

  describe('AC가 문자열 배열이던 때 저장한 주문', () => {
    function legacyOrder(rewrite: (criterion: string) => string = (criterion) => criterion) {
      const { sessionId } = fx.plannedSession(undefined, undefined, dir);
      const prepared = prepareOrderPlan(fx.engine.getSession(sessionId), 'acme/app');
      const legacy = {
        ...prepared,
        spec: {
          ...prepared.spec,
          acceptanceCriteria: prepared.spec.acceptanceCriteria.map((ac) => rewrite(ac.criterion)),
        },
      } as unknown as typeof prepared;
      const prior = fixtureOrder({
        sourceRef: preparedPlanSourceRef(prepared.plan.planId),
        scope: 'approval',
        preparedPlan: legacy,
      });
      ConductorStore.open(stateDir).append({
        type: 'order-added',
        at: prior.createdAt,
        order: prior,
      });
      return { sessionId, prior };
    }

    it('같은 계획이면 확인과 재제출이 모두 그 주문을 찾는다', async () => {
      const { sessionId, prior } = legacyOrder();
      for (const flags of [['--check'], []]) {
        await submit(sessionId, '--repo', 'acme/app', ...flags);
        expect(last()).toMatchObject({ status: 'accepted', orderId: prior.id });
      }
      expect(orders().map((order) => order.id)).toEqual([prior.id]);
    });

    it('AC 문장이 다르면 같은 주문으로 보지 않는다', async () => {
      const { sessionId } = legacyOrder((criterion) => `${criterion} 다른 내용`);
      await submit(sessionId, '--repo', 'acme/app', '--check');
      expect(last()).toMatchObject({
        status: 'unconfirmed',
        error: expect.stringContaining('다른 주문에 이미 연결돼'),
      });
    });
  });

  it('이전 목적지에 기록한 주문을 새 형식으로 복구해도 같은 주문을 유지한다', async () => {
    const otherStore = resolve(tempStateDir());
    vi.stubEnv('GESTALT_CONDUCTOR_STATE_DIR', otherStore);
    const { sessionId } = fx.plannedSession(undefined, undefined, dir);
    const prepared = prepareOrderPlan(fx.engine.getSession(sessionId), 'acme/app');
    const planId = prepared.plan.planId;
    const prior = fixtureOrder({
      sourceRef: preparedPlanSourceRef(planId),
      scope: 'approval',
      preparedPlan: prepared,
    });
    const legacy = gestaltPath('prepared-plans', 'destinations');
    mkdirSync(legacy, { recursive: true });
    writeFileSync(
      join(legacy, createHash('sha256').update(planId).digest('hex')),
      JSON.stringify({ kind: 'conductor', stateDir }),
    );
    ConductorStore.open(stateDir).append({
      type: 'order-added',
      at: prior.createdAt,
      order: prior,
    });

    const checkLocal = () => {
      const events = new EventStore(fx.dbPath);
      try {
        expect(new PassthroughExecuteEngine(events).startExecution(sessionId).ok).toBe(false);
      } finally {
        events.close();
      }
    };
    expect(readPlanDestination(planId)).toBeUndefined();
    checkLocal();
    await cli('conductor', 'plan', 'submit', sessionId, '--state-dir', otherStore, '--json');
    expect(last()).toMatchObject({ status: 'accepted', orderId: prior.id });
    expect(readPlanDestination(planId)).toEqual({ kind: 'conductor', stateDir, orderId: prior.id });
    checkLocal();
    await cli('conductor', 'plan', 'submit', sessionId, '--check', '--json');
    expect(last()).toMatchObject({ status: 'accepted', orderId: prior.id });
    expect(orders().map((order) => order.id)).toEqual([prior.id]);
    expect(ConductorStore.open(otherStore).orders()).toHaveLength(0);
  });

  it('일반 계획은 재시작해도 다른 컨덕터 저장소를 읽지 않고 로컬에서 실행한다', () => {
    vi.stubEnv('GESTALT_CONDUCTOR_STATE_DIR', stateDir);
    writeFileSync(join(stateDir, 'base.json'), '깨진 별도 저장소');
    const { sessionId } = fx.plannedSession(undefined, undefined, dir);
    execFileSync('git', ['remote', 'remove', 'origin'], { cwd: dir });
    const events = new EventStore(fx.dbPath);
    try {
      expect(new PassthroughExecuteEngine(events).startExecution(sessionId).ok).toBe(true);
    } finally {
      events.close();
    }
  });

  it('접수 기록 전에 중단됐으면 같은 저장소와 주문 ID로 재시도한다', async () => {
    changeBotOwner(stateDir, undefined, owner);
    const { sessionId } = fx.plannedSession(undefined, undefined, dir);
    const planId = fx.engine.getSession(sessionId).executionPlan!.planId;
    claimPlanDestination(planId, { kind: 'conductor', stateDir, orderId: 'ord-reserved' });
    await submit(sessionId, '--repo', 'acme/app', '--check');
    expect(last()).toMatchObject({ status: 'unconfirmed' });
    expect(orders()).toHaveLength(0);
    await submit(sessionId, '--repo', 'acme/app');
    expect(last()).toMatchObject({ status: 'accepted', orderId: 'ord-reserved' });
    expect(orders().map((order) => order.id)).toEqual(['ord-reserved']);
  });

  it.each(['changed', 'missing'])(
    '원본 계획의 레포가 %s이면 새 접수와 로컬 실행을 거절하고 상태에 남긴다',
    async (change) => {
      changeBotOwner(stateDir, undefined, owner);
      const { sessionId } = fx.plannedSession(undefined, undefined, dir);
      const planId = fx.engine.getSession(sessionId).executionPlan!.planId;
      failDelivery = true;
      await submit(sessionId, '--repo', 'acme/app');
      const args =
        change === 'changed'
          ? ['set-url', 'origin', 'https://github.com/acme/other.git']
          : ['remove', 'origin'];
      execFileSync('git', ['remote', ...args], { cwd: dir });
      vi.stubEnv('ORCA_AGENT_SESSION_ID', owner.chatId);
      await expect(
        cli('conductor', 'order', 'add', '--prepared-plan', planId, '--state-dir', stateDir),
      ).rejects.toThrow('exit 1');
      expect(orders()).toHaveLength(0);
      const reopened = new PassthroughExecuteEngine(fx.store);
      expect(reopened.startExecution(sessionId).ok).toBe(false);
      const status = await fx.call({ action: 'status', sessionId });
      const reason = change === 'changed' ? 'acme/other' : '확인할 수 없어요';
      expect(status).toMatchObject({
        session: {
          targetRepository: 'acme/app',
          planBoundaryError: expect.stringContaining(reason),
        },
      });
    },
  );

  it('이전 버전에서 다른 레포에 복원한 세션으로는 실행과 평가를 시작하지 못한다', async () => {
    const { sessionId, spec } = fx.plannedSession(undefined, undefined, dir);
    const plan = fx.engine.getSession(sessionId).executionPlan!;
    const workerSessionId = 'conductor-legacy-worker';
    const other = join(dir, 'other-repo');
    execFileSync('git', ['init', '-q', other]);
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/other.git'], {
      cwd: other,
    });
    fx.store.append('execute', workerSessionId, EventType.EXECUTE_SESSION_STARTED, {
      specId: spec.metadata.specId,
      spec,
      preparedPlan: plan,
      codeGraphRepoRoot: other,
    });
    for (const action of ['execute_start', 'evaluate'] as const) {
      const res = await fx.call({ action, sessionId: workerSessionId, cwd: other });
      expect(res['error']).toContain('기준 레포가 기록되지 않았어요');
    }
    expect(fx.engine.getSession(workerSessionId).status).toBe('plan_complete');
  });

  it('별도 프로세스에서 착수와 접수가 동시에 목적지를 잡아도 하나만 성공한다', async () => {
    const { sessionId } = fx.plannedSession(undefined, undefined, dir);
    const planId = fx.engine.getSession(sessionId).executionPlan!.planId;
    const moduleUrl = new URL(
      '../../../packages/engine/src/execute/plan-destination.ts',
      import.meta.url,
    ).href;
    const choose = (
      destination: { kind: 'local' } | { kind: 'conductor'; stateDir: string; orderId: string },
    ) =>
      promisify(execFile)(
        process.execPath,
        [
          '--import',
          'tsx',
          '--input-type=module',
          '-e',
          `import { claimPlanDestination, readPlanDestination } from ${JSON.stringify(moduleUrl)}; claimPlanDestination(${JSON.stringify(planId)}, ${JSON.stringify(destination)});`,
        ],
        { cwd },
      );
    const outcomes = await Promise.allSettled([
      choose({ kind: 'local' }),
      choose({ kind: 'conductor', stateDir, orderId: 'ord-race' }),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find((outcome) => outcome.status === 'rejected');
    expect(rejected?.reason.stderr).toContain('이미 로컬 실행 또는 다른 컨덕터 접수');
  });

  it('메일 전달 성공 뒤 접수 기록이 생기기 전에는 주문 ID를 만들지 않는다', async () => {
    changeBotOwner(stateDir, undefined, owner);
    const { sessionId } = fx.plannedSession(undefined, undefined, dir);
    const planId = fx.engine.getSession(sessionId).executionPlan!.planId;
    acceptMail = false;
    const delivery = submit(sessionId, '--repo', 'acme/app');
    await vi.waitFor(() =>
      expect(vi.mocked(execRunner)).toHaveBeenCalledWith(
        'test-orca',
        expect.arrayContaining(['send']),
        expect.anything(),
      ),
    );
    expect(orders()).toHaveLength(0);
    await submit(sessionId, '--repo', 'acme/app', '--check');
    expect(last()).toMatchObject({ status: 'unconfirmed' });
    const staged = JSON.parse(
      readFileSync(join(dir, '.gestalt', 'prepared-plans', `${planId}.json`), 'utf8'),
    );
    expect(staged).toMatchObject({ prepared: { sessionId, plan: { planId } } });
    vi.stubEnv('ORCA_AGENT_SESSION_ID', owner.chatId);
    await cli('conductor', 'order', 'add', '--prepared-plan', planId, '--state-dir', stateDir);
    await delivery;
    expect(last()).toMatchObject({ status: 'accepted', orderId: orders()[0]!.id });
  });

  describe('지라 키와 유형', () => {
    const flags = ['--issue-key', 'PROJ-123', '--issue-type', 'task'];
    const stored = { issueKey: 'PROJ-123', issueType: 'task' };
    const mailBodies = () =>
      vi
        .mocked(execRunner)
        .mock.calls.map(([, args]) => args)
        .filter((args) => args[1] === 'send')
        .map((args) => args[args.indexOf('--body') + 1]!);
    const planned = (tasks?: Parameters<ExecuteFixture['plannedSession']>[0]) => {
      changeBotOwner(stateDir, undefined, owner);
      const { sessionId } = fx.plannedSession(tasks, undefined, dir);
      return { sessionId, planId: fx.engine.getSession(sessionId).executionPlan!.planId };
    };
    const send = (sessionId: string, ...opts: string[]) =>
      submit(sessionId, '--repo', 'acme/app', ...opts);
    const accept = (planId: string, ...opts: string[]) =>
      cli('conductor', 'order', 'add', '--prepared-plan', planId, '--state-dir', stateDir, ...opts);

    it('운영 채팅 밖에서 내면 메일의 접수 명령에 싣고 주문에 저장한다', async () => {
      const { sessionId, planId } = planned();
      await send(sessionId, ...flags);
      expect(mailBodies()).toHaveLength(1);
      expect(mailBodies()[0]).toContain(
        `order add --prepared-plan ${planId} --issue-key PROJ-123 --issue-type task --state-dir `,
      );
      expect(orders()).toEqual([expect.objectContaining(stored)]);
      expect(last()).toMatchObject({ status: 'accepted', orderId: orders()[0]!.id, ...stored });
    });

    it('운영 채팅에서 내면 메일 없이 바로 저장한다', async () => {
      const { sessionId } = planned();
      vi.stubEnv('ORCA_AGENT_SESSION_ID', owner.chatId);
      await send(sessionId, ...flags);
      expect(mailBodies()).toEqual([]);
      expect(orders()).toEqual([expect.objectContaining(stored)]);
      expect(last()).toMatchObject({ status: 'accepted', ...stored });
    });

    it('안 주면 메일의 명령과 주문, 응답에 아무것도 더하지 않는다', async () => {
      const { sessionId, planId } = planned();
      await send(sessionId);
      expect(mailBodies()[0]).toContain(`order add --prepared-plan ${planId} --state-dir `);
      expect(mailBodies()[0]).not.toContain('--issue-');
      const [order] = orders() as [Order];
      for (const target of [order, last()]) {
        expect(target).not.toHaveProperty('issueKey');
        expect(target).not.toHaveProperty('issueType');
      }
      expect(last()['status']).toBe('accepted');
    });

    it.each([
      ['키만 주면', ['--issue-key', 'PROJ-123'], '함께 주세요'],
      ['유형만 주면', ['--issue-type', 'task'], '함께 주세요'],
      ['키가 비었으면', ['--issue-key', '', '--issue-type', 'task'], 'PROJ-123 꼴'],
      [
        '키에 셸 문자가 섞이면',
        ['--issue-key', 'PROJ-1; echo x', '--issue-type', 'task'],
        'PROJ-123 꼴',
      ],
      ['모르는 유형이면', ['--issue-key', 'PROJ-123', '--issue-type', 'epic'], '--issue-type는'],
    ])('%s 보내거나 접수하기 전에 이유를 적어 거절한다', async (_name, bad, reason) => {
      const { sessionId, planId } = planned();
      await expect(send(sessionId, ...bad)).rejects.toThrow('exit 1');
      expect(lines.at(-1)).toContain(reason);
      expect(mailBodies()).toEqual([]);

      failDelivery = true;
      await send(sessionId);
      vi.stubEnv('ORCA_AGENT_SESSION_ID', owner.chatId);
      await expect(accept(planId, ...bad)).rejects.toThrow('exit 1');
      expect(lines.at(-1)).toContain(reason);
      expect(orders()).toEqual([]);
    });

    it('운영 채팅의 CLI가 옵션을 버리고 접수했으면 저장된 값이 다르다고 알린다', async () => {
      oldBotCli = true;
      const { sessionId } = planned();
      await send(sessionId, ...flags);
      const [order] = orders() as [Order];
      expect(last()).toMatchObject({
        status: 'issue_mismatch',
        orderId: order.id,
        requested: stored,
        message: expect.stringContaining('지라 키(없음)와 유형(없음)'),
      });
      expect(last()).not.toHaveProperty('issueKey');

      await send(sessionId, '--check', ...flags);
      expect(last()).toMatchObject({ status: 'issue_mismatch', orderId: order.id });
      await send(sessionId, '--check');
      expect(last()).toMatchObject({ status: 'accepted', orderId: order.id });
      expect(orders()).toEqual([order]);
    });

    it.each([
      ['키', ['--issue-key', 'PROJ-456', '--issue-type', 'task']],
      ['유형', ['--issue-key', 'PROJ-123', '--issue-type', 'bug']],
    ])('저장된 %s가 다르면 다시 내도 주문을 안 바꾸고 알린다', async (_name, other) => {
      const { sessionId, planId } = planned();
      await send(sessionId, ...flags);
      const [order] = orders() as [Order];
      const expected = {
        status: 'issue_mismatch',
        orderId: order.id,
        ...stored,
        requested: { issueKey: other[1], issueType: other[3] },
      };
      await send(sessionId, ...other);
      expect(last()).toMatchObject(expected);
      await send(sessionId, '--check', ...other);
      expect(last()).toMatchObject(expected);
      vi.stubEnv('ORCA_AGENT_SESSION_ID', owner.chatId);
      await accept(planId, ...other);
      expect(last()).toMatchObject(expected);
      expect(orders()).toEqual([order]);

      await accept(planId, ...flags);
      expect(last()).toMatchObject({ status: 'accepted', orderId: order.id, ...stored });
    });

    it('전달이 실패로 끝나도 접수된 주문의 저장된 값이 다르면 알린다', async () => {
      oldBotCli = true;
      failAfterAccept = true;
      const { sessionId } = planned();
      await send(sessionId, ...flags);
      expect(last()).toMatchObject({
        status: 'issue_mismatch',
        orderId: orders()[0]!.id,
        requested: stored,
      });
    });

    it('옵션 없이 확인하거나 다시 접수하면 저장된 값을 그대로 알린다', async () => {
      const { sessionId, planId } = planned();
      await send(sessionId, ...flags);
      const [order] = orders() as [Order];
      const expectStored = () => {
        expect(last()).toMatchObject({ status: 'accepted', orderId: order.id, ...stored });
        expect(last()).not.toHaveProperty('requested');
      };
      await send(sessionId, '--check');
      expectStored();
      vi.stubEnv('ORCA_AGENT_SESSION_ID', owner.chatId);
      await accept(planId);
      expectStored();
      expect(orders()).toEqual([order]);
    });

    it('계획을 쪼개면 부모 주문에만 저장한다', async () => {
      const { sessionId } = planned([makeTask('task-0', [], 0), makeTask('task-1', [], 1)]);
      await send(sessionId, ...flags);
      const parent = orders().find((o) => o.planSplit)!;
      const children = orders().filter((o) => o.parentOrderId === parent.id);
      expect(parent).toMatchObject(stored);
      expect(children).toHaveLength(2);
      for (const child of children) {
        expect(child).not.toHaveProperty('issueKey');
        expect(child).not.toHaveProperty('issueType');
      }
      expect(last()).toMatchObject({ status: 'accepted', orderId: parent.id, ...stored });
    });

    it.each([
      ['있으면 머지된 뒤 배포를 기다린다', flags, 'merged'],
      ['없으면 머지된 뒤 바로 끝난다', [], 'done'],
    ])('%s', async (_name, opts, status) => {
      const { sessionId } = planned();
      await send(sessionId, ...opts);
      const { id } = orders()[0]!;
      const store = ConductorStore.open(stateDir);
      store.updateOrder(id, { status: 'merged', mergedAt: new Date().toISOString() });
      const report = await tick(
        store,
        {
          readShip: noShip,
          config: loadConfig().conductor,
          launchers: {},
          orcaAvailable: false,
          env: {},
          deploy: { status: async () => ({ status: 'pending' }) },
        },
        { force: true },
      );
      expect(report.errors).toEqual([]);
      const settled = ConductorStore.open(stateDir).order(id)!;
      expect(settled.status).toBe(status);
      expect(isAwaitingDeploy(settled)).toBe(status === 'merged');
    });
  });
});
