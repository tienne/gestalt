import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  conductorBotChatDecideCommand,
  conductorBotChatOfferCommand,
  conductorBotGateCommand,
  conductorBotItemDecideCommand,
} from '../../../src/cli/commands/conductor.js';
import {
  BOT_POLICY_FILE,
  decisionTargets,
  matchBotGate,
} from '#conductor/conductor/bot-approval.js';
import { approvalChannelKind } from '#conductor/conductor/bot-decision.js';
import { changeBotOwner } from '#conductor/conductor/bot-owner.js';
import { tick } from '#conductor/conductor/engine.js';
import { openOrReuse, resolveGate } from '#conductor/conductor/gates.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { loadConfig } from '#core/core/config.js';
import {
  cleanupStateDirs,
  order,
  tempStateDir,
  worker,
} from '../../../packages/conductor/tests/unit/conductor/fixtures.js';

// 같은 승인 대상에는 유효한 승인 한 번으로 워커 전달까지 이어지고 같은 승인을 다시 묻지 않는지 본다.
// 상태 저장소는 테스트마다 새 임시 디렉토리이고 GitHub와 Orca는 가짜 실행 파일로 대신한다

const owner = { botId: 'ops-bot', name: 'Conductor', chatId: 'ops-home' };
const repo = 'acme/app';
const pr = `${repo}#42`;
const head = 'a'.repeat(40);
const base = 'feat/base';
let lines: string[];
let itemFile: string;

function executable(path: string, body: string) {
  writeFileSync(path, `#!/bin/sh\nset -eu\n${body}\n`);
  chmodSync(path, 0o700);
}

