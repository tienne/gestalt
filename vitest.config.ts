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
          // 하위 프로세스나 git, 훅 스크립트를 실제로 띄우는 테스트. unit과 섞어 돌리면
          // CPU를 나눠 쓰느라 둘 다 느려져서 unit이 끝난 뒤에 따로 돈다.
          // vitest 3.2는 maxWorkers를 프로젝트마다 못 준다. singleFork로 순차로 돌리면
          // 네 배 넘게 느려지고 파일 사이에 프로세스 상태가 새서 groupOrder로만 떼어 둔다
          name: 'contract',
          include: [`tests/${CONTRACT}`],
          sequence: { groupOrder: 1 },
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
