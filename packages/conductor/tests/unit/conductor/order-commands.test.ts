import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  archiveOrders,
  checkpointSave,
  orderAdd,
  orderRemove,
  orderShow,
  pruneArchiveMonths,
  queueAdd,
} from '#conductor/conductor/order-commands.js';
import type { Order } from '#conductor/conductor/types.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { runCtx } from './bot-fixtures.js';
import { cleanupStateDirs, noShip, order, tempStateDir, worker } from './fixtures.js';

function ctxWith(env: NodeJS.ProcessEnv = {}) {
  const store = ConductorStore.open(tempStateDir());
  return { ...runCtx(store), env };
}

afterEach(() => cleanupStateDirs());

describe('orderAdd', () => {
  it('주문을 저장소에 넣고 받은 줄을 돌려준다', () => {
    const ctx = ctxWith();

    const out = orderAdd(ctx, { repo: 'acme/app', title: '버튼 색 바꾸기', scope: 'approval' });

    const [created] = ctx.store.orders();
    expect(created).toMatchObject({ repo: 'acme/app', title: '버튼 색 바꾸기', scope: 'approval' });
    expect(out).toEqual({
      lines: [expect.stringMatching(`^주문을 받았어요: ${created!.id} \\(approval, `)],
    });
  });

  it('json이면 created와 주문을 싣고 같은 출처를 다시 받으면 created가 false다', () => {
    const ctx = ctxWith();
    const opts = { repo: 'acme/app', title: '같은 주문', sourceRef: 'spoken:same', json: true };

    const first = orderAdd(ctx, opts) as { json: { created: boolean; order: Order } };
    const again = orderAdd(ctx, opts) as { json: { created: boolean; order: Order } };

    expect(first.json.created).toBe(true);
    expect(again.json).toEqual({ created: false, order: first.json.order });
  });

  it('설명을 파일에서 읽는다', () => {
    const ctx = ctxWith();
    const file = join(ctx.store.dir, 'desc.md');
    writeFileSync(file, '긴 설명\n두 줄');

    orderAdd(ctx, { repo: 'acme/app', title: '설명 파일', descriptionFile: file });

    expect(ctx.store.orders()[0]!.description).toBe('긴 설명\n두 줄');
  });

  it('설명과 설명 파일을 같이 주면 저장소를 안 건드리고 거절한다', () => {
    const ctx = ctxWith();

    expect(() =>
      orderAdd(ctx, { repo: 'acme/app', title: 't', description: 'a', descriptionFile: 'b' }),
    ).toThrow('--description과 --description-file은 하나만 써 주세요');
    expect(ctx.store.orders()).toEqual([]);
  });

  it('워커 env로 부르면 컨덕터 세션이 아니라고 거절한다', () => {
    const ctx = ctxWith({ GESTALT_CONDUCTOR_WORKER_ID: 'wrk-1' });

    expect(() => orderAdd(ctx, { repo: 'acme/app', title: 't' })).toThrow();
    expect(ctx.store.orders()).toEqual([]);
  });

  it('cwd가 살아 있는 워커의 워크트리면 거절한다', () => {
    const ctx = ctxWith();
    const o = order({ status: 'running' });
    ctx.store.addOrder(o);
    ctx.store.startWorker(
      worker(o.id, { id: 'wrk-a', kind: 'git-worktree', handle: ctx.store.dir }),
    );

    expect(() => orderAdd(ctx, { repo: 'acme/app', title: 't' })).toThrow('여기는 워커 wrk-a');
  });

  it('모르는 scope는 거절한다', () => {
    expect(() => orderAdd(ctxWith(), { repo: 'acme/app', title: 't', scope: 'all' })).toThrow(
      '--scope',
    );
  });
});

describe('orderRemove', () => {
  it('지운 주문을 줄로 알리고 못 지운 이유를 덧붙인다', async () => {
    const ctx = ctxWith();
    const done = order({ status: 'done' });
    ctx.store.addOrder(done);

    const r = await orderRemove(ctx, [done.id, 'ord-missing'], {});

    expect(r.failure).toBeUndefined();
    expect(r.output).toEqual({
      lines: [`주문 1개를 지웠어요: ${done.id}`, expect.stringMatching(/^못 지웠어요: /)],
    });
    expect(ctx.store.order(done.id)).toBeUndefined();
  });

  it('하나도 못 지우면 출력은 비우고 실패 이유를 따로 돌려준다', async () => {
    const r = await orderRemove(ctxWith(), ['ord-missing'], {});

    expect(r.output).toEqual({ lines: [] });
    expect(r.failure).toBeTruthy();
  });

  it('json이면 removed와 skipped를 싣는다', async () => {
    const ctx = ctxWith();
    const done = order({ status: 'done' });
    ctx.store.addOrder(done);

    const r = await orderRemove(ctx, [done.id], { json: true });

    expect(r.output).toEqual({ json: { removed: [done.id], skipped: [] } });
  });
});

