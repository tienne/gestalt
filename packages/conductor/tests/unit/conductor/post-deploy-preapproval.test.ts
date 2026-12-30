import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openOrReuse } from '#conductor/conductor/gates.js';
import { execRunner, type CommandRunner } from '#conductor/conductor/launcher.js';
import {
  approvePendingCommand,
  listPendingCommands,
  rejectPendingCommand,
} from '#engine/execute/command-trust/pending.js';
import { rejectCommand } from '#engine/execute/command-trust/approvals.js';
import { cleanupStateDirs } from './fixtures.js';
import {
  DEV_COMMAND,
  MIN,
  RUN1,
  checksFor,
  fail,
  git,
  notCheckedLines,
  publish,
  setup,
} from './post-deploy-fixtures.js';

afterEach(cleanupStateDirs);

const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const DEV = 'curl -fsS https://example.com/dev';
const PROD = 'curl -fsS https://example.com/prod';
const devAndProd = (dev = DEV, prod = PROD) => ({
  postDeployChecks: { environments: { dev: { command: dev }, prod: { command: prod } } },
});

type Setup = ReturnType<typeof setup>;

const pendingOf = (t: Setup) => listPendingCommands({ home: t.home });
const pendingCommands = (t: Setup) =>
  pendingOf(t)
    .map((p) => p.command)
    .sort();
const ranCommands = (t: Setup) => t.shell.calls.map((c) => c.args[1]);

function approve(t: Setup, command: string): void {
  approvePendingCommand(pendingOf(t).find((p) => p.command === command)!.id, { home: t.home });
}

function reject(t: Setup, command: string): void {
  rejectPendingCommand(pendingOf(t).find((p) => p.command === command)!.id, { home: t.home });
}

/** git 호출을 세면서 진짜 git을 부른다. broken이면 모든 호출이, unreadable이면 파일 읽기만 실패한다 */
function watchGit(t: Setup) {
  const git = { fetches: 0, broken: false, unreadable: false };
  const runner: CommandRunner = async (cmd, args, opts) => {
    if (args.includes('fetch')) git.fetches += 1;
    const fails = git.broken || (git.unreadable && args.includes('show'));
    return fails ? fail : execRunner(cmd, args, opts);
  };
  t.deps.gitRunner = runner;
  return git;
}

