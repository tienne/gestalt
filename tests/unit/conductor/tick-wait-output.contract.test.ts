/**
 * `gestalt conductor tick`, `wait`, `handoff`의 stdout과 stderr 줄, 줄 순서, 종료 코드를 고정한다.
 * 세션 등록 탭 이름(nameTabOnce), 이전 탭 닫기(closePreviousTabs), 인계 탭 이름 실패(renameErrors)처럼
 * 중간에 찍히는 줄이 어느 스트림의 몇 번째 줄에 나오는지 본다. stdout과 stderr는 따로 모아서
 * 두 스트림 사이에 줄이 섞이는 순서까지는 보지 않는다.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { acquireLock } from '#conductor/conductor/engine.js';
import { recordHandoff, registerSession } from '#conductor/conductor/handoff.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import {
  cleanupContractEnvs,
  conductor,
  contractEnv,
  failingGh,
  fakeOrca,
  order,
  shot,
  skipDailyArchive,
  worker,
  writeUserConductorConfig,
  type ContractEnv,
} from '../../helpers/conductor-contract.js';

const NOW = new Date('2026-11-01T03:00:00.000Z');
// 세션 id는 UUID 꼴이어야 받는다. 정규화가 UUID를 덮으므로 이름으로 바꿔 어느 세션인지 남긴다
const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';
const OLD = '33333333-3333-4333-8333-333333333333';
const NAMES: [string, string][] = [
  [S1, '<s1>'],
  [S2, '<s2>'],
  [OLD, '<old>'],
];
// JSON.parse 오류 문구는 Node 버전마다 다르다(CI는 22와 24를 함께 돈다)
const V8_JSON: [RegExp, string] = [
  /SyntaxError: [^\n"]*? \(failed\//g,
  'SyntaxError: <v8> (failed/',
];
const fixed = { time: false, extra: [...NAMES, V8_JSON] };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  cleanupContractEnvs();
});

const TICK = ['tick', '--force', '--no-pr-watch', '--no-queue'];

/** tick을 돌리지만 일일 보관 블록은 안 보는 테스트의 저장소. 첫 tick의 보관 대기를 건너뛴다 */
function quietEnv() {
  const env = contractEnv();
  skipDailyArchive(env, NOW);
  return env;
}

/** 오르카 터미널 탭 안의 컨덕터 세션 */
function session(env: ContractEnv, id: string, options: Parameters<typeof fakeOrca>[1] = {}) {
  return {
    ...fakeOrca(env, options).vars,
    CLAUDE_CODE_SESSION_ID: id,
    ORCA_TERMINAL_HANDLE: 'term_new',
  };
}

