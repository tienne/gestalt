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
import {
  contextPath,
  deployReport,
  execPathCommand,
  execPathOf,
  metricsCommand,
  monitorCommand,
} from '#conductor/conductor/misc-commands.js';
import { fileDeploySource } from '#conductor/conductor/adapters.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { humanOwnedLine, waitOutput } from '#conductor/conductor/tick-output.js';
import type { WaitReport } from '#conductor/conductor/wait-run.js';
import { runCtx } from './bot-fixtures.js';
import { cleanupStateDirs, order, tempStateDir } from './fixtures.js';

afterEach(() => {
  vi.unstubAllEnvs();
  cleanupStateDirs();
});

describe('contextPath', () => {
  it('상대 경로 저장소를 Ctx의 cwd 기준으로 풀고 디렉토리만 만든다', () => {
    const cwd = resolve(tempStateDir());
    const store = ConductorStore.open(tempStateDir());
    const ctx = { ...runCtx(store), cwd };

    const out = contextPath(ctx, { repo: 'acme/app' }) as { lines: string[] };

    const path = out.lines[0]!;
    expect(path.startsWith(resolve(cwd, store.dir))).toBe(true);
    expect(existsSync(join(path, '..'))).toBe(true);
    expect(existsSync(path)).toBe(false);
  });

  it('json의 exists는 경로와 같은 기준으로 파일이 있는지 본다', () => {
    const cwd = resolve(tempStateDir());
    const ctx = { ...runCtx(ConductorStore.open(tempStateDir())), cwd };

    const before = contextPath(ctx, { repo: 'acme/app', json: true }) as {
      json: { path: string; exists: boolean };
    };
    expect(before.json.exists).toBe(false);

    writeFileSync(before.json.path, '# 맥락\n');
    const after = contextPath(ctx, { repo: 'acme/app', json: true }) as {
      json: { path: string; exists: boolean };
    };
    expect(after.json).toMatchObject({ path: before.json.path, exists: true });
  });
});

describe('execPathCommand', () => {
  it('넘겨받은 프로세스 값으로 다시 부를 명령을 만든다', () => {
    const entry = join(tempStateDir(), 'cli.js');
    writeFileSync(entry, '');
    const proc = {
      execPath: '/opt/node',
      execArgv: ['--import', 'loader'],
      argv: ['/opt/node', entry],
      env: { TSX_TSCONFIG_PATH: '/repo/tsconfig.json' },
    };

    expect(execPathOf(proc)).toMatchObject({
      node: '/opt/node',
      args: ['--import', 'loader', realpathSync(entry)],
      env: { TSX_TSCONFIG_PATH: '/repo/tsconfig.json' },
    });
    expect(execPathCommand(proc, {})).toEqual({
      lines: [`/opt/node --import loader ${realpathSync(entry)}`],
    });
  });

  it('실행 중인 CLI 경로가 없으면 던진다', () => {
    expect(() => execPathOf({ execPath: '/opt/node', execArgv: [], argv: [], env: {} })).toThrow(
      '실행 중인 CLI 경로를 못 찾았어요',
    );
  });
});

describe('monitorCommand', () => {
  it('운영권이 없으면 Orca를 부르지 않고 빈 결과를 돌려주며 상태 디렉토리를 만들지 않는다', async () => {
    const stateDir = join(resolve(tempStateDir()), 'missing');

    expect(await monitorCommand({ env: {} }, stateDir)).toEqual({
      json: { owner: null, orca: null },
    });
    expect(existsSync(stateDir)).toBe(false);
  });
});

