# 모듈 경계

소스 최상위 디렉토리를 패키지 단위(그룹)로 묶고 묶음 사이 import 방향을 lint로 막는다. 경계를 먼저 지켜 두면 그룹을 `packages/` 아래로 옮기기만 해도 패키지가 나뉜다. 지금은 core, design-system, engine, code-graph, conductor, peer, local-pr, viewer, device 그룹을 같은 이름의 `packages/<그룹>`으로 떼어냈고 apps만 루트 `src`에 있다.

## 그룹

| 그룹          | 층  | 디렉토리                                                                                                                                     |
| ------------- | --- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| core          | 0   | `packages/core/src` 아래 core, utils, events, resilience, llm, memory, registry, gestalt                                                     |
| design-system | 1   | `packages/design-system/src` 아래 theme, visual, ui                                                                                          |
| engine        | 2   | `packages/engine/src` 아래 interview, spec, execute, agent, skills, review, review-loop, ship, humanize, explain, harness-review, agent-sync |
| code-graph    | 3   | `packages/code-graph/src` 아래 code-graph, knowledge-base, graph-viz, structure                                                              |
| conductor     | 3   | `packages/conductor/src` 아래 conductor, conductor-web                                                                                       |
| peer          | 3   | `packages/peer/src` 아래 peer                                                                                                                |
| local-pr      | 3   | `packages/local-pr/src` 아래 local-pr, local-pr-web                                                                                          |
| viewer        | 3   | `packages/viewer/src` 아래 digest, lens, visual-system, architecture, research, blick, explain-view, onboarding, shared                      |
| device        | 3   | `packages/device/src` 아래 device                                                                                                            |
| apps          | 4   | cli, mcp, `src/index.ts`                                                                                                                     |

apps는 루트 `src` 아래 디렉토리다. graph-viz는 코드 그래프를 그리는 뷰어라 code-graph 그룹에 넣었다. `bin/`은 `src` 밖이라 규칙이 보지 않지만 apps처럼 아무 그룹이나 import해도 된다.

## 방향

```
core ← design-system ← engine ← 기능 그룹(code-graph, conductor, peer, local-pr, viewer, device) ← apps
```

- 층이 낮은 그룹만 import할 수 있다. engine이 code-graph를 부르거나 core가 engine을 부르면 걸린다.
- 같은 층의 기능 그룹끼리는 서로 import하지 않는다. conductor가 local-pr을 부르면 걸린다.
- 같은 그룹 안에서는 디렉토리끼리 자유롭게 import한다.
- design-system은 테마 토큰(theme)과 공통 시각화 렌더러(visual), 세 화면이 같이 쓰는 일반 UI(ui)다. 화면을 그리는 기능 그룹 다섯(code-graph, conductor, peer, local-pr, viewer)이 다 같이 쓰므로 기능 그룹보다 아래에 둔다. engine과 apps도 필요하면 부를 수 있게 engine보다 아래 층이다. core는 design-system을 모른다.

## 떼어낸 패키지

아래 아홉은 pnpm 워크스페이스 패키지이고 전부 private이다. npm에는 따로 안 나가고 `@tienne/gestalt` 하나에 함께 실린다.

| 패키지                   | 이름                     | 접두어            | 루트 `imports`                   |
| ------------------------ | ------------------------ | ----------------- | -------------------------------- |
| `packages/core`          | `@gestalt/core`          | `#core/`          | `./packages/core/src/*`          |
| `packages/design-system` | `@gestalt/design-system` | `#design-system/` | `./packages/design-system/src/*` |
| `packages/engine`        | `@gestalt/engine`        | `#engine/`        | `./packages/engine/src/*`        |
| `packages/local-pr`      | `@gestalt/local-pr`      | `#local-pr/`      | `./packages/local-pr/src/*`      |
| `packages/peer`          | `@gestalt/peer`          | `#peer/`          | `./packages/peer/src/*`          |
| `packages/code-graph`    | `@gestalt/code-graph`    | `#code-graph/`    | `./packages/code-graph/src/*`    |
| `packages/conductor`     | `@gestalt/conductor`     | `#conductor/`     | `./packages/conductor/src/*`     |
| `packages/viewer`        | `@gestalt/viewer`        | `#viewer/`        | `./packages/viewer/src/*`        |
| `packages/device`        | `@gestalt/device`        | `#device/`        | `./packages/device/src/*`        |

