# Nx 태스크 러너

이 레포는 npm 패키지 하나(`@tienne/gestalt`)다. 모노레포로 나눌 때 쓸 태스크 그래프와 로컬 캐시 기반으로 Nx를 얹었다. PR CI는 Nx의 프로젝트 그래프로 바뀐 영역만 검사해서 시간을 줄인다. Nx를 거치는 자리는 `pnpm gate`와 PR CI의 plan 잡 둘이다. plan 잡은 [PR CI의 affected](#pr-ci의-affected)에 있다.

## 구성

`nx` 24.x를 devDependency로만 넣었다. `@nx/*` 플러그인 패키지와 `nx.json`의 `plugins` 추론은 쓰지 않는다. `project.json`도 없다.

프로젝트는 루트 패키지(`@tienne/gestalt`)와 `packages/` 아래 워크스페이스 패키지 아홉(`@gestalt/core`, `@gestalt/design-system`, `@gestalt/engine`, `@gestalt/local-pr`, `@gestalt/peer`, `@gestalt/code-graph`, `@gestalt/conductor`, `@gestalt/viewer`, `@gestalt/device`)을 더해 열이고 태스크는 각 `package.json` 스크립트 그대로다. Nx가 스크립트마다 `nx:run-script` 타깃을 만든다. 타깃 이름은 스크립트 이름과 같고 프로젝트 이름을 붙이면 `@tienne/gestalt:build` 꼴이 된다.

설정은 전부 루트 `nx.json`에 있다. 루트 `package.json`에는 Nx가 이 패키지를 프로젝트로 알아보는 데 필요한 빈 선언만 넣었다.

```json
{
  "nx": {}
}
```

postbuild가 `package.json`을 `dist/`로 복사하기 때문에 `package.json`에 들어가는 변경을 이만큼으로 줄였다.

## gate가 도는 방식

`pnpm gate`는 아래 두 명령을 차례로 부른다. 검사 일곱 개는 Nx를 얹기 전과 같다.

```bash
tsx scripts/verify-gate-targets.ts
NX_LOAD_DOT_ENV_FILES=false FORCE_COLOR=0 GESTALT_TESTS_AT_ROOT=1 nx run-many -t typecheck verify:skill-confusion lint format:check build test test:plugin-install --nxBail --output-style=static
```

`package.json`에서는 둘을 `&&`로 이어 한 줄로 적는다. 앞 명령이 실패하면 Nx는 뜨지 않는다.

- 한 번에 최대 셋이 같이 돈다. `nx.json`의 `parallel: 3`이 정한다.
- test와 test:plugin-install은 build 뒤에 돈다(`dependsOn`). `dist/bin/gestalt.js`를 띄우는 테스트가 있어서다.
- 이 둘은 다른 태스크와 같이 돌지 않고 혼자 돈다(`parallelism: false`). 하위 프로세스를 띄우는 테스트와 시간에 민감한 테스트가 있어서다.
- gate의 test는 루트 프로젝트 하나가 `packages/*/tests`까지 한 번에 돈다. 패키지 test 타깃은 Nx가 부르지만 `GESTALT_TESTS_AT_ROOT=1`을 보고 테스트 없이 0으로 끝난다. 까닭은 [테스트를 루트에서 한 번에 도는 이유](#테스트를-루트에서-한-번에-도는-이유)에 있다.
- 로컬 gate의 test는 vitest 워커를 3개까지만 띄운다. CI에서는 줄이지 않는다. 다른 값으로 돌리려면 `VITEST_MAX_FORKS=5 pnpm gate`처럼 준다. 까닭은 [로컬 gate의 워커 수](#로컬-gate의-워커-수)에 있다.
- gate 밖에서 `pnpm exec nx run-many -t test`를 부르면 test는 프로젝트마다 따로 돈다. 패키지는 각자 `vitest.config.ts`로 자기 테스트만 돌고 루트는 Nx가 부를 때(`NX_TASK_TARGET_PROJECT`) `packages/*/tests`를 뺀다. 패키지 디렉토리에서 `pnpm test`를 불러도 그 패키지 테스트만 돈다. 패키지 `vitest.config.ts` 아홉 개는 설정을 직접 적지 않고 루트 `vitest.package.ts`의 `definePackageConfig()`를 부른다. 설정을 바꿀 때는 이 파일 하나만 고친다.
- Nx 없이 루트에서 `pnpm test`를 부르면(CI가 이렇게 돈다) 패키지 테스트까지 한 번에 돈다.
- `--nxBail`은 하나가 실패하면 아직 시작 안 한 태스크를 건너뛴다. 같이 돌던 태스크는 끝까지 돈다. 종료 코드는 0이 아니다.
- `--output-style=static`은 태스크가 끝날 때마다 출력을 한 덩어리로 찍는다. 그래서 test가 도는 몇 분 동안은 화면이 조용하다.

Nx는 `-t`에 적힌 타깃 중 `package.json`에 스크립트가 없는 것을 건너뛰고 0으로 끝난다. 스크립트 이름만 바꾸면 그 검사가 gate에서 소리 없이 빠진다. 그래서 `scripts/verify-gate-targets.ts`가 Nx보다 먼저 돌면서 `-t` 목록이 일곱 개 그대로인지, 타깃마다 스크립트가 있는지 확인하고 하나라도 어긋나면 종료 코드 1로 끝난다.

이 확인을 테스트에만 두지 않은 이유가 있다. 테스트는 test 타깃 안에서 돌아서 `test` 스크립트 이름이 바뀌면 Nx가 test 타깃을 건너뛸 때 같이 빠진다. `tests/unit/nx/gate-targets.test.ts`는 `verify-gate-targets.ts`의 검사 함수가 문제를 제대로 짚는지 확인한다. gate 문자열에서는 환경변수와 `--nxBail`이 있는지, 실패한 종료 코드를 덮어쓰는 `||`나 `;`, `|`가 없는지를 본다. `nx.json`에서는 `cacheDirectory`와 원격 캐시 차단, 타깃별 캐시 여부, 테스트 타깃이 build에 의존하는지를 본다.

`nx run-many`는 gate 문자열의 마지막 명령으로 둔다. `pnpm gate --skip-nx-cache`처럼 뒤에 붙인 인자가 마지막 명령으로 가기 때문이다.

명령 앞의 환경변수 둘은 Nx가 태스크 환경에 넣는 값을 막는다. `NX_LOAD_DOT_ENV_FILES`는 [.env 로딩](#env-로딩)에서, `FORCE_COLOR`는 [색상](#색상)에서 설명한다.

## 테스트를 루트에서 한 번에 도는 이유

test 타깃은 `parallelism: false`라 다른 태스크와 같이 돌지 않는다. 프로젝트가 여럿이면 test 타깃끼리도 하나씩 차례로 돈다. 이 설정은 Nx를 얹을 때(6d520d1e) 하위 프로세스를 띄우는 테스트와 시간에 민감한 테스트를 지키려고 넣었다. vitest는 기본으로 실행 한 번마다 CPU 수에 가깝게 워커를 띄우므로 test 타깃 둘이 겹치면 워커가 두 배로 뜬다. lint나 build와 겹쳐도 CPU를 나눠 쓴다. 그러면 잠금을 2초 기다리는 conductor 저장소 테스트처럼 시간 제한이 있는 케이스가 떨어진다.

기능 그룹 넷(local-pr, peer, code-graph, conductor)을 패키지로 떼고 나니 패키지마다 vitest가 따로 떠서 차례로 돌았다. 패키지 하나가 도는 동안은 그 패키지의 몇 안 되는 파일만 워커를 쓰고 나머지 코어는 논다. 같은 기계에서 `pnpm exec nx run-many -t test`(build는 캐시)를 잰 값이다.

| 때 | test 단계 |
|---|---|
| 분리 전(core, engine만 패키지) | 171초 |
| 기능 그룹 넷 분리 뒤, 패키지마다 따로 | 160초, 151초 |
| 루트 vitest 한 번(`GESTALT_TESTS_AT_ROOT=1`) | 99초 |

분리 전 값은 다른 때에 재서 기계 부하가 달랐다. 같은 때에 잰 뒤의 두 줄을 비교하면 패키지마다 따로 도는 쪽이 50~60초 더 걸린다. Nx 없이 루트에서 `pnpm test`를 한 번 부르면 97초였다.

- 패키지 test 타깃만 `parallelism`을 켠다. vitest 여럿이 같이 떠서 워커가 CPU 수의 몇 배가 된다. `parallelism: false`를 둔 까닭을 그대로 깨므로 고르지 않았다.
- gate에서는 루트 vitest 한 번이 패키지 테스트까지 돈다. 워커 풀이 하나라 겹치는 일이 없고 test가 혼자 도는 것도 그대로다. 이 길을 골랐다.

gate 스크립트가 `GESTALT_TESTS_AT_ROOT=1`을 넣으면 루트 `vitest.config.ts`는 Nx가 불렀어도 `packages/*/tests`를 포함하고 패키지 `vitest.config.ts`는 테스트 목록을 비워 `passWithNoTests`로 끝난다. 이 값은 test 타깃에만 쓰이고 test:plugin-install은 자기 설정을 쓴다. CI는 이 값 없이 루트 `pnpm run test`를 부르고 거기서는 원래도 패키지 테스트를 함께 돌았으므로 달라진 게 없다. gate 문자열에 이 값이 있는지는 `tests/unit/nx/gate-targets.test.ts`가 본다.

## 로컬 gate의 워커 수

다른 세션이 같이 도는 컴퓨터에서 vitest 기본값(코어 수 - 1)으로 gate를 돌리면 하위 프로세스를 띄우는 테스트가 시간 초과로 떨어졌다. 그래서 루트 `vitest.config.ts`가 로컬 gate에서만 워커를 3개로 줄인다. 아래 표는 코어 10개짜리 맥에서 다른 작업이 도는 채로 잰 값이다. 다른 gate와 겹친 측정은 뺐다. 다만 워커 3개로 잰 676초짜리는 끝의 76초만 겹쳐서 남겼다. 표에는 `tests/env-setup.ts`를 고치기 전과 후의 값이 섞여 있다. 이 수정으로 테스트 사이마다 이벤트 루프가 돈다.

| 워커 | gate 시간과 결과 | 실행 중 load 중앙값 |
|---|---|---|
| 기본값(9개) | 674초 실패, 647초 실패 | 190, 169 |
| 5개 | 451초 통과, 781초 실패 | 71, 133 |
| 4개 | 496초 통과, 466초 통과, 788초 실패 | 88, 85, 166 |
| 3개 | 676초 통과, 526초 통과, 514초 통과, 628초 통과 | 101, 66, 39, 84 |

- load가 실행마다 달라서 워커 수만의 효과는 아니다. 3개가 통과한 때는 5개와 4개가 실패한 때보다 load가 낮았다. 3개도 다른 전체 테스트와 겹친 때에는 한 번 실패했다.
- 아무것도 안 도는 컴퓨터에서는 재지 못했다. 한가하면 `VITEST_MAX_FORKS`로 늘려 돌려 볼 수 있다.
- 코어 수에 비례하는 값 대신 고정 숫자를 쓴다. 코어 10개에서만 재서 비율을 정할 근거가 없다. 코어가 적으면 vitest 기본값을 넘지 않게 맞춘다.
- `CI`가 있으면 줄이지 않는다. `release.yml`의 `pnpm gate`는 전과 같이 돈다. `pnpm test`, `pnpm test:related`도 그대로다. 이 조건은 `tests/unit/nx/gate-workers.test.ts`가 본다.

## PR CI의 affected

PR(`pull_request`)의 CI는 먼저 plan 잡이 `scripts/ci-plan.ts plan`을 돌아 전체(full)와 일부(affected) 중 하나를 고른다. main push와 nightly의 matrix-full, release.yml의 `pnpm gate`는 plan과 상관없이 전체를 돈다.

### 전체를 도는 경우

판단이 애매하면 전체를 돈다. 아래 중 하나라도 맞으면 전체다.

- 바뀐 파일 중에 아래 affected 분류에 안 드는 파일이 있다. lockfile, `package.json`, `nx.json`, `tsconfig*.json`, vitest와 eslint, prettier 설정, `.github/`, `scripts/`, `schemas/`, `hooks/`, plugin의 md가 아닌 파일, 테스트 fixture, `tests/env-setup.ts`가 여기 든다.
- 지워지거나 옮겨진 파일이 있다. 그 파일을 쓰던 쪽을 import 그래프로 못 찾는다.
- `nx show projects --affected`에 `@gestalt/core`나 `@gestalt/engine`이 있다. 거의 모든 패키지가 의존 프로젝트로 따라 잡혀서 일부만 고를 이득이 없다.
- 바뀐 파일이나 affected 프로젝트, 테스트 목록을 구하다 명령이 실패했다. plan 잡이 실패하면 뒤 잡이 전부 건너뛰므로 실패 대신 전체 계획을 낸다.

전체일 때는 테스트를 러너 두 대로 나눠 커버리지와 함께 돌고 test-report가 합친다. native 잡의 macOS 칸은 전체여도 [따로 정한다](#native-잡의-macos-칸).

### affected일 때 도는 것

바뀐 파일은 소스(`src/`, `packages/*/src/`, `bin/`, `benchmarks/`의 코드), 테스트 코드(`tests/`, `packages/*/tests/`), 문서(`docs/`, 루트와 `src/`, `packages/*/src/`의 md, `changelog.d/` 바로 아래 md), plugin md, 생성 에이전트(`agents/`의 md)로 나눈다.

| 잡 | affected에서 |
|---|---|
| check | typecheck는 소스가 바뀔 때만 전체로 돈다(tsc는 프로그램 전체를 봐야 한다). lint와 format:check는 바뀐 파일만 본다. verify:skill-confusion과 build, test:plugin-install은 늘 돈다. build의 postbuild가 plugin과 docs의 md를 verify:*로, `changelog.d/` 조각의 형식을 verify:changelog로 검사하므로 md만 바뀌어도 이 검사는 그대로 걸린다 |
| test | 아래 방식으로 고른 테스트만 커버리지 없이 돈다. 고른 파일이 200개(`SHARD_THRESHOLD`) 이하면 러너 한 대로 돌고 test-report를 건너뛴다. 고른 테스트가 없으면 잡을 건너뛴다 |
| native | ubuntu 칸은 소스가 바뀔 때만 돈다. macOS 두 칸은 [아래 기준](#native-잡의-macos-칸)으로 정한다 |

테스트는 이렇게 고른다.

1. `nx show projects --affected`가 고른 패키지의 `packages/<이름>/tests` 전부. 의존 프로젝트까지 들어간다.
2. 바뀐 코드에서 vitest가 import 그래프를 따라 고른 테스트(`vitest related`와 같은 계산).
3. 바뀐 파일의 경로나 이름을 본문에 적은 테스트. md를 경로 문자열로 읽는 테스트는 import 그래프에 안 걸려서 이렇게 찾는다. md면 맨 위 디렉토리 이름(`docs/`, `'plugin'`)을 적은 테스트도 고른다.
4. 소스가 바뀌면 `dist/bin`을 띄우는 테스트(`bin/gestalt`, `gestalt-hook`을 적었거나 `tests/helpers/cli.ts`를 import하는 테스트). plugin md가 바뀌면 `pnpm test:related`와 같은 스킬, 에이전트 테스트 디렉토리.
5. `git ls-files`로 레포 파일 전체를 훑는 테스트(사내 이름 금지 검사 등). 늘 돈다.

일부만 돌므로 affected PR에는 커버리지 코멘트가 안 붙는다. 일부로 잰 커버리지는 실제보다 낮게 나와서 일부러 뺐다.

### native 잡의 macOS 칸

GitHub가 macOS 러너를 제때 못 주면 코드와 상관없이 잡이 실패한다. 2026-12-15부터 23일까지 끝난 CI 58번 가운데 16번이 첫 시도에 이 까닭으로 실패했다. 그래서 PR에서는 네이티브 모듈이 깨질 수 있는 변경일 때만 macOS 두 칸(Node 22, 24)을 돈다. 전체인지 일부인지와는 따로 판정한다. 네이티브 모듈을 쓰지 않는 core, engine 소스만 바뀐 PR은 전체를 돌지만 macOS 칸은 안 돈다.

아래 중 하나라도 바뀌면 돈다. 기준은 `scripts/ci-plan.ts`의 `macosReasons`에 있고 걸린 까닭은 plan 잡 로그의 `macosReasons`에 남는다.

- 의존성: `pnpm-lock.yaml`, 모든 `package.json`, `pnpm-workspace.yaml`, `.npmrc`, `.pnpmfile.cjs`, `patches/`
- Node 버전: `.nvmrc`, `.node-version`, `.tool-versions`
- 네이티브 모듈을 쓰는 코드: `NATIVE_PACKAGES`에 적힌 패키지(better-sqlite3, node-pty, onnxruntime-node, sharp, esbuild, @huggingface/transformers)를 import하는 코드다. better-sqlite3를 여는 `core/sqlite.ts`를 import해도 해당한다. 바뀌기 전과 뒤 내용을 모두 보고 한쪽에만 있어도 돈다. 지운 파일도 본다. @huggingface/transformers는 onnxruntime-node와 sharp를 불러와서 넣었다
- native 잡이 돌리는 테스트와 그 설정: `tests/native/`, `tests/env-setup.ts`, `vitest.config.ts`
- CI 설정과 계획 스크립트: `.github/`, `scripts/ci-plan.ts`, `scripts/changed-files.ts`, `scripts/lib/cli-entry.ts`

바뀐 파일을 못 찾았거나 파일 내용을 못 읽었거나 계획 계산이 실패하면 macOS도 돈다.

macOS 전체 테스트는 nightly의 matrix-full만 돈다. 예약은 한국 시간 새벽 3시인데 GitHub 사정으로 몇 시간 늦게 시작할 때가 많다. main push의 matrix-full은 ubuntu에서 Node 22와 24만 돈다. 그래서 PR에서 안 돈 macOS 문제는 머지 직후가 아니라 다음 nightly에서 드러난다. release.yml도 ubuntu에서만 돌기 때문에 nightly 전에 배포하면 그 문제가 배포판에 들어갈 수 있다.

### Nx가 패키지를 가르는 방식

`nx show projects --affected`는 바뀐 파일이 어느 프로젝트 디렉토리에 있는지와 그 프로젝트의 타깃 입력에 걸리는지를 함께 본다. `default`가 `{workspaceRoot}/**/*`이던 때는 test 타깃 입력이 레포 전체라 문서 한 줄만 고쳐도 패키지 여덟이 다 affected로 잡혔다. 그래서 `default`를 `{projectRoot}/**/*`로 좁혔다. 루트 프로젝트는 프로젝트 디렉토리가 레포 전체라 입력이 그대로다.

계획만 미리 보려면 파일 목록을 넘긴다.

```bash
pnpm exec tsx scripts/ci-plan.ts plan --files packages/viewer/src/digest/blocks.ts
pnpm exec tsx scripts/ci-plan.ts plan --base origin/main --head HEAD
```

## 캐시

캐시 대상은 typecheck, lint, format:check, verify:skill-confusion, build 다섯이다. test와 test:plugin-install은 하위 프로세스와 git, 시간에 기대는 테스트가 있어 캐시하지 않고 매번 돈다.

캐시에서 온 태스크는 로그의 `> nx run @tienne/gestalt:<타깃>` 줄 끝에 `[local cache]`나 `[existing outputs match the cache, left as is]`가 붙는다.

build가 캐시에 맞으면 `dist/`가 없어도 캐시에서 복원된다. postbuild가 만든 `dist/plugin`, `dist/schemas`, `dist/package.json`도 함께 돌아온다.

캐시는 `.nx/cache`에, 그래프 계산 결과는 `.nx/workspace-data`에 쌓인다. `.nx/`는 `.gitignore`와 `eslint.config.js`의 `ignores`에 들어 있다.

캐시 위치는 `nx.json`의 `cacheDirectory`가 정한다. 이 값이 없으면 Nx 24는 캐시를 홈 디렉토리의 `~/.nx/` 아래에 두고 같은 리모트를 쓰는 체크아웃과 워크트리가 전부 그 캐시를 같이 쓴다. 그러면 입력이 빠진 타깃이 있을 때 한 워크트리에서 만든 캐시가 다른 워크트리의 검사까지 통과시킨다. 그래서 체크아웃마다 따로 두게 했다.

## 캐시 지우는 법

```bash
pnpm exec nx reset          # 캐시와 workspace-data를 지운다
rm -rf .nx/cache            # 캐시만 지운다
pnpm gate --skip-nx-cache   # 이번 한 번만 캐시 없이 돈다
```

## 타깃별 입력

입력은 `nx.json`의 `namedInputs`에 이름을 붙여 두고 `targetDefaults`에서 타깃마다 골라 쓴다. 아래 두 표는 `nx.json`을 옮긴 것이다. 둘이 다르면 `nx.json`이 맞다. 표의 이름과 캐시 여부가 `nx.json`과 갈리면 `tests/unit/nx/doc-tables.test.ts`가 실패한다.

| 이름 | 가리키는 것 |
|---|---|
| `default` | 프로젝트 디렉토리 전체 (`{projectRoot}/**/*`). 루트 프로젝트는 레포 전체다 |
| `sharedGlobals` | `package.json`, `pnpm-lock.yaml`, `node --version` 출력 |
| `tsConfig` | `tsconfig.json`, `tsconfig.build.json`, `packages/*/tsconfig.json` |
| `source` | `src/`, `packages/*/src/`, `bin/`, `benchmarks/` |
| `scripts` | `scripts/` |
| `tests` | `tests/`, `packages/*/tests/` |
| `pluginAssets` | `plugin/` |
| `schemas` | `schemas/` |
| `nativeSources` | `packages/device/native/` |
| `generatedAgents` | 루트 `agents/` |
| `docs` | `docs/`, 루트 `README.md`, `README.ko.md`, `CLAUDE.md`, `CHANGELOG.md` |
| `allCode` | 레포 전체의 `js`, `mjs`, `cjs`, `jsx`, `ts`, `mts`, `cts`, `tsx` 파일 |
| `lintConfig` | `eslint.config.js` |
| `testConfig` | `vitest.config.ts`, `packages/*/vitest.config.ts`, `vitest.package.ts`, `vitest.plugin-install.config.ts` |
| `formatConfig` | `.prettierrc.json`, `.prettierignore`, `.editorconfig` |

| 타깃 | 캐시 | 입력 | outputs | dependsOn |
|---|---|---|---|---|
| typecheck | 켬 | `source`, `scripts`, `tsConfig`, `sharedGlobals` | 없음 | 없음 |
| lint | 켬 | `allCode`, `lintConfig`, `tsConfig`, `sharedGlobals` | 없음 | 없음 |
| format:check | 켬 | `source`, `scripts`, `tests`, `formatConfig`, `sharedGlobals` | 없음 | 없음 |
| verify:skill-confusion | 켬 | `source`, `scripts`, `plugin/skills/`, `tests/fixtures/skill-routing-prompts.json`, `tsConfig`, `sharedGlobals` | 없음 | 없음 |
| build | 켬 | `source`, `scripts`, `tests`, `pluginAssets`, `schemas`, `nativeSources`, `generatedAgents`, `docs`, `lintConfig`, `eslint-rules/`, `changelog.d/`, `tsConfig`, `sharedGlobals` | `dist/` | 없음 |
| test | 끔 | `default`, `testConfig`, `sharedGlobals` | 없음 | build |
| test:plugin-install | 끔 | `default`, `testConfig`, `sharedGlobals` | 없음 | build |

build 입력이 넓은 건 postbuild 때문이다. postbuild는 `plugin/`과 `schemas/`, `packages/device/native/`, `package.json`을 `dist/`로 복사한 뒤 verify:plugin, verify:rules, verify:rule-overlap, verify:output-style, verify:routing, verify:agents, verify:design-tokens, verify:design-hardcode, verify:silent-catch, verify:lint-hygiene, verify:changelog, verify:skill-size, verify:write-guard, verify:device-artifacts를 돈다. 이 스크립트들이 `plugin/`과 `docs/`의 md, 루트 `README.md`, `README.ko.md`, `CLAUDE.md`, `CHANGELOG.md`, `src/`와 `packages/*/src/`, `scripts/`, `tests/`의 ts, 루트 `agents/`, `eslint.config.js`와 `eslint-rules/`, `changelog.d/`를 읽는다. 끝에 도는 verify:device-artifacts는 완성된 `dist/`와 `package.json`의 `files`가 싣는 나머지를 다 읽는다. 그래서 문서만 고쳐도 build 캐시가 갈린다.

`lintConfig`와 `testConfig`가 가리키는 파일은 `allCode`와 `default`의 글롭에도 걸린다. 설정 파일이 입력이라는 게 `nx.json`에서 바로 보이게 이름을 따로 붙였다.

typecheck와 build는 src가 import하는 `benchmarks/`의 ts도 읽는다. `source`에 `benchmarks/`가 들어 있는 이유다.

위 표는 루트 프로젝트 몫이다. `packages/*`의 typecheck는 그 패키지 `src`만 검사하므로 각 `package.json`의 `nx.targets.typecheck.inputs`에서 입력을 좁힌다. 자기 `src`와 `tsconfig.json`, `package.json`, 루트 `tsconfig.json`, `sharedGlobals`를 보고 import하는 core와 design-system, engine의 `src`와 `package.json`을 더 본다. 그래서 루트 `src`만 고치면 패키지 typecheck는 캐시에서 나오고 core를 고치면 전부 다시 돈다.

Nx가 알아서 처리하는 것도 있다.

- `.gitignore`에 걸린 파일은 입력에서 뺀다.
- `.gitignore`와 `nx.json`은 모든 타깃 입력에 넣는다.
- `sharedGlobals`의 `node --version` 덕에 Node 판이 바뀌면 캐시가 갈린다.

## 입력을 고칠 때

입력이 빠지면 고친 파일이 있어도 캐시가 통과시켜 버린다. postbuild에 검사를 더하거나 verify 스크립트가 읽는 경로가 늘면 `nx.json`의 build 입력도 같이 고친다. postbuild가 `cp`로 복사하는 경로가 build 입력에 드는지는 `tests/unit/nx/gate-targets.test.ts`가 본다. verify 스크립트가 읽는 경로는 테스트가 못 보므로 손으로 맞춘다.

파일이 아닌 입력은 Nx가 못 본다. verify:design-hardcode가 비교하는 기준 ref의 기록(`origin/main`이나 PR base 브랜치의 `scripts/design-hardcode-ratchet.json`)은 Nx 입력이 아니다. 기준 ref를 읽는 verify:design-tokens, verify:silent-catch, verify:lint-hygiene, verify:skill-size와 기준 ref의 플러그인 버전을 읽는 verify:write-guard도 마찬가지다. 그래서 build 캐시에 맞으면 기준 ref만 바뀐 경우를 못 본다. `origin/main`만 앞서 나간 뒤에 로컬에서 다시 보려면 `pnpm verify:write-guard`처럼 그 검사를 직접 부르거나 `pnpm gate --skip-nx-cache`를 쓴다. PR CI는 `pnpm gate`를 안 부르고 Nx 캐시도 안 쓴다([그대로인 것](#그대로인-것)). build는 affected일 때도 늘 돌아서 PR CI에서는 이 비교가 매번 돈다.

Nx가 잡은 입력 파일 목록은 아래 명령으로 본다.

```bash
pnpm exec nx show target inputs @tienne/gestalt:build
```

## 데몬

끈다(`useDaemonProcess: false`). 근거는 이렇다.

- 데몬은 워크스페이스 루트마다 하나씩 뜬다. 이 레포는 워크트리를 여러 개 쓰는데 워크트리마다 약 156MB짜리 프로세스가 남는다.
- 프로젝트가 몇 안 돼서 그래프 계산이 싸다.
- `nx show projects`로 재 보니 데몬을 끄면 0.75~0.79초, 켜면 0.35~0.76초였다(nx 24.1.0). 줄어드는 시간이 호출당 0.4초 안쪽인데 `pnpm gate`는 분 단위로 돈다.

## .env 로딩

Nx는 기본으로 루트의 `.env`, `.env.local`, `.env.<타깃>`을 태스크 환경변수로 넣는다. 이 레포는 `packages/core/src/core/config.ts`가 `.env`만 직접 읽는다. Nx가 `.env.local`까지 넣으면 API 키가 있느냐에 따라 Passthrough가 갈리는 테스트가 `pnpm gate`에서만 다르게 돌 수 있다. 그래서 gate 스크립트에서 `NX_LOAD_DOT_ENV_FILES=false`로 껐다.

`nx.json`에는 이 옵션 자리가 없어 스크립트 앞에 둔다. `pnpm exec nx run`처럼 Nx를 직접 부를 때는 이 값이 안 붙는다.

## 색상

Nx는 `FORCE_COLOR`가 비어 있으면 태스크에 `FORCE_COLOR=true`를 넣는다. 이 값은 테스트가 띄우는 하위 프로세스까지 내려간다. 그러면 Node가 `console.log(42)` 같은 출력에 색상 코드를 붙여서 CLI의 stdout을 글자 그대로 비교하는 테스트가 깨진다(`tests/unit/review-loop/cli.contract.test.ts`).

Nx에는 이 변수를 아예 안 넣게 하는 옵션이 없다. 그래서 gate 스크립트에서 `FORCE_COLOR=0`을 준다. Nx는 직접 준 값을 그대로 내려보낸다. `pnpm gate`의 출력에는 색이 안 붙는다.

## Nx Cloud와 사용 통계

Nx Cloud와 원격 캐시는 쓰지 않는다. `nx.json`에 `neverConnectToCloud: true`를 두었고 `nxCloudId`는 없다.

`analytics: false`도 둔다. 이 값이 없으면 대화형 터미널에서 Nx가 사용 통계 동의를 묻고 답을 `nx.json`에 써넣는다.

## 그대로인 것

- CI(`.github/workflows/ci.yml`)는 `pnpm gate`를 안 부르고 스크립트를 직접 부른다. Nx 캐시를 안 쓴다. PR에서 무엇을 돌지 정할 때만 `nx show projects --affected`를 부른다.
- 릴리스 워크플로(`.github/workflows/release.yml`)는 `pnpm gate`를 부르므로 Nx를 거친다. 러너에는 `.nx/cache`가 없어 전부 실제로 돈다.
- `pnpm gate:fast`와 `pnpm test:related`는 Nx를 안 거치고 전과 같다. gate:fast의 캐시 위치도 `node_modules/.cache/gate-fast` 그대로다.
- `pnpm typecheck`, `pnpm build`처럼 스크립트를 직접 부르면 Nx 캐시를 안 쓴다.
- npm 배포물의 파일 목록은 그대로다. `nx.json`과 `.nx/`는 `package.json`의 `files`에 없다.

캐시를 쓰며 타깃 하나만 돌리려면 Nx를 직접 부른다.

```bash
pnpm exec nx run @tienne/gestalt:build
pnpm exec nx run-many -t build
```

## 정기 audit

`pnpm verify:audit`은 `pnpm audit --prod`의 high 이상 권고를 `scripts/audit-allowlist.json`과 대조한다. 레지스트리를 조회하므로 `pnpm gate`와 postbuild, `pnpm test:related`, `pnpm gate:fast`, PR CI에는 넣지 않았다. 레지스트리가 죽었거나 새 권고가 올라왔을 때 상관없는 PR이 막히면 안 되기 때문이다. 대신 `.github/workflows/audit.yml`이 하루 한 번 돌고 Actions 화면에서 손으로도 돌릴 수 있다. 레지스트리 조회가 실패하면 통과가 아니라 실패로 끝난다.

실패하면 먼저 의존성을 패치된 버전으로 올린다. 패치된 버전이 없을 때만 예외 목록에 넣는다. 예외는 `scripts/audit-allowlist.json`에만 적는다. pnpm의 `auditConfig`에 적은 권고는 audit 결과에서 빠져 이유 없이 넘어가므로 그 설정이 있으면 검사가 실패한다.

```json
[
  {
    "id": "GHSA-xxxx-xxxx-xxxx",
    "package": "패키지 이름",
    "reason": "패치가 없고 이 레포에서는 그 기능을 부르지 않는다"
  }
]
```

`id`와 `package`는 실패 메시지에 나온 값을 그대로 옮긴다. 이유가 비었거나 패치된 버전이 나왔거나 권고가 더는 보고되지 않으면 그 예외 때문에 다시 실패한다. 이유가 빈 항목에는 이유를 적는다. 패치가 나왔거나 더는 보고되지 않는 항목은 지운다.

의존성 갱신 PR은 `.github/dependabot.yml`에 따라 Dependabot이 npm과 github-actions를 한 주에 한 번 확인해 올린다.

## 범위 밖

원격 캐시(Nx Cloud)는 쓰지 않는다. CI 러너에는 `.nx/cache`가 없어서 `nx affected -t ...`로 타깃을 돌려도 캐시 덕을 못 본다.
