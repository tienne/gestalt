import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  conductorBotChatOfferCommand,
  conductorBotDecideCommand,
  conductorBotGateCommand,
  conductorBotItemDecideCommand,
  conductorGateResolveCommand,
} from '../../../src/cli/commands/conductor.js';
import {
  approvalMessage,
  BOT_POLICY_FILE,
  decisionId,
  decisionTarget,
  gateApprovalMessage,
  matchBotGate,
} from '#conductor/conductor/bot-approval.js';
import { botGateView } from '#conductor/conductor/bot-decision.js';
import { changeBotOwner } from '#conductor/conductor/bot-owner.js';
import { tick } from '#conductor/conductor/engine.js';
import { openOrReuse } from '#conductor/conductor/gates.js';
import { OrcaLauncher } from '#conductor/conductor/launcher.js';
import * as attestation from '#conductor/conductor/orca-approval-attestation.js';
import {
  itemBinding,
  parseItemShow,
  readItemDecision,
} from '#conductor/conductor/orca-item-approval.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { trustedItemDecisionId } from '#conductor/conductor/trusted-chat-approval.js';
import type { Gate } from '#conductor/conductor/types.js';
import { loadConfig } from '#core/core/config.js';
import {
  cleanupStateDirs,
  orcaAskData,
  order,
  tempStateDir,
  worker,
  noShip,
} from '../../../packages/conductor/tests/unit/conductor/fixtures.js';

// 가상 레포, 봇, 승인자만 쓴다
const owner = { botId: 'ops-bot', name: 'Conductor', chatId: 'ops-home' };
const other = { botId: 'other-bot', name: 'Other', chatId: 'other-home' };
const repo = 'acme/app';
const pr = `${repo}#42`;
const sha = 'a'.repeat(40);

function executable(path: string, body: string) {
  writeFileSync(path, `#!/bin/sh\nset -eu\n${body}\n`);
  chmodSync(path, 0o700);
}

/** 운영 봇 채팅에서 도는 Orca CLI. item show는 itemFile을 그대로 돌려준다 */
function fakeOrca(caller: typeof owner) {
  const dir = tempStateDir();
  const exe = join(dir, 'orca');
  const itemFile = join(dir, 'item.json');
  const chats = {
    ok: true,
    result: { bot: caller.name, chats: [{ id: caller.chatId, self: true, closed: false }] },
  };
  const roster = {
    ok: true,
    result: {
      bots: [owner, other].map((b) => ({ id: b.botId, name: b.name, paused: false })),
    },
  };
  executable(
    exe,
    `
case "$2" in
chats) echo '${JSON.stringify(chats)}' ;;
list) echo '${JSON.stringify(roster)}' ;;
item) cat '${itemFile}' ;;
*) exit 1 ;;
esac`,
  );
  vi.stubEnv('ORCA_CLI_COMMAND', exe);
  vi.stubEnv('ORCA_AGENT_SESSION_ID', 'mock-session-id');
  return (show: unknown) => writeFileSync(itemFile, JSON.stringify({ ok: true, result: show }));
}