describe('deployReport', () => {
  it('배포 결과를 저장소 deploy 디렉토리에 남긴다', () => {
    const ctx = runCtx(ConductorStore.open(tempStateDir()));
    const o = order();
    ctx.store.addOrder(o);

    const out = deployReport(ctx, { order: o.id, status: 'success', ref: 'v1.2.3', json: true });

    expect(out).toEqual({ json: { orderId: o.id, status: 'success', ref: 'v1.2.3' } });
    expect(readdirSync(join(ctx.store.dir, 'deploy'))).toContain(`${o.id}.json`);
  });

  it('모르는 주문과 모르는 상태는 거절한다', () => {
    const ctx = runCtx(ConductorStore.open(tempStateDir()));
    const o = order();
    ctx.store.addOrder(o);

    expect(() => deployReport(ctx, { order: 'ord-none', status: 'success' })).toThrow(
      '모르는 주문이에요: ord-none',
    );
    expect(() => deployReport(ctx, { order: o.id, status: 'done' })).toThrow('--status');
  });

  it('deploy report --env의 환경별 파일과 거절, 옛 신호 파일 호환', async () => {
    const ctx = runCtx(ConductorStore.open(tempStateDir()));
    const o = order({ status: 'done' });
    ctx.store.addOrder(o);
    const dir = join(ctx.store.dir, 'deploy');
    const read = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf-8')) as unknown;

    expect(() => deployReport(ctx, { order: o.id, status: 'success', env: 'qa' })).toThrow('--env');
    expect(() => deployReport(ctx, { order: 'ord-none', status: 'success', env: 'dev' })).toThrow(
      '모르는 주문이에요',
    );
    expect(existsSync(dir)).toBe(false);

    deployReport(ctx, { order: o.id, status: 'success', ref: 'run-1', env: 'stage' });
    const stage = {
      status: 'success',
      ref: 'run-1',
      environment: 'stage',
      at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) as string,
    };
    expect(read(`${o.id}.json`)).toEqual(stage);
    expect(read(`${o.id}.stage.json`)).toEqual(stage);

    deployReport(ctx, { order: o.id, status: 'failed', env: 'prod' });
    expect(read(`${o.id}.json`)).toMatchObject({ status: 'failed', environment: 'prod' });
    expect(read(`${o.id}.prod.json`)).toMatchObject({ status: 'failed', environment: 'prod' });
    expect(read(`${o.id}.stage.json`)).toEqual(stage);

    writeFileSync(join(dir, 'ord-old.json'), JSON.stringify({ status: 'success', ref: 'run-0' }));
    const source = fileDeploySource(dir);
    expect(await source.status(order({ id: 'ord-old' }))).toEqual({
      status: 'success',
      ref: 'run-0',
    });
    expect(await source.envSignals!('ord-old')).toEqual([]);
  });

  it('Ctx의 env에 워커 ID가 있으면 거절한다', () => {
    const ctx = { ...runCtx(ConductorStore.open(tempStateDir())), env: {} };
    vi.stubEnv('GESTALT_CONDUCTOR_WORKER_ID', 'wrk-process');
    const o = order();
    ctx.store.addOrder(o);

    expect(() => deployReport(ctx, { order: o.id, status: 'success' })).not.toThrow();
    expect(() =>
      deployReport(
        { ...ctx, env: { GESTALT_CONDUCTOR_WORKER_ID: 'wrk-ctx' } },
        { order: o.id, status: 'success' },
      ),
    ).toThrow('wrk-ctx');
  });
});

describe('metricsCommand', () => {
  it('날짜를 못 읽으면 던진다', () => {
    expect(() => metricsCommand({ since: 'yesterday' }, '/nowhere')).toThrow(
      '--since 날짜를 못 읽었어요: yesterday',
    );
  });

  it('--root가 없으면 넘겨받은 home 아래 세션을 읽어 비교 결과를 줄로 낸다', () => {
    const home = resolve(tempStateDir());
    mkdirSync(join(home, '.claude', 'projects'), { recursive: true });

    expect(metricsCommand({ since: '2026-11-01' }, home)).toEqual({
      lines: [
        '기준 세션 0개, 컨덕터 세션 0개',
        '끼어든 발화 감소 - (목표 40%), 토큰 변화 - (목표 +10% 이내)',
        '판정: 미달',
        '- 기준 세션이 없어 비교할 수 없어요',
        '- 비교할 컨덕터 세션이 없어요',
      ],
    });
  });
});

describe('tick 출력', () => {
  it('humanOwnedLine은 PR이 있으면 주문 뒤에 붙인다', () => {
    expect(humanOwnedLine({ orderId: 'ord-1', to: 'merged', prRef: 'acme/app#3' })).toBe(
      'ord-1 (acme/app#3): 사람이 머지했어요. 머지 뒤 처리를 이어요',
    );
    expect(humanOwnedLine({ orderId: 'ord-1', to: 'parked' })).toBe(
      'ord-1: 오래 안 움직여 parked로 내렸어요',
    );
  });

  it('waitOutput은 시간을 분과 초로 반올림하고 길면 파일 자리만 알린다', () => {
    const report: WaitReport = {
      result: { reason: 'timeout', reasons: [], ticks: 4, elapsedMs: 150_000 },
      inline: false,
      reportFile: '/state/wait.json',
    };

    expect(waitOutput({}, report)).toEqual({
      lines: ['할 일 없이 3분 지나 끝났어요(tick 4번). 다시 띄워 주세요'],
    });
    expect(waitOutput({ json: true }, report)).toEqual({
      json: { reason: 'timeout', reasons: [], ticks: 4, elapsedSec: 150 },
    });
    expect(
      waitOutput(
        {},
        {
          ...report,
          result: { reason: 'attention', reasons: ['게이트'], ticks: 1, elapsedMs: 0 },
          full: {},
        },
      ),
    ).toEqual({
      lines: [
        '할 일이 생겨 끝났어요: 게이트 (tick 1번, 0분)',
        '결과가 길어 파일로 뒀어요: /state/wait.json',
      ],
    });
  });
});
