import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  conductorBotChatOfferCommand,
  conductorBotGateCommand,
  conductorBotItemDecideCommand,
} from '../../../src/cli/commands/conductor.js';
import { answerBinding, answerChoices, matchAnswerGate } from '#conductor/conductor/bot-answer.js';
import { BOT_POLICY_FILE } from '#conductor/conductor/bot-approval.js';
import { changeBotOwner } from '#conductor/conductor/bot-owner.js';
import { tick } from '#conductor/conductor/engine.js';
import { openOrReuse } from '#conductor/conductor/gates.js';
import { OrcaLauncher } from '#conductor/conductor/launcher.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import type { Gate } from '#conductor/conductor/types.js';
import { loadConfig } from '#core/core/config.js';
import {
  cleanupStateDirs,
  noShip,
  order,
  tempStateDir,
  worker,
} from '../../../packages/conductor/tests/unit/conductor/fixtures.js';

// 가상 레포와 봇만 쓴다
const owner = { botId: 'ops-bot', name: 'Conductor', chatId: 'ops-home' };
const repo = 'acme/app';
const CHOICE_REASON =
  '사람이 정해야 한다: (1) 맥 화면 잠금을 풀고 manual 단계를 다시 돌린다 (2) manual을 이번 범위에서 빼고 ship으로 넘어간다';

function executable(path: string, body: string) {
  writeFileSync(path, `#!/bin/sh\nset -eu\n${body}\n`);
  chmodSync(path, 0o700);
}

