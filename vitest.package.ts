import { defineConfig } from 'vitest/config';

// pnpm gate는 루트 vitest가 패키지 테스트까지 한 번에 돌아서 패키지 설정은 아무것도 안 돈다
const TESTS_AT_ROOT = process.env['GESTALT_TESTS_AT_ROOT'] === '1';

/**
 * packages/* 의 vitest.config.ts가 함께 쓰는 설정. 패키지 하나만 따로 돌릴 때 쓴다.
 * 레포 루트의 `pnpm test`와 CI는 루트 vitest.config.ts가 패키지 테스트까지 함께 모아 돌리므로
 * unit과 contract 구분, 커버리지, 샤딩은 루트 설정을 따른다. 경로는 패키지 디렉토리 기준이다
 */
export function definePackageConfig() {
  return defineConfig({
    test: {
      globals: true,
      environment: 'node',
      // process.chdir을 쓰는 테스트가 있어서 threads 대신 forks를 쓴다
      pool: 'forks',
      // 루트 설정과 같은 짝이다. 워커 프로세스는 재사용하고 모듈 캐시와 vi.mock은 아래 프로젝트에서
      // 파일마다 비운다. 재사용을 안 하면 패키지만 따로 돌 때 패키지 test가 파일마다 프로세스를 새로 띄워 느려진다
      poolOptions: { forks: { isolate: false } },
      testTimeout: 20_000,
      hookTimeout: 20_000,
      setupFiles: ['tests/env-setup.ts'],
      passWithNoTests: TESTS_AT_ROOT,
      projects: [
        {
          extends: true,
          test: {
            name: 'unit',
            poolOptions: { forks: { isolate: true } },
            include: TESTS_AT_ROOT ? [] : ['tests/**/*.test.ts'],
          },
        },
      ],
    },
  });
}
