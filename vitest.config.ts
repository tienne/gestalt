import { configDefaults, defineConfig } from 'vitest/config';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { resolve } from 'path';
import ts from 'typescript';

const CONTRACT = '**/*.contract.test.ts';

// 오르카 플러그인의 tsconfig는 오르카가 로컬에만 만드는 .orca/types를 extends해서 CI 체크아웃에는 그 파일이 없다.
// 루트 테스트가 플러그인 소스를 import하면 vite가 그 tsconfig를 읽다 멈추므로 이 디렉토리만 tsconfig 없이 타입을 걷어낸다
const ORCA_PLUGIN_SRC = /[\\/]orca-plugin[\\/]src[\\/][^?]*\.ts$/;

// 워크스페이스 패키지 테스트도 여기서 함께 모아 CI 샤딩과 커버리지, test:related가 한 번에 본다.
// pnpm gate도 GESTALT_TESTS_AT_ROOT=1을 넣어 여기서 한 번에 돌고 패키지 test 타깃은 빈 채로 끝난다.
// 패키지마다 vitest를 따로 띄우면 Nx가 test 타깃을 하나씩 차례로 돌려서 gate가 1분쯤 늘었다(docs/nx.md).
// gate 밖에서 nx run-many -t test를 부르면 패키지 몫은 패키지 타깃이 돌므로 루트 몫에서는 뺀다
const ROOT_PROJECT = (
  JSON.parse(readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8')) as { name: string }
).name;
const RUN_BY_NX_FOR_ROOT = process.env['NX_TASK_TARGET_PROJECT'] === ROOT_PROJECT;
const TESTS_AT_ROOT = process.env['GESTALT_TESTS_AT_ROOT'] === '1';
const TEST_ROOTS =
  RUN_BY_NX_FOR_ROOT && !TESTS_AT_ROOT ? ['tests'] : ['tests', 'packages/*/tests'];

// 다른 세션과 CPU를 나눠 쓰는 컴퓨터에서 기본값(코어 수 - 1)으로 돌면 하위 프로세스를 띄우는 테스트가 시간 초과로 떨어진다.
// 그래서 로컬 gate만 워커를 줄인다. release.yml의 gate는 러너를 혼자 써서 CI면 안 줄인다.
// VITEST_MAX_FORKS를 주면 vitest가 이 값 대신 그 값을 쓴다. 잰 값은 docs/nx.md에 있다
const LOCAL_GATE_MAX_FORKS = 3;
const LOCAL_GATE_FORKS =
  TESTS_AT_ROOT && !process.env['CI']
    ? { maxForks: Math.min(LOCAL_GATE_MAX_FORKS, Math.max(availableParallelism() - 1, 1)) }
    : {};

// 루트에서 끈 isolate가 프로젝트에도 그대로 내려가서 프로젝트마다 다시 켠다. 여기 값은 프로세스 재사용과 상관없고
// 워커가 파일마다 모듈 캐시와 vi.mock을 비우는 데만 쓰인다. 끄면 앞 파일의 mock과 모듈 상태가 다음 파일로 넘어간다
const RESET_MODULES_PER_FILE = { forks: { isolate: true } };

// 한 프로세스에서 같은 모듈을 파일마다 다시 읽으면 v8 커버리지가 뒤 파일 몫을 일부 놓쳐 전체가 2%p쯤 낮게 나온다.
// 커버리지를 켤 때는 재사용으로 줄어드는 시간도 8%뿐이라 파일마다 프로세스를 새로 띄운다
const COVERAGE = process.argv.some(
  (arg) => arg === '--coverage' || arg.startsWith('--coverage.enabled'),
);

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // process.chdir을 쓰는 테스트가 있어서 threads 대신 프로세스를 따로 띄우는 forks를 쓴다
    pool: 'forks',
    fileParallelism: true,
    // 파일마다 프로세스를 새로 띄우지 않고 워커를 재사용한다. unit만 돌면 시간이 절반 가까이 준다.
    // vitest 3.2는 이 값을 루트에서만 읽어서 모든 프로젝트가 같이 재사용한다
    poolOptions: { forks: { isolate: COVERAGE, ...LOCAL_GATE_FORKS } },
    // 파일을 병렬로 돌리면 하위 프로세스를 띄우는 케이스가 순차보다 3배 넘게 느려지기도 해서
    // 기본 5초로는 순차에서 2초쯤 걸리던 케이스가 떨어진다. 케이스에 따로 준 타임아웃은 그대로 쓴다
    testTimeout: 20_000,
    hookTimeout: 20_000,
    setupFiles: ['tests/env-setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'packages/*/src/**/*.ts', 'scripts/**/*.ts'],
      exclude: ['src/**/types.ts', 'packages/*/src/**/types.ts', 'src/index.ts'],
      reporter: ['text', 'json-summary', 'lcov'],
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          poolOptions: RESET_MODULES_PER_FILE,
          include: TEST_ROOTS.map((dir) => `${dir}/**/*.test.ts`),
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
          poolOptions: RESET_MODULES_PER_FILE,
          include: TEST_ROOTS.map((dir) => `${dir}/${CONTRACT}`),
        },
      },
    ],
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  esbuild: { exclude: [/\.js$/, ORCA_PLUGIN_SRC] },
  plugins: [
    {
      name: 'orca-plugin-without-tsconfig',
      enforce: 'pre',
      transform(code, id) {
        if (!ORCA_PLUGIN_SRC.test(id)) return null;
        const out = ts.transpileModule(code, {
          fileName: id,
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            sourceMap: true,
          },
        });
        return {
          code: out.outputText.replace(/\n\/\/# sourceMappingURL=.*$/, ''),
          map: out.sourceMapText ?? null,
        };
      },
    },
  ],
});