/** 운영 봇 채팅에서 도는 Orca CLI. item show는 itemFile을 그대로 돌려주고 워커 전송은 실패한다 */
function fakeOrca() {
  const dir = tempStateDir();
  const exe = join(dir, 'orca');
  const itemFile = join(dir, 'item.json');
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

function fixture(opts: { reason?: string; policy?: object; repoless?: boolean } = {}) {
  const store = ConductorStore.open(tempStateDir());
  const reason = opts.reason ?? CHOICE_REASON;
  let gate: Gate;
  if (opts.repoless) {
    gate = openOrReuse(store, {
      type: 'no-procedure',
      reason,
      payload: { sourceRef: 'jira:OPS-1' },
    }).gate;
  } else {
    const o = order({ repo, status: 'running' });
    const w = worker(o.id, { kind: 'orca-worktree', handle: 'ctx_answer' });
    store.addOrder({ ...o, workerId: w.id });
    store.startWorker(w);
    gate = openOrReuse(store, {
      type: 'no-procedure',
      orderId: o.id,
      reason,
      refs: ['handoffs/manual.md'],
    }).gate;
  }
  writeFileSync(join(store.dir, BOT_POLICY_FILE), JSON.stringify(opts.policy ?? {}));
  changeBotOwner(store.dir, undefined, owner);
  return { store, gate };
}

function bindingOf(store: ConductorStore, gate: Gate) {
  return answerBinding(store, matchAnswerGate(store, gate.id));
}

function show(
  binding: string,
  answerText: string,
  over: { answers?: string | null; extra?: object[] } = {},
) {
  const bot = { kind: 'bot', botId: owner.botId, chatId: owner.chatId };
  const answers = over.answers === undefined ? 'e11' : over.answers;
  return {
    item: {
      uid: 'uid-7',
      number: 7,
      owner: { botId: owner.botId, name: owner.name },
      chat: { id: owner.chatId, kind: 'home', title: null },
    },
    events: [
      { id: 'e10', kind: 'made', actor: bot, data: {} },
      {
        id: 'e11',
        kind: 'commented',
        actor: bot,
        data: { text: `사유\n${binding}`, questions: [{ prompt: '어떻게 처리할까요?' }] },
      },
      ...(over.extra ?? []),
      {
        id: 'e12',
        kind: 'commented',
        actor: { kind: 'owner' },
        data: { text: answerText, ...(answers === null ? {} : { answers }) },
      },
    ],
  };
}

const itemOpts = (store: ConductorStore) => ({
  stateDir: store.dir,
  item: '7',
  question: 'e11',
  answer: 'e12',
});

const signedPolicy = { approvalPolicy: { [repo]: 'signed' } };

describe('사유에서 뽑는 선택지', () => {
  it('1부터 이어지는 번호 항목을 버튼으로 뽑고 없으면 기본 선택지 하나를 준다', () => {
    expect(answerChoices(CHOICE_REASON)).toEqual({
      options: [
        '(1) 맥 화면 잠금을 풀고 manual 단계를 다시 돌린다',
        '(2) manual을 이번 범위에서 빼고 ship으로 넘어간다',
      ],
      fromReason: true,
    });
    expect(
      answerChoices("사람이 'npm dist-tag add pkg@1.2.3 latest'를 실행해 주면 마무리한다"),
    ).toEqual({ options: ['처리했어요'], fromReason: false });
    // 번호가 하나뿐이거나 1에서 시작하지 않으면 선택지로 보지 않는다
    expect(answerChoices('로그 (2) 참고').fromReason).toBe(false);
    expect(answerChoices('(1) 하나만 있다').fromReason).toBe(false);
  });

  it('Orca가 버튼 설명으로 읽는 세로줄을 바꾸고 긴 선택지는 자른다', () => {
    const { options } = answerChoices(`(1) a | b, (2) ${'길'.repeat(120)}`);
    expect(options[0]).toBe('(1) a / b');
    expect(options[1]!.length).toBe(80);
    expect(options[1]!.endsWith('…')).toBe(true);
  });
});

describe('no-procedure 게이트를 Needs you 항목 답으로 닫기', () => {
  it('bot gate가 항목 답 채널과 사유에서 뽑은 선택지, binding을 싣는다', async () => {
    fakeOrca();
    const { store, gate } = fixture();
    await conductorBotGateCommand(gate.id, { stateDir: store.dir });
    expect(last()).toMatchObject({
      gateId: gate.id,
      type: 'no-procedure',
      repo,
      decision: 'open',
      reason: CHOICE_REASON,
      approvalPolicy: 'trusted-chat',
      channel: { kind: 'item-answer', itemApproval: true },
      orcaItem: {
        binding: bindingOf(store, gate),
        options: [
          '(1) 맥 화면 잠금을 풀고 manual 단계를 다시 돌린다',
          '(2) manual을 이번 범위에서 빼고 ship으로 넘어간다',
        ],
        fromReason: true,
        buttonApproval: { enabled: true },
      },
    });
    expect(last().messages).toBeUndefined();
  });

  it('항목 답 본문으로 승인해 닫고 같은 답을 다시 받아도 결정을 새로 쓰지 않는다', async () => {
    const item = fakeOrca();
    const { store, gate } = fixture();
    const answer = '(2) manual을 이번 범위에서 빼고 ship으로 넘어간다';
    item(show(bindingOf(store, gate), answer));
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
      decision: 'approved',
      answer,
      signer: `trusted-item:${owner.botId}:${owner.chatId}`,
      source,
      via: { kind: 'trusted-item', item: 7, question: 'e11', answer: 'e12' },
      delivery: 'pending',
    });
    expect(last().itemReport).toContain('운영 채팅의 항목 답');
    store.reload();
    const closed = store.snapshot.gates[gate.id]!;
    expect(closed).toMatchObject({ status: 'resolved', decision: 'approved', answer });
    // 영수증을 만들지 않아 머지 승인의 전달 전 재확인이 붙지 않는다
    expect(closed.receipt).toBeUndefined();
    expect(store.order(gate.orderId!)?.status).toBe('running');
    const replayed = ConductorStore.open(store.dir).snapshot.gates[gate.id]!;
    expect(replayed.decisionSource).toEqual(closed.decisionSource);

    const events = store.snapshot.eventCount;
    await conductorBotItemDecideCommand(gate.id, itemOpts(store));
    expect(last()).toMatchObject({ alreadyResolved: true, sameAnswer: true, answer });
    store.reload();
    expect(store.snapshot.eventCount).toBe(events);

    await conductorBotGateCommand(gate.id, { stateDir: store.dir });
    expect(last()).toMatchObject({ decision: 'approved', answer });
    expect(last().orcaItem).toBeUndefined();
  });

  it('답 본문이 워커에 전하는 결정 문장에 실리고 기본 지시보다 먼저 따르게 한다', async () => {
    const item = fakeOrca();
    const { store, gate } = fixture();
    const answer = '(1) 맥 화면 잠금을 풀었어요. 다시 돌려 주세요';
    item(show(bindingOf(store, gate), answer));
    await conductorBotItemDecideCommand(gate.id, itemOpts(store));
    store.reload();
    expect(store.snapshot.gates[gate.id]).toMatchObject({ deliveryPending: true });

    const sent: string[] = [];
    const launcher = new OrcaLauncher({
      orcaCommand: 'fixture-orca',
      promptDir: tempStateDir(),
      repoPaths: {},
      runner: async (_cmd, args) => {
        if (args[0] === 'orchestration' && args[1] === 'send') sent.push(args.join(' '));
        return { code: 0, stdout: 'Sent msg-fixture', stderr: '' };
      },
    });
    await tick(
      store,
      {
        config: loadConfig().conductor,
        env: {},
        launchers: { 'orca-worktree': launcher },
        orcaAvailable: true,
        readShip: noShip,
      },
      { force: true },
    );
    const delivered = sent.find((s) => s.includes(answer));
    expect(delivered).toBeDefined();
    expect(delivered).toContain('답을 먼저 따르세요');
    expect(store.snapshot.gates[gate.id]).toMatchObject({ deliveryOutcome: 'delivered' });
  });

  it('Orca가 이 질문의 답으로 기록하지 않은 댓글은 받지 않는다', async () => {
    for (const answers of ['e99', null]) {
      const item = fakeOrca();
      const { store, gate } = fixture();
      item(show(bindingOf(store, gate), '처리했어요', { answers }));
      await expect(conductorBotItemDecideCommand(gate.id, itemOpts(store))).rejects.toThrow(
        'exit 1',
      );
      expect(lines.join('\n')).toContain('이 질문의 답으로 기록하지 않았어요');
      store.reload();
      expect(store.snapshot.gates[gate.id]?.status).toBe('open');
    }
  });

  it('사유가 바뀌었거나 다른 게이트를 묻는 질문의 답은 binding이 안 맞아 받지 않는다', async () => {
    const item = fakeOrca();
    const { store, gate } = fixture();
    const before = bindingOf(store, gate);
    // 워커가 다른 선택지로 다시 올리면 같은 게이트의 사유가 바뀐다
    openOrReuse(store, {
      type: 'no-procedure',
      orderId: gate.orderId!,
      reason: '사람이 정해야 한다: (1) 다른 길 (2) 또 다른 길',
      refs: ['handoffs/manual.md'],
    });
    expect(bindingOf(store, gate)).not.toBe(before);
    item(show(before, '(1) 맥 화면 잠금을 풀고 manual 단계를 다시 돌린다'));
    await expect(conductorBotItemDecideCommand(gate.id, itemOpts(store))).rejects.toThrow('exit 1');
    expect(lines.join('\n')).toContain('지금 게이트의 사유를 묻는 운영 봇의 질문이 아니에요');
    store.reload();
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');

    const other = fixture({ reason: '다른 게이트' });
    item(show(bindingOf(other.store, other.gate), '처리했어요'));
    await expect(conductorBotItemDecideCommand(gate.id, itemOpts(store))).rejects.toThrow('exit 1');
    store.reload();
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');
  });

  it('signed 레포는 항목 답을 받지 않고 터미널 명령으로 안내한다', async () => {
    const item = fakeOrca();
    const { store, gate } = fixture({ policy: signedPolicy });
    await conductorBotGateCommand(gate.id, { stateDir: store.dir });
    const command = `gestalt conductor gate resolve ${gate.id} --approve --answer "<답>"`;
    expect(last()).toMatchObject({
      approvalPolicy: 'signed',
      channel: { kind: 'terminal', itemApproval: false },
      terminal: { approved: command },
      guidance: expect.stringContaining(command),
    });
    expect(last().orcaItem).toBeUndefined();

    item(show(bindingOf(store, gate), '처리했어요'));
    await expect(conductorBotItemDecideCommand(gate.id, itemOpts(store))).rejects.toThrow('exit 1');
    expect(lines.join('\n')).toContain('서명 승인을 쓰도록 설정돼 있어');
    store.reload();
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');
  });

  it('정책 파일이 깨졌으면 기본값인 채팅 승인으로 열지 않고 터미널로 안내한다', async () => {
    fakeOrca();
    const { store, gate } = fixture();
    writeFileSync(join(store.dir, BOT_POLICY_FILE), '{');
    await conductorBotGateCommand(gate.id, { stateDir: store.dir });
    expect(last()).toMatchObject({
      channel: { kind: 'terminal' },
      guidance: expect.stringContaining('읽지 못해서'),
    });
    expect(last().approvalPolicy).toBeUndefined();
  });

  it('레포 없는 게이트는 기본값 정책을 따른다', async () => {
    const item = fakeOrca();
    const open = fixture({ repoless: true, reason: '접수한 지라 티켓의 레포를 정하지 못했어요' });
    await conductorBotGateCommand(open.gate.id, { stateDir: open.store.dir });
    expect(last()).toMatchObject({
      repo: null,
      channel: { kind: 'item-answer' },
      orcaItem: { options: ['처리했어요'], fromReason: false },
    });
    item(show(bindingOf(open.store, open.gate), '처리했어요'));
    await conductorBotItemDecideCommand(open.gate.id, itemOpts(open.store));
    expect(last()).toMatchObject({
      decision: 'approved',
      answer: '처리했어요',
      delivery: 'no-worker',
    });

    // 레포별 칸에 signed가 있어도 레포 없는 자리에는 기본값만 쓴다
    const signed = fixture({
      repoless: true,
      policy: { ...signedPolicy, defaultApprovalPolicy: 'signed' },
    });
    await conductorBotGateCommand(signed.gate.id, { stateDir: signed.store.dir });
    expect(last()).toMatchObject({ approvalPolicy: 'signed', channel: { kind: 'terminal' } });
  });

  it('채팅 문구 승인 안내는 no-procedure로 넓히지 않는다', async () => {
    fakeOrca();
    const { store, gate } = fixture();
    await expect(conductorBotChatOfferCommand(gate.id, { stateDir: store.dir })).rejects.toThrow(
      'exit 1',
    );
    store.reload();
    expect(store.snapshot.gates[gate.id]?.chatApprovalOffer).toBeUndefined();
    // 승인 경로로 들어오면 답 경로를 알려 준다
    expect(lines.join('\n')).toContain(
      `처리 절차가 없는 게이트는 승인이 아니라 Needs you 항목 답으로 닫아요. \`gestalt conductor bot gate ${gate.id}\``,
    );
  });

  it('승인 경로로 들어온 거절도 터미널만 되는 자리는 터미널 명령을 준다', async () => {
    fakeOrca();
    const signed = fixture({ policy: signedPolicy });
    await expect(
      conductorBotChatOfferCommand(signed.gate.id, { stateDir: signed.store.dir }),
    ).rejects.toThrow('exit 1');
    const command = `gestalt conductor gate resolve ${signed.gate.id} --approve --answer "<답>"`;
    expect(lines.join('\n')).toContain('서명 승인을 쓰도록 설정돼 있어');
    expect(lines.join('\n')).toContain(command);
    expect(lines.join('\n')).not.toContain('Needs you 항목 답으로 닫아요');

    lines.length = 0;
    const broken = fixture();
    writeFileSync(join(broken.store.dir, BOT_POLICY_FILE), '{');
    await expect(
      conductorBotChatOfferCommand(broken.gate.id, { stateDir: broken.store.dir }),
    ).rejects.toThrow('exit 1');
    expect(lines.join('\n')).toContain('읽지 못해서');
    expect(lines.join('\n')).toContain(
      `gestalt conductor gate resolve ${broken.gate.id} --approve --answer "<답>"`,
    );
  });
});
