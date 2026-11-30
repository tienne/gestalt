/**
 * `gestalt conductor status`의 출력을 고정한다. 컨덕터 로직을 packages/conductor로 옮기는 동안
 * JSON 키 집합과 값, 사람이 읽는 줄이 그대로인지 본다. 기대값은 옮기기 전 CLI에서 뽑았다.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConductorStore } from '#conductor/conductor/store.js';
import { order, worker } from '../../../packages/conductor/tests/unit/conductor/fixtures.js';
import {
  cleanupContractEnvs,
  conductor,
  contractEnv,
  lines,
  normalize,
  writeUserConductorConfig,
  type ContractEnv,
} from '../../helpers/conductor-contract.js';

// 저장소가 찍는 시각까지 값으로 고정하려고 시계를 멈춘다. 타이머는 그대로 둔다
const NOW = '2026-11-01T03:00:00.000Z';
const AT = '2026-11-01T00:30:00.000Z';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
  cleanupContractEnvs();
});

/** 주문 상태마다 status가 싣는 칸이 달라서 한 저장소에 고루 넣는다 */
function seed(env: ContractEnv): void {
  writeUserConductorConfig(env, { repoPaths: { 'acme/web': '/repos/web' } });
  const store = ConductorStore.open(env.stateDir);
  // staleAfterSec보다 오래된 tick이라 사람이 읽는 출력에 경고 줄이 붙는다
  store.append({ type: 'tick', at: '2026-11-01T00:00:00.000Z' });

  store.addOrder(
    order({
      id: 'ord-queued',
      title: '배너 고치기',
      issueKey: 'APP-1',
      issueType: 'bug',
      prRef: 'acme/app#7',
    }),
  );

  store.addOrder(
    order({
      id: 'ord-running',
      title: '표 고치기',
      status: 'running',
      skillChain: ['interview', 'spec', 'ship', 'merge'],
      parentWorktree: '/w/feat',
      baseBranch: 'feat/table',
    }),
  );
  const running = worker('ord-running', {
    id: 'wrk-running',
    kind: 'orca-worktree',
    attempt: 2,
    handle: 'ctx_1',
    account: 'work',
    rateLimitedAt: '2026-11-01T01:00:00.000Z',
    rateLimitResetsAt: '2026-11-01T05:00:00.000Z',
    waiting: { reason: 'CI 대기', since: AT },
  });
  store.startWorker(running);
  store.updateOrder('ord-running', { workerId: running.id });
  store.saveCheckpoint({
    orderId: 'ord-running',
    workerId: running.id,
    skill: 'ship',
    phase: 'copilot',
    round: 2,
    next: 'Copilot 코멘트 3개 반영',
    completedSkills: ['interview', 'spec'],
    shipDir: '/tmp/ship',
    refs: ['/tmp/plan.md'],
    savedAt: '2026-11-01T00:20:00.000Z',
  });

  store.addOrder(order({ id: 'ord-child', title: '타입 정리', parentOrderId: 'ord-running' }));

  store.addOrder(
    order({
      id: 'ord-merged',
      title: '배포 기다리는 버그',
      status: 'merged',
      issueKey: 'APP-2',
      issueType: 'bug',
      deploys: [],
    }),
  );

  store.addOrder(
    order({
      id: 'ord-human',
      title: '사람이 가져간 일',
      status: 'human-owned',
      humanOwnedAt: '2026-11-01T02:00:00.000Z',
      prRef: 'acme/app#9',
    }),
  );

  store.addOrder(order({ id: 'ord-done', title: '끝난 일', repo: 'acme/web', status: 'running' }));
  const done = worker('ord-done', { id: 'wrk-done' });
  store.startWorker(done);
  store.updateOrder('ord-done', { workerId: done.id });
  store.append({
    type: 'report-applied',
    at: AT,
    name: 'r1.json',
    report: { workerId: done.id, status: 'done', summary: '끝냈어요\n둘째 줄', refs: [] },
  });
  store.updateOrder('ord-done', { status: 'done' });

  store.append({
    type: 'bypass',
    at: AT,
    record: { orderId: 'ord-queued', need: 'cleanup', action: '워크트리를 지웠어요', at: AT },
  });
  store.append({
    type: 'bypass',
    at: AT,
    record: { need: 'account-switch', action: 'work 계정으로 바꿨어요', at: AT },
  });

  store.openGate({
    id: 'gate-merge',
    orderId: 'ord-running',
    type: 'merge',
    status: 'open',
    reason: '머지 승인',
    refs: [],
    openedAt: '2026-11-01T00:32:00.000Z',
  });
  store.openGate({
    id: 'gate-done',
    orderId: 'ord-done',
    type: 'no-procedure',
    status: 'open',
    reason: '끝난 주문의 게이트',
    refs: ['/tmp/a.md'],
    openedAt: '2026-11-01T00:33:00.000Z',
  });
  store.openGate({
    id: 'gate-free',
    type: 'no-procedure',
    status: 'open',
    reason: '절차 없음',
    refs: [],
    openedAt: '2026-11-01T00:34:00.000Z',
  });
}

