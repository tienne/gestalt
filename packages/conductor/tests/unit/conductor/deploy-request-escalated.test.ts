import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { writeDeploySignal } from '#conductor/conductor/adapters.js';
import { BOT_POLICY_FILE } from '#conductor/conductor/bot-approval.js';
import { changeBotOwner } from '#conductor/conductor/bot-owner.js';
import { chatDecide } from '#conductor/conductor/chat-approval.js';
import {
  requestDeploy,
  type DeployRequestOptions,
  type MergedPr,
} from '#conductor/conductor/deploy-request-command.js';
import { inboxDirOf, writeReport } from '#conductor/conductor/engine.js';
import { openOrReuse, resolveGate } from '#conductor/conductor/gates.js';
import type { DeploySignal, DeploySignalEnvironment } from '#conductor/conductor/jira.js';
import type { Gate, Order } from '#conductor/conductor/types.js';
import { owner, runCtx } from './bot-fixtures.js';
import { cleanupStateDirs } from './fixtures.js';
import { BOTH_ENVIRONMENTS, MIN, REPO, RUN1, RUN2, setup } from './post-deploy-fixtures.js';

afterEach(cleanupStateDirs);

const BOTH = { postDeployChecks: { environments: BOTH_ENVIRONMENTS } };
const TARGET = 'ord-a';
const COMMIT = 'a'.repeat(40);
const IN_QA = [{ key: 'APP-ord-a', to: 'In-QA' }];

type Setup = ReturnType<typeof chat>;

/** 운영 채팅의 승인을 채팅 문구로 받는 저장소. 배포 신호는 실제 파일로 읽고 쓴다 */
function chat() {
  const t = setup({ config: BOTH });
  writeFileSync(
    join(t.store.dir, BOT_POLICY_FILE),
    JSON.stringify({ defaultApprovalPolicy: 'trusted-chat' }),
  );
  changeBotOwner(t.store.dir, undefined, owner);
  return { ...t, ctx: runCtx(t.store) };
}

const target = (t: Setup) => t.store.order(TARGET)!;

const signal = (
  t: Setup,
  status: DeploySignal['status'],
  environment?: DeploySignalEnvironment,
  ref = RUN1,
) =>
  writeDeploySignal(t.deployDir, TARGET, {
    status,
    ref,
    ...(environment ? { environment, at: t.now().toISOString() } : {}),
  });

const breakFile = (t: Setup, name: string) => writeFileSync(join(t.deployDir, name), '{ 깨짐');

/** 머지된 주문의 배포가 실패해 정산이 게이트를 열고 escalated로 올린 상태 */
async function failedDeploy(t: Setup, environment?: DeploySignalEnvironment) {
  t.merged(TARGET);
  signal(t, 'failed', environment);
  await t.run();
  expect(target(t).status).toBe('escalated');
  return t.store.openGates(TARGET)[0]!;
}

const request = (
  t: Setup,
  over: Partial<DeployRequestOptions> = {},
  pr: MergedPr = { state: 'MERGED', commit: COMMIT },
) =>
  requestDeploy(
    t.ctx,
    owner,
    { repo: REPO, target: TARGET, app: 'web', env: 'stage', ...over },
    async () => pr,
  );

/** 요청이 열렸다고 확인하고 그 게이트를 돌려준다 */
async function opened(t: Setup) {
  const result = await request(t);
  expect(result).toMatchObject({ status: 'opened' });
  return result as Extract<typeof result, { status: 'opened' }>;
}

const approveInChat = (t: Setup, gateId: string) => chatDecide(t.ctx, owner, `${gateId} 승인해줘`);

const deployOrders = (t: Setup) => t.store.orders().filter((o) => o.deploys?.includes(TARGET));

function report(t: Setup, deployOrder: Order, raw: Record<string, unknown>) {
  writeReport(
    inboxDirOf(t.store, t.deps),
    {
      workerId: t.store.order(deployOrder.id)!.workerId!,
      summary: '진행 중이에요',
      refs: [],
      ...raw,
    },
    2000,
  );
}

const reportStart = (t: Setup, deployOrder: Order) =>
  report(t, deployOrder, {
    status: 'needs',
    need: { kind: 'simple-approval', detail: 'web stage 배포 시작', step: 'deploy-approved' },
  });