describe('archive', () => {
  it('older-than이 정수가 아니면 보관 전에 거절한다', async () => {
    await expect(archiveOrders(ctxWith(), { olderThan: '' })).rejects.toThrow(
      '--older-than은 0 이상의 정수(일)로 주세요',
    );
  });

  it('archive에 before를 주면 거절하고 prune에 older-than을 주면 거절한다', async () => {
    await expect(archiveOrders(ctxWith(), { before: '2026-01' })).rejects.toThrow(
      '--before는 archive prune에서만 받아요',
    );
    expect(() => pruneArchiveMonths(ctxWith(), { before: '2026-01', olderThan: '3' })).toThrow(
      '--older-than은 archive prune에서 안 받아요',
    );
  });

  it('빈 저장소의 dry-run은 옮길 주문이 없다고 알린다', async () => {
    const out = await archiveOrders(ctxWith(), { dryRun: true });

    expect(out).toEqual({ lines: [expect.stringMatching(/^옮길 주문 0개, .*\(14일 기준\)$/)] });
  });
});

describe('orderShow', () => {
  it('모르는 주문이면 던진다', () => {
    expect(() => orderShow(ctxWith(), 'ord-x', {})).toThrow('모르는 주문이에요: ord-x');
  });

  it('json이면 주문과 워커, 상태 디렉토리를 싣는다', () => {
    const ctx = ctxWith();
    const o = order({ status: 'running' });
    ctx.store.addOrder(o);
    ctx.store.startWorker(worker(o.id, { id: 'wrk-s' }));

    const out = orderShow(ctx, o.id, { json: true }) as {
      json: { order: Order; workers: { id: string }[]; stateDir: string };
    };

    expect(out.json.order.id).toBe(o.id);
    expect(out.json.workers.map((w) => w.id)).toEqual(['wrk-s']);
    expect(out.json.stateDir).toBe(ctx.store.dir);
  });
});

describe('checkpointSave', () => {
  it('세션의 워커 id와 다른 이름이면 저장소를 보기 전에 거절한다', () => {
    const ctx = ctxWith({ GESTALT_CONDUCTOR_WORKER_ID: 'wrk-self' });

    expect(() =>
      checkpointSave(ctx, { worker: 'wrk-other', skill: 'ship', next: 'push' }, noShip),
    ).toThrow('이 세션은 워커 wrk-self라 wrk-other 이름으로 못 남겨요');
  });

  it('round가 음수면 거절한다', () => {
    expect(() =>
      checkpointSave(
        ctxWith(),
        { worker: 'wrk-1', skill: 'ship', next: 'push', round: '-1' },
        noShip,
      ),
    ).toThrow('--round');
  });
});

describe('queueAdd', () => {
  it('본문 파일을 큐 디렉토리에 넣고 출처를 돌려준다', () => {
    const ctx = ctxWith();
    const file = join(ctx.store.dir, 'body.json');
    writeFileSync(file, JSON.stringify({ repo: 'acme/web', title: '배너 교체' }));

    const out = queueAdd(ctx, { bodyFile: file, id: 'msg-1', json: true });

    expect(out).toEqual({ json: { id: 'msg-1', sourceRef: 'queue:msg-1' } });
    const files = readdirSync(join(ctx.store.dir, 'queue'));
    expect(files).toEqual(['msg-1.json']);
    expect(JSON.parse(readFileSync(join(ctx.store.dir, 'queue', files[0]!), 'utf-8'))).toEqual({
      repo: 'acme/web',
      title: '배너 교체',
    });
  });

  it('JSON이 아니면 거절한다', () => {
    const ctx = ctxWith();
    const file = join(ctx.store.dir, 'body.json');
    writeFileSync(file, 'not json');

    expect(() => queueAdd(ctx, { bodyFile: file })).toThrow('JSON이 아니에요');
  });
});
