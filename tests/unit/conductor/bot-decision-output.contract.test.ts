/**
 * 봇이 게이트를 닫는 명령(bot gate, approval-policy, chat-offer, chat-decide, decide, item-decide)의
 * stdout과 stderr 줄, 종료 코드를 고정한다. 정상 경로와 권한 없음, 잠금 경합, 대상 없음을 함께 본다.
 */
import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOT_POLICY_FILE } from '#conductor/conductor/bot-approval.js';
import { changeBotOwner } from '#conductor/conductor/bot-owner.js';
import { acquireLock } from '#conductor/conductor/engine.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { writeFileSync } from 'node:fs';
import {
  cleanupContractEnvs,
  conductor,
  contractEnv,
  fakeOrca,
  order,
  shot,
  type BotChat,
  type ContractEnv,
} from '../../helpers/conductor-contract.js';

const NOW = new Date('2026-11-01T03:00:00.000Z');
const OWNER: BotChat = { botId: 'ops-bot', name: 'Conductor', chatId: 'ops-home' };
const OTHER: BotChat = { botId: 'ops-bot', name: 'Conductor', chatId: 'ops-side' };
const fixed = { time: false };
// 채팅 승인의 decisionId는 실행마다 새로 뽑는 안내 id에서 나온다
const chatFixed = { time: false, extra: [[/\b[0-9a-f]{64}\b/g, '<sha256>']] as [RegExp, string][] };

// 실행마다 서명이 같도록 Ed25519 키를 고정 시드로 만든다 (PKCS8 DER 머리 + 32바이트 시드)
const privateKey = createPrivateKey({
  key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, 7)]),
  format: 'der',
  type: 'pkcs8',
});
const publicPem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  cleanupContractEnvs();
});

/** 운영권을 OWNER 채팅에 두고 acme/app 주문에 파일 중첩 게이트 하나를 연다 */
function seed(env: ContractEnv, policy?: Record<string, unknown>): ConductorStore {
  const store = ConductorStore.open(env.stateDir);
  store.addOrder(order({ id: 'ord-a', status: 'waiting-gate' }));
  store.openGate({
    id: 'gate-overlap',
    orderId: 'ord-a',
    type: 'file-overlap',
    status: 'open',
    reason: '다른 주문과 파일이 겹쳐요',
    refs: ['src/a.ts'],
    openedAt: '2026-11-01T02:00:00.000Z',
    payload: { overlapWith: 'ord-b' },
  });
  store.openGate({
    id: 'gate-free',
    type: 'no-procedure',
    status: 'open',
    reason: '절차 없음',
    refs: [],
    openedAt: '2026-11-01T02:10:00.000Z',
  });
  changeBotOwner(store.dir, undefined, OWNER, join(env.base, 'coordination'));
  if (policy) writeFileSync(join(store.dir, BOT_POLICY_FILE), JSON.stringify(policy));
  return store;
}

const approvers = { gateApprovers: { 'acme/app': { 'approver-1': publicPem } } };

/** OWNER나 다른 채팅에서 부르는 봇 에이전트 세션 */
function botSession(env: ContractEnv, caller: BotChat | undefined = OWNER, item?: unknown) {
  return {
    ...fakeOrca(env, { caller, bots: [OWNER], item }).vars,
    ORCA_AGENT_SESSION_ID: 'mock-session-id',
  };
}

function bot(env: ContractEnv, args: string[], caller?: BotChat | null, item?: unknown) {
  return conductor(env, ['bot', ...args], caller === null ? {} : botSession(env, caller, item));
}

