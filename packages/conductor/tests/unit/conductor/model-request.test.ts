import { afterEach, describe, expect, it } from 'vitest';
import { renderOrderDetail } from '#conductor/conductor-web/detail.js';
import { renderOrderList } from '#conductor/conductor-web/list.js';
import type { CommandRunner } from '#conductor/conductor/adapters.js';
import { tick, type EngineDeps } from '#conductor/conductor/engine.js';
import { intakeOrder, parseQueueBody } from '#conductor/conductor/intake.js';
import {
  GitWorktreeLauncher,
  OrcaLauncher,
  SubagentLauncher,
} from '#conductor/conductor/launcher.js';
import { toModelRequest } from '#conductor/conductor/model-request.js';
import { orderAdd, orderShow } from '#conductor/conductor/order-commands.js';
import { getOrderDetail, loadResults } from '#conductor/conductor/results.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import type { ModelRequest, Order, Worker } from '#conductor/conductor/types.js';
import { runCtx } from './bot-fixtures.js';
import { cleanupStateDirs, clockedStore, noShip, order, tempStateDir, worker } from './fixtures.js';

afterEach(() => cleanupStateDirs());

const picked: ModelRequest = {
  model: 'opus',
  effort: 'high',
  source: 'recommended',
  reason: '여러 레포를 같이 고쳐요',
};
const FLAGS = ['--model', 'opus', '--effort', 'high'];
const REJECTED = JSON.stringify({
  ok: false,
  error: { code: 'invalid_argument', message: 'unsupported model/effort pair' },
});

type Reply = { code: number; stdout: string; stderr: string };

function orcaRunner(start: Reply = { code: 0, stdout: '{"dispatchId":"ctx_9"}', stderr: '' }) {
  const calls: string[][] = [];
  const runner: CommandRunner = async (_cmd, args) => {
    calls.push(args);
    const key = args.slice(0, 2).join(' ');
    if (key === 'orchestration worker-start') return start;
    const worktree = key === 'worktree create' ? { id: 'repo-1::/w/c' } : { repoId: 'repo-1' };
    return { code: 0, stdout: JSON.stringify({ ok: true, result: { worktree } }), stderr: '' };
  };
  const starts = () => calls.filter((c) => c[1] === 'worker-start');
  return { calls, runner, starts };
}

function orca(runner: CommandRunner) {
  return new OrcaLauncher({ orcaCommand: 'orca', promptDir: tempStateDir(), runner });
}

describe('toModelRequest', () => {
  it('출처를 안 주면 사용자 지정으로 저장하고 준 값만 담는다', () => {
    expect(toModelRequest({ model: 'opus' })).toEqual({ model: 'opus', source: 'user' });
    expect(toModelRequest({ ...picked, reason: '두 줄\n이유' })).toEqual({
      ...picked,
      reason: '두 줄 이유',
    });
    expect(toModelRequest({})).toBeUndefined();
  });

  it.each(['--agent', '-x', '', 'a b', 'opus;rm', '$(id)', 'opus\n--agent', 'a'.repeat(101)])(
    '플래그로 읽히거나 이상한 글자가 든 모델 %j는 거절한다',
    (model) => {
      expect(() => toModelRequest({ model })).toThrow(/--model은/);
    },
  );

  it.each([
    [{ effort: 'high' }, /--model과 함께/],
    [{ reason: '이유' }, /--model과 함께/],
    [{ source: 'user' }, /--model과 함께/],
    [{ model: 'opus', effort: 'max' }, /--effort/],
    [{ model: 'opus', source: 'auto' }, /--model-source/],
    [{ model: 'haiku', effort: 'low' }, /haiku는 effort를 못 받아요/],
    [{ model: 'claude-haiku-x', effort: 'low' }, /haiku는 effort를 못 받아요/],
    [{ model: 'opus', source: 'recommended' }, /--model-reason/],
    [{ model: 'opus', source: 'recommended', reason: ' \n ' }, /--model-reason/],
  ])('%j는 거절한다', (input, message) => {
    expect(() => toModelRequest(input)).toThrow(message);
  });
});