function fakePr(head = sha, base = 'main', change?: { headRefOid?: string; baseRefName?: string }) {
  const bin = tempStateDir();
  const evidence = {
    headRefOid: head,
    baseRefName: base,
    state: 'OPEN',
    isDraft: false,
    statusCheckRollup: [{ name: 'CI', conclusion: 'SUCCESS' }],
  };
  const first = `echo '${JSON.stringify(evidence)}'`;
  executable(
    join(bin, 'gh'),
    `echo x >> '${bin}/calls'\n` +
      (change
        ? `if [ -e '${bin}/read' ]; then
  echo '${JSON.stringify({ ...evidence, ...change })}'
else
  touch '${bin}/read'
  ${first}
fi`
        : first),
  );
  vi.stubEnv('PATH', `${bin}:${process.env['PATH'] ?? ''}`);
  const calls = join(bin, 'calls');
  return () => (existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').length - 1 : 0);
}

let lines: string[];
beforeEach(() => {
  lines = [];
  vi.stubEnv('GESTALT_CONDUCTOR_WORKER_ID', undefined);
  vi.stubEnv('ORCA_AGENT_SESSION_TOOL_TOKEN', undefined);
  vi.spyOn(console, 'log').mockImplementation((v: unknown) => void lines.push(String(v)));
  vi.spyOn(console, 'error').mockImplementation((v: unknown) => void lines.push(String(v)));
  vi.spyOn(process, 'exit').mockImplementation(((code: number) => {
    throw new Error(`exit ${code}`);
  }) as never);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  cleanupStateDirs();
});

const last = () => JSON.parse(lines.at(-1)!);

function fixture(
  type: 'merge' | 'file-overlap' | 'review-manual-switch' = 'merge',
  workerOverrides: Parameters<typeof worker>[1] = { kind: 'git-worktree' },
) {
  const store = ConductorStore.open(tempStateDir());
  const o = order({ repo, prRef: pr, status: 'running' });
  const w = worker(o.id, workerOverrides);
  store.addOrder({ ...o, workerId: w.id });
  store.startWorker(w);
  const { gate } = openOrReuse(store, {
    type,
    orderId: o.id,
    reason: '사람 확인',
    refs: ['src/a.ts'],
  });
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  const approvers = { [repo]: { 'approver-1': pem } };
  writeFileSync(
    join(store.dir, BOT_POLICY_FILE),
    JSON.stringify({ mergeApprovers: approvers, gateApprovers: approvers }),
  );
  changeBotOwner(store.dir, undefined, owner);
  return { store, gate, privateKey };
}

function signFor(
  store: ConductorStore,
  gate: Gate,
  key: KeyObject,
  decision: 'approved' | 'rejected',
  head = sha,
) {
  const target = matchBotGate(store, gate.id);
  return sign(
    null,
    Buffer.from(
      gateApprovalMessage(
        target,
        gate.type === 'file-overlap' ? undefined : head,
        decision,
        'main',
      ),
    ),
    key,
  ).toString('base64');
}

function bindingOf(store: ConductorStore, gate: Gate, head: string | undefined, base?: string) {
  const target = matchBotGate(store, gate.id);
  return itemBinding(target, decisionTarget(store, target), head, base);
}

function show(
  store: ConductorStore,
  gate: Gate,
  answerText: string,
  over: { head?: string; chat?: string; answerActor?: object; extra?: object[] } = {},
): { item: unknown; events: { id: string; kind: string; actor: object; data: object }[] } {
  const binding = bindingOf(store, gate, over.head ?? sha, 'main');
  const bot = { kind: 'bot', botId: owner.botId, chatId: owner.chatId };
  return {
    item: {
      uid: 'uid-7',
      number: 7,
      owner: { botId: owner.botId, name: owner.name },
      chat: { id: over.chat ?? owner.chatId, kind: 'home', title: null },
    },
    events: [
      { id: 'e10', kind: 'made', actor: bot, data: {} },
      {
        id: 'e11',
        kind: 'commented',
        actor: bot,
        data: { text: `${gate.reason}\n${binding}`, questions: [{ prompt: '진행할까요?' }] },
      },
      ...(over.extra ?? []),
      {
        id: 'e12',
        kind: 'commented',
        actor: over.answerActor ?? { kind: 'owner' },
        data: { text: answerText, answers: 'e11' },
      },
    ],
  };
}

function setPolicyMode(store: ConductorStore, mode: 'signed' | 'trusted-chat', approvers = true) {
  const policyPath = join(store.dir, BOT_POLICY_FILE);
  const current = JSON.parse(readFileSync(policyPath, 'utf8')) as Record<string, unknown>;
  writeFileSync(
    policyPath,
    JSON.stringify({ ...(approvers ? current : {}), defaultApprovalPolicy: mode }),
  );
}

const itemOpts = (store: ConductorStore) => ({
  stateDir: store.dir,
  item: '7',
  question: 'e11',
  answer: 'e12',
});

describe('Orca 항목 답으로 게이트 종료', () => {
  it('서명이 붙은 사람 답을 Orca에서 읽어 한 번만 결정하고 결정과 전달을 나눠 보인다', async () => {
    const item = fakeOrca(owner);
    fakePr();
    const { store, gate, privateKey } = fixture('merge');
    await conductorBotGateCommand(gate.id, { stateDir: store.dir });
    const listed = last();
    expect(listed.orcaItem.binding).toBe(bindingOf(store, gate, sha));
    // 정책 기본값인 trusted-chat 레포라 선택지 버튼도 함께 켜진다
    expect(listed.orcaItem).toMatchObject({
      options: ['승인', '거절'],
      buttonApproval: { enabled: true },
    });
    expect(listed.type).toBe('merge');

    const sig = signFor(store, gate, privateKey, 'approved');
    item(show(store, gate, `승인\n서명 approver-1 ${sig}`));
    await conductorBotItemDecideCommand(gate.id, itemOpts(store));
    expect(last()).toMatchObject({
      decision: 'approved',
      decisionId: decisionId('approver-1', sig),
      signer: 'approver-1',
      delivery: 'pending',
      source: { kind: 'orca-item', item: 7, question: 'e11', answer: 'e12', botId: owner.botId },
    });
    expect(last().itemReport).toContain('판단: 승인 (서명 approver-1), Orca 항목 7의 답 e12');
    expect(last().itemReport).toContain('결정 접수 및 게이트 반영:');
    expect(last().itemReport).toContain('워커 전달: 대기 중(다음 tick이 전해요)');
    store.reload();
    expect(store.snapshot.gates[gate.id]?.answer).toContain(`--match-head-commit ${sha}`);

    // 같은 이벤트가 다시 와도 결정을 새로 쓰지 않는다
    const events = store.snapshot.eventCount;
    await conductorBotItemDecideCommand(gate.id, itemOpts(store));
    expect(last()).toMatchObject({ alreadyResolved: true, sameAnswer: true });
    store.reload();
    expect(store.snapshot.eventCount).toBe(events);

    // 워커 전달이 실패해 다시 시도하는 중이면 그 상태를 따로 보인다
    store.append({
      type: 'gate-delivery',
      at: store.timestamp(),
      gateId: gate.id,
      pending: true,
      attempts: 2,
    });
    await conductorBotItemDecideCommand(gate.id, { ...itemOpts(store), answer: 'e99' });
    expect(last()).toMatchObject({ alreadyResolved: true, sameAnswer: false, failedAttempts: 2 });
    expect(last().itemReport).toContain('시도 2번');
  });

  it('파일 중첩과 리뷰 수동 전환 게이트도 gateApprovers 서명으로 닫는다', async () => {
    for (const type of ['file-overlap', 'review-manual-switch'] as const) {
      const item = fakeOrca(owner);
      if (type === 'review-manual-switch') fakePr();
      const { store, gate, privateKey } = fixture(type);
      const sig = signFor(store, gate, privateKey, 'rejected');
      item(show(store, gate, `거절\napprover-1 ${sig}`));
      await conductorBotItemDecideCommand(gate.id, itemOpts(store));
      expect(last()).toMatchObject({ decision: 'rejected', delivery: 'pending' });
    }
  });

  it('재리뷰 Orca 질문의 base가 바뀌면 이전 질문의 답을 접수하지 않는다', async () => {
    const item = fakeOrca(owner);
    fakePr();
    const { store, gate, privateKey } = fixture('review-manual-switch');
    await conductorBotGateCommand(gate.id, { stateDir: store.dir });
    const before = last();
    expect(JSON.parse(before.orcaItem.binding)).toEqual(expect.arrayContaining([pr, sha, 'main']));
    const sig = signFor(store, gate, privateKey, 'approved');
    item(show(store, gate, `승인\n서명 approver-1 ${sig}`));
    fakePr(sha, 'release');
    await conductorBotGateCommand(gate.id, { stateDir: store.dir });
    expect(last().orcaItem.binding).not.toBe(before.orcaItem.binding);
    await expect(conductorBotItemDecideCommand(gate.id, itemOpts(store))).rejects.toThrow('exit 1');
    store.reload();
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');
  });

  it('머지 서명 문자열에 한 서명을 파일 중첩 게이트에 옮겨 쓸 수 없다', async () => {
    fakeOrca(owner);
    const { store, gate, privateKey } = fixture('file-overlap');
    const sig = sign(
      null,
      Buffer.from(approvalMessage(gate, pr, sha, 'approved')),
      privateKey,
    ).toString('base64');
    await expect(
      conductorBotDecideCommand(gate.id, {
        stateDir: store.dir,
        decision: 'approved',
        signer: 'approver-1',
        signature: sig,
      }),
    ).rejects.toThrow('exit 1');
    expect(lines.at(-1)).toContain('서명을 확인하지');
    store.reload();
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');
  });

  it('signed 레포에서 서명 없는 클릭 답은 게이트를 열어 두고 서명을 받으라고 알린다', async () => {
    const item = fakeOrca(owner);
    fakePr();
    const { store, gate } = fixture('merge');
    setPolicyMode(store, 'signed');
    const reply = show(store, gate, '승인');
    reply.events[2]!.data = {
      ...reply.events[2]!.data,
      attestation: { issuer: 'claimed', authorized: true },
    };
    item(reply);
    await expect(conductorBotItemDecideCommand(gate.id, itemOpts(store))).rejects.toThrow('exit 1');
    expect(lines.at(-1)).toContain('승인자 서명이 없어');
    expect(lines.at(-1)).toContain('레포별 승인 권한');
    store.reload();
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');
  });

  it('PR HEAD가 바뀌었으면 서명된 답이어도 게이트를 그대로 둔다', async () => {
    const item = fakeOrca(owner);
    fakePr('b'.repeat(40));
    const { store, gate, privateKey } = fixture('merge');
    const sig = signFor(store, gate, privateKey, 'approved');
    item(show(store, gate, `승인\n서명 approver-1 ${sig}`, { head: sha }));
    await expect(conductorBotItemDecideCommand(gate.id, itemOpts(store))).rejects.toThrow('exit 1');
    expect(lines.at(-1)).toContain('질문이 아니에요');
    store.reload();
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');
  });

  it('패널이 먼저 닫은 게이트는 늦게 온 Orca 답이 바꾸지 않는다', async () => {
    const item = fakeOrca(owner);
    fakePr();
    const { store, gate, privateKey } = fixture('merge');
    vi.stubEnv('ORCA_AGENT_SESSION_ID', undefined);
    await conductorGateResolveCommand(gate.id, {
      stateDir: store.dir,
      reject: true,
      deferDelivery: true,
    });
    vi.stubEnv('ORCA_AGENT_SESSION_ID', 'mock-session-id');
    item(
      show(store, gate, `승인\n서명 approver-1 ${signFor(store, gate, privateKey, 'approved')}`),
    );
    await conductorBotItemDecideCommand(gate.id, itemOpts(store));
    expect(last()).toMatchObject({
      decision: 'rejected',
      alreadyResolved: true,
      sameAnswer: false,
    });
  });

  it('동시에 같은 답을 두 번 처리해도 결정은 하나만 남는다', async () => {
    const item = fakeOrca(owner);
    fakePr();
    const { store, gate, privateKey } = fixture('merge');
    item(
      show(store, gate, `승인\n서명 approver-1 ${signFor(store, gate, privateKey, 'approved')}`),
    );
    const runs = await Promise.allSettled([
      conductorBotItemDecideCommand(gate.id, itemOpts(store)),
      conductorBotItemDecideCommand(gate.id, itemOpts(store)),
    ]);
    store.reload();
    const resolved = store.snapshot.gates[gate.id]!;
    expect(resolved.decision).toBe('approved');
    expect(resolved.decisionSource?.answer).toBe('e12');
    // 하나는 닫고 하나는 이미 닫힌 게이트를 보거나 잠금에 막힌다
    expect(runs.every((r) => r.status === 'fulfilled' || /exit 1/.test(String(r.reason)))).toBe(
      true,
    );
  });
});

describe('trusted-chat 레포의 항목 한 줄 답', () => {
  // 버튼과 직접 쓴 답은 Orca가 같은 owner 댓글로 저장한다. 버튼은 requestId가 함께 남는다
  it.each([
    ['한 줄', '승인', 'approved', {}],
    ['한 줄', '거절', 'rejected', {}],
    ['한 줄', 'approved', 'approved', {}],
    ['버튼', '승인', 'approved', { requestId: 'req-1' }],
    ['버튼', '거절', 'rejected', { requestId: 'req-2' }],
  ] as const)(
    '%s 답 %s로 서명 없이 게이트를 닫고 항목 답 경로로 기록한다',
    async (_via, text, decision, extra) => {
      const item = fakeOrca(owner);
      fakePr();
      const { store, gate } = fixture('merge');
      setPolicyMode(store, 'trusted-chat', false);
      const reply = show(store, gate, text);
      reply.events[2]!.data = { text, answers: 'e11', ...extra };
      item(reply);
      await conductorBotItemDecideCommand(gate.id, itemOpts(store));
      const source = {
        kind: 'orca-item',
        botId: owner.botId,
        chatId: owner.chatId,
        item: 7,
        itemUid: 'uid-7',
        question: 'e11',
        answer: 'e12',
      };
      expect(last()).toMatchObject({
        decision,
        signer: `trusted-item:${owner.botId}:${owner.chatId}`,
        source,
        via: {
          kind: 'trusted-item',
          botId: owner.botId,
          chatId: owner.chatId,
          item: 7,
          question: 'e11',
          answer: 'e12',
        },
        decisionId: trustedItemDecisionId(source, decision),
        target: { repo, prRef: pr, head: sha, base: 'main' },
        delivery: 'pending',
      });
      expect(last().itemReport).toContain(
        `운영 채팅의 항목 답 trusted-item:${owner.botId}:${owner.chatId}`,
      );
      store.reload();
      const closed = store.snapshot.gates[gate.id]!;
      expect(closed).toMatchObject({ status: 'resolved', decision });
      if (decision === 'approved') expect(closed.answer).toContain(`--match-head-commit ${sha}`);
      // 로그를 처음부터 다시 읽어도 같은 감사 기록이 남는다
      const replayed = ConductorStore.open(store.dir).snapshot.gates[gate.id]!;
      expect(replayed.decisionVia).toEqual(closed.decisionVia);
      expect(replayed.decisionSource).toEqual(closed.decisionSource);
      expect(replayed.receipt?.id).toBe(closed.receipt?.id);
    },
  );

  it.each([
    ['승인', 'approved'],
    ['거절', 'rejected'],
  ] as const)(
    '질문과 선택지가 text 끝에 붙은 머지 질문도 %s 버튼 답으로 닫는다',
    async (text, decision) => {
      const item = fakeOrca(owner);
      fakePr();
      const { store, gate } = fixture('merge');
      setPolicyMode(store, 'trusted-chat', false);
      const reply = show(store, gate, text);
      reply.events[1]!.data = orcaAskData(
        `${gate.reason}\n${bindingOf(store, gate, sha, 'main')}`,
        { prompt: '머지할까요?' },
      );
      reply.events[2]!.data = { text, answers: 'e11', requestId: 'req-1' };
      item(reply);
      await conductorBotItemDecideCommand(gate.id, itemOpts(store));
      expect(last()).toMatchObject({ decision, target: { prRef: pr, head: sha } });
      store.reload();
      expect(store.snapshot.gates[gate.id]).toMatchObject({ status: 'resolved', decision });
    },
  );

  it('같은 답을 다시 보내면 결정을 새로 쓰지 않고 같은 답이라고 한다', async () => {
    const item = fakeOrca(owner);
    fakePr();
    const { store, gate } = fixture('merge');
    item(show(store, gate, '승인'));
    await conductorBotItemDecideCommand(gate.id, itemOpts(store));
    const decided = last();
    store.reload();
    const events = store.snapshot.eventCount;
    await conductorBotItemDecideCommand(gate.id, itemOpts(store));
    expect(last()).toMatchObject({
      alreadyResolved: true,
      sameAnswer: true,
      decisionId: decided.decisionId,
      deliveryId: decided.deliveryId,
    });
    store.reload();
    expect(store.snapshot.eventCount).toBe(events);
  });

  it('질문의 binding이 지금 PR HEAD와 다르면 받지 않는다', async () => {
    const item = fakeOrca(owner);
    fakePr('b'.repeat(40));
    const { store, gate } = fixture('merge');
    item(show(store, gate, '승인', { head: sha }));
    await expect(conductorBotItemDecideCommand(gate.id, itemOpts(store))).rejects.toThrow('exit 1');
    expect(lines.at(-1)).toContain('질문이 아니에요');
    store.reload();
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');
  });

  it.each([
    [{ headRefOid: 'b'.repeat(40) }, 'PR HEAD가 바뀌었어요'],
    [{ baseRefName: 'release' }, 'PR의 base 브랜치가 바뀌었어요'],
  ] as const)('잠금 안에서 다시 읽은 PR이 %o로 바뀌면 닫지 않는다', async (change, reason) => {
    const item = fakeOrca(owner);
    fakePr(sha, 'main', change);
    const { store, gate } = fixture('merge');
    item(show(store, gate, '승인'));
    await expect(conductorBotItemDecideCommand(gate.id, itemOpts(store))).rejects.toThrow('exit 1');
    expect(lines.at(-1)).toContain(reason);
    store.reload();
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');
  });

  it('다른 질문에 단 답은 받지 않는다', async () => {
    const item = fakeOrca(owner);
    fakePr();
    const { store, gate } = fixture('merge');
    const reply = show(store, gate, '승인');
    reply.events[2]!.data = { text: '승인', answers: 'e10' };
    item(reply);
    await expect(conductorBotItemDecideCommand(gate.id, itemOpts(store))).rejects.toThrow('exit 1');
    expect(lines.at(-1)).toContain('답의 질문이 달라요');
    store.reload();
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');
  });

  it('승인자가 없는 채팅 승인 레포는 서명 두 줄 답을 승인자 준비 오류로 멈추고 게이트를 연 채 둔다', async () => {
    const item = fakeOrca(owner);
    // 질문의 binding을 맞추려면 HEAD가 필요해서 첫 조회는 한다
    const ghReads = fakePr();
    const { store, gate } = fixture('merge');
    setPolicyMode(store, 'trusted-chat', false);
    item(show(store, gate, `승인\n서명 approver-1 ${'A'.repeat(86)}==`));
    await expect(conductorBotItemDecideCommand(gate.id, itemOpts(store))).rejects.toThrow('exit 1');
    expect(lines.at(-1)).toContain(`${repo} 레포에는 게이트를 닫을 승인자가 등록되지 않았어요`);
    store.reload();
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');
    expect(ghReads()).toBe(1);
  });

  it('질문을 단 뒤 담당 워커가 바뀌면 옛 질문의 한 줄 답을 받지 않는다', async () => {
    const item = fakeOrca(owner);
    fakePr();
    const { store, gate } = fixture('merge');
    setPolicyMode(store, 'trusted-chat', false);
    item(show(store, gate, '승인'));
    const next = worker(gate.orderId!, { kind: 'git-worktree' });
    store.startWorker(next);
    store.updateOrder(gate.orderId!, { workerId: next.id });
    await expect(conductorBotItemDecideCommand(gate.id, itemOpts(store))).rejects.toThrow('exit 1');
    expect(lines.at(-1)).toContain('질문이 아니에요');
    store.reload();
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');
  });

  it('한 줄 거절로 닫은 뒤에도 워커가 같은 요청을 다시 올리면 다시 승인받을 수 있다', async () => {
    const item = fakeOrca(owner);
    fakePr();
    const { store, gate } = fixture('merge');
    setPolicyMode(store, 'trusted-chat', false);
    item(show(store, gate, '거절'));
    await conductorBotItemDecideCommand(gate.id, itemOpts(store));
    store.reload();
    expect(store.snapshot.gates[gate.id]).toMatchObject({
      status: 'resolved',
      decision: 'rejected',
      deliveryPending: true,
    });
    const req = { type: 'merge' as const, orderId: gate.orderId!, reason: '사람 확인' };
    // 전달을 기다리는 동안 다시 올린 요청은 거절 결정에 붙어 워커가 그 결정을 먼저 받는다
    expect(openOrReuse(store, req)).toMatchObject({ reused: true, gate: { id: gate.id } });
    store.append({
      type: 'gate-delivery',
      at: store.timestamp(),
      gateId: gate.id,
      pending: false,
      outcome: 'delivered',
    });
    const reopened = openOrReuse(store, req);
    expect(reopened.reused).toBe(false);
    expect(reopened.gate).toMatchObject({ status: 'open', orderId: gate.orderId, type: 'merge' });
    expect(reopened.gate.id).not.toBe(gate.id);
  });

  function failingGh() {
    const bin = tempStateDir();
    executable(join(bin, 'gh'), `echo 'gh 실패' >&2\nexit 1`);
    vi.stubEnv('PATH', `${bin}:${process.env['PATH'] ?? ''}`);
  }

  const unavailable = {
    channel: { kind: 'unavailable', itemApproval: false },
    guidance: expect.stringContaining('지금은 승인을 받을 수 없어요'),
    evidenceError: 'GitHub에서 검증 결과를 읽지 못했어요',
  };

  it.each([
    ['승인자가 없는', false],
    ['승인자가 있는', true],
  ] as const)(
    'GitHub를 못 읽으면 %s 채팅 승인 레포의 bot gate는 승인 안내 없이 이유만 싣는다',
    async (_, approvers) => {
      fakeOrca(owner);
      const { store, gate } = fixture('merge');
      setPolicyMode(store, 'trusted-chat', approvers);
      failingGh();
      await conductorBotGateCommand(gate.id, { stateDir: store.dir });
      const view = last();
      expect(view).toMatchObject({
        approverReady: approvers,
        approvalPolicy: 'trusted-chat',
        ...unavailable,
      });
      expect(view.guidance).not.toContain('chat-offer');
      expect(view.orcaItem).toBeUndefined();
      expect(view.messages).toBeUndefined();
      expect(view.evidence).toBeUndefined();
    },
  );

  it.each([
    ['승인자가 없는', false],
    ['승인자가 있는', true],
  ])(
    'GitHub 계정 토큰을 못 꺼내면 %s 레포도 계정 이름 없이 고정 문구만 싣고 원문은 stderr에 남긴다',
    async (_, approvers) => {
      const { store, gate } = fixture('merge');
      setPolicyMode(store, 'trusted-chat', approvers);
      failingGh();
      const ctx = {
        store,
        config: { ...loadConfig().conductor, accounts: { [repo]: 'secret-acct' } },
        env: {},
        cwd: store.dir,
        warn: vi.fn(),
      };
      const view = await botGateView(ctx, owner, gate.id);
      expect(view).toMatchObject({
        approverReady: approvers,
        channel: { kind: 'unavailable', itemApproval: false },
        evidenceError: 'GitHub에서 PR을 읽지 못했어요',
      });
      expect(JSON.stringify(view)).not.toContain('secret-acct');
      expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('secret-acct');
    },
  );

  it('GitHub를 못 읽으면 서명 정책 레포의 bot gate는 실패한다', async () => {
    fakeOrca(owner);
    const { store, gate } = fixture('merge');
    setPolicyMode(store, 'signed');
    failingGh();
    await expect(conductorBotGateCommand(gate.id, { stateDir: store.dir })).rejects.toThrow(
      'exit 1',
    );
  });

  it('GitHub를 못 읽으면 chat-offer도 실패하고 채팅 승인 안내를 남기지 않는다', async () => {
    fakeOrca(owner);
    const { store, gate } = fixture('merge');
    setPolicyMode(store, 'trusted-chat', false);
    failingGh();
    await expect(conductorBotChatOfferCommand(gate.id, { stateDir: store.dir })).rejects.toThrow(
      'exit 1',
    );
    store.reload();
    expect(store.snapshot.gates[gate.id]?.chatApprovalOffer).toBeUndefined();
  });
});

describe('Orca 공식 승인 증빙 계약', () => {
  type Proof = Omit<attestation.OrcaApprovalAttestation, 'signature'>;

  function buttonFixture(
    decision: Proof['decision'] = 'approved',
    change?: Parameters<typeof fakePr>[2],
    workerOverrides?: Parameters<typeof fixture>[1],
  ) {
    const item = fakeOrca(owner);
    fakePr(sha, 'main', change);
    const { store, gate, privateKey: approverKey } = fixture('merge', workerOverrides);
    item(show(store, gate, decision === 'approved' ? '승인' : '거절'));
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const now = Date.now();
    const proof: Proof = {
      version: 'gestalt/orca-approval/v1',
      issuer: 'orca-fixture',
      botId: owner.botId,
      chatId: owner.chatId,
      item: 7,
      itemUid: 'uid-7',
      question: 'e11',
      answer: 'e12',
      decision,
      targetHash: attestation.orcaApprovalTargetHash(
        decisionTarget(store, matchBotGate(store, gate.id)),
        { head: sha, base: 'main' },
      ),
      approver: 'approver-1',
      authorized: true,
      issuedAt: now - 100,
      expiresAt: now + 60_000,
    };
    const read = vi.fn<attestation.OrcaApprovalIssuer['read']>();
    const official = vi.spyOn(attestation, 'officialOrcaApprovalIssuer').mockResolvedValue({
      id: proof.issuer,
      publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
      read,
    });
    const issue = (overrides: Partial<Proof> = {}, key = privateKey) => {
      const p = { ...proof, ...overrides };
      const bytes = JSON.stringify([
        p.version,
        p.issuer,
        p.botId,
        p.chatId,
        p.item,
        p.itemUid,
        p.question,
        p.answer,
        p.decision,
        p.targetHash,
        p.approver,
        p.authorized,
        p.issuedAt,
        p.expiresAt,
      ]);
      return { ...p, signature: sign(null, Buffer.from(bytes), key).toString('base64') };
    };
    read.mockResolvedValue(issue());
    return { store, gate, now, proof, read, official, issue, approverKey };
  }

  it.each(['approved', 'rejected'] as const)(
    '같은 범위의 %s 결정만 한 번 기록하고 기존 방식으로 전달한다',
    async (decision) => {
      const { store, gate, proof, read, official } = buttonFixture(decision);
      await conductorBotGateCommand(gate.id, { stateDir: store.dir });
      expect(last().orcaItem).toMatchObject({
        options: ['승인', '거절'],
        buttonApproval: { enabled: true, targetHash: proof.targetHash },
      });
      expect(last().channel).toMatchObject({ kind: 'orca-item', itemApproval: true });
      // 워커가 검증 보고만 갱신해 같은 승인을 다시 요청해도 질문에 실은 대상 해시는 그대로다
      openOrReuse(store, {
        type: gate.type,
        orderId: gate.orderId!,
        reason: '검증 보고 갱신',
        refs: ['report-2.md'],
      });

      await conductorBotItemDecideCommand(gate.id, itemOpts(store));
      expect(read).toHaveBeenCalledExactlyOnceWith({
        kind: 'orca-item',
        botId: proof.botId,
        chatId: proof.chatId,
        item: proof.item,
        itemUid: proof.itemUid,
        question: proof.question,
        answer: proof.answer,
      });
      expect(last()).toMatchObject({
        decision,
        signer: proof.approver,
        delivery: 'pending',
        decisionId: expect.stringMatching(/^[0-9a-f]{64}$/),
        deliveryId: expect.any(String),
        source: { attestation: { issuer: proof.issuer } },
      });
      const reported = last();
      store.reload();
      const recorded = store.snapshot.gates[gate.id]!;
      if (decision === 'approved') expect(recorded.answer).toContain(`--match-head-commit ${sha}`);
      else expect(recorded.answer).toBeUndefined();
      const count = store.snapshot.eventCount;

      official.mockResolvedValue(undefined);
      await conductorBotItemDecideCommand(gate.id, itemOpts(store));
      expect(last()).toMatchObject({
        decision,
        decisionId: reported.decisionId,
        deliveryId: reported.deliveryId,
        source: reported.source,
        alreadyResolved: true,
        sameAnswer: true,
      });
      expect(read).toHaveBeenCalledTimes(1);
      store.reload();
      expect(store.snapshot.eventCount).toBe(count);
    },
  );

  it('동시 접수와 전달 기록 중단 뒤에도 같은 결정과 전달 ID를 쓴다', async () => {
    const { store, gate } = buttonFixture('approved', undefined, {
      kind: 'orca-worktree',
      handle: 'ctx_approval',
    });
    await Promise.all([
      conductorBotItemDecideCommand(gate.id, itemOpts(store)),
      conductorBotItemDecideCommand(gate.id, itemOpts(store)),
    ]);
    store.reload();
    const receipt = store.snapshot.gates[gate.id]!.receipt!;
    const receipts = lines.map((line) => JSON.parse(line));
    expect(receipts.filter(({ alreadyResolved }) => !alreadyResolved)).toHaveLength(1);
    expect(receipts).toEqual([
      expect.objectContaining({ decisionId: receipt.id, deliveryId: receipt.deliveryId }),
      expect.objectContaining({
        sameAnswer: true,
        decisionId: receipt.id,
        deliveryId: receipt.deliveryId,
      }),
    ]);

    const deliveries: string[] = [];
    const accepted = new Set<string>();
    const launcher = new OrcaLauncher({
      orcaCommand: 'fixture-orca',
      promptDir: tempStateDir(),
      repoPaths: {},
      runner: async (_cmd, args) => {
        expect(args.slice(0, 4)).toEqual([
          'orchestration',
          'send',
          '--to',
          'dispatch:ctx_approval',
        ]);
        const id = args[args.indexOf('--retry-request') + 1]!;
        deliveries.push(id);
        accepted.add(id);
        return { code: 0, stdout: 'Sent msg-fixture', stderr: '' };
      },
    });
    const deps = {
      config: loadConfig().conductor,
      env: {},
      launchers: { 'orca-worktree': launcher },
      orcaAvailable: true,
      readShip: noShip,
      readApprovalEvidence: async () => ({ head: sha, base: 'main', state: 'OPEN', draft: false }),
    };
    const append = store.append.bind(store);
    vi.spyOn(store, 'append').mockImplementation((event) => {
      if (event.type === 'gate-delivery' && event.outcome === 'delivered')
        throw new Error('전송 직후 기록 중단');
      append(event);
    });
    await tick(store, deps, { force: true });
    const reopened = ConductorStore.open(store.dir);
    expect(reopened.snapshot.gates[gate.id]).toMatchObject({ receipt, deliveryOutcome: 'unknown' });
    await tick(reopened, deps, { force: true });
    await tick(ConductorStore.open(store.dir), deps, { force: true });
    expect(deliveries).toEqual([receipt.deliveryId, receipt.deliveryId]);
    expect(accepted.size).toBe(1);
    await conductorBotGateCommand(gate.id, { stateDir: store.dir });
    expect(last()).toMatchObject({
      decisionId: receipt.id,
      deliveryId: receipt.deliveryId,
      delivery: 'delivered',
      deliveryPending: false,
    });
  });

  it.each<[Partial<Proof>, string]>([
    [{ issuer: 'other-issuer' }, '발행자가 달라요'],
    [{ botId: other.botId }, '봇, 채팅, 항목 또는 이벤트가 달라요'],
    [{ chatId: other.chatId }, '봇, 채팅, 항목 또는 이벤트가 달라요'],
    [{ item: 8 }, '봇, 채팅, 항목 또는 이벤트가 달라요'],
    [{ itemUid: 'another-item' }, '봇, 채팅, 항목 또는 이벤트가 달라요'],
    [{ question: 'e20' }, '봇, 채팅, 항목 또는 이벤트가 달라요'],
    [{ answer: 'e13' }, '봇, 채팅, 항목 또는 이벤트가 달라요'],
    [{ decision: 'rejected' }, '결정이 달라요'],
    [{ targetHash: '0'.repeat(64) }, '게이트 대상이 달라요'],
    [{ authorized: false }, 'Orca가 확인한 승인 권한이 없어요'],
    [{ approver: 'unlisted' }, '이 레포의 머지 승인 권한이 없는'],
  ])('다른 값으로 발행한 증빙 %j을 거절한다', async (overrides, reason) => {
    const { store, gate, issue, read } = buttonFixture();
    const count = store.snapshot.eventCount;
    read.mockResolvedValue(issue(overrides));
    await expect(conductorBotItemDecideCommand(gate.id, itemOpts(store))).rejects.toThrow('exit 1');
    expect(lines.at(-1)).toContain(reason);
    store.reload();
    expect(store.snapshot.eventCount).toBe(count);
  });

  it.each(['expired', 'future', 'tampered', 'wrong-key', 'missing'] as const)(
    '%s 증빙으로는 게이트를 닫지 않는다',
    async (caseName) => {
      const { store, gate, proof, now, issue, read, approverKey } = buttonFixture();
      const fixtures = {
        expired: { value: issue({ expiresAt: now - 1 }), reason: '유효기간' },
        future: { value: issue({ issuedAt: proof.expiresAt - 1 }), reason: '유효기간' },
        tampered: { value: { ...issue(), expiresAt: proof.expiresAt + 1 }, reason: '증빙 서명' },
        'wrong-key': { value: issue({}, approverKey), reason: '증빙 서명' },
        missing: { value: undefined, reason: '증빙 형식' },
      };
      const { value, reason } = fixtures[caseName];
      read.mockResolvedValue(value);
      await expect(conductorBotItemDecideCommand(gate.id, itemOpts(store))).rejects.toThrow(
        'exit 1',
      );
      expect(lines.at(-1)).toContain(reason);
      store.reload();
      expect(store.snapshot.gates[gate.id]).toMatchObject({ status: 'open' });
    },
  );

  it.each([
    [{ headRefOid: 'b'.repeat(40) }, 'PR HEAD가 바뀌었어요'],
    [{ baseRefName: 'release' }, 'PR의 base 브랜치가 바뀌었어요'],
  ] as const)(
    '증빙이 맞아도 잠금 안에서 PR 대상이 바뀌면 결정하지 않는다',
    async (change, reason) => {
      const { store, gate, read } = buttonFixture('approved', change);
      await expect(conductorBotItemDecideCommand(gate.id, itemOpts(store))).rejects.toThrow(
        'exit 1',
      );
      expect(read).toHaveBeenCalledTimes(1);
      expect(lines.at(-1)).toContain(reason);
      store.reload();
      expect(store.snapshot.gates[gate.id]).toMatchObject({ status: 'open' });
    },
  );
});

describe('Orca 항목 답 판독', () => {
  const store = () => fixture('file-overlap');
  const read = (s: unknown, gate: Gate, st: ConductorStore, over = {}) =>
    readItemDecision({
      show: parseItemShow(s),
      owner,
      item: 7,
      question: 'e11',
      answer: 'e12',
      binding: bindingOf(st, gate, undefined),
      ...over,
    });
  const sig = 'A'.repeat(86) + '==';

  it('다른 채팅, 다른 봇의 질문, 사람이 아닌 답, 임의 본문, 오래된 질문을 받지 않는다', () => {
    const { store: st, gate } = store();
    expect(() => read(show(st, gate, `승인\n서명 x ${sig}`, { chat: 'other' }), gate, st)).toThrow(
      '운영 봇 채팅이 만든',
    );
    expect(() =>
      read(
        show(st, gate, `승인\n서명 x ${sig}`, { answerActor: { kind: 'bot', botId: owner.botId } }),
        gate,
        st,
      ),
    ).toThrow('사람이 Orca 화면에서');
    expect(() => read(show(st, gate, '좋아요 진행해 주세요'), gate, st)).toThrow(
      '승인이나 거절로 읽을 수 없는',
    );
    expect(() => read(show(st, gate, `constructor\n서명 x ${sig}`), gate, st)).toThrow(
      '승인이나 거절로 읽을 수 없는',
    );
    expect(read(show(st, gate, '승인'), gate, st)).toMatchObject({
      decision: 'approved',
      kind: 'button',
    });
    const wrongQuestion = show(st, gate, '승인');
    wrongQuestion.events[2]!.data = { text: '승인', answers: 'e10' };
    expect(() => read(wrongQuestion, gate, st)).toThrow('답의 질문이 달라요');
    const newer = {
      id: 'e115',
      kind: 'commented',
      actor: { kind: 'bot', botId: owner.botId, chatId: owner.chatId },
      data: { text: `다시 묻습니다\n${bindingOf(st, gate, undefined)}` },
    };
    expect(() => read(show(st, gate, `승인\n서명 x ${sig}`, { extra: [newer] }), gate, st)).toThrow(
      '더 새 질문',
    );
    const forged = show(st, gate, `승인\n서명 x ${sig}`);
    forged.events[1]!.actor = { kind: 'bot', botId: other.botId, chatId: other.chatId };
    expect(() => read(forged, gate, st)).toThrow('운영 봇의 질문이 아니에요');
    expect(() => read(show(st, gate, `승인\n서명 x ${sig}`), gate, st, { answer: 'e10' })).toThrow(
      '먼저 남은 답',
    );
    expect(read(show(st, gate, `승인\n서명 approver-9 ${sig}`), gate, st)).toMatchObject({
      decision: 'approved',
      signer: 'approver-9',
    });
  });

  // Orca 1.4.269는 선택지 버튼과 직접 쓴 답을 같은 owner 댓글로 저장한다. 버튼은 선택지 이름이 text에 들어간다
  it.each([
    ['버튼', '승인', 'approved', { requestId: 'req-1' }],
    ['버튼', '거절', 'rejected', { requestId: 'req-2' }],
    ['직접 답', '승인', 'approved', {}],
    ['직접 답', '거절', 'rejected', {}],
  ] as const)('%s %s을 Orca가 기록한 모양 그대로 읽는다', (_via, text, decision, extra) => {
    const { store: st, gate } = store();
    const reply = show(st, gate, text, { answerActor: { kind: 'owner', device: 'phone-1' } });
    reply.events[2]!.data = { text, answers: 'e11', ...extra };
    expect(read(reply, gate, st)).toMatchObject({
      decision,
      kind: 'button',
      source: { item: 7, itemUid: 'uid-7', question: 'e11', answer: 'e12' },
    });
  });

  it('Needs you 질문의 답으로 기록되지 않은 댓글과 인용은 받지 않는다', () => {
    const { store: st, gate } = store();
    const loose = show(st, gate, '승인');
    loose.events[2]!.data = { text: '승인' };
    expect(() => read(loose, gate, st)).toThrow('이 질문의 답으로 기록하지 않았어요');
    for (const answers of ['e10', ['e11'], 11, null]) {
      loose.events[2]!.data = { text: '승인', answers };
      expect(() => read(loose, gate, st)).toThrow(/질문이 달라요|이 질문의 답으로/);
    }
    expect(() => read(show(st, gate, '> 승인\n승인'), gate, st)).toThrow('승인이나 거절로');
    expect(() => read(show(st, gate, '> 진행할까요?\n> 승인\n승인'), gate, st)).toThrow(
      '승인이나 거절로',
    );
    const elsewhere = show(st, gate, `승인\n서명 x ${sig}`);
    elsewhere.events[2]!.data = { text: `승인\n서명 x ${sig}`, answers: 'e10' };
    expect(() => read(elsewhere, gate, st)).toThrow('답의 질문이 달라요');
  });
});