describe('권한 없음', () => {
  it('봇 채팅이 아니면 stderr 한 줄과 exit 1', async () => {
    const env = contractEnv();
    seed(env);
    expect(shot(await bot(env, ['gate', 'gate-overlap'], null), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "Orca 운영 봇 채팅에서 실행해 주세요",
        ],
        "stdout": [],
      }
    `);
  });

  it('승인 정책은 봇 채팅이 아닌 운영자 터미널에서도 바꾼다', async () => {
    const env = contractEnv();
    seed(env);
    expect(
      shot(await bot(env, ['approval-policy', '--default', '--mode', 'signed'], null), env, fixed),
    ).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "default": true,",
          "  "previous": "trusted-chat",",
          "  "mode": "signed",",
          "  "changedBy": "terminal",",
          "  "trust": "레포 승인자의 서명이나 Orca 증빙이 있어야 게이트를 닫아요"",
          "}",
        ],
      }
    `);
  });

  it('운영권이 없는 채팅이면 운영 채팅을 알려 주고 exit 1', async () => {
    const env = contractEnv();
    seed(env);
    expect(shot(await bot(env, ['gate', 'gate-overlap'], OTHER), env, fixed))
      .toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "운영권은 Orca 봇 Conductor의 채팅 ops-home에 있어요",
        ],
        "stdout": [],
      }
    `);
    expect(
      shot(
        await bot(env, ['chat-decide', '--message', 'gate-overlap 승인해줘'], OTHER),
        env,
        fixed,
      ),
    ).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "운영권은 Orca 봇 Conductor의 채팅 ops-home에 있어요",
        ],
        "stdout": [],
      }
    `);
  });

  it('워커 세션이면 봇 명령도 거절한다', async () => {
    const env = contractEnv();
    seed(env);
    const r = await conductor(env, ['bot', 'gate', 'gate-overlap'], {
      ...botSession(env),
      GESTALT_CONDUCTOR_WORKER_ID: 'wrk-1',
    });
    expect(shot(r, env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "워커(wrk-1)는 하위 워커를 띄울 수 없어요. 결과의 spawnRequest로 컨덕터에 요청을 올려 주세요",
        ],
        "stdout": [],
      }
    `);
  });
});

describe('bot gate', () => {
  it('승인자 없는 trusted-chat 레포는 채팅 승인 안내만 싣는다', async () => {
    const env = contractEnv();
    seed(env);
    expect(shot(await bot(env, ['gate', 'gate-overlap']), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "gateId": "gate-overlap",",
          "  "type": "file-overlap",",
          "  "decision": "open",",
          "  "delivery": "unknown",",
          "  "repo": "acme/app",",
          "  "title": "작은 버그 고치기",",
          "  "request": "같은 파일을 고치는 주문을 이어서 진행할지",",
          "  "reason": "다른 주문과 파일이 겹쳐요",",
          "  "refs": [",
          "    "src/a.ts"",
          "  ],",
          "  "approverReady": false,",
          "  "approvalPolicy": "trusted-chat",",
          "  "guidance": "chat-offer gate-overlap로 게이트를 안내하고 <ID> 승인해줘 요청을 chat-decide로 처리해 주세요",",
          "  "channel": {",
          "    "kind": "trusted-chat",",
          "    "itemApproval": true,",
          "    "instruction": "Orca 항목의 Needs you 질문에 승인이나 거절 버튼 또는 한 줄 답으로 답해 주세요. 항목에 답하기 어려우면 운영 채팅에 chat-offer가 준 \\"<ID> 승인해줘\\" 문구를 보내도 승인돼요"",
          "  },",
          "  "orcaItem": {",
          "    "binding": "[\\"gestalt/orca-item/v1\\",\\"gate-overlap\\",\\"file-overlap\\",\\"2026-11-01T02:00:00.000Z\\",\\"acme/app\\",\\"0f4d53a25f6362c710631b76397f9d241ea73c5357900186cef62e7459c6b219\\"]",",
          "    "bindingPlacement": "binding 줄은 맥락 글의 맨 끝 줄에 앞뒤 글자 없이 그대로 넣어요. 그 뒤에 줄을 더 달면 질문으로 받지 않아요",",
          "    "options": [",
          "      "승인",",
          "      "거절"",
          "    ],",
          "    "buttonApproval": {",
          "      "enabled": true",
          "    },",
          "    "answer": "승인 또는 거절 한 줄(선택지 버튼 포함)"",
          "  }",
          "}",
        ],
      }
    `);
  });

  it('signed 레포에 승인자가 없으면 터미널 명령을 안내한다', async () => {
    const env = contractEnv();
    seed(env, { defaultApprovalPolicy: 'signed' });
    expect(shot(await bot(env, ['gate', 'gate-overlap']), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "gateId": "gate-overlap",",
          "  "type": "file-overlap",",
          "  "decision": "open",",
          "  "delivery": "unknown",",
          "  "repo": "acme/app",",
          "  "title": "작은 버그 고치기",",
          "  "request": "같은 파일을 고치는 주문을 이어서 진행할지",",
          "  "reason": "다른 주문과 파일이 겹쳐요",",
          "  "refs": [",
          "    "src/a.ts"",
          "  ],",
          "  "approverReady": false,",
          "  "approverGap": "no-repo",",
          "  "guidance": "acme/app 레포에는 게이트를 닫을 승인자가 등록되지 않았어요. 터미널에서 \`gestalt conductor gate resolve gate-overlap --approve\`(거절은 --reject)로 닫아 주세요. 서명 승인자는 bot-policy.json의 gateApprovers에 레포별 Ed25519 공개키 PEM으로 등록해 주세요",",
          "  "itemNotice": {",
          "    "reason": "acme/app 레포에는 게이트를 닫을 승인자가 등록되지 않았어요. 터미널에서 \`gestalt conductor gate resolve gate-overlap --approve\`(거절은 --reject)로 닫아 주세요. 서명 승인자는 bot-policy.json의 gateApprovers에 레포별 Ed25519 공개키 PEM으로 등록해 주세요",",
          "    "register": [",
          "      "openssl genpkey -algorithm Ed25519 -out approver.key",",
          "      "openssl pkey -in approver.key -pubout"",
          "    ],",
          "    "policyPath": "bot-policy.json의 gateApprovers[\\"acme/app\\"][\\"<승인자-ID>\\"]"",
          "  },",
          "  "terminal": {",
          "    "approved": "gestalt conductor gate resolve gate-overlap --approve",",
          "    "rejected": "gestalt conductor gate resolve gate-overlap --reject"",
          "  },",
          "  "channel": {",
          "    "kind": "terminal",",
          "    "itemApproval": false,",
          "    "instruction": "운영자 터미널에서 terminal 명령으로 결정해 주세요"",
          "  }",
          "}",
        ],
      }
    `);
  });

  it('승인자가 있으면 서명할 문구와 Orca 항목 줄을 싣는다', async () => {
    const env = contractEnv();
    seed(env, approvers);
    expect(shot(await bot(env, ['gate', 'gate-overlap']), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "gateId": "gate-overlap",",
          "  "type": "file-overlap",",
          "  "decision": "open",",
          "  "delivery": "unknown",",
          "  "repo": "acme/app",",
          "  "title": "작은 버그 고치기",",
          "  "request": "같은 파일을 고치는 주문을 이어서 진행할지",",
          "  "reason": "다른 주문과 파일이 겹쳐요",",
          "  "refs": [",
          "    "src/a.ts"",
          "  ],",
          "  "approverReady": true,",
          "  "approvalPolicy": "trusted-chat",",
          "  "guidance": "chat-offer gate-overlap로 게이트를 안내하고 <ID> 승인해줘 요청을 chat-decide로 처리해 주세요",",
          "  "channel": {",
          "    "kind": "trusted-chat",",
          "    "itemApproval": true,",
          "    "instruction": "Orca 항목의 Needs you 질문에 승인이나 거절 버튼 또는 한 줄 답으로 답해 주세요. 항목에 답하기 어려우면 운영 채팅에 chat-offer가 준 \\"<ID> 승인해줘\\" 문구를 보내도 승인돼요"",
          "  },",
          "  "messages": {",
          "    "approved": "[\\"gestalt/gate-approval/v1\\",\\"gate-overlap\\",\\"file-overlap\\",\\"2026-11-01T02:00:00.000Z\\",\\"acme/app\\",\\"approved\\",\\"1e93105183c467829b1a21c16ba86c2b85d5b3412898508023a6c51d48cc4523\\"]",",
          "    "rejected": "[\\"gestalt/gate-approval/v1\\",\\"gate-overlap\\",\\"file-overlap\\",\\"2026-11-01T02:00:00.000Z\\",\\"acme/app\\",\\"rejected\\",\\"1e93105183c467829b1a21c16ba86c2b85d5b3412898508023a6c51d48cc4523\\"]"",
          "  },",
          "  "orcaItem": {",
          "    "binding": "[\\"gestalt/orca-item/v1\\",\\"gate-overlap\\",\\"file-overlap\\",\\"2026-11-01T02:00:00.000Z\\",\\"acme/app\\",\\"0f4d53a25f6362c710631b76397f9d241ea73c5357900186cef62e7459c6b219\\"]",",
          "    "bindingPlacement": "binding 줄은 맥락 글의 맨 끝 줄에 앞뒤 글자 없이 그대로 넣어요. 그 뒤에 줄을 더 달면 질문으로 받지 않아요",",
          "    "options": [",
          "      "승인",",
          "      "거절"",
          "    ],",
          "    "buttonApproval": {",
          "      "enabled": true",
          "    },",
          "    "answer": "승인 또는 거절 한 줄(선택지 버튼 포함). 서명 두 줄 답(첫 줄에 승인 또는 거절, 둘째 줄에 서명 <승인자-ID> <base64>)도 받아요"",
          "  }",
          "}",
        ],
      }
    `);
  });

  it('레포를 모르는 파일 겹침 게이트와 없는 게이트는 한 줄로 거절한다', async () => {
    const env = contractEnv();
    // 레포 없이 봇에서 닫는 건 주문 없이 쓴 슬랙 게시뿐이다. 주문이 사라진 파일 겹침 게이트는 터미널로 보낸다
    seed(env).openGate({
      id: 'gate-orphan',
      type: 'file-overlap',
      status: 'open',
      reason: '파일 겹침',
      refs: [],
      openedAt: '2026-11-01T02:20:00.000Z',
    });
    expect(shot(await bot(env, ['gate', 'gate-orphan']), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "레포를 알 수 없는 파일 겹침 게이트라 봇에서 닫을 수 없어요. 레포 없이 봇에서 닫히는 건 주문 없이 쓴 슬랙 게시뿐이에요. 터미널에서 \`gestalt conductor gate resolve gate-orphan --approve\`(거절은 --reject)로 닫아 주세요",
        ],
        "stdout": [],
      }
    `);
    expect(shot(await bot(env, ['gate', 'gate-none']), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "봇 채팅에서 머지 승인, 파일 중첩, 리뷰 수동 전환, 배포 요청, 슬랙 게시 게이트는 승인을 받아 닫고 처리 절차가 없는 게이트와 인터뷰 질문은 Needs you 항목 답으로 닫아요. 그 밖의 게이트는 운영자 터미널이나 패널에서 처리해 주세요",
        ],
        "stdout": [],
      }
    `);
  });
});

describe('bot approval-policy', () => {
  it('레포 정책과 기본값을 바꾸면 이전 값과 신뢰 범위를 싣는다', async () => {
    const env = contractEnv();
    seed(env);
    expect(shot(await bot(env, ['approval-policy', 'Acme/App', '--mode', 'signed']), env, fixed))
      .toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "repo": "acme/app",",
          "  "previous": "trusted-chat",",
          "  "mode": "signed",",
          "  "changedBy": "ops-bot:ops-home",",
          "  "trust": "레포 승인자의 서명이나 Orca 증빙이 있어야 게이트를 닫아요"",
          "}",
        ],
      }
    `);
    expect(
      shot(await bot(env, ['approval-policy', '--default', '--mode', 'trusted-chat']), env, fixed),
    ).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "default": true,",
          "  "previous": "trusted-chat",",
          "  "mode": "trusted-chat",",
          "  "changedBy": "ops-bot:ops-home",",
          "  "trust": "운영 채팅 에이전트가 전달한 문구를 신뢰하고, 사람의 신원은 확인하지 않아요"",
          "}",
        ],
      }
    `);
  });

  it('입력이 틀리면 stderr 한 줄과 exit 1', async () => {
    const env = contractEnv();
    seed(env);
    expect(
      shot(
        await bot(env, ['approval-policy', 'acme/app', '--default', '--mode', 'signed']),
        env,
        fixed,
      ),
    ).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "레포(owner/name)와 --default 중 하나만 주세요",
        ],
        "stdout": [],
      }
    `);
    expect(shot(await bot(env, ['approval-policy', 'acme', '--mode', 'signed']), env, fixed))
      .toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "레포는 owner/name 형식이어야 해요",
        ],
        "stdout": [],
      }
    `);
    expect(shot(await bot(env, ['approval-policy', 'acme/app', '--mode', 'open']), env, fixed))
      .toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "--mode는 signed, trusted-chat 중 하나예요: open",
        ],
        "stdout": [],
      }
    `);
  });

  it('tick이 잠금을 쥐고 있으면 기다리다 다시 요청하라고 끝낸다', async () => {
    const env = contractEnv();
    seed(env);
    expect(
      shot(await contended(env, ['approval-policy', '--default', '--mode', 'signed']), env, fixed),
    ).toMatchInlineSnapshot(`
        {
          "status": 1,
          "stderr": [
            "컨덕터가 상태를 갱신 중이에요. 잠시 뒤 같은 결정을 다시 요청해 주세요",
          ],
          "stdout": [],
        }
      `);
  });
});

