import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BOT_POLICY_FILE,
  decisionTarget,
  gateApprovalMessage,
  matchBotGate,
} from '#conductor/conductor/bot-approval.js';
import {
  acquireDecisionLock,
  applyBotDecision,
  approvalNextAction,
  approvalPolicyKey,
  botDecisionStatus,
  botGateView,
  requireBotOperator,
  setApprovalPolicy,
  verifyBotDecision,
} from '#conductor/conductor/bot-decision.js';
import { acquireLock } from '#conductor/conductor/engine.js';
import { openOrReuse, resolveGate } from '#conductor/conductor/gates.js';
import { InputError } from '#conductor/conductor/input-error.js';
import { NestedSpawnRefused } from '#conductor/conductor/launcher.js';
import type { ChatApprovalOffer, Gate, OrcaItemSource } from '#conductor/conductor/types.js';
import { overlapFixture, owner, repo, runCtx } from './bot-fixtures.js';
import { cleanupStateDirs, order, tempStateDir, worker } from './fixtures.js';
import { humanEyeHome } from './human-eye-fixtures.js';

afterEach(() => {
  cleanupStateDirs();
  vi.unstubAllEnvs();
});

/** 레포 승인자 alice를 봇 정책에 등록하고 서명 함수를 돌려준다 */
function registerApprover(dir: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  writeFileSync(
    join(dir, BOT_POLICY_FILE),
    JSON.stringify({ gateApprovers: { [repo]: { alice: pem } } }),
  );
  return (message: string) => sign(null, Buffer.from(message), privateKey).toString('base64');
}

describe('botDecisionStatus', () => {
  it('열린 게이트는 결정이 open이고 전달 결과를 모르는 상태로 싣는다', () => {
    const { gate } = overlapFixture();
    const status = botDecisionStatus(gate);
    expect(status).toMatchObject({
      gateId: gate.id,
      type: 'file-overlap',
      decision: 'open',
      delivery: 'unknown',
    });
    expect(status).not.toHaveProperty('itemReport');
    expect(status).not.toHaveProperty('decisionId');
  });

  it('사람 답 없이 닫은 게이트는 판단 줄에 그 사실을 남긴다', () => {
    const { gate, store } = overlapFixture();
    const closed = resolveGate(store, gate.id, 'superseded');
    expect(botDecisionStatus(closed).itemReport).toContain('판단: 사람 답 없이 닫음');
  });
});

describe('approvalNextAction', () => {
  const base = { id: 'g-1', type: 'merge', status: 'resolved' } as Gate;
  it.each([
    [{ deliveryOutcome: 'superseded' }, '변경된 대상에 대해 새 결정을 접수해 주세요.'],
    [{ deliveryOutcome: 'host-action' }, '호스트가 워커에 전달하고 워커가 전달 ID로 조회합니다.'],
    [
      { deliveryOutcome: 'host-action', hostOfferedAt: 't' },
      '같은 전달 ID로 처리 결과를 대조한 뒤 워커가 결과 참조를 남깁니다.',
    ],
    [
      { deliveryOutcome: 'unknown', deliveryPending: true },
      '다음 tick이 같은 전달 ID로 Orca의 결과를 확인합니다.',
    ],
    [{ deliveryOutcome: 'unknown' }, '마지막 전달은 워커의 보고와 대조해 주세요.'],
    [{ deliveryOutcome: 'failed' }, '다음 tick이 같은 결정으로 다시 시도합니다.'],
    [{ deliveryOutcome: 'delivered' }, '워커의 실제 처리 결과는 워커 보고에서 확인해 주세요.'],
    [{ deliveryOutcome: 'no-worker' }, undefined],
    [{}, '다음 tick이 전달 대상을 확인합니다.'],
  ] as [Partial<Gate>, string | undefined][])('%o → %s', (over, expected) => {
    expect(approvalNextAction({ ...base, ...over })).toBe(expected);
  });

  it('워커 보고가 있으면 전달 뒤 할 일이 없다', () => {
    expect(
      approvalNextAction({
        ...base,
        deliveryOutcome: 'delivered',
        workerReport: { at: 't', workerId: 'w', ref: 'r' },
      }),
    ).toBeUndefined();
  });
});

describe('verifyBotDecision', () => {
  it('채팅 문구 경로는 거절을 받지 않는다', () => {
    const { store, gate } = overlapFixture();
    const target = matchBotGate(store, gate.id);
    const offer = { id: 'offer-1' } as ChatApprovalOffer;
    expect(() =>
      verifyBotDecision(undefined, target, decisionTarget(store, target), undefined, {
        caller: owner,
        request: { decision: 'rejected', chatOffer: offer, inputId: gate.id },
      }),
    ).toThrow(new InputError('운영 채팅 문구를 신뢰하는 경로는 승인만 처리해요'));
  });

  it('다른 채팅이 만든 Orca 항목 답은 받지 않는다', () => {
    const { store, gate } = overlapFixture();
    const target = matchBotGate(store, gate.id);
    const source: OrcaItemSource = {
      kind: 'orca-item',
      botId: owner.botId,
      chatId: 'other-chat',
      item: 1,
      itemUid: 'item-1',
      question: 'q',
      answer: '승인',
    };
    expect(() =>
      verifyBotDecision(undefined, target, decisionTarget(store, target), undefined, {
        caller: owner,
        request: { decision: 'approved', trustedItem: source },
      }),
    ).toThrow(new InputError('운영 봇 채팅이 만든 Orca 항목이 아니에요'));
  });
});