/** 항목 내용은 파일로 둬서 테스트 중에 질문과 답을 바꿔 쓴다 */
function fakeOrca() {
  const dir = tempStateDir();
  const exe = join(dir, 'orca');
  itemFile = join(dir, 'item.json');
  writeItem([]);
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
item) cat '${itemFile}' ;;
*) exit 1 ;;
esac`,
  );
  vi.stubEnv('ORCA_CLI_COMMAND', exe);
  vi.stubEnv('ORCA_AGENT_SESSION_ID', 'mock-session-id');
}

function writeItem(events: unknown[]) {
  writeFileSync(
    itemFile,
    JSON.stringify({
      ok: true,
      result: {
        item: {
          uid: 'item-42',
          number: 42,
          owner: { botId: owner.botId },
          chat: { id: owner.chatId },
        },
        events,
      },
    }),
  );
}

function fakePr(sha = head, baseRef = base) {
  const bin = tempStateDir();
  executable(
    join(bin, 'gh'),
    `echo '${JSON.stringify({ headRefOid: sha, baseRefName: baseRef, state: 'OPEN', isDraft: false, statusCheckRollup: [] })}'`,
  );
  vi.stubEnv('PATH', `${bin}:${process.env['PATH'] ?? ''}`);
}

/** 서명 승인자를 함께 등록한 채팅 승인 레포의 머지 게이트 */
function fixture({ approvers = true } = {}) {
  const store = ConductorStore.open(tempStateDir());
  const o = order({ repo, prRef: pr, status: 'running' });
  const w = worker(o.id, { kind: 'orca-worktree', handle: 'ctx_1' });
  store.addOrder({ ...o, workerId: w.id });
  store.startWorker(w);
  const { gate } = openOrReuse(store, {
    type: 'merge',
    orderId: o.id,
    reason: '머지 승인: 검증 보고 1',
    refs: ['report-1.md'],
  });
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  writeFileSync(
    join(store.dir, BOT_POLICY_FILE),
    JSON.stringify({
      defaultApprovalPolicy: 'trusted-chat',
      ...(approvers ? { mergeApprovers: { [repo]: { 'approver-1': pem } } } : {}),
    }),
  );
  changeBotOwner(store.dir, undefined, owner);
  return { store, gate, w, privateKey, opts: { stateDir: store.dir } };
}

/** 워커가 같은 승인을 다시 요청하며 검증 보고만 갱신한다. 엔진의 handleNeed가 부르는 자리와 같다 */
function reReport(store: ConductorStore, orderId: string, n: number) {
  return openOrReuse(store, {
    type: 'merge',
    orderId,
    reason: `머지 승인: 검증 보고 ${n}`,
    refs: [`report-${n}.md`],
  }).gate;
}

function sendingDeps(send: (...args: unknown[]) => Promise<void>) {
  return {
    config: loadConfig().conductor,
    env: {},
    orcaAvailable: true,
    readApprovalEvidence: async () => ({ head, base, state: 'OPEN', draft: false }),
    launchers: {
      'orca-worktree': {
        kind: 'orca-worktree' as const,
        send,
        start: vi.fn(),
        release: vi.fn(),
      },
    },
  };
}

const last = () => JSON.parse(lines.at(-1)!);
beforeEach(() => {
  lines = [];
  vi.stubEnv('GESTALT_CONDUCTOR_WORKER_ID', undefined);
  vi.spyOn(console, 'log').mockImplementation((v: unknown) => void lines.push(String(v)));
  vi.spyOn(console, 'error').mockImplementation((v: unknown) => void lines.push(String(v)));
  vi.spyOn(process, 'exit').mockImplementation(((code: number) => {
    throw new Error(`exit ${code}`);
  }) as never);
  fakeOrca();
  fakePr();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
  cleanupStateDirs();
});

describe('같은 대상의 승인 안내 유지', () => {
  it('HEAD와 base가 그대로면 워커 보고 갱신 뒤에도 기존 안내로 승인하고 다시 묻지 않는다', async () => {
    const { store, gate, w, opts } = fixture();
    await conductorBotChatOfferCommand(gate.id, opts);
    const offered = last();
    expect(offered.channel).toMatchObject({ kind: 'trusted-chat', itemApproval: true });

    store.reload();
    expect(reReport(store, w.orderId, 2).id).toBe(gate.id);
    reReport(store, w.orderId, 3);
    await conductorBotChatOfferCommand(gate.id, opts);
    expect(last()).toMatchObject({ reused: true, offerId: offered.offerId });

    await conductorBotChatDecideCommand({ ...opts, message: `${gate.id} 승인해줘` });
    const decided = last();
    expect(decided).toMatchObject({
      decision: 'approved',
      via: { kind: 'trusted-chat', offerId: offered.offerId },
      target: { head, base },
      deliveryPending: true,
    });
    await conductorBotChatDecideCommand({ ...opts, message: `${gate.id} 승인해줘` });
    expect(last()).toMatchObject({
      alreadyResolved: true,
      decisionId: decided.decisionId,
      deliveryId: decided.deliveryId,
    });
  });

  it.each([
    ['HEAD', () => fakePr('b'.repeat(40))],
    ['base', () => fakePr(head, 'release')],
  ])('워커 보고 갱신과 함께 %s가 바뀌면 기존 안내로 승인하지 않는다', async (_, change) => {
    const { store, gate, w, opts } = fixture();
    await conductorBotChatOfferCommand(gate.id, opts);
    store.reload();
    reReport(store, w.orderId, 2);
    change();
    await expect(
      conductorBotChatDecideCommand({ ...opts, message: `${gate.id} 승인해줘` }),
    ).rejects.toThrow('exit 1');
    store.reload();
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');
  });

  it('담당 워커가 바뀌면 이유와 함께 다시 안내하게 한다', async () => {
    const { store, gate, w, opts } = fixture();
    await conductorBotChatOfferCommand(gate.id, opts);
    store.reload();
    store.updateWorker(w.id, { handle: 'ctx_2' });
    await expect(
      conductorBotChatDecideCommand({ ...opts, message: `${gate.id} 승인해줘` }),
    ).rejects.toThrow('exit 1');
    expect(lines.at(-1)).toContain('chat-offer --refresh');
  });
});

describe('Orca 항목 증빙', () => {
  it('공식 증빙이 없어도 trusted-chat 레포는 항목 답을 함께 안내하고 버튼 답으로 닫는다', async () => {
    const { store, gate, opts } = fixture();
    await conductorBotGateCommand(gate.id, opts);
    const view = last();
    expect(view.channel).toMatchObject({ kind: 'trusted-chat', itemApproval: true });
    expect(view.channel.instruction).toContain('Needs you');
    expect(view.channel.instruction).toContain('승인해줘');
    // 항목 답을 먼저 안내하고 채팅 문구는 대체 경로로 뒤에 둔다
    expect(view.channel.instruction.indexOf('Needs you')).toBeLessThan(
      view.channel.instruction.indexOf('승인해줘'),
    );
    expect(view.orcaItem.buttonApproval).toEqual({ enabled: true });
    expect(view.orcaItem.options).toEqual(['승인', '거절']);
    oneLineAnswer(view, '승인');
    await conductorBotItemDecideCommand(gate.id, {
      ...opts,
      item: '42',
      question: 'q1',
      answer: 'a1',
    });
    expect(last()).toMatchObject({
      decision: 'approved',
      via: { kind: 'trusted-item', item: 42, question: 'q1', answer: 'a1' },
      target: { head, base },
    });
    store.reload();
    expect(store.snapshot.gates[gate.id]).toMatchObject({
      status: 'resolved',
      decision: 'approved',
    });
  });

  it('승인자를 등록하지 않은 채팅 승인 레포도 항목 한 줄 거절로 닫는다', async () => {
    const { store, gate, opts } = fixture({ approvers: false });
    await conductorBotGateCommand(gate.id, opts);
    const view = last();
    expect(view).toMatchObject({
      approverReady: false,
      channel: { kind: 'trusted-chat', itemApproval: true },
      evidence: { head, base },
      orcaItem: { options: ['승인', '거절'], buttonApproval: { enabled: true } },
    });
    oneLineAnswer(view, '거절');
    await conductorBotItemDecideCommand(gate.id, {
      ...opts,
      item: '42',
      question: 'q1',
      answer: 'a1',
    });
    store.reload();
    expect(store.snapshot.gates[gate.id]).toMatchObject({
      status: 'resolved',
      decision: 'rejected',
    });
  });

  it('chat-offer --item은 그 항목에 달 질문 재료를 싣고 항목 답과 채팅 문구 중 먼저 온 쪽만 결정한다', async () => {
    const { store, gate, opts } = fixture({ approvers: false });
    await conductorBotChatOfferCommand(gate.id, { ...opts, item: '42' });
    const offered = last();
    await conductorBotGateCommand(gate.id, opts);
    expect(offered.orcaItem).toMatchObject({
      item: 42,
      binding: last().orcaItem.binding,
      options: ['승인', '거절'],
      buttonApproval: { enabled: true },
    });
    oneLineAnswer(offered, '승인');
    await conductorBotItemDecideCommand(gate.id, {
      ...opts,
      item: '42',
      question: 'q1',
      answer: 'a1',
    });
    const decided = last();
    expect(decided).toMatchObject({ decision: 'approved', via: { kind: 'trusted-item' } });
    await conductorBotChatDecideCommand({ ...opts, message: `${gate.id} 승인해줘` });
    expect(last()).toMatchObject({ alreadyResolved: true, decisionId: decided.decisionId });
    store.reload();
    expect(store.snapshot.gates[gate.id]?.decisionVia?.kind).toBe('trusted-item');
  });

  it('signed 레포는 버튼 답을 승인으로 받지 않는다', async () => {
    const { store, gate, opts } = fixture();
    const policy = join(store.dir, BOT_POLICY_FILE);
    writeFileSync(
      policy,
      JSON.stringify({
        ...JSON.parse(readFileSync(policy, 'utf8')),
        defaultApprovalPolicy: 'signed',
      }),
    );
    await conductorBotGateCommand(gate.id, opts);
    const view = last();
    expect(view.channel).toMatchObject({ kind: 'signed', itemApproval: false });
    expect(view.orcaItem.buttonApproval).toMatchObject({ enabled: false });
    expect(view.orcaItem.options).toEqual([]);
    oneLineAnswer(view, '승인');
    await expect(
      conductorBotItemDecideCommand(gate.id, { ...opts, item: '42', question: 'q1', answer: 'a1' }),
    ).rejects.toThrow('exit 1');
    expect(lines.at(-1)).toContain('승인자 서명이 없어요');
    store.reload();
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');
  });

  it('승인자를 등록한 채팅 승인 레포는 서명 두 줄 답을 항목에서 승인으로 받는다', async () => {
    const { store, gate, privateKey, opts } = fixture();
    await conductorBotChatOfferCommand(gate.id, { ...opts, item: '42' });
    await conductorBotGateCommand(gate.id, opts);
    signedAnswer(last(), privateKey);
    await conductorBotItemDecideCommand(gate.id, {
      ...opts,
      item: '42',
      question: 'q1',
      answer: 'a1',
    });
    store.reload();
    expect(store.snapshot.gates[gate.id]).toMatchObject({
      status: 'resolved',
      decision: 'approved',
    });
  });

  it.each([
    [{ trustedChat: true, approverReady: true, issuer: true }, 'orca-item'],
    [{ trustedChat: true, approverReady: true, issuer: false }, 'trusted-chat'],
    [{ trustedChat: true, approverReady: false, issuer: true }, 'trusted-chat'],
    [{ trustedChat: false, approverReady: true, issuer: false }, 'signed'],
    [{ trustedChat: false, approverReady: false, issuer: false }, 'terminal'],
    [{ trustedChat: false, approverReady: false, issuer: true }, 'terminal'],
    [{ trustedChat: false, approverReady: true, issuer: true }, 'orca-item'],
    [{ trustedChat: true, approverReady: false, issuer: false }, 'trusted-chat'],
  ] as const)('채널 판정 %o → %s', (input, kind) => {
    expect(approvalChannelKind(input)).toBe(kind);
  });
});

function oneLineAnswer(view: { orcaItem: { binding: string } }, text: string) {
  writeItem([
    {
      id: 'q1',
      kind: 'commented',
      actor: { kind: 'bot', botId: owner.botId, chatId: owner.chatId },
      data: { text: `승인 요청\n${view.orcaItem.binding}` },
    },
    {
      id: 'a1',
      kind: 'commented',
      actor: { kind: 'owner' },
      data: { text, answers: 'q1' },
    },
  ]);
}

function signedAnswer(
  view: { orcaItem: { binding: string }; messages: { approved: string } },
  key: KeyObject,
) {
  const sig = sign(null, Buffer.from(view.messages.approved), key).toString('base64');
  writeItem([
    {
      id: 'q1',
      kind: 'commented',
      actor: { kind: 'bot', botId: owner.botId, chatId: owner.chatId },
      data: { text: `승인 요청\n${view.orcaItem.binding}` },
    },
    {
      id: 'a1',
      kind: 'commented',
      actor: { kind: 'owner' },
      data: { text: `승인\n서명 approver-1 ${sig}`, answers: 'q1' },
    },
  ]);
}

describe('두 채널 중복 승인', () => {
  it('운영 채팅과 Orca 항목 서명 답이 동시에 와도 결정은 한 건이고 늦은 쪽은 기존 상태를 받는다', async () => {
    const { store, gate, w, privateKey, opts } = fixture();
    await conductorBotChatOfferCommand(gate.id, { ...opts, item: '42' });
    await conductorBotGateCommand(gate.id, opts);
    signedAnswer(last(), privateKey);
    store.reload();
    reReport(store, w.orderId, 2);
    const before = ConductorStore.open(store.dir).snapshot.eventCount;

    const item = { ...opts, item: '42', question: 'q1', answer: 'a1' };
    await Promise.allSettled([
      conductorBotChatDecideCommand({ ...opts, message: '42 승인해줘' }),
      conductorBotItemDecideCommand(gate.id, item),
    ]);
    const after = ConductorStore.open(store.dir);
    expect(after.snapshot.eventCount).toBe(before + 1);
    const closed = after.snapshot.gates[gate.id]!;
    expect(closed).toMatchObject({
      status: 'resolved',
      decision: 'approved',
      deliveryPending: true,
    });

    await conductorBotChatDecideCommand({ ...opts, message: `${gate.id} 승인해줘` });
    expect(last()).toMatchObject({
      alreadyResolved: true,
      decisionId: closed.receipt!.id,
      deliveryId: closed.receipt!.deliveryId,
    });
    await conductorBotItemDecideCommand(gate.id, item);
    expect(last()).toMatchObject({ alreadyResolved: true, deliveryId: closed.receipt!.deliveryId });
    expect(ConductorStore.open(store.dir).snapshot.eventCount).toBe(before + 1);
  });
});

describe('승인 뒤 워커 전달', () => {
  it('전달 전에 워커가 보고만 갱신해 다시 요청해도 새 게이트 없이 같은 결정을 한 번 전달한다', async () => {
    const { store, gate, w, opts } = fixture();
    await conductorBotChatOfferCommand(gate.id, opts);
    await conductorBotChatDecideCommand({ ...opts, message: `${gate.id} 승인해줘` });
    const decided = last();
    store.reload();
    expect(reReport(store, w.orderId, 2).id).toBe(gate.id);
    expect(store.openGates(w.orderId)).toHaveLength(0);

    const send = vi.fn(async () => {});
    await tick(store, sendingDeps(send), { force: true });
    expect(send).toHaveBeenCalledOnce();
    await tick(store, sendingDeps(send), { force: true });
    expect(send).toHaveBeenCalledOnce();
    await conductorBotGateCommand(gate.id, opts);
    expect(last()).toMatchObject({
      delivery: 'delivered',
      deliveryId: decided.deliveryId,
      decisionId: decided.decisionId,
    });
  });

  it.each([
    ['HEAD', 'HEAD', { readApprovalEvidence: { head: 'c'.repeat(40), base } }],
    ['base', 'base', { readApprovalEvidence: { head, base: 'release' } }],
    ['담당 워커', '담당 워커', { handle: 'ctx_2' }],
  ] as const)(
    '전달 전에 %s가 바뀌면 전달을 막고 최신 보고로 새 게이트 하나를 연다',
    async (_, detail, change) => {
      const { store, gate, w, opts } = fixture();
      await conductorBotChatOfferCommand(gate.id, opts);
      await conductorBotChatDecideCommand({ ...opts, message: `${gate.id} 승인해줘` });
      store.reload();
      reReport(store, w.orderId, 2);
      if ('handle' in change) store.updateWorker(w.id, { handle: change.handle });
      const send = vi.fn(async () => {});
      const evidence =
        'readApprovalEvidence' in change ? change.readApprovalEvidence : { head, base };
      const deps = {
        ...sendingDeps(send),
        readApprovalEvidence: async () => ({ ...evidence, state: 'OPEN', draft: false }),
      };
      await tick(store, deps, { force: true });
      expect(send).not.toHaveBeenCalled();
      const open = store.openGates(w.orderId);
      expect(open).toHaveLength(1);
      expect(open[0]!.id).not.toBe(gate.id);
      // 결정을 기다리는 동안 들어온 재보고가 새 게이트에 실린다. 옛 게이트의 사유는 그대로다
      expect(open[0]!.reason).toContain('검증 보고 2');
      expect(open[0]!.refs).toEqual(['report-2.md']);
      expect(store.snapshot.gates[gate.id]!.reason).toBe('머지 승인: 검증 보고 1');
      await conductorBotGateCommand(gate.id, opts);
      expect(last()).toMatchObject({
        delivery: 'superseded',
        deliveryDetail: expect.stringContaining(detail),
      });
    },
  );

  it('대신할 게이트는 replaces로 바뀐 게이트를 건너뛰고 그 밖의 재보고는 기다리는 결정을 받는다', async () => {
    const { store, gate, w, opts } = fixture();
    await conductorBotChatOfferCommand(gate.id, opts);
    await conductorBotChatDecideCommand({ ...opts, message: `${gate.id} 승인해줘` });
    store.reload();
    const req = { type: 'merge' as const, orderId: w.orderId, reason: '머지 승인: 다시' };
    expect(openOrReuse(store, req)).toMatchObject({ reused: true, gate: { id: gate.id } });
    const replaced = openOrReuse(store, { ...req, replaces: gate.id });
    expect(replaced.reused).toBe(false);
    expect(replaced.gate.id).not.toBe(gate.id);
  });

  it('같은 문구 재보고는 최신 보고를 안 남기고 여러 번 재보고하면 마지막 보고만 재시작 뒤에도 남는다', async () => {
    const { store, gate, w, opts } = fixture();
    await conductorBotChatOfferCommand(gate.id, opts);
    await conductorBotChatDecideCommand({ ...opts, message: `${gate.id} 승인해줘` });
    store.reload();
    reReport(store, w.orderId, 1);
    expect(store.snapshot.gates[gate.id]!.latestReport).toBeUndefined();
    reReport(store, w.orderId, 2);
    reReport(store, w.orderId, 3);
    const expected = { reason: '머지 승인: 검증 보고 3', refs: ['report-3.md'] };
    expect(store.snapshot.gates[gate.id]!.latestReport).toMatchObject(expected);
    expect(store.snapshot.gates[gate.id]).toMatchObject({
      reason: '머지 승인: 검증 보고 1',
      refs: ['report-1.md'],
    });
    expect(ConductorStore.open(store.dir).snapshot.gates[gate.id]!.latestReport).toMatchObject(
      expected,
    );
  });

  it('전달을 기다리는 결정이 둘이면 재보고는 나중에 결정한 게이트에 붙는다', async () => {
    // 두 결정이 같은 밀리초에 찍히면 순서를 가를 수 없어서 단계마다 시계를 1초씩 올린다
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const tickClock = () => vi.setSystemTime(Date.now() + 1000);
    const { store, gate, w, opts } = fixture();
    await conductorBotChatOfferCommand(gate.id, opts);
    await conductorBotChatDecideCommand({ ...opts, message: `${gate.id} 승인해줘` });
    store.reload();
    tickClock();
    const next = openOrReuse(store, {
      type: 'merge',
      orderId: w.orderId,
      reason: '머지 승인: 대신할 게이트',
      replaces: gate.id,
    }).gate;
    tickClock();
    await conductorBotChatOfferCommand(next.id, opts);
    await conductorBotChatDecideCommand({ ...opts, message: `${next.id} 승인해줘` });
    store.reload();
    expect(store.snapshot.gates[gate.id]!.deliveryPending).toBe(true);
    expect(store.snapshot.gates[next.id]!.deliveryPending).toBe(true);
    expect(reReport(store, w.orderId, 2).id).toBe(next.id);
  });

  it('전달이 실패하면 재시작 뒤 저장된 결정과 같은 전달 ID로 다시 보낸다', async () => {
    const { store, gate, opts } = fixture();
    await conductorBotChatOfferCommand(gate.id, opts);
    await conductorBotChatDecideCommand({ ...opts, message: `${gate.id} 승인해줘` });
    const decided = last();

    const failing = vi.fn(async () => {
      throw new Error('터미널 응답 없음');
    });
    await tick(ConductorStore.open(store.dir), sendingDeps(failing), { force: true });
    expect(failing).toHaveBeenCalled();
    await conductorBotGateCommand(gate.id, opts);
    // send가 던지면 실제로 닿았는지 몰라서 unknown으로 남기고 다음 tick에 다시 보낸다
    expect(last()).toMatchObject({ delivery: 'unknown', deliveryPending: true });

    const restarted = ConductorStore.open(store.dir);
    const send = vi.fn(async () => {});
    await tick(restarted, sendingDeps(send), { force: true });
    expect(send).toHaveBeenCalledOnce();
    await conductorBotGateCommand(gate.id, opts);
    expect(last()).toMatchObject({
      delivery: 'delivered',
      deliveryId: decided.deliveryId,
      decisionId: decided.decisionId,
    });
  });
});

describe('업그레이드 전에 저장한 결정', () => {
  const legacyReceipt = (store: ConductorStore, gateId: string, workerId: string) => ({
    id: 'decision-legacy',
    deliveryId: 'delivery-legacy',
    target: decisionTargets(store, matchBotGate(store, gateId))[1]!,
    repo,
    workerId,
    prRef: pr,
    head,
    base,
  });

  it('옛 해시 공식은 업그레이드 전 코드와 같은 값을 낸다', () => {
    const { store, gate, w } = fixture();
    const o = store.order(w.orderId)!;
    const expected = createHash('sha256')
      .update(
        JSON.stringify([
          gate.id,
          gate.openedAt,
          'merge',
          o.id,
          '머지 승인: 검증 보고 1',
          ['report-1.md'],
          [],
          repo,
          o.scope,
          pr,
          w.id,
          'orca-worktree',
          'ctx_1',
        ]),
      )
      .digest('hex');
    expect(decisionTargets(store, matchBotGate(store, gate.id))[1]).toBe(expected);
  });

  it('옛 해시로 남은 영수증도 범위가 그대로면 한 번 전달한다', async () => {
    const { store, gate, w } = fixture();
    resolveGate(store, gate.id, 'approved', undefined, {
      deliveryPending: true,
      receipt: legacyReceipt(store, gate.id, w.id),
    });
    const send = vi.fn(async () => {});
    await tick(store, sendingDeps(send), { force: true });
    await tick(store, sendingDeps(send), { force: true });
    expect(send).toHaveBeenCalledOnce();
  });

  it('옛 해시로 남은 영수증도 담당 워커가 바뀌면 전달을 막고 새 게이트 하나를 연다', async () => {
    const { store, gate, w } = fixture();
    resolveGate(store, gate.id, 'approved', undefined, {
      deliveryPending: true,
      receipt: legacyReceipt(store, gate.id, w.id),
    });
    store.updateWorker(w.id, { handle: 'ctx_2' });
    const send = vi.fn(async () => {});
    await tick(store, sendingDeps(send), { force: true });
    expect(send).not.toHaveBeenCalled();
    expect(store.snapshot.gates[gate.id]).toMatchObject({ deliveryOutcome: 'superseded' });
    const open = store.openGates(w.orderId);
    expect(open).toHaveLength(1);
    expect(open[0]!.id).not.toBe(gate.id);
  });
});
