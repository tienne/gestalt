import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileDeploySource, writeDeploySignal } from '#conductor/conductor/adapters.js';
import { planArchive } from '#conductor/conductor/archive.js';
import { resolveGate } from '#conductor/conductor/gates.js';
import type { DeploySignal, DeploySignalEnvironment } from '#conductor/conductor/jira.js';
import { execRunner } from '#conductor/conductor/launcher.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import type { PostDeployRecord, PostDeployState } from '#conductor/conductor/types.js';
import { cleanupStateDirs, order, tempStateDir } from './fixtures.js';
import {
  BOTH_ENVIRONMENTS,
  MIN,
  REPO,
  RUN1,
  RUN2,
  fail,
  notCheckedLines,
  ok,
  setup,
} from './post-deploy-fixtures.js';

afterEach(cleanupStateDirs);

const RUN3 = 'https://github.com/acme/app/actions/runs/3';
const BOTH = { postDeployChecks: { environments: BOTH_ENVIRONMENTS } };
const ALERT_AT_ONCE = {
  postDeployChecks: { failureThreshold: 1, environments: BOTH_ENVIRONMENTS },
};

type Setup = ReturnType<typeof setup>;

const signalFile = (t: Setup, id: string, environment: DeploySignalEnvironment) =>
  join(t.deployDir, `${id}.${environment}.json`);
const stage = (t: Setup, id: string) => t.store.order(id)!.postDeploy?.stage;

/** 첫 배포의 확인까지 끝난 주문을 만든다 */
async function finished(t: Setup, id = 'ord-a') {
  t.merged(id);
  t.deployed(id, RUN1, 'dev');
  await t.run();
  await t.after(30 * MIN);
  expect(t.store.order(id)!.status).toBe('done');
}

/** 확인 한 번에 바로 알린 dev 기록이 있는 끝난 주문을 만든다 */
async function alerted(t: Setup, id = 'ord-a') {
  t.merged(id, { status: 'done' });
  t.deployed(id, RUN1, 'dev');
  await t.run();
  expect(t.dev(id)).toMatchObject({ state: 'alerted', ref: RUN1 });
  t.advance(MIN);
  return t.dev(id)!.gateId!;
}

const answer = (t: Setup, gateId: string) =>
  t.store.append({
    type: 'gate-resolved',
    at: t.store.timestamp(),
    gateId,
    decision: 'approved',
    answer: '넘어가기',
  } as Parameters<typeof t.store.append>[0]);