/**
 * 결정 잠금을 쥔 채로 명령을 돌린다. 결정 명령은 Date.now 기준 20초 동안 다시 시도하므로
 * 멈춘 시계를 실제 100ms마다 5초씩 밀어 기한을 넘긴다
 */
async function contended(env: ContractEnv, args: string[]) {
  const lock = acquireLock(env.stateDir);
  if (!lock.ok) throw new Error('fixture lock');
  const clock = setInterval(() => vi.setSystemTime(Date.now() + 5_000), 100);
  try {
    return await bot(env, args);
  } finally {
    clearInterval(clock);
    lock.release();
  }
}

describe('bot chat-offer와 chat-decide', () => {
  it('안내를 고정하고 같은 안내를 다시 부르면 재사용한다', async () => {
    const env = contractEnv();
    seed(env);
    expect(shot(await bot(env, ['chat-offer', 'gate-overlap']), env, chatFixed))
      .toMatchInlineSnapshot(`
        {
          "status": 0,
          "stderr": [],
          "stdout": [
            "{",
            "  "gateId": "gate-overlap",",
            "  "orderId": "ord-a",",
            "  "ids": [",
            "    "gate-overlap",",
            "    "ord-a"",
            "  ],",
            "  "type": "file-overlap",",
            "  "reason": "다른 주문과 파일이 겹쳐요",",
            "  "refs": [",
            "    "src/a.ts"",
            "  ],",
            "  "offerId": "<uuid>",",
            "  "offeredAt": "2026-11-01T03:00:00.000Z",",
            "  "commands": [",
            "    "gate-overlap 승인해줘",",
            "    "ord-a 승인해줘"",
            "  ],",
            "  "channel": {",
            "    "kind": "trusted-chat",",
            "    "itemApproval": true,",
            "    "instruction": "Orca 항목의 Needs you 질문에 승인이나 거절 버튼 또는 한 줄 답으로 답해 주세요. 항목에 답하기 어려우면 운영 채팅에 chat-offer가 준 \\"<ID> 승인해줘\\" 문구를 보내도 승인돼요"",
            "  },",
            "  "itemHint": "Orca 항목이 연결되지 않아 Needs you 버튼과 한 줄 답을 쓸 수 없어요. orca bot item add로 이 채팅의 항목을 만들고 chat-offer gate-overlap --refresh --item <번호>로 연결한 뒤 출력의 orcaItem으로 그 항목에 Needs you 질문을 달아 주세요. binding 줄은 맥락 글의 맨 끝 줄에 넣어요"",
            "}",
          ],
        }
      `);
    expect(shot(await bot(env, ['chat-offer', 'gate-overlap']), env, chatFixed))
      .toMatchInlineSnapshot(`
        {
          "status": 0,
          "stderr": [],
          "stdout": [
            "{",
            "  "gateId": "gate-overlap",",
            "  "orderId": "ord-a",",
            "  "ids": [",
            "    "gate-overlap",",
            "    "ord-a"",
            "  ],",
            "  "type": "file-overlap",",
            "  "reason": "다른 주문과 파일이 겹쳐요",",
            "  "refs": [",
            "    "src/a.ts"",
            "  ],",
            "  "offerId": "<uuid>",",
            "  "offeredAt": "2026-11-01T03:00:00.000Z",",
            "  "commands": [",
            "    "gate-overlap 승인해줘",",
            "    "ord-a 승인해줘"",
            "  ],",
            "  "channel": {",
            "    "kind": "trusted-chat",",
            "    "itemApproval": true,",
            "    "instruction": "Orca 항목의 Needs you 질문에 승인이나 거절 버튼 또는 한 줄 답으로 답해 주세요. 항목에 답하기 어려우면 운영 채팅에 chat-offer가 준 \\"<ID> 승인해줘\\" 문구를 보내도 승인돼요"",
            "  },",
            "  "itemHint": "Orca 항목이 연결되지 않아 Needs you 버튼과 한 줄 답을 쓸 수 없어요. orca bot item add로 이 채팅의 항목을 만들고 chat-offer gate-overlap --refresh --item <번호>로 연결한 뒤 출력의 orcaItem으로 그 항목에 Needs you 질문을 달아 주세요. binding 줄은 맥락 글의 맨 끝 줄에 넣어요",",
            "  "reused": true",
            "}",
          ],
        }
      `);
  });

  it('안내 입력이 틀리면 stderr 한 줄과 exit 1', async () => {
    const env = contractEnv();
    seed(env);
    expect(shot(await bot(env, ['chat-offer', 'gate-overlap', '--item', 'abc']), env, chatFixed))
      .toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "--item은 Orca 항목 번호예요",
        ],
        "stdout": [],
      }
    `);
    expect(shot(await bot(env, ['chat-offer', 'gate-free']), env, chatFixed))
      .toMatchInlineSnapshot(`
        {
          "status": 1,
          "stderr": [
            "처리 절차가 없는 게이트와 인터뷰 질문은 승인이 아니라 Needs you 항목 답으로 닫아요. \`gestalt conductor bot gate gate-free\`로 선택지와 binding을 받아 항목에 질문을 달고 답이 오면 \`bot item-decide\`로 닫아 주세요",
          ],
          "stdout": [],
        }
      `);
  });

  it('안내한 게이트를 승인 문구로 닫고 다시 닫으면 이미 닫혔다고 한다', async () => {
    const env = contractEnv();
    seed(env);
    await bot(env, ['chat-offer', 'gate-overlap']);
    const decide = ['chat-decide', '--message', 'gate-overlap 승인해줘'];
    expect(shot(await bot(env, decide), env, chatFixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "gateId": "gate-overlap",",
          "  "type": "file-overlap",",
          "  "decision": "approved",",
          "  "signer": "trusted-chat:ops-bot:ops-home",",
          "  "via": {",
          "    "kind": "trusted-chat",",
          "    "offerId": "<uuid>",",
          "    "botId": "ops-bot",",
          "    "chatId": "ops-home"",
          "  },",
          "  "delivery": "pending",",
          "  "decisionId": "<sha256>",",
          "  "deliveryId": "<uuid>",",
          "  "receivedAt": "2026-11-01T03:00:00.000Z",",
          "  "gateApplication": "applied",",
          "  "appliedAt": "2026-11-01T03:00:00.000Z",",
          "  "target": {",
          "    "repo": "acme/app"",
          "  },",
          "  "deliveryPending": true,",
          "  "processing": "pending",",
          "  "nextAction": "다음 tick이 전달 대상을 확인합니다.",",
          "  "itemReport": "판단: 승인 (채팅 문구 승인 trusted-chat:ops-bot:ops-home)\\n결정 접수 및 게이트 반영: 2026-11-01T03:00:00.000Z\\n워커 전달: 대기 중(다음 tick이 전해요)\\n다음 tick이 전달 대상을 확인합니다.",",
          "  "errors": []",
          "}",
        ],
      }
    `);
    expect(shot(await bot(env, decide), env, chatFixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "gateId": "gate-overlap",",
          "  "type": "file-overlap",",
          "  "decision": "approved",",
          "  "signer": "trusted-chat:ops-bot:ops-home",",
          "  "via": {",
          "    "kind": "trusted-chat",",
          "    "offerId": "<uuid>",",
          "    "botId": "ops-bot",",
          "    "chatId": "ops-home"",
          "  },",
          "  "delivery": "pending",",
          "  "decisionId": "<sha256>",",
          "  "deliveryId": "<uuid>",",
          "  "receivedAt": "2026-11-01T03:00:00.000Z",",
          "  "gateApplication": "applied",",
          "  "appliedAt": "2026-11-01T03:00:00.000Z",",
          "  "target": {",
          "    "repo": "acme/app"",
          "  },",
          "  "deliveryPending": true,",
          "  "processing": "pending",",
          "  "nextAction": "다음 tick이 전달 대상을 확인합니다.",",
          "  "itemReport": "판단: 승인 (채팅 문구 승인 trusted-chat:ops-bot:ops-home)\\n결정 접수 및 게이트 반영: 2026-11-01T03:00:00.000Z\\n워커 전달: 대기 중(다음 tick이 전해요)\\n다음 tick이 전달 대상을 확인합니다.",",
          "  "alreadyResolved": true",
          "}",
        ],
      }
    `);
  });

  it('주문 id로도 승인하고 안내 전이면 거절한다', async () => {
    const env = contractEnv();
    seed(env);
    const decide = ['chat-decide', '--message', 'ord-a 승인해줘'];
    expect(shot(await bot(env, decide), env, chatFixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "먼저 chat-offer로 승인 대상을 안내한 뒤 승인을 받아 주세요",
        ],
        "stdout": [],
      }
    `);
    await bot(env, ['chat-offer', 'gate-overlap']);
    expect(shot(await bot(env, decide), env, chatFixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "gateId": "gate-overlap",",
          "  "type": "file-overlap",",
          "  "decision": "approved",",
          "  "signer": "trusted-chat:ops-bot:ops-home",",
          "  "via": {",
          "    "kind": "trusted-chat",",
          "    "offerId": "<uuid>",",
          "    "botId": "ops-bot",",
          "    "chatId": "ops-home"",
          "  },",
          "  "delivery": "pending",",
          "  "decisionId": "<sha256>",",
          "  "deliveryId": "<uuid>",",
          "  "receivedAt": "2026-11-01T03:00:00.000Z",",
          "  "gateApplication": "applied",",
          "  "appliedAt": "2026-11-01T03:00:00.000Z",",
          "  "target": {",
          "    "repo": "acme/app"",
          "  },",
          "  "deliveryPending": true,",
          "  "processing": "pending",",
          "  "nextAction": "다음 tick이 전달 대상을 확인합니다.",",
          "  "itemReport": "판단: 승인 (채팅 문구 승인 trusted-chat:ops-bot:ops-home)\\n결정 접수 및 게이트 반영: 2026-11-01T03:00:00.000Z\\n워커 전달: 대기 중(다음 tick이 전해요)\\n다음 tick이 전달 대상을 확인합니다.",",
          "  "errors": []",
          "}",
        ],
      }
    `);
  });

  it('대상이 없거나 문구가 틀리면 그대로 알린다', async () => {
    const env = contractEnv();
    seed(env);
    expect(shot(await bot(env, ['chat-decide', '--message', 'gate-none 승인해줘']), env, chatFixed))
      .toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "status": "not-found",",
          "  "guidance": "해당 ID로 채팅 승인할 수 있는 게이트가 없어요",",
          "  "candidates": []",
          "}",
        ],
      }
    `);
    expect(
      shot(await bot(env, ['chat-decide', '--message', '승인해줘 gate-overlap']), env, chatFixed),
    ).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "승인 요청은 <ID> 승인해줘 한 줄이어야 해요",
        ],
        "stdout": [],
      }
    `);
  });

  it('tick이 잠금을 쥐고 있으면 결정하지 않고 끝낸다', async () => {
    const env = contractEnv();
    seed(env);
    await bot(env, ['chat-offer', 'gate-overlap']);
    expect(
      shot(
        await contended(env, ['chat-decide', '--message', 'gate-overlap 승인해줘']),
        env,
        chatFixed,
      ),
    ).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "컨덕터가 상태를 갱신 중이에요. 잠시 뒤 같은 결정을 다시 요청해 주세요",
        ],
        "stdout": [],
      }
    `);
  });
});