- 패키지 밖에서는 접두어로 부른다. `import { getVersion } from '#core/core/version.js'`처럼 쓴다. 루트 `package.json`의 `imports`가 접두어를 위 표의 경로로 잇는다.
- 패키지 밖에서 `../packages/core/src/...` 같은 상대 경로로 부르면 lint에 걸린다. 패키지 `src` 안에서는 지금처럼 상대 경로를 쓴다. 패키지 `tests`는 `../src/...` 대신 접두어로 부른다. 그래서 패키지마다 자기 접두어를 `./src/*`로 잇는 매핑을 `imports`에 둔다(core는 `#core/*`, peer는 `#peer/*`).
- engine과 기능 그룹 패키지는 아래 층 패키지를 접두어로 부른다. 이때는 가장 가까운 자기 `package.json`의 `imports`가 풀리는데, Node는 `imports` 대상에 `../`를 허용하지 않는다. 그래서 `#core/*`를 `@gestalt/core/src/*`로, `#design-system/*`를 `@gestalt/design-system/src/*`로, `#engine/*`를 `@gestalt/engine/src/*`로 잇고 `dependencies`에 `"@gestalt/core": "workspace:*"`처럼 둔다. core와 design-system, engine은 `exports`의 `./src/*`로 이 경로를 연다. 기능 그룹 패키지는 서로를 부르지 않으므로 `exports`가 없다.
- 빌드하면 `dist/src`와 `dist/packages/<이름>/src`가 나란히 생기고 postbuild가 루트 `package.json`을 `dist/`에 복사한다. `dist` 안에는 패키지별 `package.json`이 없어서 패키지 파일도 루트 `imports`로 풀린다. 그래서 같은 매핑이 빌드 산출물과 설치된 패키지에서도 풀린다. 번들러는 쓰지 않는다.
- TypeScript는 `package.json`의 `imports`를 `moduleResolution`이 `node16`, `nodenext`, `bundler` 중 하나일 때만 읽는다. 지금 루트 `tsconfig.json`은 `bundler`이고 패키지 `tsconfig.json`이 이걸 물려받는다. `node10`(옛 `node`)으로 바꾸거나 새 tsconfig를 이 값 없이 만들면 접두어 import가 전부 못 찾는 모듈로 깨진다.
- 패키지마다 `tsconfig.json`이 그 패키지 `src`만 검사한다. 패키지가 루트 `src`를 부르면 이 검사에서 바로 깨진다. Nx에서는 각 패키지의 typecheck 타깃으로 돈다.
- Nx는 접두어 import를 의존으로 못 읽는다. 그래서 루트 `package.json`의 `nx.implicitDependencies`에 패키지를 전부 적어 둔다.
- 패키지가 쓰는 서드파티 의존성은 그 패키지 `package.json`에 선언한다. 패키지는 따로 설치되지 않고 루트 패키지에 실려 나가므로 같은 의존성을 루트 `package.json`에도 같은 범위로 둔다. 한쪽만 고치면 `tests/unit/workspace/package-deps.test.ts`가 실패한다. 패키지 소스가 선언 안 한 패키지를 import해도 같은 테스트가 잡는다. `workspace:` 의존성은 루트에 안 적으므로 범위 비교에서 뺀다.
- 패키지 테스트는 `packages/*/tests`에 있다. 패키지 안에서 `pnpm test`로 따로 돌 수 있고 루트 `pnpm test`와 CI, `pnpm gate`도 함께 돈다.
- 패키지 `tests`에는 그 패키지와 그 아래 층 패키지만 부르는 테스트를 둔다. 테스트가 CLI를 띄우거나 루트 `src`나 루트 테스트 도우미, 다른 기능 그룹을 부르면 루트 `tests`에 둔다. 주로 플러그인 자산을 검사하는 테스트도 루트에 둔다. 루트 테스트는 패키지 테스트 도우미(예: `packages/conductor/tests/unit/conductor/fixtures.ts`)를 상대 경로로 가져다 써도 되지만 거꾸로는 안 된다.
- 패키지 테스트가 플러그인 자산이나 `scripts/`, `node_modules/.bin`을 읽어야 하면 cwd 대신 `packagePath()`로 경로를 잡는다. 패키지만 따로 돌면 cwd가 패키지 디렉토리여서다. 하위 프로세스에 소스 파일 경로를 넘길 때도 `import.meta.dirname` 기준 절대 경로를 쓴다.

## 걸렸을 때 고치는 법

여러 그룹이 같이 쓰는 코드면 아래 층으로 내린다. 테마 토큰과 공통 시각화 렌더러는 design-system의 `theme/`과 `visual/`로, 포트 찾기나 HTML 이스케이프 같은 유틸은 core의 `utils/`로, 임베딩은 core의 `llm/`으로 옮겼다.

아래 층이 위 층의 기능을 써야 하면 의존을 뒤집는다. 아래 층에 필요한 모양만 타입으로 정해 두고 구현은 apps에서 넣는다. 지금 이렇게 된 자리는 다섯이다.

