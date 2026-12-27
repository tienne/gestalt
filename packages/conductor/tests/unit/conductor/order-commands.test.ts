import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NestedSpawnRefused } from '#conductor/conductor/launcher.js';
import {
  archiveOrders,
  checkpointSave,
  orderAdd,
  orderCancel,
  orderRemove,
  orderShow,
  orderTakeOver,
  pruneArchiveMonths,
  queueAdd,
} from '#conductor/conductor/order-commands.js';
import type { Order } from '#conductor/conductor/types.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { runCtx } from './bot-fixtures.js';
import { calls, fakeOrca } from './fake-orca.js';
import { cleanupStateDirs, noShip, order, tempStateDir, worker } from './fixtures.js';

function ctxWith(env: NodeJS.ProcessEnv = {}) {
  const store = ConductorStore.open(tempStateDir());
  return { ...runCtx(store), env };
}

afterEach(() => {
  vi.unstubAllEnvs();
  cleanupStateDirs();
});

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
    const file = resolve(ctx.store.dir, 'desc.md');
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

    expect(() => orderAdd(ctx, { repo: 'acme/app', title: 't' })).toThrow(NestedSpawnRefused);
    expect(ctx.store.orders()).toEqual([]);
  });

  it('상대 경로 설명 파일은 프로세스 cwd가 아니라 Ctx.cwd 기준으로 읽는다', () => {
    const ctx = ctxWith();
    const cwd = join(ctx.store.dir, 'here');
    mkdirSync(cwd);
    writeFileSync(join(cwd, 'desc.md'), 'Ctx.cwd 쪽 설명');

    orderAdd({ ...ctx, cwd }, { repo: 'acme/app', title: '상대 경로', descriptionFile: 'desc.md' });

    expect(existsSync('desc.md')).toBe(false);
    expect(ctx.store.orders()[0]!.description).toBe('Ctx.cwd 쪽 설명');
  });

  it('상대 경로 부모 워크트리는 프로세스 cwd가 아니라 Ctx.cwd 기준으로 푼다', () => {
    const ctx = ctxWith();
    const cwd = join(ctx.store.dir, 'here');
    const parent = join(cwd, 'parent');
    mkdirSync(parent, { recursive: true });
    execFileSync('git', ['init', '-q', parent]);
    const config = { ...ctx.config, repoPaths: { 'acme/app': parent } };

    orderAdd(
      { ...ctx, config, cwd },
      { repo: 'acme/app', title: '부모 워크트리', parentWorktree: 'parent' },
    );

    expect(existsSync('parent')).toBe(false);
    expect(ctx.store.orders()[0]!.parentWorktree).toBe(realpathSync(parent));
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

  it('텍스트는 주문, 워커, 보고 이력, refs, gate, bypass 순으로 적는다', () => {
    const ctx = ctxWith();
    const o = order({ id: 'ord-show', title: '버튼 색', status: 'running' });
    ctx.store.addOrder(o);
    ctx.store.startWorker(worker(o.id, { id: 'wrk-s' }));

    expect(orderShow(ctx, o.id, {})).toEqual({
      lines: [
        'ord-show  버튼 색',
        '레포: acme/app  범위: merge-through  상태: running',
        '설명: 없음',
        '체인: solve → ship',
        'PR: 없음',
        '워커:',
        '  wrk-s  subagent  에이전트: 호스트에서 결정  running',
        '보고 이력:',
        'refs: 없음',
        'gate:',
        'bypass:',
      ],
    });
  });

  it('텍스트는 배포 뒤 확인을 환경마다 한 줄로 적는다', () => {
    const ctx = ctxWith();
    const at = '2026-11-01T00:00:00.000Z';
    const record = { holdsOrder: true, signalAt: at, startedAt: at };
    const o = order({
      status: 'merged',
      postDeploy: {
        dev: { ...record, state: 'watching', checks: 3, consecutiveFailures: 1 },
        prod: {
          ...record,
          state: 'not-checked',
          checks: 0,
          consecutiveFailures: 0,
          reason: '명령 승인 대기',
        },
      },
    });
    ctx.store.addOrder(o);

    const { lines } = orderShow(ctx, o.id, {}) as { lines: string[] };
    expect(lines.filter((l) => l.startsWith('배포 뒤 확인'))).toEqual([
      '배포 뒤 확인 dev: watching (3번 확인, 연속 실패 1번)',
      '배포 뒤 확인 prod: not-checked (0번 확인, 연속 실패 0번, 명령 승인 대기)',
    ]);
  });
});

