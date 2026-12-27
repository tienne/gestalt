import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { writeDeploySignal } from '#conductor/conductor/adapters.js';
import { openOrReuse, resolveGate } from '#conductor/conductor/gates.js';
import type { DeploySignal, DeploySignalEnvironment } from '#conductor/conductor/jira.js';
import { takeOver } from '#conductor/conductor/ownership.js';
import { tickLines } from '#conductor/conductor/tick-output.js';
import type { Order } from '#conductor/conductor/types.js';
import { cleanupStateDirs, order } from './fixtures.js';
import { BOTH_ENVIRONMENTS, MIN, REPO, RUN1, RUN2, setup } from './post-deploy-fixtures.js';

afterEach(cleanupStateDirs);

const BOTH = { postDeployChecks: { environments: BOTH_ENVIRONMENTS } };
const IN_QA = [{ key: 'APP-ord-a', to: 'In-QA' }];

type Setup = ReturnType<typeof setup>;

const stage = (t: Setup) => t.store.order('ord-a')!.postDeploy?.stage;

/** 호스트가 deploy report로 남긴 실패 신호 */
const failedReport = (t: Setup, environment?: DeploySignalEnvironment) =>
  writeDeploySignal(t.deployDir, 'ord-a', {
    status: 'failed',
    ref: RUN1,
    ...(environment ? { environment, at: t.now().toISOString() } : {}),
  });

const envFile = (t: Setup, environment: DeploySignalEnvironment) =>
  join(t.deployDir, `ord-a.${environment}.json`);

const lastSignal = (t: Setup) =>
  JSON.parse(readFileSync(join(t.deployDir, 'ord-a.json'), 'utf-8')) as DeploySignal;

/** 워커가 배포를 끝낸 배포 주문. 환경을 주면 운영 채팅에서 승인한 배포다 */
function deployFinished(t: Setup, environment?: 'dev' | 'stage', over: Partial<Order> = {}) {
  t.advance(MIN);
  t.store.addOrder(
    order({
      id: 'ord-deploy',
      repo: REPO,
      status: 'done',
      deploys: ['ord-a'],
      deployResult: { at: t.now().toISOString(), ref: RUN2 },
      ...(environment
        ? {
            deployApproval: {
              gateId: 'gate-deploy',
              repo: REPO,
              target: 'ord-a',
              app: 'web',
              environment,
              prRef: 'acme/app#7',
              commit: 'a'.repeat(40),
            },
          }
        : {}),
      ...over,
    }),
  );
}

const recorded = { deployOrderId: 'ord-deploy', orderId: 'ord-a', outcome: 'recorded' };
const blocked = {
  ...recorded,
  outcome: 'skipped',
  reason: '이미 배포 실패 신호가 있어요',
};