/** 승인한 배포 주문이 살아 있어 다시 요청해도 duplicate만 돌아온다. 그래서 게이트 승인으로 잇게 안내해야 한다 */
function expectStartGuidance(t: Setup, deployOrder: Order) {
  const { reason } = t.store.openGates(deployOrder.id)[0]!;
  expect(reason).toContain(`deploy report --order ${TARGET}`);
  expectResumeByApproval(reason);
}

function expectResumeByApproval(reason: string) {
  expect(reason).toContain('이 게이트를 승인하면');
  expect(reason).not.toContain('다시 요청해 주세요');
}

// 임시 레포를 만들고 확인 명령을 읽느라 git을 여러 번 띄워서 부하가 걸린 머신에서는 기본 5초를 넘긴다
describe('배포 실패로 escalated가 된 주문의 배포 요청', { timeout: 60_000 }, () => {
  it('dev 실패부터 stage 배포 성공과 게이트 승인까지 이어진다', async () => {
    const t = chat();
    const failure = await failedDeploy(t, 'dev');
    const before = target(t);

    const { gateId } = await opened(t);
    expect(target(t)).toEqual(before);
    await approveInChat(t, gateId);
    await t.after(MIN);

    const [deployOrder] = deployOrders(t);
    expect(deployOrder).toMatchObject({
      status: 'running',
      deployApproval: { gateId, environment: 'stage', target: TARGET },
    });
    expect(t.store.snapshot.gates[gateId]!.deliveryOutcome).toBe('delivered');

    reportStart(t, deployOrder!);
    await t.after(MIN);
    expect(t.store.snapshot.bypasses).toEqual([
      expect.objectContaining({ orderId: deployOrder!.id, step: 'deploy-approved' }),
    ]);
    expect(t.store.openGates(deployOrder!.id)).toEqual([]);
    expect(target(t)).toEqual(before);

    report(t, deployOrder!, { status: 'done', summary: '배포했어요', deployRef: RUN2 });
    const finished = await t.after(MIN);
    expect(finished.deployTargets).toEqual([
      { deployOrderId: deployOrder!.id, orderId: TARGET, outcome: 'recorded' },
    ]);
    expect(target(t)).toEqual(before);
    expect(t.moves).toEqual([]);
    expect(t.store.openGates().map((g) => g.id)).toEqual([failure.id]);

    resolveGate(t.store, failure.id, 'approved');
    expect(target(t).status).toBe('merged');
    await t.after(MIN);
    expect(t.moves).toEqual(IN_QA);
    expect(target(t).postDeploy?.stage).toMatchObject({ state: 'watching', ref: RUN2 });
    expect(target(t).postDeploy?.dev).toBeUndefined();
  });

  it('터미널에서 승인한 요청도 배포 주문을 한 번만 만든다', async () => {
    const t = chat();
    await failedDeploy(t, 'dev');
    const { gateId } = await opened(t);
    resolveGate(t.store, gateId, 'approved');

    await t.after(MIN);
    await t.after(MIN);

    expect(deployOrders(t)).toHaveLength(1);
    expect(t.store.snapshot.gates[gateId]!.deliveryOutcome).toBe('delivered');
  });

  it('배포 시작을 알리기 전에 대상이 escalated가 돼도 다시 묻지 않는다', async () => {
    const t = chat();
    t.merged(TARGET);
    const { gateId } = await opened(t);
    await approveInChat(t, gateId);
    await t.after(MIN);
    const [deployOrder] = deployOrders(t);
    expect(deployOrder!.status).toBe('running');

    signal(t, 'failed', 'dev');
    await t.after(MIN);
    expect(target(t).status).toBe('escalated');

    reportStart(t, deployOrder!);
    await t.after(MIN);
    expect(t.store.snapshot.bypasses).toEqual([
      expect.objectContaining({ orderId: deployOrder!.id, step: 'deploy-approved' }),
    ]);
    expect(t.store.openGates(deployOrder!.id)).toEqual([]);
  });

  it('배포 시작을 알리기 전에 stage 실패가 생기면 그 배포를 사람에게 올린다', async () => {
    const t = chat();
    await failedDeploy(t, 'dev');
    const { gateId } = await opened(t);
    await approveInChat(t, gateId);
    await t.after(MIN);
    const [deployOrder] = deployOrders(t);

    signal(t, 'failed', 'stage');
    reportStart(t, deployOrder!);
    await t.after(MIN);

    expect(t.store.snapshot.bypasses).toEqual([]);
    expect(t.store.openGates(deployOrder!.id)).toEqual([
      expect.objectContaining({ type: 'no-procedure' }),
    ]);
    expectStartGuidance(t, deployOrder!);
  });

  describe('게이트를 먼저 승인해 merged로 돌아갔다가 다시 escalated가 된 주문', () => {
    /** 첫 게이트를 승인하면 남아 있는 dev 실패를 정산이 다시 읽어 새 게이트를 연다 */
    async function reopened(t: Setup) {
      const first = await failedDeploy(t, 'dev');
      resolveGate(t.store, first.id, 'approved');
      expect(target(t).status).toBe('merged');
      await t.after(MIN);
      expect(target(t).status).toBe('escalated');
      const again = t.store.openGates(TARGET)[0]!;
      expect(again.id).not.toBe(first.id);
      return again;
    }

    it('다시 연 게이트를 안내하고 배포와 정산까지 이어진다', async () => {
      const t = chat();
      const again = await reopened(t);

      const result = await opened(t);
      expect(result).toMatchObject({ afterDeploy: { gateIds: [again.id] } });
      await approveInChat(t, result.gateId);
      await t.after(MIN);
      const [deployOrder] = deployOrders(t);
      reportStart(t, deployOrder!);
      await t.after(MIN);
      expect(t.store.openGates().map((g) => g.id)).toEqual([again.id]);
      report(t, deployOrder!, { status: 'done', summary: '배포했어요', deployRef: RUN2 });
      await t.after(MIN);
      expect(t.moves).toEqual([]);

      resolveGate(t.store, again.id, 'approved');
      await t.after(MIN);
      expect(t.moves).toEqual(IN_QA);
      expect(target(t).postDeploy?.stage).toMatchObject({ state: 'watching' });
    });

    it('merged일 때 승인한 요청도 다시 escalated가 된 뒤에 배포 주문을 만든다', async () => {
      const t = chat();
      const first = await failedDeploy(t, 'dev');
      resolveGate(t.store, first.id, 'approved');
      const { gateId } = await opened(t);
      await t.after(MIN);
      expect(target(t).status).toBe('escalated');

      await approveInChat(t, gateId);
      await t.after(MIN);

      expect(deployOrders(t)).toHaveLength(1);
      expect(t.store.snapshot.gates[gateId]!.deliveryOutcome).toBe('delivered');
    });
  });

  it('배포 시작을 알리기 전에 대상을 보류로 돌리면 정리한 뒤 이을 방법을 알린다', async () => {
    const t = chat();
    t.merged(TARGET);
    const { gateId } = await opened(t);
    await approveInChat(t, gateId);
    await t.after(MIN);
    const [deployOrder] = deployOrders(t);

    t.store.updateOrder(TARGET, { status: 'parked' });
    reportStart(t, deployOrder!);
    await t.after(MIN);

    const { reason } = t.store.openGates(deployOrder!.id)[0]!;
    expect(reason).toContain(`order mark-merged ${TARGET}`);
    expectResumeByApproval(reason);
  });

  it('배포 시작을 알리기 전에 앞 환경 실패만 풀리면 남은 사람 확인부터 처리하게 한다', async () => {
    const t = chat();
    const failure = await failedDeploy(t, 'dev');
    const { gateId } = await opened(t);
    await approveInChat(t, gateId);
    await t.after(MIN);
    const [deployOrder] = deployOrders(t);

    signal(t, 'success', 'dev', RUN2);
    reportStart(t, deployOrder!);
    await t.after(MIN);

    const { reason } = t.store.openGates(deployOrder!.id)[0]!;
    expect(reason).toContain(failure.id);
    expectResumeByApproval(reason);
  });

  it('배포 신호 어댑터가 던진 오류의 파일 경로는 게이트 사유에 싣지 않는다', async () => {
    const t = chat();
    await failedDeploy(t, 'dev');
    const { gateId } = await opened(t);
    await approveInChat(t, gateId);
    await t.after(MIN);
    const [deployOrder] = deployOrders(t);

    const path = '/secret/deploys/ord-a.json';
    t.deps.deploy = {
      ...t.deps.deploy!,
      status: async () => Promise.reject(new Error(`EACCES: ${path}`)),
    };
    reportStart(t, deployOrder!);
    await t.after(MIN);

    const { reason } = t.store.openGates(deployOrder!.id)[0]!;
    expect(reason).toContain('배포 신호를 못 읽어');
    expect(reason).not.toContain(path);
    expect(reason).not.toContain('EACCES');
  });

  it('배포 시작을 알리기 전에 신호 파일이 깨지면 그 배포를 사람에게 올린다', async () => {
    const t = chat();
    await failedDeploy(t, 'dev');
    const { gateId } = await opened(t);
    await approveInChat(t, gateId);
    await t.after(MIN);
    const [deployOrder] = deployOrders(t);

    breakFile(t, 'ord-a.json');
    reportStart(t, deployOrder!);
    await t.after(MIN);

    expect(t.store.snapshot.bypasses).toEqual([]);
    expect(t.store.openGates(deployOrder!.id)).toEqual([
      expect.objectContaining({ type: 'no-procedure' }),
    ]);
    expectStartGuidance(t, deployOrder!);
  });

  it('앞 환경 실패와 다른 이유의 게이트가 함께 열려 있으면 승인 요청의 사유에 보인다', async () => {
    const t = chat();
    const failure = await failedDeploy(t, 'dev');
    const { gate } = openOrReuse(t.store, {
      orderId: TARGET,
      type: 'interview',
      reason: '권한 확인',
    });

    const { gateId } = await opened(t);

    const { reason } = t.store.snapshot.gates[gateId]!;
    expect(reason).toContain('escalated');
    expect(reason).toContain(`${failure.id} ${failure.type}`);
    expect(reason).toContain(`${gate.id} interview`);
  });

  it('배포 시작을 알리기 전에 대상이 취소되면 게이트를 승인하라고 안내하지 않는다', async () => {
    const t = chat();
    t.merged(TARGET);
    const { gateId } = await opened(t);
    await approveInChat(t, gateId);
    await t.after(MIN);
    const [deployOrder] = deployOrders(t);

    t.store.updateOrder(TARGET, { status: 'cancelled' });
    reportStart(t, deployOrder!);
    await t.after(MIN);

    const { reason } = t.store.openGates(deployOrder!.id)[0]!;
    expect(reason).toContain('이 주문으로는 이어서 배포할 수 없어요');
    expect(reason).not.toContain('승인하면');
  });

  describe('요청을 연 뒤 대상의 게이트가 달라졌을 때 다시 요청하면', () => {
    /** 게이트는 그대로 두고 승인하는 사람이 보는 사유만 지금 열린 게이트로 맞춘다 */
    async function expectRefreshed(t: Setup, gateId: string, shown: Gate[]) {
      const again = await opened(t);
      expect(again).toMatchObject({ gateId, reused: true });
      const { reason } = t.store.snapshot.gates[gateId]!;
      for (const g of shown) expect(reason).toContain(`${g.id} ${g.type}`);
      // 예전 목록 뒤에 덧붙이면 승인하는 사람이 두 목록을 같이 본다
      expect(reason.split('열린 게이트: ')).toHaveLength(2);
      expect(reason.split('열린 게이트: ')[1]!.split(', ')).toHaveLength(shown.length);
      expect(again.offer!.reason).toBe(reason);
    }

    it('merged일 때 연 요청의 사유에 dev 실패로 열린 게이트를 싣는다', async () => {
      const t = chat();
      t.merged(TARGET);
      const { gateId } = await opened(t);
      signal(t, 'failed', 'dev');
      await t.after(MIN);
      expect(target(t).status).toBe('escalated');

      await expectRefreshed(t, gateId, t.store.openGates(TARGET));
    });

    it('escalated일 때 연 요청의 사유에 나중에 열린 게이트를 더한다', async () => {
      const t = chat();
      const failure = await failedDeploy(t, 'dev');
      const { gateId } = await opened(t);
      const { gate } = openOrReuse(t.store, {
        orderId: TARGET,
        type: 'interview',
        reason: '권한 확인',
      });

      await expectRefreshed(t, gateId, [failure, gate]);
    });
  });

  it('merged인 대상의 승인 요청 사유에는 게이트 안내를 붙이지 않는다', async () => {
    const t = chat();
    t.merged(TARGET);
    const { gateId } = await opened(t);
    expect(t.store.snapshot.gates[gateId]!.reason).toMatch(/머지 커밋 a{12}$/);
  });

  describe('배포가 성공한 뒤 할 일 안내', () => {
    it('열린 게이트가 있으면 그 게이트를 배포 성공 뒤에 승인하라고 알린다', async () => {
      const t = chat();
      const failure = await failedDeploy(t, 'dev');

      const result = await opened(t);

      expect(result.afterDeploy).toEqual({
        gateIds: [failure.id],
        guidance: expect.stringContaining(failure.id),
      });
      expect(result.afterDeploy!.guidance).toContain('배포가 성공한 뒤');
      expect(result.afterDeploy!.guidance).not.toContain('take-over');
    });

    it('이미 거절한 게이트면 order take-over를 알린다', async () => {
      const t = chat();
      const failure = await failedDeploy(t, 'dev');
      resolveGate(t.store, failure.id, 'rejected');
      expect(target(t).status).toBe('escalated');

      const result = await opened(t);

      expect(result.afterDeploy).toEqual({
        gateIds: [],
        guidance: expect.stringContaining(`gestalt conductor order take-over ${TARGET}`),
      });
      expect(result.afterDeploy!.guidance).toContain('배포가 성공한 뒤');
      expect(t.store.snapshot.gates[result.gateId]!.reason).toMatch(/열린 게이트: 없음$/);
    });

    it('같은 요청을 다시 하거나 이미 승인했어도 알린다', async () => {
      const t = chat();
      const failure = await failedDeploy(t, 'dev');
      const { gateId } = await opened(t);

      expect(await request(t)).toMatchObject({
        reused: true,
        afterDeploy: { gateIds: [failure.id] },
      });
      await approveInChat(t, gateId);
      expect(await request(t)).toMatchObject({
        status: 'duplicate',
        afterDeploy: { gateIds: [failure.id] },
      });
    });

    it('배포가 아직 도는 중에 다시 요청하면 배포가 성공한 뒤에 하라고 알린다', async () => {
      const t = chat();
      await failedDeploy(t, 'dev');
      const { gateId } = await opened(t);
      await approveInChat(t, gateId);
      await t.after(MIN);

      const result = await request(t);

      expect(result).toMatchObject({ status: 'duplicate', deployOrderStatus: 'running' });
      const { afterDeploy } = result as Extract<typeof result, { status: 'duplicate' }>;
      expect(afterDeploy!.guidance).toContain('지금 말고');
      expect(afterDeploy!.guidance).not.toContain('이제 아래 작업을');
    });

    it('배포가 성공으로 끝난 뒤에 다시 요청하면 이제 처리하라고 알린다', async () => {
      const t = chat();
      const failure = await failedDeploy(t, 'dev');
      const { gateId } = await opened(t);
      await approveInChat(t, gateId);
      await t.after(MIN);
      const [deployOrder] = deployOrders(t);
      report(t, deployOrder!, { status: 'done', deployRef: RUN2 });
      await t.after(MIN);
      expect(t.store.order(deployOrder!.id)!.deploysRecordedTargets).toEqual([TARGET]);

      const result = await request(t);

      expect(result).toMatchObject({
        status: 'duplicate',
        afterDeploy: { gateIds: [failure.id], guidance: expect.stringContaining(failure.id) },
      });
      const { afterDeploy } = result as Extract<typeof result, { status: 'duplicate' }>;
      expect(afterDeploy!.guidance).toContain('이제 아래 작업을 해 주세요');
      expect(afterDeploy!.guidance).not.toContain('지금 말고');
    });

    it('게이트의 긴 사유는 한 줄로 접고 잘라서 알린다', async () => {
      const t = chat();
      await failedDeploy(t, 'dev');
      openOrReuse(t.store, {
        orderId: TARGET,
        type: 'interview',
        reason: `첫 줄\n\u001b[31m${'긴'.repeat(300)}끝`,
      });

      const { afterDeploy } = await opened(t);

      expect(afterDeploy!.guidance).toContain('첫 줄 [31m긴');
      expect(afterDeploy!.guidance).not.toContain('\u001b');
      expect(afterDeploy!.guidance).not.toContain('긴끝');
    });

    it('서명 승인을 쓰는 레포의 요청 결과에도 싣는다', async () => {
      const t = chat();
      const failure = await failedDeploy(t, 'dev');
      writeFileSync(
        join(t.store.dir, BOT_POLICY_FILE),
        JSON.stringify({ defaultApprovalPolicy: 'signed' }),
      );

      const result = await opened(t);

      expect(result).not.toHaveProperty('offer');
      expect(result).toMatchObject({ afterDeploy: { gateIds: [failure.id] } });
    });
  });

  describe('요청에서 그대로 확인하는 것', () => {
    it('GitHub에서 머지가 확인되지 않으면 받지 않는다', async () => {
      const t = chat();
      await failedDeploy(t, 'dev');
      expect(await request(t, {}, { state: 'OPEN' })).toMatchObject({
        status: 'blocked',
        reason: 'not-merged',
      });
    });

    it('환경을 못 정했으면 배포 실패를 판정하기 전에 환경부터 묻는다', async () => {
      const t = chat();
      await failedDeploy(t, 'dev');
      expect(await request(t, { env: undefined })).toMatchObject({ status: 'needs-environment' });
    });

    it('승인한 뒤 대상의 PR이 바뀌면 배포 주문을 만들지 않는다', async () => {
      const t = chat();
      await failedDeploy(t, 'dev');
      const { gateId } = await opened(t);
      await approveInChat(t, gateId);
      t.store.updateOrder(TARGET, { prRef: 'acme/app#8' });

      const r = await t.after(MIN);

      expect(deployOrders(t)).toEqual([]);
      expect(r.warnings).toEqual([expect.stringContaining('PR이 바뀌었어요')]);
      expect(t.store.snapshot.gates[gateId]!.deliveryOutcome).toBe('superseded');
    });
  });

  describe('받지 않는 주문', () => {
    const NOT_MERGED = '아직 머지되지 않았어요';

    const blocked = async (t: Setup, over: Partial<DeployRequestOptions> = {}) => {
      const result = await request(t, over);
      expect(result).toMatchObject({ status: 'blocked' });
      expect(
        Object.values(t.store.snapshot.gates).filter((g) => g.type === 'deploy-request'),
      ).toEqual([]);
      return result as Extract<typeof result, { status: 'blocked' }>;
    };

    it('mergedAt이 없는 escalated는 전처럼 머지되지 않았다고 알린다', async () => {
      const t = chat();
      t.merged(TARGET, { status: 'escalated', mergedAt: undefined });
      signal(t, 'failed', 'dev');
      const result = await blocked(t);
      expect(result.reason).toBe('not-merged');
      expect(result.guidance).toContain(NOT_MERGED);
    });

    it.each([
      ['같은 환경', 'stage', 'stage'],
      ['뒤 환경', 'prod', 'stage'],
      ['dev 요청의 같은 환경', 'dev', 'dev'],
    ] as const)('%s의 실패가 남았으면 그 환경과 할 일을 알린다', async (_, failed, env) => {
      const t = chat();
      await failedDeploy(t, failed);
      const result = await blocked(t, { env });
      expect(result.reason).toBe('deploy-failed');
      expect(result.guidance).not.toContain(NOT_MERGED);
      expect(result.guidance).toContain(`${failed} 배포 실패`);
      expect(result.guidance).toContain(`deploy report --order ${TARGET} --status success --env`);
    });

    it('환경을 모르는 실패가 남았으면 환경을 적어 다시 남기라고 알린다', async () => {
      const t = chat();
      await failedDeploy(t);
      const result = await blocked(t);
      expect(result.reason).toBe('deploy-failed');
      expect(result.guidance).not.toContain(NOT_MERGED);
      expect(result.guidance).toContain('환경을 모르는 배포 실패');
      expect(result.guidance).toContain('--status failed --env');
    });

    it('마지막 신호가 dev 실패여도 앞서 온 stage 실패가 남아 있으면 막는다', async () => {
      const t = chat();
      t.merged(TARGET, { status: 'escalated' });
      signal(t, 'failed', 'stage');
      signal(t, 'failed', 'dev');
      const result = await blocked(t);
      expect(result.reason).toBe('deploy-failed');
      expect(result.guidance).toContain('stage 배포 실패');
    });

    it('환경을 아는 실패와 모르는 실패가 함께 남았으면 둘 다 알린다', async () => {
      const t = chat();
      t.merged(TARGET, { status: 'escalated' });
      signal(t, 'failed', 'stage');
      signal(t, 'failed');
      const { guidance } = await blocked(t);
      expect(guidance).toContain('stage 배포 실패와 환경을 모르는 배포 실패');
      expect(guidance).toContain('--status success --env stage');
      expect(guidance).toContain('--status failed --env');
    });

    it('stage 성공을 남긴 뒤에도 사람 확인이 남았으면 그 게이트를 승인한 뒤 받는다', async () => {
      const t = chat();
      const failure = await failedDeploy(t, 'stage');
      expect((await blocked(t)).guidance).toContain('merged로 돌린 뒤 요청');

      signal(t, 'success', 'stage', RUN2);
      const held = await blocked(t);
      expect(held.reason).toBe('escalated');
      expect(held.guidance).toContain('남은 배포 실패는 없지만');
      expect(held.guidance).toContain(failure.id);
      expect(held.guidance).toContain('다시 요청해 주세요');

      resolveGate(t.store, failure.id, 'approved');
      await t.after(MIN);
      expect(target(t).status).toBe('merged');
      await opened(t);
    });

    it('배포 실패가 없는 escalated는 열린 게이트를 처리하라고 알린다', async () => {
      const t = chat();
      t.merged(TARGET, { status: 'escalated' });
      const { gate } = openOrReuse(t.store, {
        orderId: TARGET,
        type: 'no-procedure',
        reason: '지라 이동 실패',
      });
      const result = await blocked(t);
      expect(result.reason).toBe('escalated');
      expect(result.guidance).not.toContain(NOT_MERGED);
      expect(result.guidance).toContain(gate.id);
    });

    it('배포 실패도 열린 게이트도 없는 escalated는 order take-over를 알린다', async () => {
      const t = chat();
      t.merged(TARGET, { status: 'escalated' });
      const result = await blocked(t);
      expect(result.reason).toBe('escalated');
      expect(result.guidance).toContain(`order take-over ${TARGET}`);
    });

    it.each(['human-owned', 'parked'] as const)(
      'PR이 머지된 %s는 order mark-merged를 알린다',
      async (status) => {
        const t = chat();
        t.merged(TARGET, { status });
        signal(t, 'failed', 'dev');
        const result = await blocked(t);
        expect(result.reason).toBe('target-status');
        expect(result.guidance).not.toContain(NOT_MERGED);
        expect(result.guidance).toContain(status);
        expect(result.guidance).toContain(`order mark-merged ${TARGET}`);
        expect(result.guidance).toContain('다시 요청해 주세요');
      },
    );

    it.each(['cancelled', 'failed', 'waiting-gate'] as const)(
      'PR이 머지된 %s는 이 주문으로 배포할 수 없다고 알린다',
      async (status) => {
        const t = chat();
        t.merged(TARGET, { status });
        signal(t, 'failed', 'dev');
        const result = await blocked(t);
        expect(result.reason).toBe('target-status');
        expect(result.guidance).not.toContain(NOT_MERGED);
        expect(result.guidance).toContain(status);
        expect(result.guidance).toContain('배포 주문을 따로 요청');
        expect(result.guidance).not.toContain('mark-merged');
      },
    );
  });

  describe('배포 신호를 못 읽을 때', () => {
    it.each([
      ['마지막 신호', 'ord-a.json'],
      ['stage 신호', 'ord-a.stage.json'],
    ])('%s가 깨졌으면 요청을 막고 이유를 알린다', async (_, file) => {
      const t = chat();
      await failedDeploy(t, 'dev');
      breakFile(t, file);
      const result = await request(t);
      expect(result).toMatchObject({
        status: 'blocked',
        reason: 'deploy-signal-unreadable',
        guidance: expect.stringContaining('배포 신호를 못 읽어'),
      });
    });

    it('마지막 신호로 dev 실패가 확인되면 dev 신호 파일이 깨졌어도 받는다', async () => {
      const t = chat();
      await failedDeploy(t, 'dev');
      breakFile(t, 'ord-a.dev.json');
      await opened(t);
    });

    it('dev 신호만 깨지고 마지막 신호에 실패가 없어도 못 읽었다고 알린다', async () => {
      const t = chat();
      t.merged(TARGET, { status: 'escalated' });
      signal(t, 'failed', 'dev');
      signal(t, 'success', 'stage');
      breakFile(t, 'ord-a.dev.json');
      expect(await request(t)).toMatchObject({ reason: 'deploy-signal-unreadable' });
    });

    it.each([
      ['채팅', (t: Setup, id: string) => approveInChat(t, id)],
      ['터미널', async (t: Setup, id: string) => resolveGate(t.store, id, 'approved')],
    ] as const)(
      '%s에서 승인한 뒤에 깨지면 승인을 남겨 두고 고쳐진 뒤 배포 주문을 만든다',
      async (_, approve) => {
        const t = chat();
        await failedDeploy(t, 'dev');
        const { gateId } = await opened(t);
        await approve(t, gateId);
        breakFile(t, 'ord-a.json');

        for (let i = 0; i < 4; i++) {
          const r = await t.after(MIN);
          expect(r.errors).toEqual([expect.stringContaining(gateId)]);
          expect(r.warnings).toEqual([]);
        }
        expect(deployOrders(t)).toEqual([]);
        expect(t.store.snapshot.gates[gateId]!.deliveryOutcome).toBeUndefined();

        signal(t, 'failed', 'dev');
        const r = await t.after(MIN);
        expect(r.errors).toEqual([]);
        expect(deployOrders(t)).toHaveLength(1);
        expect(t.store.snapshot.gates[gateId]!.deliveryOutcome).toBe('delivered');
      },
    );

    it('배포 신호 어댑터가 던지거나 없어도 승인을 버리지 않는다', async () => {
      const t = chat();
      await failedDeploy(t, 'dev');
      const { gateId } = await opened(t);
      await approveInChat(t, gateId);
      const files = t.deps.deploy!;

      t.deps.deploy = { ...files, status: async () => Promise.reject(new Error('EACCES')) };
      expect((await t.after(MIN)).errors).toEqual([expect.stringContaining('EACCES')]);
      t.deps.deploy = undefined;
      expect((await t.after(MIN)).errors).toEqual([expect.stringContaining(gateId)]);
      expect(t.store.snapshot.gates[gateId]!.deliveryOutcome).toBeUndefined();

      t.deps.deploy = files;
      await t.after(MIN);
      expect(deployOrders(t)).toHaveLength(1);
    });
  });

  it('승인한 뒤 stage 실패가 생기면 승인을 버리고 이유를 남긴다', async () => {
    const t = chat();
    await failedDeploy(t, 'dev');
    const { gateId } = await opened(t);
    await approveInChat(t, gateId);
    signal(t, 'failed', 'stage');

    const r = await t.after(MIN);

    expect(deployOrders(t)).toEqual([]);
    expect(r.warnings).toEqual([expect.stringContaining('stage 배포 실패')]);
    expect(t.store.snapshot.gates[gateId]!.deliveryOutcome).toBe('superseded');
  });

  it.each(['merged', 'done'] as const)(
    '%s 대상은 배포 신호와 상관없이 전처럼 받고 게이트 안내를 붙이지 않는다',
    async (status) => {
      const t = chat();
      t.merged(TARGET, { status });
      signal(t, 'failed', 'stage');
      breakFile(t, 'ord-a.dev.json');
      const result = await opened(t);
      expect(result).not.toHaveProperty('afterDeploy');
    },
  );
});