function json(env: ContractEnv, stdout: string): unknown {
  return JSON.parse(normalize(stdout, env, { time: false }));
}

describe('conductor status --json 계약', () => {
  it('빈 저장소의 키와 기본값', async () => {
    const env = contractEnv();
    const r = await conductor(env, ['status', '--json']);
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');
    expect(json(env, r.stdout)).toMatchInlineSnapshot(`
      {
        "approvers": {
          "policy": "missing",
          "repos": [],
        },
        "conductor": {
          "activeWorkers": 0,
          "disconnectedWorkers": 0,
          "maxWorkers": 20,
          "pollIntervalSec": 60,
          "prWatchRepos": [],
          "queuedOrders": 0,
          "workerSlots": {
            "lookup": {
              "active": 0,
              "limit": 5,
            },
            "review": {
              "active": 0,
              "limit": 5,
            },
            "work": {
              "active": 0,
              "limit": 10,
            },
          },
        },
        "gates": [],
        "lastSuccessfulTickAt": null,
        "lastTickAt": null,
        "orders": [],
        "recentEvents": [],
        "stateDir": "<state>",
        "unassignedBypasses": [],
      }
    `);
  });

  it('주문 상태별 칸과 게이트, bypass, 승인자, 최근 이벤트', async () => {
    const env = contractEnv();
    seed(env);
    const r = await conductor(env, ['status', '--json']);
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');
    expect(json(env, r.stdout)).toMatchInlineSnapshot(`
      {
        "approvers": {
          "policy": "missing",
          "repos": [
            {
              "approvalPolicy": "trusted-chat",
              "gate": 0,
              "merge": 0,
              "repo": "acme/app",
            },
            {
              "approvalPolicy": "trusted-chat",
              "gate": 0,
              "merge": 0,
              "repo": "acme/web",
            },
          ],
        },
        "conductor": {
          "activeWorkers": 2,
          "disconnectedWorkers": 0,
          "maxWorkers": 20,
          "pollIntervalSec": 60,
          "prWatchRepos": [],
          "queuedOrders": 2,
          "workerSlots": {
            "lookup": {
              "active": 0,
              "limit": 5,
            },
            "review": {
              "active": 0,
              "limit": 5,
            },
            "work": {
              "active": 2,
              "limit": 10,
            },
          },
        },
        "gates": [
          {
            "id": "gate-merge",
            "openedAt": "2026-11-01T00:32:00.000Z",
            "orderId": "ord-running",
            "orderStatus": "running",
            "orderTitle": "표 고치기",
            "reason": "머지 승인",
            "type": "merge",
          },
          {
            "id": "gate-done",
            "openedAt": "2026-11-01T00:33:00.000Z",
            "orderId": "ord-done",
            "orderStatus": "done",
            "orderTitle": "끝난 일",
            "reason": "끝난 주문의 게이트",
            "type": "no-procedure",
          },
          {
            "id": "gate-free",
            "openedAt": "2026-11-01T00:34:00.000Z",
            "orderId": null,
            "reason": "절차 없음",
            "type": "no-procedure",
          },
        ],
        "lastSuccessfulTickAt": null,
        "lastTickAt": "2026-11-01T00:00:00.000Z",
        "orders": [
          {
            "awaitingDeploy": false,
            "bypasses": [
              {
                "action": "워크트리를 지웠어요",
                "at": "2026-11-01T00:30:00.000Z",
                "need": "cleanup",
              },
            ],
            "id": "ord-queued",
            "issue": "APP-1",
            "pr": "acme/app#7",
            "repo": "acme/app",
            "scope": "merge-through",
            "skillChain": [
              "solve",
              "ship",
            ],
            "status": "queued",
            "title": "배너 고치기",
            "updatedAt": "2026-11-01T00:00:00.000Z",
            "workClass": "work",
          },
          {
            "account": "work",
            "awaitingDeploy": false,
            "baseBranch": "feat/table",
            "bypasses": [],
            "checkpoint": {
              "completedSkills": [
                "interview",
                "spec",
              ],
              "next": "Copilot 코멘트 3개 반영",
              "phase": "copilot",
              "round": 2,
              "savedAt": "2026-11-01T00:20:00.000Z",
              "skill": "ship",
            },
            "id": "ord-running",
            "parentWorktree": "/w/feat",
            "rateLimitResetsAt": "2026-11-01T05:00:00.000Z",
            "rateLimitedAt": "2026-11-01T01:00:00.000Z",
            "repo": "acme/app",
            "scope": "merge-through",
            "skillChain": [
              "interview",
              "spec",
              "ship",
              "merge",
            ],
            "status": "running",
            "title": "표 고치기",
            "updatedAt": "2026-11-01T03:00:00.000Z",
            "waiting": {
              "reason": "CI 대기",
              "since": "2026-11-01T00:30:00.000Z",
            },
            "workClass": "work",
            "worker": "wrk-running",
            "workerHandle": "ctx_1",
            "workerKind": "orca-worktree",
            "workerStatus": "running",
            "worktreeName": "ord-running-2",
          },
          {
            "awaitingDeploy": false,
            "bypasses": [],
            "id": "ord-child",
            "parentOrderId": "ord-running",
            "repo": "acme/app",
            "scope": "merge-through",
            "skillChain": [
              "solve",
              "ship",
            ],
            "status": "queued",
            "title": "타입 정리",
            "updatedAt": "2026-11-01T00:00:00.000Z",
            "workClass": "work",
          },
          {
            "awaitingDeploy": true,
            "bypasses": [],
            "id": "ord-merged",
            "issue": "APP-2",
            "repo": "acme/app",
            "scope": "merge-through",
            "skillChain": [
              "solve",
              "ship",
            ],
            "status": "merged",
            "title": "배포 기다리는 버그",
            "updatedAt": "2026-11-01T00:00:00.000Z",
            "workClass": "work",
          },
          {
            "awaitingDeploy": false,
            "bypasses": [],
            "humanOwnedAt": "2026-11-01T02:00:00.000Z",
            "id": "ord-human",
            "pr": "acme/app#9",
            "repo": "acme/app",
            "scope": "merge-through",
            "skillChain": [
              "solve",
              "ship",
            ],
            "status": "human-owned",
            "title": "사람이 가져간 일",
            "updatedAt": "2026-11-01T00:00:00.000Z",
            "workClass": "work",
          },
        ],
        "recentEvents": [
          {
            "at": "2026-11-01T03:00:00.000Z",
            "orderId": "ord-running",
            "summary": "ship → copilot r2",
            "type": "checkpoint",
          },
          {
            "at": "2026-11-01T00:30:00.000Z",
            "orderId": "ord-done",
            "summary": "done · 끝냈어요 둘째 줄",
            "type": "report",
          },
          {
            "at": "2026-11-01T00:30:00.000Z",
            "orderId": "ord-queued",
            "summary": "cleanup · 워크트리를 지웠어요",
            "type": "bypass",
          },
          {
            "at": "2026-11-01T00:30:00.000Z",
            "summary": "account-switch · work 계정으로 바꿨어요",
            "type": "bypass",
          },
          {
            "at": "2026-11-01T03:00:00.000Z",
            "orderId": "ord-running",
            "summary": "merge · 머지 승인",
            "type": "gate-opened",
          },
          {
            "at": "2026-11-01T03:00:00.000Z",
            "orderId": "ord-done",
            "summary": "no-procedure · 끝난 주문의 게이트",
            "type": "gate-opened",
          },
          {
            "at": "2026-11-01T03:00:00.000Z",
            "summary": "no-procedure · 절차 없음",
            "type": "gate-opened",
          },
        ],
        "stateDir": "<state>",
        "unassignedBypasses": [
          {
            "action": "work 계정으로 바꿨어요",
            "at": "2026-11-01T00:30:00.000Z",
            "need": "account-switch",
          },
        ],
      }
    `);
  });

  it('--all은 끝난 주문과 마지막 요약을 싣는다', async () => {
    const env = contractEnv();
    seed(env);
    const r = await conductor(env, ['status', '--json', '--all']);
    expect(r.status).toBe(0);
    const body = json(env, r.stdout) as { orders: Record<string, unknown>[] };
    expect(body.orders.map((o) => [o['id'], o['status'], o['lastSummary']])).toEqual([
      ['ord-queued', 'queued', undefined],
      ['ord-running', 'running', undefined],
      ['ord-child', 'queued', undefined],
      ['ord-merged', 'merged', undefined],
      ['ord-human', 'human-owned', undefined],
      ['ord-done', 'done', '끝냈어요\n둘째 줄'],
    ]);
  });

  it('옛 전체 상한이 설정에 남으면 conductor.warnings를 싣는다', async () => {
    const env = contractEnv();
    writeUserConductorConfig(env, { maxConcurrentWorkers: 4 });
    const r = await conductor(env, ['status', '--json']);
    expect(r.status).toBe(0);
    expect((json(env, r.stdout) as { conductor: unknown }).conductor).toMatchObject({
      maxWorkers: 20,
      warnings: [
        'conductor.maxConcurrentWorkers(4)는 이제 안 써요. 전체 한도는 workerLimits의 합(20)이에요. 설정에서 workerLimits로 옮겨 주세요',
      ],
    });
  });

  it('사람이 읽는 출력의 줄과 순서', async () => {
    const env = contractEnv();
    seed(env);
    const r = await conductor(env, ['status', '--all']);
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');
    expect(lines(r.stdout, env, { time: false })).toMatchInlineSnapshot(`
      [
        "마지막 tick: 2026-11-01T00:00:00.000Z",
        "슬롯: 조회 0/5 · 리뷰 0/5 · 작업 2/10",
        "경고: 마지막 tick(2026-11-01T00:00:00.000Z) 뒤로 3시간 지났어요. 반복을 걸어 둔 컨덕터 세션이 닫혔거나 반복이 끊겼을 수 있어요",
        "ord-queued  queued  merge-through  acme/app  배너 고치기  [작업]",
        "  bypass 2026-11-01T00:30:00.000Z  cleanup  워크트리를 지웠어요",
        "ord-running  running  merge-through  acme/app  표 고치기  [작업]",
        "ord-child  queued  merge-through  acme/app  타입 정리  [작업]",
        "ord-merged  merged  merge-through  acme/app  배포 기다리는 버그  [작업]",
        "ord-human  human-owned  merge-through  acme/app  사람이 가져간 일  [작업]",
        "  사람 담당: 2026-11-01T02:00:00.000Z부터, PR acme/app#9",
        "ord-done  done  merge-through  acme/web  끝난 일  [작업]  끝냈어요 둘째 줄",
        "bypass 2026-11-01T00:30:00.000Z  account-switch  work 계정으로 바꿨어요",
        "승인자 acme/app  채팅 문구 승인",
        "승인자 acme/web  채팅 문구 승인",
        "게이트 gate-merge  merge  머지 승인",
        "게이트 gate-done  no-procedure  끝난 주문의 게이트",
        "게이트 gate-free  no-procedure  절차 없음",
      ]
    `);
  });

  it('저장소 자리가 일반 파일이면 stdout 없이 stderr 한 줄과 exit 1', async () => {
    const env = contractEnv();
    const file = join(env.base, 'not-a-dir');
    writeFileSync(file, '');
    const r = await conductor({ ...env, stateDir: file }, ['status', '--json']);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
    expect(lines(r.stderr, env)).toMatchInlineSnapshot(`
      [
        "EEXIST: file already exists, mkdir '<base>/not-a-dir'",
      ]
    `);
  });
});