describe('conductor tick 출력 계약', () => {
  it('할 일 없는 tick의 사람이 읽는 줄', async () => {
    const env = quietEnv();
    expect(shot(await conductor(env, TICK), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "대기 0, 진행 0, 게이트 0, 새 주문 0, 띄움 0",
        ],
      }
    `);
  });

  it('tick --json의 키와 값', async () => {
    const env = contractEnv();
    const r = await conductor(env, [...TICK, '--json']);
    expect(shot(r, env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "at": "2026-11-01T03:00:00.000Z",",
          "  "created": [],",
          "  "launched": [],",
          "  "escalated": [],",
          "  "hostActions": [],",
          "  "slackPosted": [],",
          "  "jira": [],",
          "  "errors": [],",
          "  "warnings": [],",
          "  "rateLimited": [],",
          "  "humanOwned": [],",
          "  "deployTargets": [],",
          "  "postDeployNotChecked": [],",
          "  "idleTicks": 0,",
          "  "counts": {",
          "    "queued": 0,",
          "    "running": 0,",
          "    "waitingGate": 0,",
          "    "activeWorkers": 0,",
          "    "openGates": 0,",
          "    "unansweredThreads": 0",
          "  },",
          "  "archive": {",
          "    "orders": [],",
          "    "removed": [],",
          "    "gates": 0,",
          "    "blocked": [],",
          "    "compressed": [],",
          "    "swept": {",
          "      "prompts": 0,",
          "      "activity": 0,",
          "      "handoffs": 0",
          "    },",
          "    "warnings": []",
          "  }",
          "}",
        ],
      }
    `);
  });

  it('경고와 오류가 함께 나오는 tick의 줄 순서', async () => {
    const env = quietEnv();
    writeUserConductorConfig(env, { maxConcurrentWorkers: 4 });
    const store = ConductorStore.open(env.stateDir);
    store.append({ type: 'tick', at: '2026-11-01T00:00:00.000Z' });
    store.addOrder(order({ id: 'ord-human', status: 'human-owned', prRef: 'acme/app#9' }));
    const queue = join(env.stateDir, 'queue');
    mkdirSync(queue, { recursive: true });
    writeFileSync(join(queue, 'broken.json'), '{"repo"');
    failingGh(env);
    const r = await conductor(env, ['tick', '--force', '--no-pr-watch']);
    expect(shot(r, env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "대기 0, 진행 0, 게이트 0, 새 주문 0, 띄움 0",
          "경고: 앞 tick(2026-11-01T00:00:00.000Z) 뒤로 3시간 동안 tick이 없었어요. 반복을 걸어 둔 컨덕터 세션이 닫혔거나 반복이 끊겼을 수 있어요",
          "경고: conductor.maxConcurrentWorkers(4)는 이제 안 써요. 전체 한도는 workerLimits의 합(20)이에요. 설정에서 workerLimits로 옮겨 주세요",
          "오류: ord-human PR 상태 확인 실패: acme/app#9 상태를 못 읽었어요: gh unavailable",
          "오류: 큐 파일 broken.json: JSON이 아니에요: SyntaxError: <v8> (failed/broken.json로 옮겼어요)",
        ],
      }
    `);
  });

  it('감시 간격 안이면 건너뛴 줄 하나', async () => {
    const env = quietEnv();
    await conductor(env, TICK);
    const r = await conductor(env, ['tick', '--no-pr-watch', '--no-queue']);
    expect(shot(r, env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "건너뛰었어요 (감시 간격 안)",
        ],
      }
    `);
  });

  it('다른 tick이 잠금을 쥐고 있으면 건너뛴 이유를 싣는다', async () => {
    const env = contractEnv();
    const lock = acquireLock(env.stateDir);
    if (!lock.ok) throw new Error('fixture lock');
    try {
      expect(shot(await conductor(env, TICK), env, fixed)).toMatchInlineSnapshot(`
        {
          "status": 0,
          "stderr": [],
          "stdout": [
            "건너뛰었어요: 다른 tick이 돌고 있어 이번엔 건너뛰어요 (pid <pid>)",
          ],
        }
      `);
      expect(shot(await conductor(env, [...TICK, '--json']), env, fixed)).toMatchInlineSnapshot(`
        {
          "status": 0,
          "stderr": [],
          "stdout": [
            "{",
            "  "at": "2026-11-01T03:00:00.000Z",",
            "  "created": [],",
            "  "launched": [],",
            "  "escalated": [],",
            "  "hostActions": [],",
            "  "slackPosted": [],",
            "  "jira": [],",
            "  "errors": [",
            "    "다른 tick이 돌고 있어 이번엔 건너뛰어요 (pid <pid>)"",
            "  ],",
            "  "warnings": [],",
            "  "rateLimited": [],",
            "  "humanOwned": [],",
            "  "deployTargets": [],",
            "  "postDeployNotChecked": [],",
            "  "idleTicks": 0,",
            "  "counts": {",
            "    "queued": 0,",
            "    "running": 0,",
            "    "waitingGate": 0,",
            "    "activeWorkers": 0,",
            "    "openGates": 0,",
            "    "unansweredThreads": 0",
            "  },",
            "  "skipped": true",
            "}",
          ],
        }
      `);
    } finally {
      lock.release();
    }
  });

  it('워커 세션이면 stderr 한 줄과 exit 1', async () => {
    const env = contractEnv();
    const r = await conductor(env, TICK, { GESTALT_CONDUCTOR_WORKER_ID: 'wrk-1' });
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

  it('워커 워크트리 안이면 stderr 한 줄과 exit 1', async () => {
    const env = contractEnv();
    const store = ConductorStore.open(env.stateDir);
    store.addOrder(order({ id: 'ord-w', status: 'running' }));
    store.startWorker(worker('ord-w', { id: 'wrk-w', kind: 'git-worktree', handle: env.cwd }));
    expect(shot(await conductor(env, TICK), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "여기는 워커 wrk-w(ord-w)의 워크트리라 \`gestalt conductor tick\`를 못 불러요. 컨덕터 세션에서 불러 주세요",
        ],
        "stdout": [],
      }
    `);
  });

  it('세션을 처음 등록한 tick만 탭 이름을 바꾸고 실패는 stderr 한 줄로 남긴다', async () => {
    const env = quietEnv();
    const vars = session(env, S1, { renameExit: 3 });
    expect(shot(await conductor(env, TICK, vars), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [
          "오르카 terminal rename 실패(3): ",
        ],
        "stdout": [
          "대기 0, 진행 0, 게이트 0, 새 주문 0, 띄움 0",
        ],
      }
    `);
    expect(shot(await conductor(env, TICK, vars), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "대기 0, 진행 0, 게이트 0, 새 주문 0, 띄움 0",
          "변화 없는 tick 1번째",
        ],
      }
    `);
  });

  it('다른 컨덕터 세션이 돌고 있으면 새 세션은 거절하고 --take-over면 넘겨받는다', async () => {
    const env = quietEnv();
    await conductor(env, TICK, session(env, S1));
    expect(shot(await conductor(env, TICK, session(env, S2)), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "다른 컨덕터 세션이 돌고 있어요(세션 <s1>, <base>/cwd, 마지막 tick 2026-11-01T03:00:00.000Z). 이 세션은 컨덕터로 등록하지 않았어요. 주문만 넣으려면 order add를 쓰면 그 세션이 다음 tick에 받아요. 그 세션이 닫힌 게 맞으면 tick --take-over로 넘겨받아요",
        ],
        "stdout": [],
      }
    `);
    expect(shot(await conductor(env, [...TICK, '--take-over'], session(env, S2)), env, fixed))
      .toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [
          "컨덕터 세션 <s1>를 넘겨받았어요. 그 세션의 tick은 이제 거절돼요",
        ],
        "stdout": [
          "대기 0, 진행 0, 게이트 0, 새 주문 0, 띄움 0",
          "변화 없는 tick 1번째",
        ],
      }
    `);
    expect(shot(await conductor(env, TICK, session(env, S1)), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "이 세션은 2026-11-01T03:00:00.000Z에 다른 컨덕터 세션(<s2>)이 넘겨받았어요. 반복을 멈춰 주세요. 이 세션에서 다시 돌리려면 tick --take-over를 써요",
        ],
        "stdout": [],
      }
    `);
  });

  it('인계한 이전 탭을 기한 뒤 닫으면 tick 끝에 결과 줄을 싣는다', async () => {
    for (const closeExit of [0, 1]) {
      const env = quietEnv();
      const handedAt = new Date(NOW.getTime() - 700_000);
      registerSession(env.stateDir, OLD, '/w', new Date(handedAt.getTime() - 60_000));
      recordHandoff(env.stateDir, OLD, {
        at: handedAt.toISOString(),
        file: '/h.md',
        launched: true,
        detail: '띄웠어요',
        previousTab: { kind: 'terminal', handle: 'term_old' },
      });
      registerSession(env.stateDir, S1, '/w', new Date(handedAt.getTime() + 30_000));
      const r = await conductor(env, TICK, session(env, S1, { closeExit }));
      if (closeExit === 0)
        expect(shot(r, env, fixed)).toMatchInlineSnapshot(`
        {
          "status": 0,
          "stderr": [],
          "stdout": [
            "대기 0, 진행 0, 게이트 0, 새 주문 0, 띄움 0",
            "이전 지휘자 세션 <old>: 이전 지휘자 탭(term_old)을 닫았어요",
          ],
        }
      `);
      else
        expect(shot(r, env, fixed)).toMatchInlineSnapshot(`
        {
          "status": 0,
          "stderr": [],
          "stdout": [
            "대기 0, 진행 0, 게이트 0, 새 주문 0, 띄움 0",
            "경고: 이전 지휘자 세션 <old>: 오르카 terminal close 실패(1): . 이전 탭을 직접 닫아 주세요",
          ],
        }
      `);
    }
  });

  it('인계한 세션의 tick은 거절한다', async () => {
    const env = contractEnv();
    registerSession(env.stateDir, S1, '/w', new Date(NOW.getTime() - 60_000));
    recordHandoff(env.stateDir, S1, {
      at: NOW.toISOString(),
      file: '/h.md',
      launched: true,
      detail: '띄웠어요',
    });
    expect(shot(await conductor(env, TICK, session(env, S1)), env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "이 세션은 2026-11-01T03:00:00.000Z에 새 세션으로 인계했어요(/h.md). 반복을 멈추고 새 세션에서 돌려 주세요. 새 세션이 닫혀 반복이 끊겼을 때만 이 세션에서 이어 돌릴 수 있어요. 새 탭이 닫혔는지 사람에게 확인한 뒤에만 <state>/sessions/<s1>/handoff.json를 지워 주세요. status의 마지막 tick이 staleAfterSec(기본 30분)보다 오래됐는지는 참고로만 봐요. 간격이 긴 반복에서도 오래돼 보여요",
        ],
        "stdout": [],
      }
    `);
  });
});

describe('conductor wait 출력 계약', () => {
  it('--max-wait-sec가 범위 밖이면 stderr 한 줄과 exit 1', async () => {
    const env = contractEnv();
    const r = await conductor(env, ['wait', '--max-wait-sec', '0']);
    expect(shot(r, env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "--max-wait-sec는 1~1500 사이의 정수여야 해요",
        ],
        "stdout": [],
      }
    `);
  });

  it('할 일이 생긴 tick에서 끝나면 이유와 tick 줄을 낸다', async () => {
    const env = quietEnv();
    const queue = join(env.stateDir, 'queue');
    mkdirSync(queue, { recursive: true });
    writeFileSync(join(queue, 'broken.json'), '{"repo"');
    const r = await conductor(env, ['wait', '--max-wait-sec', '60', '--no-pr-watch']);
    expect(shot(r, env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "할 일이 생겨 끝났어요: errors (tick 1번, 0분)",
          "대기 0, 진행 0, 게이트 0, 새 주문 0, 띄움 0",
          "오류: 큐 파일 broken.json: JSON이 아니에요: SyntaxError: <v8> (failed/broken.json로 옮겼어요)",
        ],
      }
    `);
  });

  it('--json이면 끝난 이유와 보고서 경로, tick 결과를 싣는다', async () => {
    const env = contractEnv();
    const queue = join(env.stateDir, 'queue');
    mkdirSync(queue, { recursive: true });
    writeFileSync(join(queue, 'broken.json'), '{"repo"');
    const r = await conductor(env, ['wait', '--max-wait-sec', '60', '--no-pr-watch', '--json']);
    expect(shot(r, env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "{",
          "  "reason": "attention",",
          "  "reasons": [",
          "    "errors"",
          "  ],",
          "  "ticks": 1,",
          "  "elapsedSec": 0,",
          "  "reportFile": "<state>/wait-last.json",",
          "  "tick": {",
          "    "at": "2026-11-01T03:00:00.000Z",",
          "    "created": [],",
          "    "launched": [],",
          "    "escalated": [],",
          "    "hostActions": [],",
          "    "slackPosted": [],",
          "    "jira": [],",
          "    "errors": [",
          "      "큐 파일 broken.json: JSON이 아니에요: SyntaxError: <v8> (failed/broken.json로 옮겼어요)"",
          "    ],",
          "    "warnings": [],",
          "    "rateLimited": [],",
          "    "humanOwned": [],",
          "    "deployTargets": [],",
          "    "postDeployNotChecked": [],",
          "    "idleTicks": 0,",
          "    "counts": {",
          "      "queued": 0,",
          "      "running": 0,",
          "      "waitingGate": 0,",
          "      "activeWorkers": 0,",
          "      "openGates": 0,",
          "      "unansweredThreads": 0",
          "    },",
          "    "archive": {",
          "      "orders": [],",
          "      "removed": [],",
          "      "gates": 0,",
          "      "blocked": [],",
          "      "compressed": [],",
          "      "swept": {",
          "        "prompts": 0,",
          "        "activity": 0,",
          "        "handoffs": 0",
          "      },",
          "      "warnings": []",
          "    }",
          "  }",
          "}",
        ],
      }
    `);
  });

  it('할 일 없이 상한이 지나면 한 줄만 낸다', async () => {
    // wait는 상한이 지났는지 실제 시계로 판단한다. tick 횟수는 첫 tick이 걸린 시간에 따라 달라져서
    // 1 이상이면 덮고 0번은 그대로 드러나게 둔다
    vi.useRealTimers();
    const env = contractEnv();
    const r = await conductor(env, ['wait', '--max-wait-sec', '1', '--no-pr-watch', '--no-queue']);
    expect(shot(r, env, { extra: [[/tick [1-9]\d*번/, 'tick <n>번']] })).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "할 일 없이 0분 지나 끝났어요(tick <n>번). 다시 띄워 주세요",
        ],
      }
    `);
  });

  it('워커 세션이면 stderr 한 줄과 exit 1', async () => {
    const env = contractEnv();
    const r = await conductor(env, ['wait', '--max-wait-sec', '60'], {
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

  it('세션 id 없는 wait는 살아 있는 컨덕터의 감시를 못 가져간다', async () => {
    const env = quietEnv();
    await conductor(env, TICK, session(env, S1));
    const r = await conductor(env, ['wait', '--max-wait-sec', '60', '--no-pr-watch']);
    expect(shot(r, env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "다른 컨덕터 세션이 돌고 있어요(세션 <s1>, 마지막 tick 2026-11-01T03:00:00.000Z). 세션 id가 없는 wait는 이 저장소의 감시를 넘겨받을 수 없어요",
        ],
        "stdout": [],
      }
    `);
  });
});