describe('배포 뒤 확인 명령을 배포 전에 올리기', { timeout: 60_000 }, () => {
  it('머지만 된 tick에서 모든 환경의 명령을 승인 대기 목록에 올리고 돌리지는 않는다', async () => {
    const t = setup({ config: devAndProd() });
    t.merged('ord-a');
    t.merged('ord-b');

    const r = await t.run();

    expect(r).toMatchObject({ errors: [], warnings: [] });
    expect(pendingOf(t)).toHaveLength(2);
    expect(pendingOf(t)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: DEV,
          acIds: ['post-deploy:dev'],
          sessionIds: ['ord-a', 'ord-b'],
        }),
        expect.objectContaining({
          command: PROD,
          acIds: ['post-deploy:prod'],
          sessionIds: ['ord-a', 'ord-b'],
        }),
      ]),
    );
    expect(t.shell.calls).toEqual([]);
    expect(t.store.order('ord-a')).toMatchObject({ status: 'merged', postDeployPreparedAt: r.at });
    expect(JSON.stringify([r, t.store.orders()])).not.toContain('example.com/dev');
  });

  it('두 환경이 같은 명령을 쓰면 항목 하나로 모은다', async () => {
    const t = setup({ config: devAndProd(DEV, DEV) });
    t.merged('ord-a');
    await t.run();
    expect(pendingOf(t)).toEqual([
      expect.objectContaining({ command: DEV, acIds: ['post-deploy:dev', 'post-deploy:prod'] }),
    ]);
  });

  it('올린 뒤에는 fetch와 등록을 되풀이하지 않는다', async () => {
    const t = setup({ config: devAndProd() });
    const calls = watchGit(t);
    t.merged('ord-a');
    await t.run();
    expect(calls.fetches).toBe(1);
    const before = pendingOf(t);

    await t.after(5 * MIN);
    await t.after(5 * MIN);

    expect(calls.fetches).toBe(1);
    expect(pendingOf(t)).toEqual(before);

    // 나중에 머지된 주문은 따로 한 번 올린다
    t.merged('ord-b');
    await t.after(5 * MIN);
    expect(calls.fetches).toBe(2);
    expect(pendingOf(t).map((p) => p.sessionIds)).toEqual([
      ['ord-a', 'ord-b'],
      ['ord-a', 'ord-b'],
    ]);
  });

  it('미리 승인한 명령은 배포 신호가 온 tick에서 바로 돈다', async () => {
    const t = setup({ config: devAndProd() });
    t.merged('ord-a');
    await t.run();
    approve(t, DEV);

    t.deployed('ord-a', RUN1, 'dev');
    await t.after(5 * HOUR);

    expect(ranCommands(t)).toEqual([DEV]);
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', checks: 1 });
    expect(pendingCommands(t)).toEqual([PROD]);
  });

  it('머지와 배포 신호가 같은 tick에 와도 다른 환경의 명령까지 올린다', async () => {
    const t = setup({ config: devAndProd() });
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    expect(pendingCommands(t)).toEqual([DEV, PROD]);
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', reason: '명령 승인 대기' });
  });

  it('믿는 명령과 거절한 명령은 올리지 않는다', async () => {
    const t = setup({ config: devAndProd(DEV_COMMAND, PROD) });
    rejectCommand(t.root, PROD, { home: t.home });
    t.merged('ord-a');
    await t.run();
    expect(pendingOf(t)).toEqual([]);
    expect(t.shell.calls).toEqual([]);
    expect(t.store.order('ord-a')!.postDeployPreparedAt).toBeDefined();
  });

  it('커밋을 못 읽으면 다음 tick에 다시 하고 정산은 막지 않는다', async () => {
    const t = setup({ config: devAndProd() });
    const calls = watchGit(t);
    calls.broken = true;
    t.merged('ord-a');
    t.merged('ord-b');
    t.deployed('ord-b', RUN1, 'dev');

    const r = await t.run();

    expect(r.errors).toEqual([]);
    expect(t.moves).toEqual([{ key: 'APP-ord-b', to: 'In-QA' }]);
    expect(t.store.order('ord-b')).toMatchObject({ status: 'done', deployedAt: r.at });
    expect(t.store.order('ord-a')).not.toHaveProperty('postDeployPreparedAt');
    expect(pendingOf(t)).toEqual([]);

    calls.broken = false;
    await t.after(5 * MIN);
    expect(pendingCommands(t)).toEqual([DEV, PROD]);
    expect(pendingOf(t)[0]!.sessionIds).toEqual(['ord-a']);
    expect(t.store.order('ord-a')!.postDeployPreparedAt).toBeDefined();
  });

  it('커밋은 구했는데 파일을 못 읽어도 다음 tick에 다시 한다', async () => {
    const t = setup({ config: devAndProd() });
    const calls = watchGit(t);
    calls.unreadable = true;
    t.merged('ord-a');
    expect(await t.run()).toMatchObject({ errors: [], warnings: [] });
    expect(calls.fetches).toBe(1);
    expect(t.store.order('ord-a')).not.toHaveProperty('postDeployPreparedAt');

    calls.unreadable = false;
    await t.after(5 * MIN);
    expect(pendingCommands(t)).toEqual([DEV, PROD]);
    expect(t.store.order('ord-a')!.postDeployPreparedAt).toBeDefined();
  });

  it('승인 대기 목록에 못 올리면 경고만 하고 정산은 그대로 한다', async () => {
    const t = setup({ config: devAndProd() });
    // 폴더 자리에 파일이 있어서 승인 기록과 대기 목록을 쓰지 못한다
    t.deps.commandStore = { home: join(t.root, 'gestalt.json') };
    t.merged('ord-a');
    t.merged('ord-b');
    t.deployed('ord-b', RUN1, 'dev');

    const r = await t.run();

    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual(
      expect.arrayContaining([expect.stringMatching(/^ord-a, ord-b: .*배포한 뒤에 다시 판정해요/)]),
    );
    expect(t.moves).toEqual([{ key: 'APP-ord-b', to: 'In-QA' }]);
    expect(t.store.order('ord-a')!.postDeployPreparedAt).toBeDefined();
  });

  it('남은 게이트 때문에 escalated로 올라가는 주문의 명령도 올린다', async () => {
    const t = setup({ config: devAndProd() });
    t.merged('ord-a');
    openOrReuse(t.store, { type: 'interview', orderId: 'ord-a', reason: '질문' });
    t.store.updateOrder('ord-a', { status: 'merged' });

    await t.run();

    expect(t.store.order('ord-a')!.status).toBe('escalated');
    expect(pendingCommands(t)).toEqual([DEV, PROD]);
  });

  it('배포 전에 기본 브랜치의 명령이 바뀌면 배포 때 새 명령을 다시 판정한다', async () => {
    const t = setup({ config: devAndProd() });
    t.merged('ord-a');
    await t.run();
    approve(t, DEV);

    const changed = 'curl -fsS https://example.com/changed';
    const commit = publish(t.root, devAndProd(changed));
    t.deployed('ord-a', RUN1, 'dev');
    await t.after(5 * MIN);

    expect(t.shell.calls).toEqual([]);
    expect(t.dev('ord-a')).toMatchObject({ commit, checks: 0, reason: '명령 승인 대기' });
    expect(pendingCommands(t)).toEqual([changed, PROD]);
  });

  it('형식이 틀리면 배포 전에 한 번만 경고한다', async () => {
    const t = setup({ config: checksFor(DEV, { timeoutSec: 999 }) });
    t.merged('ord-a');
    const r = await t.run();
    expect(r.warnings).toEqual([
      expect.stringMatching(/^ord-a: .*미리 올리지 못했어요 \(postDeployChecks 형식이 틀림: /),
    ]);
    expect(r.warnings[0]).not.toContain(DEV);
    expect((await t.after(5 * MIN)).warnings).toEqual([]);
  });

  it.each([
    ['확인 명령이 없는 레포', {}],
    ['설정 파일이 없는 레포', undefined],
  ])('%s에서는 경고하지 않는다', async (_label, config) => {
    const t = setup();
    if (config === undefined) git(t.root, 'rm', '-q', 'gestalt.json');
    publish(t.root, config);
    t.merged('ord-a');
    const r = await t.run();
    expect(r).toMatchObject({ errors: [], warnings: [] });
    expect(t.store.order('ord-a')!.postDeployPreparedAt).toBeDefined();
  });

  it('배포까지 끝났거나 배포를 기다리지 않는 주문은 대상이 아니다', async () => {
    const t = setup({ config: devAndProd() });
    const calls = watchGit(t);
    t.merged('ord-old', { status: 'done', deployedAt: '2026-11-01T00:00:00.000Z' });
    t.merged('ord-nowait', { issueType: 'story' });
    await t.run();
    expect(calls.fetches).toBe(0);
    expect(pendingOf(t)).toEqual([]);
  });
});