describe('주문 접수', () => {
  const base = { repo: 'acme/app', title: '표 고치기' };
  const ctxWith = (config: Partial<ReturnType<typeof runCtx>['config']> = {}) => {
    const ctx = runCtx(ConductorStore.open(tempStateDir()));
    return { ...ctx, env: {}, config: { ...ctx.config, ...config } };
  };

  it('order add가 값을 저장하고 요청한 모델과 출처, 이유를 알린다', () => {
    const ctx = ctxWith();
    const out = orderAdd(ctx, {
      ...base,
      model: 'opus',
      effort: 'high',
      modelSource: 'recommended',
      modelReason: picked.reason!,
    });
    const reopened = ConductorStore.open(ctx.store.dir).orders()[0]!;
    expect(reopened.modelRequest).toEqual(picked);
    const line = '요청한 모델: opus(effort high), 컨덕터 추천. 여러 레포를 같이 고쳐요';
    expect(out).toEqual({ lines: expect.arrayContaining([expect.stringContaining(line)]) });
    expect(JSON.stringify(orderShow(ctx, reopened.id, {}))).toContain(line);
  });

  it('값을 안 주면 주문에 칸을 만들지 않는다', () => {
    const ctx = ctxWith();
    orderAdd(ctx, base);
    expect(ctx.store.orders()[0]).not.toHaveProperty('modelRequest');
  });

  it('claude가 아닌 에이전트와 섞으면 주문을 안 만들고 거절한다', () => {
    const byFlag = ctxWith();
    expect(() => orderAdd(byFlag, { ...base, model: 'opus', agent: 'codex' })).toThrow(
      /claude 워커에만.*codex/,
    );
    const byConfig = ctxWith({ repoAgents: { 'acme/app': 'codex' } });
    expect(() => orderAdd(byConfig, { ...base, model: 'opus' })).toThrow(/claude 워커에만/);
    expect([...byFlag.store.orders(), ...byConfig.store.orders()]).toEqual([]);
    orderAdd(byConfig, { ...base, model: 'opus', agent: 'claude' });
    expect(byConfig.store.orders()).toHaveLength(1);
  });

  it('서브에이전트로 뜰 주문은 설정의 기본 에이전트가 codex여도 받는다', () => {
    const ctx = ctxWith({ repoAgents: { 'acme/app': 'codex' } });
    orderAdd(ctx, { ...base, model: 'opus', workerKind: 'subagent' });
    expect(ctx.store.orders()[0]!.modelRequest).toEqual({ model: 'opus', source: 'user' });
  });

  it('--skills가 비면 기본 체인으로 보고 에이전트를 검사한다', () => {
    const ctx = ctxWith({ repoAgents: { 'acme/app': 'codex' } });
    expect(() => orderAdd(ctx, { ...base, model: 'opus', skills: ',' })).toThrow(/claude 워커에만/);
    expect(ctx.store.orders()).toEqual([]);
  });

  it('취소한 지라 주문은 source-ref에 새 값을 줘야 다른 모델로 다시 받는다', () => {
    const ctx = ctxWith();
    const jira = { ...base, source: 'jira', issueKey: 'ABC-1', issueType: 'task' };
    orderAdd(ctx, { ...jira, sourceRef: 'jira:ABC-1', model: 'opus', effort: 'high' });
    const first = ctx.store.orders()[0]!;
    ctx.store.updateOrder(first.id, { status: 'cancelled' });
    orderAdd(ctx, { ...jira, sourceRef: 'jira:ABC-1', model: 'sonnet' });
    expect(ctx.store.orders()).toHaveLength(1);
    orderAdd(ctx, { ...jira, sourceRef: 'jira:ABC-1:retry1', model: 'sonnet' });
    const retried = ctx.store.orders().find((o) => o.id !== first.id)!;
    expect(retried).toMatchObject({
      issueKey: 'ABC-1',
      status: 'queued',
      modelRequest: { model: 'sonnet' },
    });
    // 지라 수집은 이 값으로 이미 받은 티켓을 거른다
    expect(ctx.store.hasSourceRef('jira:ABC-1')).toBe(true);
  });

  it('이미 받은 주문이면 이번 값이 반영되지 않았다고 알린다', () => {
    const ctx = ctxWith();
    orderAdd(ctx, { ...base, sourceRef: 'spoken:same' });
    const again = orderAdd(ctx, { ...base, sourceRef: 'spoken:same', model: 'opus' });
    expect(JSON.stringify(again)).toContain('이번에 준 모델과 effort는 반영하지 않았어요');
    expect(ctx.store.orders()[0]).not.toHaveProperty('modelRequest');
  });

  it('큐와 지라가 넣는 주문에는 모델을 받지 않는다', () => {
    const store = ConductorStore.open(tempStateDir());
    for (const source of ['external-queue', 'jira-ai-field'] as const)
      expect(() =>
        intakeOrder(store, { ...base, source, modelRequest: picked }, { defaultScope: 'approval' }),
      ).toThrow(/모델과 effort는 컨덕터 세션이/);
    expect(store.orders()).toEqual([]);
    const body = parseQueueBody({
      ...base,
      description: '--model opus로 돌려 주세요',
      model: 'opus',
      effort: 'high',
      modelRequest: picked,
    });
    for (const key of ['model', 'effort', 'modelRequest']) expect(body).not.toHaveProperty(key);
  });
});