describe('applyBotDecision', () => {
  const signed = { decision: 'approved' as const, signer: 'alice', signature: 'sig' };

  it('이미 닫힌 게이트는 다시 닫지 않고 같은 답인지 알려 준다', async () => {
    const { store, gate, ctx } = overlapFixture();
    resolveGate(store, gate.id, 'approved');
    const result = await applyBotDecision(
      ctx,
      { caller: owner, request: signed },
      gate.id,
      undefined,
      undefined,
      () => true,
    );
    expect(result).toMatchObject({ decision: 'approved', alreadyResolved: true, sameAnswer: true });
  });

  it('확인한 뒤 대상이 바뀌면 결정을 받지 않는다', async () => {
    const { gate, ctx } = overlapFixture();
    await expect(
      applyBotDecision(ctx, { caller: owner, request: signed }, gate.id, 'stale', undefined),
    ).rejects.toThrow(new InputError('게이트나 PR이 바뀌었어요. 다시 확인해 주세요'));
  });

  it('운영권이 없는 채팅의 결정은 받지 않는다', async () => {
    const { gate, ctx } = overlapFixture();
    const other = { ...owner, chatId: 'other-chat' };
    await expect(
      applyBotDecision(ctx, { caller: other, request: signed }, gate.id, undefined, undefined),
    ).rejects.toThrow('운영권은 Orca 봇');
  });

  it('등록한 승인자의 서명이면 게이트를 닫고 승인자를 남긴다', async () => {
    const { store, gate, ctx } = overlapFixture();
    const signWith = registerApprover(store.dir);
    const target = matchBotGate(store, gate.id);
    const signature = signWith(gateApprovalMessage(target, undefined, 'approved', undefined));
    const result = await applyBotDecision(
      ctx,
      { caller: owner, request: { decision: 'approved', signer: 'alice', signature } },
      gate.id,
      decisionTarget(store, target),
      undefined,
    );
    expect(result).toMatchObject({ gateId: gate.id, decision: 'approved', errors: [] });
    expect(store.snapshot.gates[gate.id]).toMatchObject({
      status: 'resolved',
      decisionBy: 'alice',
    });
  });

  it('사람 확인이 열린 주문의 merge 게이트 승인은 이유와 함께 거절하고 게이트를 열어 둔다', async () => {
    const eye = humanEyeHome();
    try {
      const { store } = overlapFixture();
      store.addOrder(
        order({ id: 'ord-m', repo, status: 'running', workerId: 'wrk-m', prRef: `${repo}#3` }),
      );
      store.startWorker(
        worker('ord-m', { id: 'wrk-m', kind: 'git-worktree', handle: '/wt/merge' }),
      );
      const { gate } = openOrReuse(store, { type: 'merge', orderId: 'ord-m', reason: '머지' });
      const id = eye.add('/wt/merge');
      const target = decisionTarget(store, matchBotGate(store, gate.id));
      const decide = applyBotDecision(
        runCtx(store),
        { caller: owner, request: signed },
        gate.id,
        target,
        undefined,
      );
      await expect(decide).rejects.toThrow(InputError);
      await expect(decide).rejects.toThrow(`사람 확인 ${id}가 아직 열려 있`);
      expect(store.snapshot.gates[gate.id]!.status).toBe('open');
    } finally {
      eye.cleanup();
    }
  });

  it('승인 ID에 걸리는 게이트가 둘이 되면 결정을 받지 않는다', async () => {
    const { store, gate, order, ctx } = overlapFixture();
    openOrReuse(store, {
      type: 'file-overlap',
      orderId: order.id,
      reason: '파일 중첩',
      payload: { overlapWith: 'ord-other' },
    } as Parameters<typeof openOrReuse>[1]);
    const request = {
      decision: 'approved' as const,
      chatOffer: { id: 'offer-1' } as ChatApprovalOffer,
      inputId: order.id,
    };
    await expect(
      applyBotDecision(ctx, { caller: owner, request }, gate.id, undefined, undefined),
    ).rejects.toThrow(
      new InputError('승인 ID의 대상이 바뀌었어요. 어느 게이트인지 다시 확인해 주세요'),
    );
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');
  });
});

