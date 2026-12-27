import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  conductorBotChatDecideCommand,
  conductorBotDeployRequestCommand,
} from '../../../src/cli/commands/conductor.js';
import { BOT_POLICY_FILE } from '#conductor/conductor/bot-approval.js';
import { changeBotOwner } from '#conductor/conductor/bot-owner.js';
import {
  deployApprovalProblem,
  resolveDeployEnvironment,
} from '#conductor/conductor/deploy-request.js';
import {
  inboxDirOf,
  recordGateDelivery,
  tick,
  writeReport,
  type EngineDeps,
} from '#conductor/conductor/engine.js';
import { resolveGate } from '#conductor/conductor/gates.js';
import type { DeploySignal, JiraClient } from '#conductor/conductor/jira.js';
import type { Launcher, LaunchSpec } from '#conductor/conductor/launcher.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import type { Order } from '#conductor/conductor/types.js';
import { loadConfig } from '#core/core/config.js';
import {
  cleanupStateDirs,
  noShip,
  order,
  tempStateDir,
} from '../../../packages/conductor/tests/unit/conductor/fixtures.js';

// 등록된 운영 채팅이 머지된 수정 주문의 dev, stage 배포를 요청하고 승인하면 배포 주문이 한 번 생기고
// 배포 워커가 같은 범위를 다시 묻지 않는지, 배포 성공 증빙이 있을 때만 하위 버그가 In-QA로 가는지 본다.
// 상태 저장소는 테스트마다 새 임시 디렉토리이고 GitHub, Orca, 지라, 배포 워커는 모두 가짜다

const owner = { botId: 'ops-bot', name: 'Conductor', chatId: 'ops-home' };
const repo = 'acme/app';
const pr = `${repo}#42`;
const commit = 'c'.repeat(40);
const deployUrl = 'https://github.com/acme/app/actions/runs/7';
let lines: string[];
let prFile: string;

function executable(path: string, body: string) {
  writeFileSync(path, `#!/bin/sh\nset -eu\n${body}\n`);
  chmodSync(path, 0o700);
}

function fakeOrca() {
  const dir = tempStateDir();
  const exe = join(dir, 'orca');
  const chats = {
    ok: true,
    result: { bot: owner.name, chats: [{ id: owner.chatId, self: true, closed: false }] },
  };
  const roster = {
    ok: true,
    result: { bots: [{ id: owner.botId, name: owner.name, paused: false }] },
  };
  executable(
    exe,
    `case "$2" in
chats) echo '${JSON.stringify(chats)}' ;;
list) echo '${JSON.stringify(roster)}' ;;
*) exit 1 ;;
esac`,
  );
  vi.stubEnv('ORCA_CLI_COMMAND', exe);
  vi.stubEnv('ORCA_AGENT_SESSION_ID', 'mock-session-id');
}

/** PR 상태는 파일로 둬서 테스트 중에 머지 여부를 바꾼다 */
function fakeGh() {
  const bin = tempStateDir();
  prFile = join(bin, 'pr.json');
  setPr('MERGED');
  executable(join(bin, 'gh'), `cat '${prFile}'`);
  vi.stubEnv('PATH', `${bin}:${process.env['PATH'] ?? ''}`);
}

function setPr(state: string, oid: string | null = commit) {
  writeFileSync(prFile, JSON.stringify({ state, mergeCommit: oid ? { oid } : null }));
}

function fixture(over: Partial<Order> = {}) {
  const store = ConductorStore.open(tempStateDir());
  const target = order({
    repo,
    prRef: pr,
    status: 'merged',
    // 배포 대기 상한을 넘기지 않게 방금 머지한 주문으로 둔다
    mergedAt: new Date().toISOString(),
    issueKey: 'APP-1',
    issueType: 'sub-bug',
    jiraStatus: 'PR',
    ...over,
  });
  store.addOrder(target);
  writeFileSync(
    join(store.dir, BOT_POLICY_FILE),
    JSON.stringify({ defaultApprovalPolicy: 'trusted-chat' }),
  );
  changeBotOwner(store.dir, undefined, owner);
  return { store, target, opts: { stateDir: store.dir } };
}

const last = () => JSON.parse(lines.at(-1)!);