describe('bot decide', () => {
  async function signedMessage(env: ContractEnv, decision: 'approved' | 'rejected') {
    const r = await bot(env, ['gate', 'gate-overlap']);
    const messages = (JSON.parse(r.stdout) as { messages: Record<string, string> }).messages;
    return sign(null, Buffer.from(messages[decision]!), privateKey).toString('base64');
  }

  it('승인자 서명으로 닫고 같은 서명을 다시 내면 같은 결정이라고 한다', async () => {
    const env = contractEnv();
    seed(env, approvers);
    const signature = await signedMessage(env, 'approved');
    const args = [
      'decide',
      'gate-overlap',
      '--decision',
      'approved',
      '--signer',
      'approver-1',
      '--signature',
      signature,
    ];
    expect(shot(await bot(env, args), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "gateId": "gate-overlap",",
          "  "type": "file-overlap",",
          "  "decision": "approved",",
          "  "signer": "approver-1",",
          "  "delivery": "pending",",
          "  "decisionId": "6657de0389b2ef8a649d3433b7a1e1b83812b6449e7413b709afa6e8386de50b",",
          "  "deliveryId": "<uuid>",",
          "  "receivedAt": "2026-11-01T03:00:00.000Z",",
          "  "gateApplication": "applied",",
          "  "appliedAt": "2026-11-01T03:00:00.000Z",",
          "  "target": {",
          "    "repo": "acme/app"",
          "  },",
          "  "deliveryPending": true,",
          "  "processing": "pending",",
          "  "nextAction": "다음 tick이 전달 대상을 확인합니다.",",
          "  "itemReport": "판단: 승인 (서명 approver-1)\\n결정 접수 및 게이트 반영: 2026-11-01T03:00:00.000Z\\n워커 전달: 대기 중(다음 tick이 전해요)\\n다음 tick이 전달 대상을 확인합니다.",",
          "  "errors": []",
          "}",
        ],
      }
    `);
    expect(shot(await bot(env, args), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "gateId": "gate-overlap",",
          "  "type": "file-overlap",",
          "  "decision": "approved",",
          "  "signer": "approver-1",",
          "  "delivery": "pending",",
          "  "decisionId": "6657de0389b2ef8a649d3433b7a1e1b83812b6449e7413b709afa6e8386de50b",",
          "  "deliveryId": "<uuid>",",
          "  "receivedAt": "2026-11-01T03:00:00.000Z",",
          "  "gateApplication": "applied",",
          "  "appliedAt": "2026-11-01T03:00:00.000Z",",
          "  "target": {",
          "    "repo": "acme/app"",
          "  },",
          "  "deliveryPending": true,",
          "  "processing": "pending",",
          "  "nextAction": "다음 tick이 전달 대상을 확인합니다.",",
          "  "itemReport": "판단: 승인 (서명 approver-1)\\n결정 접수 및 게이트 반영: 2026-11-01T03:00:00.000Z\\n워커 전달: 대기 중(다음 tick이 전해요)\\n다음 tick이 전달 대상을 확인합니다.",",
          "  "alreadyResolved": true,",
          "  "sameDecision": true",
          "}",
        ],
      }
    `);
  });

  it('서명이 틀리거나 결정 값이 틀리거나 승인자가 없으면 exit 1', async () => {
    const env = contractEnv();
    seed(env, approvers);
    const rejected = await signedMessage(env, 'rejected');
    const decide = (decision: string, signer = 'approver-1') => [
      'decide',
      'gate-overlap',
      '--decision',
      decision,
      '--signer',
      signer,
      '--signature',
      rejected,
    ];
    expect(shot(await bot(env, decide('approved')), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "게이트와 결정에 대한 서명을 확인하지 못했어요",
        ],
        "stdout": [],
      }
    `);
    expect(shot(await bot(env, decide('maybe')), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "--decision는 approved, rejected 중 하나예요: maybe",
        ],
        "stdout": [],
      }
    `);
    expect(shot(await bot(env, decide('rejected', 'approver-2')), env, fixed))
      .toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "이 레포의 게이트 승인 권한이 없는 서명자예요",
        ],
        "stdout": [],
      }
    `);
    const bare = contractEnv();
    seed(bare);
    expect(shot(await bot(bare, decide('rejected')), bare, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "승인자 정책 파일(bot-policy.json)이 없어서 봇에서는 게이트를 닫을 수 없어요. 터미널에서 \`gestalt conductor gate resolve gate-overlap --approve\`(거절은 --reject)로 닫아 주세요. 서명 승인자는 bot-policy.json의 gateApprovers에 레포별 Ed25519 공개키 PEM으로 등록해 주세요",
        ],
        "stdout": [],
      }
    `);
  });
});