// 묶음마다 git을 여러 번 띄우므로 부하가 걸린 머신에서는 기본 5초를 넘긴다
describe('첫 배포 뒤에 온 배포의 확인', { timeout: 60_000 }, () => {
  it('끝난 주문의 뒤늦은 배포를 상태를 되살리지 않고 확인한다', async () => {
    const t = setup({ config: BOTH });
    await finished(t);
    const before = t.store.order('ord-a')!;
    const transitions = t.store.snapshot.jiraTransitions.length;
    expect(before.postDeploy!.dev!.state).toBe('passed');
    const calls = t.shell.calls.length;

    t.deployed('ord-a', RUN2, 'stage');
    await t.after(MIN);

    expect(stage(t, 'ord-a')).toMatchObject({
      state: 'watching',
      holdsOrder: false,
      ref: RUN2,
      checks: 1,
    });
    expect(t.shell.calls).toHaveLength(calls + 1);
    expect(t.store.order('ord-a')).toMatchObject({
      status: 'done',
      deployedAt: before.deployedAt,
    });
    expect(t.dev('ord-a')).toEqual(before.postDeploy!.dev);

    await t.after(30 * MIN);
    expect(stage(t, 'ord-a')!.state).toBe('passed');
    expect(t.store.order('ord-a')).toMatchObject({
      status: 'done',
      deployedAt: before.deployedAt,
    });
    expect(t.store.snapshot.jiraTransitions).toHaveLength(transitions);
    expect(t.moves).toEqual([{ key: 'APP-ord-a', to: 'In-QA' }]);
  });

  describe('같은 신호를 두 번 확인하지 않고 환경마다 따로 확인한다', () => {
    it('같은 신호 파일이 다시 있으면 파일만 지운다', async () => {
      const t = setup({ config: BOTH });
      await finished(t);
      t.deployed('ord-a', RUN2, 'stage');
      const file = signalFile(t, 'ord-a', 'stage');
      const raw = readFileSync(file, 'utf-8');
      await t.after(MIN);
      expect(existsSync(file)).toBe(false);
      const started = stage(t, 'ord-a')!;
      const calls = t.shell.calls.length;

      writeFileSync(file, raw);
      await t.after(MIN);

      expect(existsSync(file)).toBe(false);
      expect(stage(t, 'ord-a')).toEqual(started);
      expect(t.shell.calls).toHaveLength(calls);
    });

    it('확인 중인 merged 주문에 다른 환경이 배포되면 앞 환경의 확인이 끝날 때 done이 된다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a');
      t.deployed('ord-a', RUN1, 'dev');
      await t.run();
      t.deployed('ord-a', RUN2, 'stage');
      await t.after(20 * MIN);

      expect(t.store.order('ord-a')!.status).toBe('merged');
      expect(t.dev('ord-a')).toMatchObject({ state: 'watching', holdsOrder: true, checks: 2 });
      expect(stage(t, 'ord-a')).toMatchObject({ state: 'watching', holdsOrder: false, checks: 1 });

      await t.after(10 * MIN);
      expect(t.dev('ord-a')!.state).toBe('passed');
      expect(stage(t, 'ord-a')!.state).toBe('watching');
      expect(t.store.order('ord-a')!.status).toBe('done');

      await t.after(20 * MIN);
      expect(stage(t, 'ord-a')!.state).toBe('passed');
      expect(t.moves).toHaveLength(1);
    });

    it('같은 환경에 다시 배포되면 그 환경 기록만 바뀌고 붙잡혀 있던 주문은 끝난다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a');
      t.deployed('ord-a', RUN1, 'dev');
      t.deployed('ord-a', RUN1, 'stage');
      await t.run();
      t.store.updateOrder('ord-a', {
        postDeploy: { ...t.store.order('ord-a')!.postDeploy, stage: undefined },
      });

      await t.after(MIN);
      t.deployed('ord-a', RUN2, 'dev');
      await t.after(MIN);

      expect(t.dev('ord-a')).toMatchObject({
        state: 'watching',
        holdsOrder: false,
        ref: RUN2,
        checks: 1,
      });
      expect(t.store.order('ord-a')!.status).toBe('done');
    });

    it.each([
      ['없는', { status: 'success' }],
      ['틀린', { status: 'success', at: '어제' }],
    ])('성공이 아닌 신호와 깨진 파일, 시각이 %s 신호는 확인 없이 지운다', async (_l, untimed) => {
      const t = setup({ config: BOTH });
      await finished(t);
      const before = t.store.order('ord-a')!.postDeploy;
      writeDeploySignal(t.deployDir, 'ord-a', { status: 'failed', environment: 'stage' });
      writeFileSync(signalFile(t, 'ord-a', 'prod'), '{깨짐');
      writeFileSync(signalFile(t, 'ord-a', 'dev'), JSON.stringify(untimed));

      const r = await t.after(MIN);

      expect(t.store.order('ord-a')!.postDeploy).toEqual(before);
      for (const environment of ['dev', 'stage', 'prod'] as const)
        expect(existsSync(signalFile(t, 'ord-a', environment)), environment).toBe(false);
      expect(r.warnings).toEqual([
        expect.stringContaining('ord-a: dev 배포 신호에 시각이 없어'),
        expect.stringContaining('ord-a: prod 배포 신호가 깨졌거나'),
      ]);
      expect(r.errors).toEqual([]);
    });

    it.each([
      ['다른 배포', RUN1],
      ['주소를 안 적은 배포', undefined],
      ['같은 배포', RUN2],
    ])('확인 중인 배포보다 시각이 이른 %s의 신호는 버린다', async (_l, ref) => {
      const t = setup({ config: BOTH });
      t.merged('ord-a', { status: 'done' });
      const old: DeploySignal = {
        status: 'success',
        ...(ref ? { ref } : {}),
        environment: 'dev',
        at: t.now().toISOString(),
      };
      await t.after(MIN);
      t.deployed('ord-a', RUN2, 'dev');
      await t.run();
      const current = t.dev('ord-a');
      expect(current).toMatchObject({ state: 'watching', ref: RUN2 });

      writeDeploySignal(t.deployDir, 'ord-a', old);
      await t.after(MIN);

      expect(t.dev('ord-a')).toEqual(current);
      expect(existsSync(signalFile(t, 'ord-a', 'dev'))).toBe(false);
    });

    it.each([
      ['확인이 새 배포에 밀린', ok],
      ['이상이 이미 알려진', fail],
    ])('%s 이전 배포를 늦게 보고해도 지금 확인을 덮지 않는다', async (_l, first) => {
      const t = setup({ config: ALERT_AT_ONCE, shell: first });
      for (const id of ['ord-a', 'ord-b']) t.merged(id, { status: 'done' });
      t.deployed('ord-a', RUN1, 'dev');
      await t.run();
      t.shell.next(ok);
      t.advance(MIN);
      t.deployed('ord-b', RUN2, 'dev');
      await t.run();
      const current = t.dev('ord-b');
      expect(current).toMatchObject({ state: 'watching', ref: RUN2 });

      // deploy report의 at은 보고한 시각이라 먼저 끝난 배포인데도 시각은 더 늦다
      t.advance(MIN);
      t.deployed('ord-b', RUN1, 'dev');
      await t.run();

      expect(t.dev('ord-b')).toEqual(current);
      expect(existsSync(signalFile(t, 'ord-b', 'dev'))).toBe(false);
    });

    it('ref 없는 배포를 확인하는 중에 온 ref 없는 배포는 새 배포로 확인한다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a', { status: 'done' });
      t.deployed('ord-a', undefined, 'dev');
      await t.run();
      const first = t.dev('ord-a')!;
      expect(first.state).toBe('watching');

      t.advance(5 * MIN);
      const at = t.now().toISOString();
      t.deployed('ord-a', undefined, 'dev');
      await t.run();

      expect(at).not.toBe(first.signalAt);
      expect(t.dev('ord-a')).toMatchObject({ state: 'watching', signalAt: at });
    });

    it('확인을 마친 뒤 시각이 이른 이전 배포가 와도 통과한 기록을 덮지 않는다', async () => {
      const t = setup({ config: BOTH });
      for (const id of ['ord-a', 'ord-b']) t.merged(id, { status: 'done' });
      const old: DeploySignal = {
        status: 'success',
        ref: RUN1,
        environment: 'dev',
        at: t.now().toISOString(),
      };
      t.advance(MIN);
      t.deployed('ord-a', RUN2, 'dev');
      await t.run();
      await t.after(30 * MIN);
      const passed = t.dev('ord-a');
      expect(passed).toMatchObject({ state: 'passed', ref: RUN2 });
      t.deployed('ord-b', RUN3, 'dev');
      await t.run();

      writeDeploySignal(t.deployDir, 'ord-a', old);
      await t.after(MIN);

      expect(t.dev('ord-a')).toEqual(passed);
      expect(t.dev('ord-b')).toMatchObject({ state: 'watching', ref: RUN3 });
      expect(existsSync(signalFile(t, 'ord-a', 'dev'))).toBe(false);
    });

    it.each([
      ['혼자 확인하던', ['ord-a']],
      ['다른 주문과 같이 확인하던', ['ord-a', 'ord-b']],
    ])('%s 배포를 다시 보고해도 확인을 이어 가고 주문을 먼저 끝내지 않는다', async (_l, ids) => {
      const t = setup({
        config: { postDeployChecks: { failureThreshold: 2, environments: BOTH_ENVIRONMENTS } },
        shell: fail,
      });
      for (const id of ids) {
        t.merged(id);
        t.deployed(id, RUN1, 'dev');
      }
      await t.run();
      const { startedAt } = t.dev('ord-a')!;

      t.advance(5 * MIN);
      t.deployed('ord-a', RUN1, 'dev');
      await t.run();

      expect(t.dev('ord-a')).toMatchObject({
        state: 'alerted',
        holdsOrder: true,
        startedAt,
        consecutiveFailures: 2,
      });
      expect(t.store.order('ord-a')!.status).toBe('merged');
      expect(existsSync(signalFile(t, 'ord-a', 'dev'))).toBe(false);
    });

    it('그사이 다른 쪽이 기록을 바꿔 저장하지 못했으면 신호를 남겨 다음 tick에 확인한다', async () => {
      const t = setup({ config: BOTH });
      await finished(t);
      t.deployed('ord-a', RUN2, 'stage');
      const other = ConductorStore.open(t.dir, { now: t.now });
      const replaced = { ...t.dev('ord-a')!, signalAt: '2026-11-01T00:00:00.000Z' };
      let isReplaced = false;
      t.deps.gitRunner = async (...args) => {
        if (!isReplaced) {
          isReplaced = true;
          other.reload();
          other.updateOrder('ord-a', { postDeploy: { stage: replaced } });
        }
        return execRunner(...args);
      };

      await t.after(MIN);
      expect(stage(t, 'ord-a')).toEqual(replaced);
      expect(existsSync(signalFile(t, 'ord-a', 'stage'))).toBe(true);

      await t.after(MIN);
      expect(stage(t, 'ord-a')).toMatchObject({ state: 'watching', ref: RUN2 });
      expect(existsSync(signalFile(t, 'ord-a', 'stage'))).toBe(false);
    });
  });

  describe('배포를 기다리지 않는 주문은 뒤늦은 배포 경로로도 들어오지 않는다', () => {
    it.each([
      ['지라가 없는 주문', { issueKey: undefined, issueType: undefined }],
      ['story', { issueType: 'story' as const }],
      ['머지 없이 끝난 주문', { status: 'done' as const, mergedAt: undefined }],
    ])('%s은 파일만 치운다', async (_label, over) => {
      const t = setup({ config: BOTH });
      t.merged('ord-a', over);
      await t.run();
      expect(t.store.order('ord-a')!.status).toBe('done');

      t.deployed('ord-a', RUN1, 'stage');
      writeFileSync(signalFile(t, 'ord-a', 'prod'), '{깨진 파일');
      const r = await t.after(MIN);

      expect(t.store.order('ord-a')!.postDeploy).toBeUndefined();
      expect(t.shell.calls).toEqual([]);
      expect(notCheckedLines(r)).toEqual([]);
      expect([...r.warnings, ...r.errors]).toEqual([]);
      for (const environment of ['stage', 'prod'] as const)
        expect(existsSync(signalFile(t, 'ord-a', environment)), environment).toBe(false);
    });

    it('배포 신호 기한이 지나 끝난 bug 주문은 확인한다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a');
      await t.after(25 * 60 * MIN);
      expect(t.store.order('ord-a')!.status).toBe('done');

      t.deployed('ord-a', RUN1, 'stage');
      await t.after(MIN);

      expect(stage(t, 'ord-a')).toMatchObject({ state: 'watching', checks: 1 });
      expect(t.store.order('ord-a')!.deployedAt).toBeUndefined();
      expect(t.moves).toEqual([]);
    });

    it('첫 배포를 아직 정산하지 않은 merged 주문과 넘겨받은 주문의 파일은 그대로 둔다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a');
      t.merged('ord-b', { status: 'human-owned' });
      for (const id of ['ord-a', 'ord-b']) t.deployed(id, RUN1, 'stage');
      // 정산은 이 파일을 읽는다. 아직 배포 결과가 안 온 것으로 만든다
      writeFileSync(join(t.deployDir, 'ord-a.json'), JSON.stringify({ status: 'pending' }));
      const read = vi.spyOn(t.deps.deploy!, 'envSignals');

      await t.run();

      expect(read).not.toHaveBeenCalled();
      for (const id of ['ord-a', 'ord-b']) {
        expect(existsSync(signalFile(t, id, 'stage')), id).toBe(true);
        expect(t.store.order(id)!.postDeploy, id).toBeUndefined();
      }
    });
  });

  it('확인하지 못하는 뒤늦은 배포도 이유를 남긴다', async () => {
    const t = setup();
    await finished(t);
    t.deployed('ord-a', RUN2, 'stage');
    const r = await t.after(MIN);
    expect(stage(t, 'ord-a')).toMatchObject({ state: 'not-checked', holdsOrder: false });
    expect(notCheckedLines(r)).toEqual([
      '운영 상태 확인 안 함: ord-a stage (이 환경의 확인 명령 없음)',
    ]);
    expect(t.store.order('ord-a')!.status).toBe('done');
  });

  it('열린 주문과 끝난 주문이 한 배포에 섞여도 명령은 한 번만 돈다', async () => {
    const t = setup({ config: BOTH });
    t.merged('ord-a');
    t.merged('ord-b', { status: 'done' });
    for (const id of ['ord-a', 'ord-b']) t.deployed(id, RUN1, 'dev');
    await t.run();
    expect(t.shell.calls).toHaveLength(1);
    expect(t.dev('ord-a')).toMatchObject({ holdsOrder: true, checks: 1 });
    expect(t.dev('ord-b')).toMatchObject({ holdsOrder: false, checks: 1 });
  });

  describe('알린 뒤 같은 환경에 새 배포가 오면', () => {
    it('답이 올 때까지 신호를 남겨 두고 답이 반영된 tick에 마지막 배포를 확인한다', async () => {
      const t = setup({ config: ALERT_AT_ONCE, shell: fail });
      const gateId = await alerted(t);
      const before = t.dev('ord-a');
      t.shell.next(ok);

      for (const ref of [RUN2, RUN3]) {
        t.deployed('ord-a', ref, 'dev');
        await t.after(MIN);
        expect(t.dev('ord-a')).toEqual(before);
        expect(existsSync(signalFile(t, 'ord-a', 'dev'))).toBe(true);
      }
      expect(t.shell.calls).toHaveLength(1);

      answer(t, gateId);
      await t.after(MIN);

      expect(t.dev('ord-a')).toMatchObject({ state: 'watching', ref: RUN3, checks: 1 });
      expect(t.dev('ord-a')!.gateId).toBeUndefined();
      expect(existsSync(signalFile(t, 'ord-a', 'dev'))).toBe(false);
      expect(t.shell.calls).toHaveLength(2);
      expect(t.store.order('ord-a')!.status).toBe('done');
    });

    it.each([
      ['답하기 전에 tick이 돌았어도', true],
      ['답과 같은 tick에 읽어도', false],
    ])('알린 배포를 다시 보고한 신호는 %s 확인을 또 열지 않는다', async (_l, isTickedBefore) => {
      const t = setup({ config: ALERT_AT_ONCE, shell: fail });
      const gateId = await alerted(t);
      t.deployed('ord-a', RUN1, 'dev');
      if (isTickedBefore) {
        await t.after(MIN);
        expect(existsSync(signalFile(t, 'ord-a', 'dev'))).toBe(false);
      }

      t.advance(MIN);
      answer(t, gateId);
      await t.after(MIN);

      expect(t.dev('ord-a')).toMatchObject({ state: 'skipped', ref: RUN1 });
      expect(existsSync(signalFile(t, 'ord-a', 'dev'))).toBe(false);
      expect(t.shell.calls).toHaveLength(1);
      expect(Object.keys(t.store.snapshot.gates)).toEqual([gateId]);
    });

    it('답한 뒤에 다시 보고한 배포는 확인을 새로 시작한다', async () => {
      const t = setup({ config: ALERT_AT_ONCE, shell: fail });
      const gateId = await alerted(t);
      answer(t, gateId);
      await t.after(MIN);
      expect(t.dev('ord-a')!.state).toBe('skipped');

      t.shell.next(ok);
      t.deployed('ord-a', RUN1, 'dev');
      await t.after(MIN);

      expect(t.dev('ord-a')).toMatchObject({ state: 'watching', ref: RUN1, checks: 1 });
    });

    it('답한 뒤에 다시 보고한 배포가 또 실패하면 옛 답을 쓰지 않고 새로 알린다', async () => {
      const t = setup({ config: ALERT_AT_ONCE, shell: fail });
      const gateId = await alerted(t);
      answer(t, gateId);
      await t.after(MIN);

      t.deployed('ord-a', RUN1, 'dev');
      await t.after(MIN);

      const again = t.dev('ord-a')!;
      expect(again.state).toBe('alerted');
      expect(again.gateId).not.toBe(gateId);
      expect(t.store.openGates().map((g) => g.id)).toEqual([again.gateId]);
    });

    it('다른 환경의 신호는 바로 처리하고 실패 신호는 지운다', async () => {
      const t = setup({ config: ALERT_AT_ONCE, shell: fail });
      await alerted(t);
      const before = t.dev('ord-a');
      t.shell.next(ok);
      writeDeploySignal(t.deployDir, 'ord-a', { status: 'failed', ref: RUN2, environment: 'dev' });
      t.deployed('ord-a', RUN2, 'stage');

      await t.after(MIN);

      expect(t.dev('ord-a')).toEqual(before);
      expect(existsSync(signalFile(t, 'ord-a', 'dev'))).toBe(false);
      expect(stage(t, 'ord-a')).toMatchObject({ state: 'watching', ref: RUN2, checks: 1 });
    });

    it('첫 배포 정산이 다시 돌아도 알린 기록을 덮지 않는다', async () => {
      const t = setup({ config: ALERT_AT_ONCE, shell: fail });
      const gateId = await alerted(t);
      const before = t.dev('ord-a');
      // 주문에 열린 다른 게이트를 승인하면 끝난 주문이 merged로 돌아와 정산을 다시 지난다
      t.store.updateOrder('ord-a', { status: 'merged' });
      t.deployed('ord-a', RUN2, 'dev');

      await t.after(MIN);

      expect(t.dev('ord-a')).toEqual(before);
      expect(existsSync(signalFile(t, 'ord-a', 'dev'))).toBe(true);
      expect(t.store.order('ord-a')!.status).toBe('done');

      answer(t, gateId);
      await t.after(MIN);
      expect(t.dev('ord-a')).toMatchObject({ ref: RUN2, holdsOrder: false });
    });
  });

  it('첫 배포 정산에서 읽은 깨진 신호도 경고를 남기고 지운다', async () => {
    const t = setup({ config: BOTH });
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    writeFileSync(signalFile(t, 'ord-a', 'prod'), '{깨진 파일');

    const r = await t.run();

    expect(r.warnings).toEqual([expect.stringContaining('ord-a: prod 배포 신호가 깨졌거나')]);
    expect(existsSync(signalFile(t, 'ord-a', 'prod'))).toBe(false);
    expect(t.dev('ord-a')).toMatchObject({ state: 'watching', holdsOrder: true });
  });

  it('첫 정산이 확인 기록을 남기기 전에 끊겨도 다음 tick의 확인이 주문을 붙잡는다', async () => {
    const t = setup({ config: BOTH });
    t.merged('ord-a');
    t.deployed('ord-a', RUN1, 'dev');
    const crashed = join(tempStateDir(), 'crashed');
    t.deps.gitRunner = async (...args) => {
      if (!existsSync(crashed)) {
        cpSync(t.dir, crashed, { recursive: true });
        rmSync(join(crashed, 'tick.lock'), { recursive: true, force: true });
      }
      return execRunner(...args);
    };
    await t.run();

    const store = ConductorStore.open(crashed, { now: t.now });
    expect(store.order('ord-a')!.postDeploy).toBeUndefined();
    t.deps.deploy = fileDeploySource(join(crashed, 'deploy'));
    await t.after(MIN, store);

    const resumed = store.order('ord-a')!;
    expect(resumed.status).toBe('merged');
    expect(resumed.deployedAt).toBeDefined();
    expect(resumed.postDeploy!.dev).toMatchObject({ state: 'watching', holdsOrder: true });
  });

  describe('첫 정산이 dev 기록만 남기고 끊겼으면', () => {
    /** dev와 stage를 함께 정산하다 stage를 시작하기 전에 끊긴 상태 폴더를 만들고 그 저장소를 연다 */
    async function crashedAfterDev(over: Record<string, unknown> = {}) {
      const config = { postDeployChecks: { ...over, environments: BOTH_ENVIRONMENTS } };
      const t = setup({ config });
      t.merged('ord-a');
      for (const environment of ['dev', 'stage'] as const) t.deployed('ord-a', RUN1, environment);
      const crashed = join(tempStateDir(), 'crashed');
      t.deps.gitRunner = async (...args) => {
        if (!existsSync(crashed) && t.dev('ord-a')) {
          cpSync(t.dir, crashed, { recursive: true });
          rmSync(join(crashed, 'tick.lock'), { recursive: true, force: true });
        }
        return execRunner(...args);
      };
      await t.run();
      const store = ConductorStore.open(crashed, { now: t.now });
      const deploy = fileDeploySource(join(crashed, 'deploy'));
      t.deps.deploy = deploy;
      const saved = store.order('ord-a')!;
      expect(saved.postDeploy!.dev!.state).toBe('watching');
      expect(saved.postDeploy!.stage).toBeUndefined();
      return { t, store, deploy, saved };
    }

    it('다음 tick이 정산을 이어 두 환경 모두 주문을 붙잡는다', async () => {
      const { t, store, saved } = await crashedAfterDev();
      await t.after(MIN, store);

      const resumed = store.order('ord-a')!;
      expect(resumed.status).toBe('merged');
      expect(resumed.deployedAt).toBeDefined();
      expect(resumed.postDeploy).toMatchObject({
        dev: { state: 'watching', holdsOrder: true, startedAt: saved.postDeploy!.dev!.startedAt },
        stage: { state: 'watching', holdsOrder: true },
      });

      await t.after(30 * MIN, store);
      expect(store.order('ord-a')!.status).toBe('done');
    });

    it('정산을 마치기 전에 dev 확인이 끝나도 주문은 stage 확인을 기다린다', async () => {
      const { t, store, deploy } = await crashedAfterDev({ durationSec: 60, intervalSec: 60 });
      t.deps.deploy = {
        ...deploy,
        status: async () => {
          throw new Error('배포 신호를 못 읽음');
        },
      };
      await t.after(2 * MIN, store);
      expect(store.order('ord-a')).toMatchObject({
        status: 'merged',
        postDeploy: { dev: { state: 'passed' } },
      });

      t.deps.deploy = deploy;
      await t.after(MIN, store);
      expect(store.order('ord-a')).toMatchObject({
        status: 'merged',
        postDeploy: { dev: { state: 'passed' }, stage: { state: 'watching', holdsOrder: true } },
      });
    });
  });

  it.each([
    ['확인을 마친', finished],
    [
      '확인 기록 없이 배포까지 정산된',
      async (t: Setup) => {
        t.merged('ord-a', { status: 'done', deployedAt: '2026-11-01T00:00:00.000Z' });
      },
    ],
  ])(
    '게이트를 승인해 정산을 다시 지나는 %s 주문의 뒤늦은 배포도 주문을 붙잡지 않는다',
    async (_l, prepare) => {
      const t = setup({ config: BOTH });
      await prepare(t);
      const gate = {
        id: 'gate-end',
        orderId: 'ord-a',
        type: 'no-procedure' as const,
        status: 'open' as const,
        reason: '끝난 주문에 남은 질문',
        refs: [],
        openedAt: t.store.timestamp(),
      };
      t.store.openGate(gate);
      t.store.updateOrder('ord-a', { status: 'escalated' });
      t.deployed('ord-a', RUN2, 'stage');
      resolveGate(t.store, gate.id, 'approved');
      expect(t.store.order('ord-a')!.status).toBe('merged');

      await t.after(MIN);

      expect(stage(t, 'ord-a')).toMatchObject({ state: 'watching', holdsOrder: false, ref: RUN2 });
      expect(t.store.order('ord-a')!.status).toBe('done');
    },
  );

  it('주문 하나의 신호를 처리하지 못해도 다른 주문과 이미 도는 확인은 이어진다', async () => {
    const t = setup({ config: BOTH });
    t.merged('ord-run', { status: 'done' });
    t.deployed('ord-run', RUN1, 'dev');
    await t.run();
    for (const id of ['ord-a', 'ord-b']) {
      t.merged(id, { status: 'done' });
      t.deployed(id, RUN2, 'stage');
    }
    const source = t.deps.deploy!;
    const read = source.envSignals!;
    source.envSignals = async (id) => {
      if (id === 'ord-a') throw new Error('EACCES');
      return read(id);
    };

    const r = await t.after(5 * MIN);

    expect(r.errors).toEqual([expect.stringMatching(/^ord-a: .*EACCES$/)]);
    expect(stage(t, 'ord-b')).toMatchObject({ state: 'watching', checks: 1 });
    expect(t.dev('ord-run')!.checks).toBe(2);
    expect(existsSync(signalFile(t, 'ord-a', 'stage'))).toBe(true);

    source.envSignalOrders = async () => {
      throw new Error('ENOTDIR');
    };
    const next = await t.after(5 * MIN);
    expect(next.errors).toEqual([expect.stringContaining('ENOTDIR')]);
    expect(t.dev('ord-run')!.checks).toBe(3);
  });

  it('한 환경의 신호를 처리하지 못해도 같은 주문의 다른 환경은 확인한다', async () => {
    const t = setup({ config: BOTH });
    t.merged('ord-a', { status: 'done' });
    t.deployed('ord-a', RUN1, 'dev');
    t.deployed('ord-a', RUN1, 'stage');
    const source = t.deps.deploy!;
    const clear = source.clearEnvSignal!;
    source.clearEnvSignal = (id, signal) => {
      if (signal.environment === 'dev') throw new Error('EACCES');
      return clear(id, signal);
    };
    const r = await t.run();
    expect(r.errors).toEqual([expect.stringMatching(/^ord-a: dev .*EACCES$/)]);
    expect(stage(t, 'ord-a')).toMatchObject({ state: 'watching', checks: 1 });
  });

  it('신호 파일이 없는 끝난 주문은 읽지 않는다', async () => {
    const t = setup({ config: BOTH });
    for (let i = 0; i < 20; i += 1) t.merged(`ord-old${i}`, { status: 'done' });
    t.merged('ord-a', { status: 'done' });
    t.deployed('ord-a', RUN1, 'stage');
    const list = vi.spyOn(t.deps.deploy!, 'envSignalOrders');
    const read = vi.spyOn(t.deps.deploy!, 'envSignals');
    await t.run();
    expect(list).toHaveBeenCalledTimes(1);
    expect(read.mock.calls).toEqual([['ord-a']]);
  });

  describe('확인 중인 끝난 주문은 지우거나 보관하지 않는다', () => {
    const plan = (t: Setup) =>
      planArchive(t.store.snapshot, new Date(t.now().getTime() + 30 * 24 * 60 * MIN), 14);
    const putState = (t: Setup, state: PostDeployState) =>
      t.store.updateOrder('ord-a', { postDeploy: { stage: { ...stage(t, 'ord-a')!, state } } });

    it('watching과 alerted는 막고 끝난 기록은 받아 준다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a', { status: 'done' });
      t.deployed('ord-a', RUN1, 'stage');
      await t.run();

      for (const state of ['watching', 'alerted'] as const) {
        putState(t, state);
        expect(() => t.store.removeOrder('ord-a'), state).toThrow(
          `배포 뒤 운영 상태 확인이 안 끝나서 못 지워요: ord-a(stage ${state})`,
        );
        expect(plan(t)).toMatchObject({
          orders: [],
          blocked: [{ id: 'ord-a', reason: expect.stringContaining('못 옮겨요') }],
        });
      }

      for (const state of [
        'passed',
        'not-checked',
        'superseded',
        'skipped',
        'reverting',
        'fixing',
      ] as const) {
        putState(t, state);
        expect(plan(t), state).toMatchObject({ orders: [{ id: 'ord-a' }], blocked: [] });
      }
      t.store.removeOrder('ord-a');
      expect(t.store.order('ord-a')).toBeUndefined();
      expect(ConductorStore.open(t.store.dir).order('ord-a')).toBeUndefined();
    });

    it('기록이 없는 옛 주문을 지운 이벤트는 다시 읽어도 지운 그대로다', () => {
      const t = setup();
      const record: PostDeployRecord = {
        state: 'passed',
        holdsOrder: true,
        signalAt: '2026-11-01T00:00:00.000Z',
        startedAt: '2026-11-01T00:00:00.000Z',
        checks: 1,
        consecutiveFailures: 0,
      };
      t.store.addOrder(order({ id: 'ord-old', repo: REPO, status: 'done' }));
      t.store.addOrder(
        order({ id: 'ord-done', repo: REPO, status: 'done', postDeploy: { dev: record } }),
      );
      for (const id of ['ord-old', 'ord-done']) t.store.removeOrder(id);
      expect(ConductorStore.open(t.store.dir).orders()).toEqual([]);
    });
  });
});
