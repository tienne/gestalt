import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveConfig } from 'vitest/node';

const cpus = vi.hoisted(() => ({ count: 10 }));
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  availableParallelism: () => cpus.count,
}));

/** 지금 환경변수로 루트 vitest 설정을 새로 읽어 vitest가 쓸 최대 워커 수를 돌려준다. 안 정했으면 undefined다 */
async function maxForks(): Promise<unknown> {
  vi.resetModules();
  const { default: config } = await import('../../../vitest.config.js');
  const { vitestConfig } = await resolveConfig({ config: false, ...config.test });
  return vitestConfig.poolOptions?.forks?.maxForks;
}

describe('로컬 gate의 vitest 워커 수', () => {
  beforeEach(() => {
    cpus.count = 10;
    // 이 테스트도 gate나 CI 안에서 돌아서 바깥 값을 비우고 시작한다
    vi.stubEnv('CI', undefined);
    vi.stubEnv('GESTALT_TESTS_AT_ROOT', undefined);
    vi.stubEnv('VITEST_MAX_FORKS', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('로컬 gate는 3개로 줄인다', async () => {
    vi.stubEnv('GESTALT_TESTS_AT_ROOT', '1');
    expect(await maxForks()).toBe(3);
  });

  it('코어가 적으면 vitest 기본값보다 늘리지 않는다', async () => {
    vi.stubEnv('GESTALT_TESTS_AT_ROOT', '1');
    cpus.count = 2;
    expect(await maxForks()).toBe(1);
    cpus.count = 1;
    expect(await maxForks()).toBe(1);
  });

  it('릴리스처럼 CI에서 부른 gate는 기본값을 쓴다', async () => {
    vi.stubEnv('GESTALT_TESTS_AT_ROOT', '1');
    vi.stubEnv('CI', 'true');
    expect(await maxForks()).toBeUndefined();
  });

  it('pnpm test를 직접 부르면 기본값을 쓴다', async () => {
    expect(await maxForks()).toBeUndefined();
  });

  it('VITEST_MAX_FORKS로 준 값이 앞선다', async () => {
    vi.stubEnv('GESTALT_TESTS_AT_ROOT', '1');
    vi.stubEnv('VITEST_MAX_FORKS', '5');
    expect(await maxForks()).toBe(5);
  });
});
