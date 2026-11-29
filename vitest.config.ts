import { configDefaults, defineConfig } from 'vitest/config';
import { resolve } from 'path';

const CONTRACT = '**/*.contract.test.ts';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // process.chdir을 쓰는 테스트가 있어서 threads 대신 프로세스를 따로 띄우는 forks를 쓴다
    pool: 'forks',
    fileParallelism: true,
    // 파일을 병렬로 돌리면 하위 프로세스를 띄우는 케이스가 순차보다 3배 넘게 느려지기도 해서
    // 기본 5초로는 순차에서 2초쯤 걸리던 케이스가 떨어진다. 케이스에 따로 준 타임아웃은 그대로 쓴다
    testTimeout: 20_000,
    hookTimeout: 20_000,
    setupFiles: ['tests/env-setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'scripts/**/*.ts'],
      exclude: ['src/**/types.ts', 'src/index.ts'],
      reporter: ['text', 'json-summary', 'lcov'],
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['tests/**/*.test.ts'],
          exclude: [...configDefaults.exclude, CONTRACT],
        },
      },
      {
        extends: true,
        test: {
          // 하위 프로세스나 git, 훅 스크립트를 실제로 띄우는 테스트.
          // vitest 3.2는 maxWorkers를 프로젝트마다 못 줘서 unit과 같은 워커 풀에서 섞여 돈다.
          // groupOrder로 unit 뒤에 따로 돌리면 오래 걸리는 contract 파일이 끝에 몰려
          // CI test 단계가 222초에서 255~304초로 늘었다
          name: 'contract',
          include: [`tests/${CONTRACT}`],
        },
      },
    ],
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
});