describe('conductor handoff 출력 계약', () => {
  const chatLaunch = {
    result: { launch: { outcome: { kind: 'structured', handle: 'h', sessionId: 'claude_new' } } },
  };

  function notes(env: ContractEnv): string {
    const file = join(env.base, 'notes.md');
    writeFileSync(file, '- 규칙');
    return file;
  }

  function chatSession(env: ContractEnv, renameExit: number) {
    return {
      ...fakeOrca(env, { renameExit, launchReply: chatLaunch }).vars,
      CLAUDE_CODE_SESSION_ID: S1,
      ORCA_STRUCTURED_SESSION: '1',
    };
  }

  it('탭 이름 바꾸기가 실패하면 --json이어도 stderr에 한 줄씩 남긴다', async () => {
    const env = contractEnv();
    const r = await conductor(
      env,
      ['handoff', '--notes-file', notes(env), '--json'],
      chatSession(env, 4),
    );
    expect(shot(r, env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [
          "탭 이름 바꾸기: 오르카 chat rename 실패(4): ",
          "탭 이름 바꾸기: 오르카 chat rename 실패(4): ",
        ],
        "stdout": [
          "{",
          "  "sessionId": "<s1>",",
          "  "file": "<state>/handoffs/2026-11-01T03-00-00-000Z-<s1>.md",",
          "  "launched": true,",
          "  "detail": "오르카로 <base>/cwd에 새 세션을 띄웠어요 (claude_new). 모델을 몰라 effort high를 못 실었어요. 새 세션에서 \`/effort high\`로 맞춰 주세요",",
          "  "tab": {",
          "    "kind": "chat",",
          "    "sessionId": "claude_new"",
          "  },",
          "  "renameErrors": [",
          "    "오르카 chat rename 실패(4): ",",
          "    "오르카 chat rename 실패(4): "",
          "  ]",
          "}",
        ],
      }
    `);
  });

  it('사람이 읽는 출력은 인계 파일과 띄운 결과 두 줄', async () => {
    const env = contractEnv();
    const r = await conductor(env, ['handoff', '--notes-file', notes(env)], chatSession(env, 4));
    expect(shot(r, env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [
          "탭 이름 바꾸기: 오르카 chat rename 실패(4): ",
          "탭 이름 바꾸기: 오르카 chat rename 실패(4): ",
        ],
        "stdout": [
          "인계 파일: <state>/handoffs/2026-11-01T03-00-00-000Z-<s1>.md",
          "오르카로 <base>/cwd에 새 세션을 띄웠어요 (claude_new). 모델을 몰라 effort high를 못 실었어요. 새 세션에서 \`/effort high\`로 맞춰 주세요",
        ],
      }
    `);
  });

  it('오르카 없이 파일만 쓰면 탭 이름을 건드리지 않는다', async () => {
    const env = contractEnv();
    const r = await conductor(env, ['handoff', '--notes-file', notes(env), '--no-launch'], {
      CLAUDE_CODE_SESSION_ID: S1,
    });
    expect(shot(r, env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": [],
        "stdout": [
          "인계 파일: <state>/handoffs/2026-11-01T03-00-00-000Z-<s1>.md",
          "오르카가 없어요. 새 Claude Code 세션을 <base>/cwd에서 열고 \`/effort high\`로 추론 수준을 맞추고 첫 지시로 이걸 넣어 주세요: /gestalt:conductor 컨덕터 세션 인계를 받아 이어서 돌려 주세요. 인계 파일: <state>/handoffs/2026-11-01T03-00-00-000Z-<s1>.md",
        ],
      }
    `);
  });

  it('세션 id를 모르면 stderr 한 줄과 exit 1', async () => {
    const env = contractEnv();
    const r = await conductor(env, ['handoff', '--notes-file', notes(env)]);
    expect(shot(r, env, fixed)).toMatchInlineSnapshot(`
      {
        "status": 1,
        "stderr": [
          "이 세션의 id를 몰라요. --session <id>로 주세요",
        ],
        "stdout": [],
      }
    `);
  });
});