async function request(
  opts: { stateDir: string },
  over: Partial<Parameters<typeof conductorBotDeployRequestCommand>[0]> = {},
  target?: string,
) {
  await conductorBotDeployRequestCommand({
    ...opts,
    repo,
    target: target ?? '',
    app: 'android-pad',
    env: 'dev',
    ...over,
  });
  return last();
}

function fakeLauncher() {
  const started: LaunchSpec[] = [];
  const launcher: Launcher = {
    kind: 'git-worktree',
    start: async (spec) => {
      started.push(spec);
      return { handle: `h-${spec.worker.id}` };
    },
    send: async () => undefined,
    release: async () => undefined,
  };
  return { launcher, started };
}

function engineDeps() {
  const git = fakeLauncher();
  const moves: { key: string; to: string }[] = [];
  const jira: JiraClient = {
    transition: async (key, to) => void moves.push({ key, to }),
  };
  const signals = new Map<string, DeploySignal>();
  const config = {
    ...loadConfig().conductor,
    workerLimits: { lookup: 5, review: 5, work: 5 },
    accounts: {},
    repoPaths: {},
  };
  const deps: EngineDeps = {
    readShip: noShip,
    config,
    launchers: { 'git-worktree': git.launcher },
    orcaAvailable: false,
    env: {},
    prState: { state: async () => ({ state: 'MERGED' }) },
    jira,
    deploy: {
      status: async (o) => signals.get(o.id) ?? { status: 'pending' },
      record: (id, s) => void signals.set(id, s),
    },
  };
  return { deps, git, moves, signals };
}

function workerReport(store: ConductorStore, d: EngineDeps, raw: Record<string, unknown>) {
  writeReport(inboxDirOf(store, d), { summary: '진행 중이에요', refs: [], ...raw }, 2000);
}

/** 요청부터 채팅 승인, 배포 주문 접수까지 한 번에 돌린다 */
async function approvedDeploy(env = 'dev') {
  const fx = fixture();
  const opened = await request(fx.opts, { env }, fx.target.id);
  await conductorBotChatDecideCommand({ ...fx.opts, message: `${opened.gateId} 승인해줘` });
  const decided = last();
  const e = engineDeps();
  fx.store.reload();
  const r = await tick(fx.store, e.deps, { force: true });
  const deployOrder = fx.store
    .orders()
    .find((o) => o.deploys?.includes(fx.target.id) && o.deployApproval?.gateId === opened.gateId)!;
  return { ...fx, ...e, opened, decided, firstTick: r, deployOrder };
}

beforeEach(() => {
  lines = [];
  vi.stubEnv('GESTALT_CONDUCTOR_WORKER_ID', undefined);
  vi.spyOn(console, 'log').mockImplementation((v: unknown) => void lines.push(String(v)));
  vi.spyOn(console, 'error').mockImplementation((v: unknown) => void lines.push(String(v)));
  vi.spyOn(process, 'exit').mockImplementation(((code: number) => {
    throw new Error(`exit ${code}`);
  }) as never);
  fakeOrca();
  fakeGh();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  cleanupStateDirs();
});

describe('배포 환경 정하기', () => {
  it.each([
    [{ env: 'dev', issueEnv: 'STAGE' }, 'dev', 'request'],
    [{ env: ' Stage ' }, 'stage', 'request'],
    [{ issueEnv: 'ALPHA(DEV)', parentQaStage: 'BETA(STAGE)' }, 'dev', 'issue'],
    [{ issueEnv: '  ', parentQaStage: 'ALPHA(DEV)' }, 'dev', 'parent-qa-stage'],
    [{ parentQaStage: 'beta (stage)' }, 'stage', 'parent-qa-stage'],
  ])('%j면 %s로 정한다', (input, environment, source) => {
    expect(resolveDeployEnvironment(input)).toEqual({ kind: 'resolved', environment, source });
  });

  it.each([
    [{}],
    [{ parentQaStage: 'QA완료' }],
    [{ issueEnv: '알 수 없음', parentQaStage: 'ALPHA(DEV)' }],
  ])('%j면 묻는다', (input) => {
    expect(resolveDeployEnvironment(input)).toMatchObject({ kind: 'question' });
  });

  it.each([[{ env: 'prod' }], [{ issueEnv: 'PRODUCTION' }], [{ env: 'qa' }]])(
    '%j는 받지 않는다',
    (input) => {
      expect(() => resolveDeployEnvironment(input)).toThrow();
    },
  );
});

