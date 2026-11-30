import { defineConfig } from 'vitest/config';

// 이 패키지만 따로 돌릴 때 쓴다. 레포 루트의 `pnpm test`와 CI는 루트 vitest.config.ts가
// 이 테스트까지 함께 모아 돌리므로 unit과 contract 구분, 커버리지, 샤딩은 루트 설정을 따른다
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // process.chdir을 쓰는 테스트가 있어서 threads 대신 forks를 쓴다
    pool: 'forks',
    testTimeout: 20_000,
    hookTimeout: 20_000,
    setupFiles: ['tests/env-setup.ts'],
    include: ['tests/**/*.test.ts'],
  },
});