describe('bot item-decide', () => {
  const item = (n: string, gateId = 'gate-overlap') => [
    'item-decide',
    gateId,
    '--item',
    n,
    '--question',
    'evt-q',
    '--answer',
    'evt-a',
  ];

  it('항목 번호가 틀리거나 대상이 없거나 항목을 읽을 수 없으면 exit 1', async () => {
    const env = contractEnv();
    seed(env);
    expect(shot(await bot(env, item('0')), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "--item은 Orca 항목 번호예요",
        ],
        "stdout": [],
      }
    `);
    expect(shot(await bot(env, item('1', 'gate-none')), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "봇 채팅에서 머지 승인, 파일 중첩, 리뷰 수동 전환, 배포 요청, 슬랙 게시 게이트는 승인을 받아 닫고 처리 절차가 없는 게이트와 인터뷰 질문은 Needs you 항목 답으로 닫아요. 그 밖의 게이트는 운영자 터미널이나 패널에서 처리해 주세요",
        ],
        "stdout": [],
      }
    `);
    expect(shot(await bot(env, item('1')), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "Orca 항목 1을 찾지 못했어요",
        ],
        "stdout": [],
      }
    `);
  });

  it('운영권이 없는 채팅이면 exit 1', async () => {
    const env = contractEnv();
    seed(env, approvers);
    expect(shot(await bot(env, item('1'), OTHER), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "운영권은 Orca 봇 Conductor의 채팅 ops-home에 있어요",
        ],
        "stdout": [],
      }
    `);
  });

  /** 봇이 항목에 남긴 질문과 사람이 단 답. oneLine이 없으면 승인자가 서명한 두 줄 답이다. 질문 본문에 게이트 binding 줄이 있어야 답으로 받는다 */
  async function itemReply(env: ContractEnv, oneLine?: '승인' | '거절') {
    const gate = JSON.parse((await bot(env, ['gate', 'gate-overlap'])).stdout) as {
      messages: Record<string, string>;
      orcaItem: { binding: string };
    };
    const signature = oneLine
      ? undefined
      : sign(null, Buffer.from(gate.messages.approved!), privateKey).toString('base64');
    return {
      item: {
        uid: 'item-uid-1',
        number: 1,
        owner: { botId: OWNER.botId },
        chat: { id: OWNER.chatId },
      },
      events: [
        {
          id: 'evt-q',
          kind: 'commented',
          actor: { kind: 'bot', botId: OWNER.botId, chatId: OWNER.chatId },
          data: { text: `게이트 승인 요청\n${gate.orcaItem.binding}` },
        },
        {
          id: 'evt-a',
          kind: 'commented',
          actor: { kind: 'owner' },
          data: {
            text: signature ? `승인\n서명 approver-1 ${signature}` : oneLine,
            answers: 'evt-q',
          },
        },
      ],
    };
  }

  it('trusted-chat 레포는 승인자 없이 한 줄 답으로 닫고 항목 답 경로를 남긴다', async () => {
    const env = contractEnv();
    seed(env);
    const reply = await itemReply(env, '거절');
    expect(shot(await bot(env, item('1'), OWNER, reply), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "gateId": "gate-overlap",",
          "  "type": "file-overlap",",
          "  "decision": "rejected",",
          "  "signer": "trusted-item:ops-bot:ops-home",",
          "  "source": {",
          "    "kind": "orca-item",",
          "    "botId": "ops-bot",",
          "    "chatId": "ops-home",",
          "    "item": 1,",
          "    "itemUid": "item-uid-1",",
          "    "question": "evt-q",",
          "    "answer": "evt-a"",
          "  },",
          "  "via": {",
          "    "kind": "trusted-item",",
          "    "botId": "ops-bot",",
          "    "chatId": "ops-home",",
          "    "item": 1,",
          "    "question": "evt-q",",
          "    "answer": "evt-a"",
          "  },",
          "  "delivery": "pending",",
          "  "decisionId": "3dc366d760e4fc47b75ca7f942e582e05d6e4f94060effe6fbc22bd1b9daaddb",",
          "  "deliveryId": "<uuid>",",
          "  "receivedAt": "2026-11-01T03:00:00.000Z",",
          "  "gateApplication": "applied",",
          "  "appliedAt": "2026-11-01T03:00:00.000Z",",
          "  "target": {",
          "    "repo": "acme/app"",
          "  },",
          "  "deliveryPending": true,",
          "  "processing": "pending",",
          "  "nextAction": "다음 tick이 전달 대상을 확인합니다.",",
          "  "itemReport": "판단: 거절 (운영 채팅의 항목 답 trusted-item:ops-bot:ops-home), Orca 항목 1의 답 evt-a\\n결정 접수 및 게이트 반영: 2026-11-01T03:00:00.000Z\\n워커 전달: 대기 중(다음 tick이 전해요)\\n다음 tick이 전달 대상을 확인합니다.",",
          "  "errors": []",
          "}",
        ],
      }
    `);
  });

  it('서명한 답으로 닫고 같은 답을 다시 내면 같은 결정이라고 한다', async () => {
    const env = contractEnv();
    seed(env, approvers);
    const reply = await itemReply(env);
    expect(shot(await bot(env, item('1'), OWNER, reply), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "gateId": "gate-overlap",",
          "  "type": "file-overlap",",
          "  "decision": "approved",",
          "  "signer": "approver-1",",
          "  "source": {",
          "    "kind": "orca-item",",
          "    "botId": "ops-bot",",
          "    "chatId": "ops-home",",
          "    "item": 1,",
          "    "itemUid": "item-uid-1",",
          "    "question": "evt-q",",
          "    "answer": "evt-a"",
          "  },",
          "  "delivery": "pending",",
          "  "decisionId": "6657de0389b2ef8a649d3433b7a1e1b83812b6449e7413b709afa6e8386de50b",",
          "  "deliveryId": "<uuid>",",
          "  "receivedAt": "2026-11-01T03:00:00.000Z",",
          "  "gateApplication": "applied",",
          "  "appliedAt": "2026-11-01T03:00:00.000Z",",
          "  "target": {",
          "    "repo": "acme/app"",
          "  },",
          "  "deliveryPending": true,",
          "  "processing": "pending",",
          "  "nextAction": "다음 tick이 전달 대상을 확인합니다.",",
          "  "itemReport": "판단: 승인 (서명 approver-1), Orca 항목 1의 답 evt-a\\n결정 접수 및 게이트 반영: 2026-11-01T03:00:00.000Z\\n워커 전달: 대기 중(다음 tick이 전해요)\\n다음 tick이 전달 대상을 확인합니다.",",
          "  "errors": []",
          "}",
        ],
      }
    `);
    expect(shot(await bot(env, item('1'), OWNER, reply), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "gateId": "gate-overlap",",
          "  "type": "file-overlap",",
          "  "decision": "approved",",
          "  "signer": "approver-1",",
          "  "source": {",
          "    "kind": "orca-item",",
          "    "botId": "ops-bot",",
          "    "chatId": "ops-home",",
          "    "item": 1,",
          "    "itemUid": "item-uid-1",",
          "    "question": "evt-q",",
          "    "answer": "evt-a"",
          "  },",
          "  "delivery": "pending",",
          "  "decisionId": "6657de0389b2ef8a649d3433b7a1e1b83812b6449e7413b709afa6e8386de50b",",
          "  "deliveryId": "<uuid>",",
          "  "receivedAt": "2026-11-01T03:00:00.000Z",",
          "  "gateApplication": "applied",",
          "  "appliedAt": "2026-11-01T03:00:00.000Z",",
          "  "target": {",
          "    "repo": "acme/app"",
          "  },",
          "  "deliveryPending": true,",
          "  "processing": "pending",",
          "  "nextAction": "다음 tick이 전달 대상을 확인합니다.",",
          "  "itemReport": "판단: 승인 (서명 approver-1), Orca 항목 1의 답 evt-a\\n결정 접수 및 게이트 반영: 2026-11-01T03:00:00.000Z\\n워커 전달: 대기 중(다음 tick이 전해요)\\n다음 tick이 전달 대상을 확인합니다.",",
          "  "alreadyResolved": true,",
          "  "sameAnswer": true",
          "}",
        ],
      }
    `);
  });
});