describe('운영 채팅의 배포 요청 접수', () => {
  it('등록된 홈에서 요청하면 범위를 고정한 게이트를 열고 채팅 승인 안내를 낸다', async () => {
    const { store, target, opts } = fixture();
    const out = await request(opts, {}, target.id);
    expect(out).toMatchObject({
      status: 'opened',
      reused: false,
      scope: {
        repo,
        target: target.id,
        app: 'android-pad',
        environment: 'dev',
        environmentSource: 'request',
        prRef: pr,
        commit,
      },
      offer: { type: 'deploy-request', commands: [`${out.gateId} 승인해줘`] },
    });
    store.reload();
    expect(store.snapshot.gates[out.gateId]).toMatchObject({
      type: 'deploy-request',
      status: 'open',
      payload: { target: target.id, environment: 'dev', commit, issueKey: 'APP-1' },
    });
    expect(store.snapshot.gates[out.gateId]?.orderId).toBeUndefined();
  });

  it('다른 채팅이 운영권을 가지면 받지 않는다', async () => {
    const { store, target, opts } = fixture();
    changeBotOwner(store.dir, owner.chatId, { ...owner, chatId: 'other-home' });
    await expect(request(opts, {}, target.id)).rejects.toThrow('exit 1');
    store.reload();
    expect(Object.values(store.snapshot.gates)).toEqual([]);
  });

  it('워커 세션에서 부르면 받지 않는다', async () => {
    const { store, target, opts } = fixture();
    vi.stubEnv('GESTALT_CONDUCTOR_WORKER_ID', 'wrk-1');
    await expect(request(opts, {}, target.id)).rejects.toThrow('exit 1');
    store.reload();
    expect(Object.values(store.snapshot.gates)).toEqual([]);
  });

  it.each([
    ['다른 레포', { repo: 'acme/other' }],
    ['운영 환경', { env: 'prod' }],
    ['모르는 환경', { env: 'qa' }],
    ['앱 이름 꼴', { app: '../x' }],
  ])('%s 요청은 거절한다', async (_, over) => {
    const { store, target, opts } = fixture();
    await expect(request(opts, over, target.id)).rejects.toThrow('exit 1');
    store.reload();
    expect(Object.values(store.snapshot.gates)).toEqual([]);
  });

  it('없는 대상이나 배포 주문을 대상으로 넣으면 거절한다', async () => {
    const { store, opts } = fixture();
    await expect(request(opts, {}, 'ord-missing')).rejects.toThrow('exit 1');
    const deployOrder = order({ repo, deploys: ['ord-x'], status: 'merged', mergedAt: 'x' });
    store.addOrder(deployOrder);
    await expect(request(opts, {}, deployOrder.id)).rejects.toThrow('exit 1');
  });

  it.each([
    [
      '컨덕터가 머지를 확인하지 않은 주문',
      { status: 'waiting-gate' as const, mergedAt: undefined },
    ],
    ['PR이 없는 주문', { prRef: undefined }],
  ])('%s는 게이트를 열지 않고 막는다', async (_, over) => {
    const { store, target, opts } = fixture(over);
    const out = await request(opts, {}, target.id);
    expect(out).toMatchObject({ status: 'blocked' });
    store.reload();
    expect(Object.values(store.snapshot.gates)).toEqual([]);
  });

  it('GitHub에서 머지된 PR로 확인되지 않으면 막는다', async () => {
    const { store, target, opts } = fixture();
    setPr('OPEN', null);
    expect(await request(opts, {}, target.id)).toMatchObject({
      status: 'blocked',
      reason: 'not-merged',
    });
    store.reload();
    expect(Object.values(store.snapshot.gates)).toEqual([]);
  });

  it('요청에 환경이 없으면 하위 버그 환경, 그다음 상위 QA진행단계로 정하고 못 정하면 묻는다', async () => {
    const { store, target, opts } = fixture();
    const fromParent = await request(
      opts,
      { env: undefined, issueEnv: '', parentQaStage: 'BETA(STAGE)' },
      target.id,
    );
    expect(fromParent.scope).toMatchObject({
      environment: 'stage',
      environmentSource: 'parent-qa-stage',
    });
    const question = await request(opts, { env: undefined, app: 'ios-pad' }, target.id);
    expect(question).toMatchObject({ status: 'needs-environment' });
    expect(question.question).toContain('dev와 stage 중');
    store.reload();
    expect(Object.values(store.snapshot.gates)).toHaveLength(1);
  });

  it('같은 범위로 다시 요청하면 같은 게이트와 안내를 돌려준다', async () => {
    const { store, target, opts } = fixture();
    const first = await request(opts, {}, target.id);
    const again = await request(opts, { env: 'ALPHA(DEV)' }, target.id);
    expect(again).toMatchObject({
      status: 'opened',
      reused: true,
      gateId: first.gateId,
      offer: { offerId: first.offer.offerId, reused: true },
    });
    store.reload();
    expect(Object.values(store.snapshot.gates)).toHaveLength(1);
  });

  it('승인 대상이 바뀐 요청은 앞 게이트를 닫아 옛 안내로 승인하지 못하게 한다', async () => {
    const { store, target, opts } = fixture();
    const dev = await request(opts, {}, target.id);
    const stage = await request(opts, { env: 'stage' }, target.id);
    expect(stage).toMatchObject({ status: 'opened', superseded: [dev.gateId] });
    await conductorBotChatDecideCommand({ ...opts, message: `${dev.gateId} 승인해줘` });
    expect(last()).toMatchObject({ alreadyResolved: true, decision: 'superseded' });
    store.reload();
    expect(store.snapshot.gates[stage.gateId]?.status).toBe('open');
    // 다른 앱은 별개 배포라 닫지 않는다
    await request(opts, { app: 'ios-pad' }, target.id);
    store.reload();
    expect(store.snapshot.gates[stage.gateId]?.status).toBe('open');
  });
});