describe('주문 넘겨받기와 취소', () => {
  function withOrcaWorker(env: NodeJS.ProcessEnv) {
    const ctx = ctxWith(env);
    const o = order({ status: 'running', workerId: 'wrk-o', prRef: 'acme/app#7' });
    ctx.store.addOrder(o);
    ctx.store.startWorker(worker(o.id, { id: 'wrk-o', kind: 'orca-worktree', handle: 'term-1' }));
    return { ctx, o };
  }

  it('orderTakeOver는 Ctx.env의 Orca CLI로 워커에 알리고 process.env의 CLI는 안 부른다', async () => {
    const dir = resolve(tempStateDir());
    const injected = fakeOrca(dir, 'injected');
    const ambient = fakeOrca(dir, 'ambient');
    vi.stubEnv('ORCA_CLI_COMMAND', ambient.path);
    const { ctx, o } = withOrcaWorker({ ORCA_CLI_COMMAND: injected.path });

    const out = await orderTakeOver(ctx, o.id, { json: true });

    expect(calls(injected.log).length).toBeGreaterThan(0);
    expect(calls(ambient.log)).toEqual([]);
    expect(out).toMatchObject({ json: { order: { id: o.id, status: 'human-owned' } } });
  });

  it('Ctx.env에 Orca가 없으면 process.env에 있어도 오르카 런처 없이 넘겨받는다', async () => {
    const ambient = fakeOrca(resolve(tempStateDir()), 'ambient');
    vi.stubEnv('ORCA_CLI_COMMAND', ambient.path);
    const { ctx, o } = withOrcaWorker({});

    const out = (await orderTakeOver(ctx, o.id, {})) as { lines: string[] };

    expect(out.lines[0]).toBe(`${o.id}를 사람이 넘겨받았어요. tick이 PR 머지를 지켜봐요`);
    expect(out.lines).toContain('오류: orca-worktree 런처가 없어 wrk-o에 못 전했어요');
    expect(calls(ambient.log)).toEqual([]);
  });

  it('orderCancel도 Ctx.env로 런처를 고르고 취소 이유를 남긴다', async () => {
    const ambient = fakeOrca(resolve(tempStateDir()), 'ambient');
    vi.stubEnv('ORCA_CLI_COMMAND', ambient.path);
    const { ctx, o } = withOrcaWorker({});

    const out = (await orderCancel(ctx, o.id, { reason: '중복 주문' })) as { lines: string[] };

    expect(out.lines[0]).toBe(`${o.id}를 취소했어요`);
    expect(out.lines).toContain('오류: orca-worktree 런처가 없어 wrk-o에 못 전했어요');
    expect(ctx.store.order(o.id)!.cancelReason).toBe('중복 주문');
    expect(calls(ambient.log)).toEqual([]);
  });

  it('워커 env로 부르면 거절한다', async () => {
    const ctx = ctxWith({ GESTALT_CONDUCTOR_WORKER_ID: 'wrk-1' });

    await expect(orderTakeOver(ctx, 'ord-x', {})).rejects.toThrow(NestedSpawnRefused);
    await expect(orderCancel(ctx, 'ord-x', {})).rejects.toThrow(NestedSpawnRefused);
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

  it('--ci는 정한 값만 받는다', () => {
    expect(() =>
      checkpointSave(
        ctxWith(),
        { worker: 'wrk-1', skill: 'ship', next: 'push', ci: 'green' },
        noShip,
      ),
    ).toThrow('--ci는 passed, failed, pending, none 중 하나예요: green');
  });
});

describe('queueAdd', () => {
  it('본문 파일을 큐 디렉토리에 넣고 출처를 돌려준다', () => {
    const ctx = ctxWith();
    const file = resolve(ctx.store.dir, 'body.json');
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
    const file = resolve(ctx.store.dir, 'body.json');
    writeFileSync(file, 'not json');

    expect(() => queueAdd(ctx, { bodyFile: file })).toThrow('JSON이 아니에요');
  });

  it('상대 경로 본문 파일은 Ctx.cwd 기준으로 읽는다', () => {
    const ctx = ctxWith();
    writeFileSync(
      join(ctx.store.dir, 'rel.json'),
      JSON.stringify({ repo: 'acme/web', title: 't' }),
    );

    const out = queueAdd({ ...ctx, cwd: ctx.store.dir }, { bodyFile: 'rel.json', id: 'msg-rel' });

    expect(out).toEqual({ lines: [expect.stringContaining('msg-rel')] });
  });

  it('워커 env로 부르면 큐 디렉토리를 안 만들고 거절한다', () => {
    const ctx = ctxWith({ GESTALT_CONDUCTOR_WORKER_ID: 'wrk-1' });

    expect(() => queueAdd(ctx, { bodyFile: 'body.json' })).toThrow(NestedSpawnRefused);
    expect(existsSync(join(ctx.store.dir, 'queue'))).toBe(false);
  });
});