| 아래 층의 타입                                                            | 구현                                                           | 넣는 곳                                                                        |
| ------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `ExecuteCodeGraph` (`packages/engine/src/execute/code-graph-port.ts`)     | code-graph 엔진과 구조 비교(`structureSummary`)                | `src/mcp/execute-engine.ts`                                                    |
| `OpenCoChangeReader` (`packages/engine/src/harness-review/copy-drift.ts`) | `packages/code-graph/src/code-graph/co-change-reader.ts`       | `src/cli/commands/harness-refs.ts`                                             |
| `LocalPrLookup` (`packages/engine/src/ship/checkpoint.ts`)                | `packages/local-pr/src/local-pr/ship-lookup.ts`                | `src/cli/commands/ship.ts`, `src/cli/commands/conductor.ts`                    |
| `LocalPrOutcomeLookup` (`packages/core/src/memory/outcome/types.ts`)      | `packages/local-pr/src/local-pr/outcome-lookup.ts`             | `src/cli/commands/outcome.ts`, `src/mcp/tools/execute/outcome-auto-collect.ts` |
| `Redactor` (`packages/device/src/device/redactor.ts`)                     | viewer의 이미지 치환을 감싼 `src/mcp/tools/device-redactor.ts` | `src/cli/commands/device.ts`, `src/mcp/tools/device.ts`                        |

앞의 세 포트는 선택 인자라 구현을 안 넣으면 그 기능만 건너뛴다. 예를 들어 co-change 조회가 없으면 copy-drift 결과에 건너뛰었다는 한계가 붙는다. `Redactor`도 선택 인자지만 조용히 빠지지 않는다. 구현이 없으면 research 캡처가 이미지를 돌려주지 않고 실패한다. `LocalPrOutcomeLookup`만 필수 인자(`CollectOptions.localPrs`)라 빠뜨리면 타입 검사에서 걸린다. 나머지는 빠뜨려도 타입이 안 막으므로 넣는 자리마다 `tests/unit/workspace/dependency-inversion.test.ts`가 실제로 넘기는지 본다.

같은 층끼리는 포트로도 잇지 않는다. 로컬 PR 화면에 구조 변경 요약을 그려야 하는데 local-pr은 code-graph를 못 부른다. 그래서 앱(`src/mcp/tools/pr-structure.ts`)이 요약을 만들어 PR 이벤트로 넣고 local-pr은 저장된 값을 그리기만 한다. 요약 타입은 두 쪽이 같이 보도록 core(`packages/core/src/core/structure-summary.ts`)에 둔다.

## 패키지 루트

배포 패키지 루트 위치를 가정하는 코드는 `packages/core/src/core/package-root.ts` 하나에만 둔다. `config.ts`의 자산 디렉토리 기본값 여섯 개와 버전 읽기, 스키마나 템플릿 경로가 모두 `packagePath()`를 거친다. 소스로 돌면 레포 루트, 빌드로 돌면 `dist/`가 루트다. 파일 위치가 또 바뀌면 이 파일만 고치면 된다. `import.meta.url`에서 `..`을 세는 코드를 새로 만들지 않는다.

## 규칙 위치

규칙은 `eslint-rules/module-boundaries.js`에 있고 `eslint.config.js`가 `src/**/*.ts`와 `packages/*/src/**/*.ts`에 건다. `pnpm gate`의 lint 단계가 돈다. 정적 import와 export, 동적 `import()`, 타입 import, `require`와 `import x = require()`, `@/` 별칭, 패키지 접두어까지 본다. `eslint.config.js`는 떼어낸 패키지 목록을 루트 `package.json`의 `imports`에서 읽는다. 패키지를 새로 떼면 루트 `imports`에 접두어를 넣는 것만으로 규칙이 그 패키지를 본다. 접두어 이름(`#core/`면 core)이 그 패키지가 가진 그룹이다.

- `@gestalt/core`나 `@gestalt/engine`처럼 워크스페이스 패키지 이름으로 부르면 걸린다. 이름으로 부르면 루트 `imports`를 안 거쳐서 빌드 산출물에서 안 풀린다. 접두어로 부른다.
- 패키지가 가진 그룹의 디렉토리는 그 패키지 `src` 아래에서만 그룹으로 본다. 루트 `src`에 `core/`를 새로 만들면 core가 아니라 그룹에 없는 디렉토리로 걸린다.
- 패키지 안에서 루트 `src`를 상대 경로나 `@/` 별칭으로 부르면 걸린다. 패키지는 루트 `src`보다 아래 층이다.

예외 목록은 없다. 걸리면 위 방법으로 고친다. `src`나 `packages/*/src` 아래에 디렉토리를 새로 만들면 그룹에 없다는 오류가 나는데, 이때는 `MODULE_GROUPS`와 이 문서의 표에 같이 넣는다.
