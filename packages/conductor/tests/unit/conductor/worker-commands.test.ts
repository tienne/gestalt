import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openOrReuse } from '#conductor/conductor/gates.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import {
  assertGateResolveChoice,
  gateList,
  gateResolve,
  workerDecision,
  workerReport,
} from '#conductor/conductor/worker-commands.js';
import { runCtx } from './bot-fixtures.js';
import { cleanupStateDirs, order, tempStateDir } from './fixtures.js';

function ctxWith(env: NodeJS.ProcessEnv = {}) {
  const store = ConductorStore.open(tempStateDir());
  return { ...runCtx(store), env };
}

afterEach(() => cleanupStateDirs());

describe('workerReport', () => {
  it('보고를 받은 편지함에 넣고 다음 tick에 반영된다고 알린다', () => {
    const ctx = ctxWith();

    const out = workerReport(ctx, {
      worker: 'wrk-1',
      status: 'done',
      summary: '끝났어요',
      ref: ['acme/app#3'],
    });

    expect(out).toEqual({ lines: ['결과를 넘겼어요. 다음 tick에 반영돼요'] });
    const inbox = join(ctx.store.dir, 'inbox');
    const [name] = readdirSync(inbox);
    expect(JSON.parse(readFileSync(join(inbox, name!), 'utf-8'))).toMatchObject({
      workerId: 'wrk-1',
      status: 'done',
      summary: '끝났어요',
      refs: ['acme/app#3'],
    });
  });

  it('json이면 넣은 파일 이름을 돌려준다', () => {
    const ctx = ctxWith();

    const out = workerReport(ctx, {
      worker: 'wrk-1',
      status: 'done',
      summary: '끝',
      json: true,
    }) as {
      json: { queued: string };
    };

    expect(readdirSync(join(ctx.store.dir, 'inbox'))).toEqual([out.json.queued]);
  });

  it('세션의 워커 id와 다른 이름이면 편지함을 안 만들고 거절한다', () => {
    const ctx = ctxWith({ GESTALT_CONDUCTOR_WORKER_ID: 'wrk-self' });

    expect(() => workerReport(ctx, { worker: 'wrk-other', status: 'done' })).toThrow(
      '이 세션은 워커 wrk-self라 wrk-other 이름으로 못 남겨요',
    );
    expect(() => readdirSync(join(ctx.store.dir, 'inbox'))).toThrow();
  });
});

describe('gateList', () => {
  it('열린 게이트가 없으면 한 줄로 알린다', () => {
    expect(gateList(ctxWith(), {})).toEqual({ lines: ['열린 게이트가 없어요'] });
  });

  it('열린 게이트를 id, 종류, 주문, 이유 순으로 적는다', () => {
    const ctx = ctxWith();
    const o = order({ status: 'running' });
    ctx.store.addOrder(o);
    const { gate } = openOrReuse(ctx.store, {
      type: 'file-overlap',
      orderId: o.id,
      reason: '파일 중첩',
    });

    expect(gateList(ctx, {})).toEqual({
      lines: [`${gate.id}  file-overlap  ${o.id}  파일 중첩`],
    });
    expect(gateList(ctx, { json: true })).toEqual({ json: [gate] });
  });
});

describe('gateResolve 답 플래그', () => {
  it('승인, 거절, 넘겨받기 중 하나만 받는다', () => {
    expect(() => assertGateResolveChoice({})).toThrow(
      '--approve, --reject, --take-over 중 하나만 주세요',
    );
    expect(() => assertGateResolveChoice({ approve: true, reject: true })).toThrow(
      '--approve, --reject, --take-over 중 하나만 주세요',
    );
    expect(() => assertGateResolveChoice({ approve: true })).not.toThrow();
  });

  it('completed-deploy는 미루지 않는 승인에만 쓴다', () => {
    expect(() => assertGateResolveChoice({ reject: true, completedDeploy: 'ord-1' })).toThrow(
      '--completed-deploy',
    );
    expect(() =>
      assertGateResolveChoice({ approve: true, deferDelivery: true, completedDeploy: 'ord-1' }),
    ).toThrow('--completed-deploy');
  });

  it('gateResolve도 같은 확인을 먼저 하고 모르는 게이트는 던진다', async () => {
    const ctx = ctxWith();

    await expect(gateResolve(ctx, 'gate-x', {})).rejects.toThrow('중 하나만 주세요');
    await expect(gateResolve(ctx, 'gate-x', { approve: true })).rejects.toThrow(
      '모르는 게이트예요: gate-x',
    );
  });
});

describe('workerDecision', () => {
  it('세션의 워커 id와 다른 이름이면 거절한다', async () => {
    const ctx = ctxWith({ GESTALT_CONDUCTOR_WORKER_ID: 'wrk-self' });

    await expect(workerDecision(ctx, { worker: 'wrk-other', delivery: 'd-1' })).rejects.toThrow(
      '이 세션은 워커 wrk-self라 wrk-other 이름으로 못 남겨요',
    );
  });

  it('모르는 전달 ID면 받을 수 없다고 거절한다', async () => {
    await expect(workerDecision(ctxWith(), { worker: 'wrk-1', delivery: 'd-1' })).rejects.toThrow(
      '이 워커가 받을 수 있는 전달 ID가 아니에요',
    );
  });
});