describe('botGateView', () => {
  it.each([
    [
      '정책 파일이 없으면 채팅 승인 안내를 싣는다',
      undefined,
      { approverReady: false, approvalPolicy: 'trusted-chat' },
    ],
    [
      '서명 정책인데 승인자가 없으면 터미널 안내로 보낸다',
      { defaultApprovalPolicy: 'signed' },
      { approverReady: false, terminal: expect.any(Object) },
    ],
  ] as const)('%s', async (_, policy, expected) => {
    const { store, gate, ctx } = overlapFixture();
    if (policy) writeFileSync(join(store.dir, BOT_POLICY_FILE), JSON.stringify(policy));
    const view = await botGateView(ctx, owner, gate.id);
    expect(view).toMatchObject({ gateId: gate.id, ...expected });
    expect(view).not.toHaveProperty('messages');
  });

  it('승인자가 있으면 서명할 문구를 싣는다', async () => {
    const { store, gate, ctx } = overlapFixture();
    registerApprover(store.dir);
    const target = matchBotGate(store, gate.id);
    expect(await botGateView(ctx, owner, gate.id)).toMatchObject({
      approverReady: true,
      messages: {
        approved: gateApprovalMessage(target, undefined, 'approved', undefined),
        rejected: gateApprovalMessage(target, undefined, 'rejected', undefined),
      },
    });
  });
});

describe('requireBotOperator', () => {
  it('ctx.env에 워커 ID가 있으면 process.env와 상관없이 막는다', async () => {
    vi.stubEnv('GESTALT_CONDUCTOR_WORKER_ID', undefined);
    const { ctx } = overlapFixture();
    await expect(
      requireBotOperator({ ...ctx, env: { GESTALT_CONDUCTOR_WORKER_ID: 'wrk-1' } }),
    ).rejects.toThrow(new NestedSpawnRefused('wrk-1'));
  });

  it('ctx.cwd가 살아 있는 워커의 워크트리 안이면 막는다', async () => {
    vi.stubEnv('GESTALT_CONDUCTOR_WORKER_ID', undefined);
    const { store, order, ctx } = overlapFixture();
    const handle = tempStateDir();
    store.startWorker({ ...worker(order.id), id: 'wrk-2', kind: 'git-worktree', handle });
    await expect(requireBotOperator({ ...ctx, cwd: handle })).rejects.toThrow('여기는 워커 wrk-2');
  });
});

describe('결정 잠금', () => {
  it('컨덕터가 잠금을 쥐고 있으면 바로 실패한다', () => {
    const { ctx } = overlapFixture();
    const held = acquireLock(ctx.store.dir);
    expect(held.ok).toBe(true);
    try {
      expect(() => acquireDecisionLock(ctx)).toThrow('컨덕터가 상태를 갱신 중이에요');
    } finally {
      if (held.ok) held.release();
    }
    acquireDecisionLock(ctx).release();
  });
});

describe('승인 정책 변경', () => {
  it('레포와 --default는 하나만 받고 레포 키는 소문자로 맞춘다', () => {
    expect(() => approvalPolicyKey(undefined, undefined)).toThrow(InputError);
    expect(() => approvalPolicyKey('acme/app', true)).toThrow(InputError);
    expect(() => approvalPolicyKey('acme', undefined)).toThrow(
      new InputError('레포는 owner/name 형식이어야 해요'),
    );
    expect(approvalPolicyKey('Acme/App', undefined)).toBe('acme/app');
    expect(approvalPolicyKey(undefined, true)).toBeUndefined();
  });

  it('레포 정책을 바꾸면 예전 칸의 같은 레포 값을 지운다', async () => {
    const { ctx } = overlapFixture();
    const file = join(ctx.store.dir, BOT_POLICY_FILE);
    writeFileSync(
      file,
      JSON.stringify({ mergeApprovalPolicy: { [repo]: 'signed', 'acme/other': 'signed' } }),
    );
    await expect(setApprovalPolicy(ctx, owner, repo, 'trusted-chat')).rejects.toThrow(
      '운영자 터미널',
    );
    const result = await setApprovalPolicy(ctx, undefined, repo, 'trusted-chat');
    expect(result).toMatchObject({
      repo,
      previous: 'signed',
      mode: 'trusted-chat',
      changedBy: 'terminal',
    });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      mergeApprovalPolicy: { 'acme/other': 'signed' },
      approvalPolicy: { [repo]: 'trusted-chat' },
    });
  });

  it('기본 정책은 defaultApprovalPolicy 칸에 쓴다', async () => {
    const { ctx } = overlapFixture();
    const result = await setApprovalPolicy(ctx, owner, undefined, 'signed');
    expect(result).toMatchObject({ default: true, previous: 'trusted-chat', mode: 'signed' });
    expect(JSON.parse(readFileSync(join(ctx.store.dir, BOT_POLICY_FILE), 'utf8'))).toMatchObject({
      defaultApprovalPolicy: 'signed',
    });
  });
});