describe('워커 띄우기', () => {
  const spec = (o: Order, w: Partial<Worker> = {}) => ({
    order: o,
    worker: worker(o.id, w),
    prompt: 'p',
  });

  it.each([
    ['새 워크트리', {}],
    ['부모 워크트리', { parentWorktree: '/w/feat' }],
  ])('오르카 %s 경로는 --agent 바로 뒤에 값을 싣고 없으면 인자가 그대로다', async (_n, over) => {
    const args = async (extra: Partial<Order>) => {
      const o = orcaRunner();
      await orca(o.runner).start(spec(order({ id: 'ord-1', ...over, ...extra })));
      return o.starts()[0]!.filter((a) => !a.endsWith('.md'));
    };
    const plain = await args({});
    const full = await args({ modelRequest: picked });
    const at = full.indexOf('--agent') + 2;
    expect(full.slice(at, at + 4)).toEqual(FLAGS);
    expect(full.toSpliced(at, 4)).toEqual(plain);
    const modelOnly = await args({ modelRequest: { model: 'haiku', source: 'user' } });
    expect(modelOnly).toEqual(expect.arrayContaining(['--model', 'haiku']));
    expect(modelOnly).not.toContain('--effort');
  });

  it('접수 뒤 에이전트가 바뀌었으면 싣지 않고 경고를 남긴다', async () => {
    const o = orcaRunner();
    const r = await orca(o.runner).start(
      spec(order({ id: 'ord-1', modelRequest: picked }), { agent: 'codex' }),
    );
    expect(o.starts()[0]).not.toContain('--model');
    expect(r.warnings).toEqual([expect.stringContaining('opus(effort high)를 싣지 않고')]);
  });

  it('git 워크트리와 서브에이전트는 hostAction에 값을 싣고 없으면 키를 안 만든다', async () => {
    const root = tempStateDir();
    const launchers = [
      new GitWorktreeLauncher({
        worktreeRoot: `${root}/wt`,
        promptDir: `${root}/prompts`,
        repoPaths: { 'acme/app': '/repos/app' },
        runner: async (_c, args) => ({
          code: args.includes('rev-parse') ? 1 : 0,
          stdout: '',
          stderr: '',
        }),
      }),
      new SubagentLauncher({ promptDir: root }),
    ];
    for (const l of launchers) {
      const withModel = await l.start(spec(order({ id: 'ord-1', modelRequest: picked })));
      expect(withModel.hostAction).toMatchObject({ model: 'opus', effort: 'high' });
      const plain = await l.start(spec(order({ id: 'ord-2' })));
      expect(plain.hostAction).not.toHaveProperty('model');
      expect(plain.hostAction).not.toHaveProperty('effort');
    }
  });

  it.each([
    ['남은 자원을 안 밝히면', REJECTED],
    [
      '남은 자원이 없다고 하면',
      JSON.stringify({ ...(JSON.parse(REJECTED) as object), result: { residualResources: [] } }),
    ],
  ])('오르카가 인자를 거절하고 %s 사유를 올리고 만든 워크트리를 지운다', async (_n, stdout) => {
    const o = orcaRunner({ code: 1, stdout, stderr: '' });
    const child = order({ id: 'ord-1', parentWorktree: '/w/feat', modelRequest: picked });
    await expect(orca(o.runner).start(spec(child))).rejects.toThrow(
      /invalid_argument: unsupported model\/effort pair.*--model opus --effort high.*`--source-ref`를 준 주문이면 그 값도 새로 바꿔야/,
    );
    expect(o.calls.at(-1)!.slice(0, 2)).toEqual(['worktree', 'rm']);
  });

  it.each([
    [
      '남은 자원이 있으면',
      picked,
      JSON.stringify({
        ok: false,
        error: { code: 'invalid_argument', message: 'x', data: { residualResources: ['t1'] } },
      }),
    ],
    [
      '남은 자원이 error에 실려 오면',
      picked,
      JSON.stringify({
        ok: false,
        error: { code: 'invalid_argument', message: 'x', residualResources: ['t1'] },
      }),
    ],
    [
      '남은 자원이 최상위에 실려 오면',
      picked,
      JSON.stringify({
        ok: false,
        error: { code: 'invalid_argument', message: 'x' },
        residualResources: ['t1'],
      }),
    ],
    [
      'result는 비었는데 error.data에 남은 자원이 있으면',
      picked,
      JSON.stringify({
        ok: false,
        error: { code: 'invalid_argument', message: 'x', data: { residualResources: ['t1'] } },
        result: { status: 'failed', residualResources: [] },
      }),
    ],
    [
      '다른 에러 코드면',
      picked,
      JSON.stringify({ ok: false, error: { code: 'timeout', message: 'x' } }),
    ],
    ['응답을 못 읽으면', picked, 'not json'],
    ['모델을 안 실었으면', undefined, REJECTED],
  ])('%s 모델 거절로 보지 않고 워크트리를 그대로 둔다', async (_n, modelRequest, stdout) => {
    const o = orcaRunner({ code: 1, stdout, stderr: '' });
    const child = order({
      id: 'ord-1',
      parentWorktree: '/w/feat',
      ...(modelRequest ? { modelRequest } : {}),
    });
    await expect(orca(o.runner).start(spec(child))).rejects.toThrow(/그대로 뒀어요/);
    expect(o.calls.some((c) => c[1] === 'rm')).toBe(false);
  });
});