// 확인 명령을 읽으려고 git을 여러 번 띄우므로 부하가 걸린 머신에서는 기본 5초를 넘긴다
describe('다른 환경의 배포 실패가 남은 대상의 배포 주문 정산', { timeout: 60_000 }, () => {
  describe('앞 환경의 실패는 막지 않는다', () => {
    it('머지된 대상은 stage 성공으로 정산해 지라를 옮기고 확인을 시작한다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a');
      failedReport(t, 'dev');
      deployFinished(t, 'stage');

      const r = await t.run();

      expect(r.deployTargets).toEqual([recorded]);
      expect(r.escalated).toEqual([]);
      expect(lastSignal(t)).toMatchObject({ status: 'success', environment: 'stage', ref: RUN2 });
      expect(t.moves).toEqual(IN_QA);
      expect(stage(t)).toMatchObject({ state: 'watching', holdsOrder: true, ref: RUN2, checks: 1 });
      expect(t.dev('ord-a')).toBeUndefined();
      expect(t.store.order('ord-a')).toMatchObject({ status: 'merged', deployedAt: r.at });

      await t.after(30 * MIN);
      expect(stage(t)!.state).toBe('passed');
      expect(t.store.order('ord-a')!.status).toBe('done');
    });

    it('이미 끝난 대상도 지라를 옮기고 뒤늦은 배포로 확인한다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a', { status: 'done' });
      failedReport(t, 'dev');
      deployFinished(t, 'stage');

      const r = await t.run();

      expect(r.deployTargets).toEqual([recorded]);
      expect(t.moves).toEqual(IN_QA);
      expect(stage(t)).toMatchObject({ state: 'watching', holdsOrder: false, ref: RUN2 });
      expect(t.store.order('ord-a')).toMatchObject({ status: 'done', deployedAt: r.at });
    });
  });

  describe('같은 환경이나 뒤 환경, 모르는 환경의 실패는 막는다', () => {
    it.each<[string, DeploySignalEnvironment | undefined, 'dev' | 'stage' | undefined]>([
      ['stage 실패 뒤의 stage 성공', 'stage', 'stage'],
      ['stage 실패 뒤의 dev 성공', 'stage', 'dev'],
      ['prod 실패 뒤의 stage 성공', 'prod', 'stage'],
      ['환경 없는 실패 뒤의 stage 성공', undefined, 'stage'],
      ['dev 실패 뒤의 환경 없는 성공', 'dev', undefined],
    ])('%s', async (_, failed, deployed) => {
      const t = setup({ config: BOTH });
      t.merged('ord-a');
      failedReport(t, failed);
      const before = lastSignal(t);
      deployFinished(t, deployed);

      const r = await t.run();

      expect(r.deployTargets).toEqual([blocked]);
      expect(lastSignal(t)).toEqual(before);
      expect(t.moves).toEqual([]);
      expect(t.store.order('ord-a')!.postDeploy).toBeUndefined();
      expect(t.store.order('ord-a')!.status).toBe('escalated');
      expect(t.store.order('ord-deploy')!.deploysRecordedAt).toBe(r.at);
    });

    it('승인하지 않은 배포는 환경별 실패를 보지 않고 마지막 신호로만 정한다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a');
      failedReport(t, 'stage');
      t.deployed('ord-a', RUN1, 'dev');
      deployFinished(t);

      expect((await t.run()).deployTargets).toEqual([recorded]);
      expect(t.moves).toEqual(IN_QA);
    });

    it('이미 끝난 대상도 막고 지라를 안 옮긴다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a', { status: 'done' });
      failedReport(t, 'stage');
      deployFinished(t, 'stage');

      const r = await t.run();

      expect(r.deployTargets).toEqual([blocked]);
      expect(t.moves).toEqual([]);
      expect(t.store.order('ord-a')!.postDeploy).toBeUndefined();
    });
  });

  describe('마지막 신호에 가려진 환경별 실패도 본다', () => {
    it.each<[string, DeploySignalEnvironment]>([
      ['같은 환경', 'stage'],
      ['뒤 환경', 'prod'],
    ])('dev 실패가 덮은 %s의 실패가 막는다', async (_, hidden) => {
      const t = setup({ config: BOTH });
      t.merged('ord-a');
      failedReport(t, hidden);
      failedReport(t, 'dev');
      expect(lastSignal(t).environment).toBe('dev');
      deployFinished(t, 'stage');

      const r = await t.run();

      expect(r.deployTargets).toEqual([blocked]);
      expect(t.moves).toEqual([]);
      expect(stage(t)).toBeUndefined();
    });

    it('환경별 신호를 못 읽으면 오류를 남기고 다음 tick에 다시 시도한다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a', { status: 'done' });
      failedReport(t, 'dev');
      deployFinished(t, 'stage');
      const source = t.deps.deploy!;
      t.deps.deploy = {
        ...source,
        envSignals: async () => {
          throw new Error('EACCES');
        },
      };

      const first = await t.run();
      expect(first.errors).toContainEqual(
        expect.stringContaining('ord-a의 배포 신호를 못 읽었어요: EACCES'),
      );
      expect(first.deployTargets).toEqual([]);
      expect(lastSignal(t).status).toBe('failed');
      expect(t.moves).toEqual([]);
      expect(t.store.order('ord-deploy')!.deploysRecordedAt).toBeUndefined();

      t.deps.deploy = source;
      const second = await t.after(MIN);
      expect(second.deployTargets).toEqual([recorded]);
      expect(t.moves).toEqual(IN_QA);
      expect(stage(t)!.state).toBe('watching');
    });

    it.each<DeploySignalEnvironment>(['stage', 'prod'])(
      '깨진 %s 신호 파일이 있으면 오류를 남기고 고쳐질 때까지 다시 시도한다',
      async (environment) => {
        const t = setup({ config: BOTH });
        t.merged('ord-a');
        failedReport(t, 'dev');
        writeFileSync(envFile(t, environment), '{');
        deployFinished(t, 'stage');

        const first = await t.run();
        expect(first.errors).toEqual([
          expect.stringContaining('ord-a의 환경별 배포 신호를 못 읽어'),
        ]);
        expect(first.deployTargets).toEqual([]);
        expect(lastSignal(t)).toMatchObject({ status: 'failed', environment: 'dev' });
        expect(existsSync(envFile(t, environment))).toBe(true);
        expect(t.store.order('ord-deploy')!.deploysRecordedAt).toBeUndefined();

        t.deployed('ord-a', RUN1, environment);
        const second = await t.after(MIN);
        expect(second.errors).toEqual([]);
        expect(second.deployTargets).toEqual([recorded]);
      },
    );

    it('이미 끝난 대상의 깨진 신호 파일은 오류만 남기고 다음 tick에도 성공으로 안 넘어간다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a', { status: 'done' });
      failedReport(t, 'dev');
      writeFileSync(envFile(t, 'prod'), '{');
      deployFinished(t, 'stage');

      const first = await t.run();
      expect(first.errors).toEqual([expect.stringContaining('ord-a의 환경별 배포 신호를 못 읽어')]);
      const second = await t.after(MIN);

      expect([...first.deployTargets, ...second.deployTargets]).toEqual([]);
      expect(lastSignal(t).status).toBe('failed');
      expect(t.moves).toEqual([]);
      expect(stage(t)).toBeUndefined();
    });

    it('깨진 앞 환경의 신호 파일은 막지 않는다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a');
      failedReport(t, 'dev');
      writeFileSync(envFile(t, 'dev'), '{');
      deployFinished(t, 'stage');

      expect((await t.run()).deployTargets).toEqual([recorded]);
      expect(t.moves).toEqual(IN_QA);
    });

    it('환경별 신호를 안 주는 어댑터는 마지막 신호로만 정한다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a');
      failedReport(t, 'dev');
      deployFinished(t, 'stage');
      const { status, record } = t.deps.deploy!;
      t.deps.deploy = { status, record: record! };

      expect((await t.run()).deployTargets).toEqual([recorded]);
      expect(t.moves).toEqual(IN_QA);
      expect(stage(t)!.state).toBe('watching');
    });
  });

  describe('배포 실패로 escalated가 된 대상', () => {
    /** tick이 dev 실패를 먼저 읽어 게이트를 연 뒤에 주어진 환경의 배포가 끝난다. 환경이 없으면 승인한 배포가 아니다 */
    async function escalated(environment: 'dev' | 'stage' | undefined) {
      const t = setup({ config: BOTH });
      t.merged('ord-a');
      failedReport(t, 'dev');
      const [gateId] = (await t.run()).escalated;
      expect(t.store.order('ord-a')!.status).toBe('escalated');
      deployFinished(t, environment);
      return { t, gateId: gateId! };
    }

    const untouched = (t: Setup) => {
      expect(t.moves).toEqual([]);
      expect(t.store.order('ord-a')!.postDeploy).toBeUndefined();
      expect(t.store.order('ord-a')!.deployedAt).toBeUndefined();
    };

    it('신호만 남기고 게이트를 승인하면 지라를 옮기고 확인을 시작한다', async () => {
      const { t, gateId } = await escalated('stage');

      const before = await t.run();
      expect(before.deployTargets).toEqual([recorded]);
      expect(before.warnings).toEqual([expect.stringContaining(gateId)]);
      expect(tickLines({ report: before, handoffClose: [] })).toEqual(
        expect.arrayContaining([
          '배포 성공 기록: ord-a (배포 주문 ord-deploy)',
          expect.stringMatching(`^경고: .*승인하면 이어서 해요 .*${gateId}: `),
        ]),
      );
      expect(lastSignal(t)).toMatchObject({ status: 'success', environment: 'stage', ref: RUN2 });
      expect(t.store.order('ord-a')!.status).toBe('escalated');
      expect(t.store.snapshot.gates[gateId]!.status).toBe('open');
      untouched(t);

      // 답이 오기 전에는 tick이 더 돌아도 그대로다
      const waiting = await t.after(MIN);
      expect(waiting.deployTargets).toEqual([]);
      expect(waiting.warnings).toEqual([]);
      untouched(t);

      resolveGate(t.store, gateId, 'approved');
      expect(t.store.order('ord-a')!.status).toBe('merged');
      const after = await t.after(MIN);
      expect(after.escalated).toEqual([]);
      expect(t.moves).toEqual(IN_QA);
      expect(stage(t)).toMatchObject({ state: 'watching', holdsOrder: true, ref: RUN2, checks: 1 });
      expect(t.store.order('ord-a')!.deployedAt).toBe(after.at);
    });

    it.each<[string, (t: Setup, gateId: string) => void, Order['status']]>([
      ['게이트를 거절하면', (t, gateId) => resolveGate(t.store, gateId, 'rejected'), 'escalated'],
      [
        '주문을 취소하면',
        (t) => t.store.updateOrder('ord-a', { status: 'cancelled' }),
        'cancelled',
      ],
    ])('%s 확인을 시작하지 않는다', async (_, end, status) => {
      const { t, gateId } = await escalated('stage');
      expect((await t.run()).deployTargets).toEqual([recorded]);
      end(t, gateId);

      await t.after(MIN);
      await t.after(MIN);

      expect(t.store.order('ord-a')!.status).toBe(status);
      untouched(t);
    });

    it('게이트를 이미 거절했으면 신호를 남기고 안내대로 넘겨받으면 이어진다', async () => {
      const { t, gateId } = await escalated('stage');
      resolveGate(t.store, gateId, 'rejected');

      const r = await t.run();

      expect(r.deployTargets).toEqual([recorded]);
      expect(r.warnings).toEqual([
        expect.stringMatching(/열린 게이트가 없어.*order take-over ord-a/),
      ]);
      untouched(t);

      await takeOver(t.store, 'ord-a', t.deps.launchers);
      t.deps.prState = {
        state: async () => ({ state: 'MERGED', mergedAt: t.now().toISOString() }),
      };
      await t.after(20 * MIN);
      expect(t.moves).toEqual(IN_QA);
      expect(stage(t)).toMatchObject({ state: 'watching', ref: RUN2 });
    });

    it('다른 이유로 올라간 대상도 앞 환경의 실패가 남았으면 신호를 남기고 게이트의 사유를 알린다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a', { status: 'escalated' });
      openOrReuse(t.store, { orderId: 'ord-a', type: 'no-procedure', reason: '플래그\n변경' });
      failedReport(t, 'dev');
      deployFinished(t, 'stage');

      const r = await t.run();

      expect(r.deployTargets).toEqual([recorded]);
      expect(r.warnings).toEqual([expect.stringMatching(/사유를 각각 확인하고.*: 플래그 변경\)$/)]);
      untouched(t);
    });

    it('머지된 적 없는 대상에는 신호를 안 남긴다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a', { status: 'escalated', mergedAt: undefined });
      failedReport(t, 'dev');
      deployFinished(t, 'stage');

      const r = await t.run();

      expect(r.deployTargets).toEqual([]);
      expect(r.warnings).toEqual([expect.stringContaining('머지된 상태가 아니라(escalated)')]);
      expect(lastSignal(t)).toMatchObject({ status: 'failed', environment: 'dev' });
    });

    it.each<[string, 'dev' | undefined]>([
      ['같은 환경의 배포면', 'dev'],
      ['승인한 배포가 아니면', undefined],
    ])('%s 전처럼 경고만 남긴다', async (_, environment) => {
      const { t } = await escalated(environment);

      const r = await t.run();

      expect(r.deployTargets).toEqual([]);
      expect(r.warnings).toEqual([expect.stringContaining('머지된 상태가 아니라(escalated)')]);
      expect(lastSignal(t)).toMatchObject({ status: 'failed', environment: 'dev' });
      untouched(t);
    });

    it('배포 실패가 아닌 이유로 올라간 주문은 전처럼 경고만 남긴다', async () => {
      const t = setup({ config: BOTH });
      t.merged('ord-a', { status: 'escalated' });
      openOrReuse(t.store, { orderId: 'ord-a', type: 'no-procedure', reason: '플래그 변경' });
      deployFinished(t, 'stage');

      const r = await t.run();

      expect(r.deployTargets).toEqual([]);
      expect(r.warnings).toEqual([expect.stringContaining('머지된 상태가 아니라(escalated)')]);
      expect(existsSync(join(t.deployDir, 'ord-a.json'))).toBe(false);
      untouched(t);
    });

    it('다른 대상 때문에 다시 돌아도 이미 남긴 신호를 다시 쓰지 않는다', async () => {
      const { t } = await escalated('stage');
      t.merged('ord-b');
      t.store.updateOrder('ord-deploy', { deploys: ['ord-a', 'ord-b'] });
      const source = t.deps.deploy!;
      t.deps.deploy = {
        ...source,
        record: (id, s) => {
          if (id === 'ord-b') throw new Error('디스크가 찼어요');
          return source.record!(id, s);
        },
      };
      expect((await t.run()).deployTargets).toEqual([recorded]);

      t.deps.deploy = source;
      t.deployed('ord-a', RUN1, 'dev');
      const r = await t.after(MIN);

      expect(r.deployTargets).toEqual([
        { ...recorded, outcome: 'skipped', reason: '이 배포의 신호를 이미 남겼어요' },
        { ...recorded, orderId: 'ord-b' },
      ]);
      expect(r.warnings).toEqual([]);
      expect(lastSignal(t)).toMatchObject({ environment: 'dev', ref: RUN1 });
      expect(t.store.order('ord-deploy')!.deploysRecordedAt).toBe(r.at);
    });
  });
});
