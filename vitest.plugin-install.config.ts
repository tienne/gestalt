import { defineConfig } from 'vitest/config';
import sourceConfig from './vitest.config.js';

export default defineConfig({
  ...sourceConfig,
  test: {
    ...sourceConfig.test,
    // 펼친 projects가 남으면 각 프로젝트의 include가 아래 include를 덮어 일반 테스트가 돈다
    projects: undefined,
    // 루트가 워커 재사용을 켜 둬도 패키징 검사는 파일이 적어 얻는 게 없으니 파일마다 새로 띄운다
    poolOptions: { forks: { isolate: true } },
    include: ['tests/packaging/**/*.packaging.ts'],
  },
});