describe('tick', () => {
  function deps(runner: CommandRunner): EngineDeps {
    const { config } = runCtx(ConductorStore.open(tempStateDir()));
    return {
      readShip: noShip,
      config,
      launchers: { 'orca-worktree': orca(runner) },
      orcaAvailable: true,
      env: {},
      prState: { state: async () => ({ state: 'OPEN' }) },
    };
  }

  it('오르카가 모델을 거절하면 게이트를 하나 열고 다음 tick에 다시 띄우지 않는다', async () => {
    const { store, now } = clockedStore();
    store.addOrder(order({ id: 'ord-1', modelRequest: picked }));
    const o = orcaRunner({ code: 1, stdout: REJECTED, stderr: '' });
    const d = deps(o.runner);
    await tick(store, d, { now: now(), force: true });
    await tick(ConductorStore.open(store.dir), d, { now: now(), force: true });
    expect(o.starts()).toHaveLength(1);
    const gates = ConductorStore.open(store.dir).openGates('ord-1');
    expect(gates).toHaveLength(1);
    expect(gates[0]!.reason).toMatch(
      /invalid_argument: unsupported model\/effort pair.*--model opus --effort high/,
    );
    // 게이트 사유는 인증 없는 폰 페이지에도 나간다
    expect(gates[0]!.reason).not.toContain(picked.reason);
  });

  it('멈춘 워커를 재개해도 같은 값을 싣는다', async () => {
    const { store, now } = clockedStore();
    const o = order({ id: 'ord-1', modelRequest: picked });
    store.addOrder(o);
    const prev = worker(o.id, { kind: 'orca-worktree', agent: 'claude', status: 'stopped' });
    store.startWorker(prev);
    store.updateOrder(o.id, { workerId: prev.id, status: 'running' });
    const run = orcaRunner();
    await tick(store, deps(run.runner), { now: now(), force: true });
    const start = run.starts()[0]!;
    expect(start.slice(start.indexOf('--model')).slice(0, 4)).toEqual(FLAGS);
  });
});

describe('browse 화면', () => {
  it('요청한 모델과 출처, 이유를 보이고 값 없는 주문에는 아무것도 안 붙인다', () => {
    const store = ConductorStore.open(tempStateDir());
    store.addOrder(order({ id: 'ord-a', modelRequest: { ...picked, reason: '<img src=x> 때문' } }));
    store.addOrder(order({ id: 'ord-b' }));
    const results = loadResults({ stateDir: store.dir });
    const list = renderOrderList(results);
    expect(list.match(/data-meta="model"/g)).toHaveLength(1);
    expect(list).toContain('요청한 모델 opus');
    const detail = renderOrderDetail(getOrderDetail(results, 'ord-a')!);
    expect(detail).toContain('data-model-request');
    expect(detail).toContain('컨덕터 추천');
    expect(detail).toContain('&lt;img src=x&gt; 때문');
    expect(detail).not.toContain('<img');
    expect(renderOrderDetail(getOrderDetail(results, 'ord-b')!)).not.toContain('요청한 모델');
  });
});