describe('승인 뒤 배포 주문', () => {
  it('채팅 승인 한 번으로 배포 주문이 하나 생기고 같은 요청은 다시 묻지 않는다', async () => {
    const { store, target, opts, opened, decided, deployOrder, deps, firstTick } =
      await approvedDeploy();
    expect(decided).toMatchObject({
      decision: 'approved',
      via: { kind: 'trusted-chat', offerId: opened.offer.offerId },
      deliveryPending: true,
    });
    expect(firstTick.created).toContain(deployOrder.id);
    expect(deployOrder).toMatchObject({
      repo,
      scope: 'approval',
      skillChain: ['solve'],
      deploys: [target.id],
      deployApproval: {
        gateId: opened.gateId,
        decisionId: decided.decisionId,
        target: target.id,
        app: 'android-pad',
        environment: 'dev',
        prRef: pr,
        commit,
        issueKey: 'APP-1',
      },
    });
    expect(store.snapshot.gates[opened.gateId]).toMatchObject({
      deliveryOutcome: 'delivered',
      deliveryDetail: `배포 주문 ${deployOrder.id}`,
    });

    await tick(store, deps, { force: true });
    expect(store.orders().filter((o) => o.deploys?.length)).toHaveLength(1);

    const dup = await request(opts, {}, target.id);
    expect(dup).toMatchObject({
      status: 'duplicate',
      gateId: opened.gateId,
      deployOrderId: deployOrder.id,
    });
    await conductorBotChatDecideCommand({ ...opts, message: `${opened.gateId} 승인해줘` });
    expect(last()).toMatchObject({
      alreadyResolved: true,
      decisionId: decided.decisionId,
      deliveryId: decided.deliveryId,
    });
  });

  it('배포 워커에 승인 범위를 싣고 그 범위의 배포 시작은 사람에게 다시 묻지 않는다', async () => {
    const { store, deps, git, deployOrder } = await approvedDeploy();
    const spec = git.started.find((s) => s.worker.orderId === deployOrder.id)!;
    expect(spec.prompt).toContain('운영 채팅에서 승인한 배포 범위다');
    expect(spec.prompt).toContain('--need-step deploy-approved');
    const workerId = store.order(deployOrder.id)!.workerId!;
    workerReport(store, deps, {
      workerId,
      status: 'needs',
      need: {
        kind: 'simple-approval',
        detail: 'android-pad dev 배포 시작',
        step: 'deploy-approved',
      },
    });
    await tick(store, deps, { force: true });
    expect(store.snapshot.bypasses).toEqual([
      expect.objectContaining({ orderId: deployOrder.id, step: 'deploy-approved' }),
    ]);
    expect(store.openGates(deployOrder.id)).toEqual([]);
  });

  it('승인 범위가 없는 주문의 deploy-approved 단계 값은 사람에게 올린다', async () => {
    const { store, deps } = await approvedDeploy();
    const plain = order({ repo, skillChain: ['solve'], scope: 'approval' });
    store.addOrder(plain);
    await tick(store, deps, { force: true });
    workerReport(store, deps, {
      workerId: store.order(plain.id)!.workerId!,
      status: 'needs',
      need: { kind: 'simple-approval', detail: '배포', step: 'deploy-approved' },
    });
    await tick(store, deps, { force: true });
    expect(store.openGates(plain.id)).toEqual([expect.objectContaining({ type: 'no-procedure' })]);
  });

  it('배포 성공 주소와 함께 끝나면 대상에 성공을 남기고 하위 버그를 In-QA로 옮긴다', async () => {
    const { store, target, deps, deployOrder, signals, moves } = await approvedDeploy();
    workerReport(store, deps, {
      workerId: store.order(deployOrder.id)!.workerId!,
      status: 'done',
      summary: '배포했어요',
      deployRef: deployUrl,
    });
    await tick(store, deps, { force: true });
    expect(signals.get(target.id)).toEqual({
      status: 'success',
      ref: deployUrl,
      environment: 'dev',
      at: store.order(deployOrder.id)!.deployResult!.at,
    });
    expect(moves).toContainEqual({ key: 'APP-1', to: 'In-QA' });
    expect(store.order(target.id)).toMatchObject({ status: 'done', jiraStatus: 'In-QA' });
  });

  it('배포 실패면 대상에 아무것도 남기지 않고 지라도 그대로 둔다', async () => {
    const { store, target, deps, deployOrder, signals, moves } = await approvedDeploy();
    workerReport(store, deps, {
      workerId: store.order(deployOrder.id)!.workerId!,
      status: 'failed',
      summary: '배포 실패',
    });
    await tick(store, deps, { force: true });
    expect(signals.has(target.id)).toBe(false);
    expect(moves).not.toContainEqual({ key: 'APP-1', to: 'In-QA' });
    expect(store.order(target.id)).toMatchObject({ status: 'merged', jiraStatus: 'PR' });
  });

  it('배포 실행 주소 없이 끝나면 성공으로 보지 않는다', async () => {
    const { store, target, deps, deployOrder, signals, moves } = await approvedDeploy();
    workerReport(store, deps, {
      workerId: store.order(deployOrder.id)!.workerId!,
      status: 'done',
      summary: '배포했어요',
    });
    const r = await tick(store, deps, { force: true });
    expect(signals.has(target.id)).toBe(false);
    expect(moves).not.toContainEqual({ key: 'APP-1', to: 'In-QA' });
    expect(r.warnings).toEqual(expect.arrayContaining([expect.stringContaining('--deploy-ref')]));
  });

  it('승인 뒤 대상이 머지된 상태가 아니면 배포 주문을 만들지 않고 새 결정을 요구한다', async () => {
    const { store, target, opts } = fixture();
    const opened = await request(opts, {}, target.id);
    await conductorBotChatDecideCommand({ ...opts, message: `${opened.gateId} 승인해줘` });
    store.reload();
    store.updateOrder(target.id, { status: 'cancelled' });
    const { deps } = engineDeps();
    const r = await tick(store, deps, { force: true });
    expect(store.orders().filter((o) => o.deploys?.length)).toEqual([]);
    expect(store.snapshot.gates[opened.gateId]?.deliveryOutcome).toBe('superseded');
    expect(r.warnings).toEqual(
      expect.arrayContaining([expect.stringContaining('머지된 상태가 아니에요')]),
    );
  });

  it('터미널에서 승인한 배포 요청도 같은 출처로 배포 주문을 한 번 만든다', async () => {
    const { store, target, opts } = fixture();
    const opened = await request(opts, {}, target.id);
    store.reload();
    resolveGate(store, opened.gateId, 'approved');
    const { deps } = engineDeps();
    await tick(store, deps, { force: true });
    await tick(store, deps, { force: true });
    const made = store.orders().filter((o) => o.deploys?.includes(target.id));
    expect(made).toHaveLength(1);
    expect(made[0]?.deployApproval).toMatchObject({ gateId: opened.gateId, environment: 'dev' });
  });

  it('터미널 승인 뒤 대상이 머지 상태가 아니면 한 번만 경고하고 같은 범위를 다시 요청받는다', async () => {
    const { store, target, opts } = fixture();
    const opened = await request(opts, {}, target.id);
    store.reload();
    resolveGate(store, opened.gateId, 'approved');
    store.updateOrder(target.id, { status: 'cancelled' });
    const { deps } = engineDeps();
    const first = await tick(store, deps, { force: true });
    const second = await tick(store, deps, { force: true });
    expect(store.snapshot.gates[opened.gateId]?.deliveryOutcome).toBe('superseded');
    expect(first.warnings.filter((w) => w.includes(opened.gateId))).toHaveLength(1);
    expect(second.warnings.filter((w) => w.includes(opened.gateId))).toEqual([]);
    store.updateOrder(target.id, { status: 'merged' });
    const again = await request(opts, {}, target.id);
    expect(again).toMatchObject({ status: 'opened', reused: false });
  });

  it.each([
    ['failed로 끝난', { status: 'failed', summary: '배포 실패' }],
    ['실행 주소 없이 끝난', { status: 'done', summary: '배포했어요' }],
  ])('배포 주문이 %s 뒤에는 같은 범위를 다시 요청받는다', async (_, result) => {
    const { store, target, opts, deps, deployOrder, opened } = await approvedDeploy();
    workerReport(store, deps, { workerId: store.order(deployOrder.id)!.workerId!, ...result });
    await tick(store, deps, { force: true });
    const again = await request(opts, {}, target.id);
    expect(again).toMatchObject({ status: 'opened', reused: false });
    expect(again.gateId).not.toBe(opened.gateId);
  });

  it('전달까지 끝난 승인의 배포 주문이 사라지면 같은 범위를 다시 요청받는다', async () => {
    const { store, target, opts, deployOrder, opened } = await approvedDeploy();
    const workerId = store.order(deployOrder.id)!.workerId!;
    store.updateWorker(workerId, { status: 'released' });
    store.updateOrder(deployOrder.id, { status: 'done' });
    store.removeOrder(deployOrder.id);
    const again = await request(opts, {}, target.id);
    expect(again).toMatchObject({ status: 'opened', reused: false });
    expect(again.gateId).not.toBe(opened.gateId);
  });

  it('같은 범위를 새로 승인했으면 옛 배포 주문의 배포 시작은 옛 승인으로 넘기지 않는다', async () => {
    const { store, target, opts, deps, deployOrder } = await approvedDeploy();
    workerReport(store, deps, {
      workerId: store.order(deployOrder.id)!.workerId!,
      status: 'failed',
      summary: '배포 실패',
    });
    await tick(store, deps, { force: true });
    const again = await request(opts, {}, target.id);
    await conductorBotChatDecideCommand({ ...opts, message: `${again.gateId} 승인해줘` });
    store.reload();
    expect(deployApprovalProblem(store, store.order(deployOrder.id))).toContain(again.gateId);
    recordGateDelivery(store, again.gateId, 'superseded', '대상이 바뀌었어요');
    expect(deployApprovalProblem(store, store.order(deployOrder.id))).toBeUndefined();
  });

  it('승인만 나고 배포 주문이 아직 없는 옛 범위는 새 요청이 대신해 주문을 만들지 않는다', async () => {
    const { store, target, opts } = fixture();
    const dev = await request(opts, {}, target.id);
    store.reload();
    resolveGate(store, dev.gateId, 'approved');
    const stage = await request(opts, { env: 'stage' }, target.id);
    expect(stage).toMatchObject({ status: 'opened', superseded: [dev.gateId] });
    store.reload();
    expect(store.snapshot.gates[dev.gateId]?.deliveryOutcome).toBe('superseded');
    const { deps } = engineDeps();
    await tick(store, deps, { force: true });
    expect(store.orders().filter((o) => o.deploys?.length)).toEqual([]);
  });

  it('base 브랜치만 다른 요청은 다른 범위라 새 게이트를 연다', async () => {
    const { target, opts } = fixture();
    const first = await request(opts, {}, target.id);
    const other = await request(opts, { baseBranch: 'release/1.2' }, target.id);
    expect(other).toMatchObject({ status: 'opened', reused: false, superseded: [first.gateId] });
    expect(other.scope.baseBranch).toBe('release/1.2');
  });

  it('배포 주문이 생긴 뒤 게이트가 보관돼도 승인한 범위의 배포 시작을 다시 묻지 않는다', async () => {
    const { store, deps, deployOrder, opened } = await approvedDeploy();
    delete (store.snapshot.gates as Record<string, unknown>)[opened.gateId];
    workerReport(store, deps, {
      workerId: store.order(deployOrder.id)!.workerId!,
      status: 'needs',
      need: { kind: 'simple-approval', detail: '배포 시작', step: 'deploy-approved' },
    });
    await tick(store, deps, { force: true });
    expect(store.snapshot.bypasses).toEqual([
      expect.objectContaining({ orderId: deployOrder.id, step: 'deploy-approved' }),
    ]);
    expect(store.openGates(deployOrder.id)).toEqual([]);
  });

  /** 정산을 끝낸 대상에 승인한 배포 주문을 만들고 워커가 실행 주소와 함께 done을 보고한 상태 */
  async function settledDeploy() {
    const fx = fixture({ status: 'done' });
    const opened = await request(fx.opts, {}, fx.target.id);
    await conductorBotChatDecideCommand({ ...fx.opts, message: `${opened.gateId} 승인해줘` });
    fx.store.reload();
    const e = engineDeps();
    await tick(fx.store, e.deps, { force: true });
    const deployOrder = fx.store.orders().find((o) => o.deploys?.includes(fx.target.id))!;
    workerReport(fx.store, e.deps, {
      workerId: fx.store.order(deployOrder.id)!.workerId!,
      status: 'done',
      summary: '배포했어요',
      deployRef: deployUrl,
    });
    return { ...fx, ...e, opened, deployOrder };
  }

  it('배포 신호 없이 정산이 끝난 대상도 승인한 배포가 성공하면 하위 버그를 In-QA로 옮긴다', async () => {
    const { store, target, deps, moves, deployOrder } = await settledDeploy();
    const r = await tick(store, deps, { force: true });
    expect(r.deployTargets).toContainEqual({
      deployOrderId: deployOrder.id,
      orderId: target.id,
      outcome: 'recorded',
    });
    expect(moves).toContainEqual({ key: 'APP-1', to: 'In-QA' });
    expect(store.order(target.id)).toMatchObject({ status: 'done', jiraStatus: 'In-QA' });
  });

  it('정산이 끝난 대상에 배포 실패 신호가 있으면 지라를 옮기지 않는다', async () => {
    const { store, target, deps, moves, signals } = await settledDeploy();
    signals.set(target.id, { status: 'failed', ref: deployUrl });
    await tick(store, deps, { force: true });
    expect(moves.filter((m) => m.to === 'In-QA')).toEqual([]);
  });

  it('정산이 끝난 대상의 지라 전환이 실패하면 다음 tick에 다시 옮긴다', async () => {
    const { store, target, deps, moves, deployOrder } = await settledDeploy();
    const transition = deps.jira!.transition;
    deps.jira = { transition: async () => Promise.reject(new Error('지라 응답 없음')) };
    const first = await tick(store, deps, { force: true });
    expect(first.errors.some((e) => e.includes('지라 전환 실패'))).toBe(true);
    expect(store.order(deployOrder.id)?.deploysRecordedAt).toBeUndefined();
    deps.jira = { transition };
    await tick(store, deps, { force: true });
    expect(moves).toContainEqual({ key: 'APP-1', to: 'In-QA' });
    expect(store.order(target.id)?.jiraStatus).toBe('In-QA');
  });
});