describe('배포 뒤 확인이 승인을 기다리는 시간', { timeout: 60_000 }, () => {
  async function deployedWaiting(config: unknown = checksFor(DEV)) {
    const t = setup({ config });
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', reason: '명령 승인 대기' });
    return t;
  }

  it('승인이 확인 시간을 넘겨 와도 그때부터 정해진 시간만큼 확인한다', async () => {
    const t = await deployedWaiting();
    const { startedAt } = t.dev('ord-a')!;
    await t.after(2 * HOUR);
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', checks: 0 });
    approve(t, DEV);

    await t.after(3 * HOUR);
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', checks: 1, startedAt });
    await t.after(25 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', checks: 2 });
    await t.after(5 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ state: 'passed', checks: 3, startedAt });
    expect(t.store.order('ord-a')!.status).toBe('done');
  });

  it('24시간이 지나도 답이 없으면 확인하지 않은 것으로 끝낸다', async () => {
    const t = await deployedWaiting();
    await t.after(DAY - MIN);
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', checks: 0 });

    const ended = await t.after(MIN + 5 * MIN);

    expect(t.dev('ord-a')).toMatchObject({ state: 'not-checked', reason: '명령 승인 대기' });
    expect(t.store.order('ord-a')!.status).toBe('done');
    expect(t.store.openGates()).toEqual([]);
    expect(t.shell.calls).toEqual([]);
    expect(notCheckedLines(ended)).toEqual(['운영 상태 확인 안 함: ord-a dev (명령 승인 대기)']);
  });

  it('기다리다 거절하면 승인을 기다린 시간을 빼지 않고 끝낸다', async () => {
    const t = await deployedWaiting();
    await t.after(10 * MIN);
    reject(t, DEV);
    await t.after(10 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', reason: '거절한 명령' });
    expect(pendingOf(t)).toEqual([]);

    await t.after(10 * MIN);

    expect(t.dev('ord-a')).toMatchObject({ state: 'not-checked', reason: '거절한 명령' });
    expect(pendingOf(t)).toEqual([]);
    expect(t.shell.calls).toEqual([]);
  });

  it('승인을 오래 기다린 뒤 커밋을 한 번 못 읽어도 바로 끝내지 않는다', async () => {
    const t = await deployedWaiting();
    await t.after(2 * HOUR);
    approve(t, DEV);
    const calls = watchGit(t);
    calls.broken = true;
    await t.after(5 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', checks: 0 });
    calls.broken = false;
    await t.after(5 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', checks: 1 });
    await t.after(30 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ state: 'passed', checks: 2 });
  });

  it('확인 시간과 간격이 같아도 승인 뒤 첫 차례의 읽기 실패로 끝내지 않는다', async () => {
    const t = await deployedWaiting(checksFor(DEV, { durationSec: 300, intervalSec: 300 }));
    approve(t, DEV);
    const calls = watchGit(t);
    calls.broken = true;
    await t.after(5 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', reason: '커밋을 못 읽음' });
    calls.broken = false;
    const { at } = await t.after(5 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', checks: 1, durationFrom: at });
  });

  it('승인받은 뒤 계속 못 읽으면 첫 실패부터 확인 시간을 세어 끝낸다', async () => {
    const t = await deployedWaiting();
    await t.after(2 * HOUR);
    approve(t, DEV);
    watchGit(t).broken = true;
    await t.after(5 * MIN);
    await t.after(25 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', reason: '커밋을 못 읽음' });
    await t.after(5 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ state: 'not-checked', reason: '커밋을 못 읽음' });
  });

  it('durationFrom이 없던 옛 기록도 승인을 기다린 시간을 뺀다', async () => {
    const t = await deployedWaiting();
    const { durationFrom, ...old } = t.dev('ord-a')!;
    expect(durationFrom).toBeDefined();
    t.store.updateOrder('ord-a', { postDeploy: { dev: old } });
    approve(t, DEV);
    await t.after(2 * HOUR);
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', checks: 1 });
  });

  it('승인만 기다리는 tick은 idle로 센다', async () => {
    const t = setup({ config: checksFor(DEV) });
    for (const id of ['ord-a', 'ord-b']) {
      t.merged(id);
      t.deployed(id, RUN1, 'dev');
    }
    expect((await t.run()).idleTicks).toBe(0);
    expect((await t.after(5 * MIN)).idleTicks).toBe(1);
    expect((await t.after(5 * MIN)).idleTicks).toBe(2);
    approve(t, DEV);
    expect((await t.after(5 * MIN)).idleTicks).toBe(0);
    expect((await t.after(5 * MIN)).idleTicks).toBe(0);
  });

  it('승인 대기에서 막힌 이유가 바뀐 tick은 idle이 아니다', async () => {
    const t = await deployedWaiting();
    expect((await t.after(5 * MIN)).idleTicks).toBe(1);
    approve(t, DEV);
    watchGit(t).broken = true;
    expect((await t.after(5 * MIN)).idleTicks).toBe(0);
    expect(t.dev('ord-a')).toMatchObject({ reason: '커밋을 못 읽음' });
    expect((await t.after(5 * MIN)).idleTicks).toBe(0);
  });

  it('다른 확인이 도는 tick은 승인을 기다리는 확인이 있어도 idle이 아니다', async () => {
    const t = setup({ config: devAndProd(DEV_COMMAND, PROD) });
    t.merged('ord-a');
    t.merged('ord-b');
    t.deployed('ord-a', RUN1, 'dev');
    t.deployed('ord-b', RUN1, 'prod');
    await t.run();
    expect((await t.after(5 * MIN)).idleTicks).toBe(0);
    expect(t.dev('ord-a')).toMatchObject({ checks: 2 });
    expect(t.store.order('ord-b')!.postDeploy!.prod).toMatchObject({ reason: '명령 승인 대기' });
  });

  it('한 번이라도 돌린 확인이 승인을 기다리게 되면 원래 시간에 끝낸다', async () => {
    const t = await deployedWaiting();
    approve(t, DEV);
    await t.after(5 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ checks: 1 });
    t.deps.commandStore = { home: `${t.home}-empty` };
    await t.after(5 * MIN);
    const waiting = { checks: 1, reason: '명령 승인 대기' };
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', ...waiting });
    await t.after(25 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ state: 'not-checked', ...waiting });
  });

  it('한 번이라도 돌린 확인의 명령을 거절하면 원래 시간에 끝낸다', async () => {
    const t = setup();
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    expect(t.dev('ord-a')).toMatchObject({ checks: 1 });
    rejectCommand(t.root, DEV_COMMAND, { home: t.home });
    await t.after(30 * MIN);
    expect(t.dev('ord-a')).toMatchObject({ state: 'not-checked', checks: 1 });
  });
});
