# 모듈 경계

`src` 최상위 디렉토리를 나중에 나눌 패키지 단위로 묶고 묶음 사이 import 방향을 lint로 막는다. 아직 패키지는 하나지만 경계를 먼저 지켜 두면 나중에 디렉토리를 옮기기만 하면 패키지가 나뉜다.

## 그룹

| 그룹       | 층  | src 디렉토리                                                                                                      |
| ---------- | --- | ----------------------------------------------------------------------------------------------------------------- |
| core       | 0   | core, utils, events, resilience, llm, memory, registry, gestalt                                                   |
| engine     | 1   | interview, spec, execute, agent, skills, review, review-loop, ship, humanize, explain, harness-review, agent-sync |
| code-graph | 2   | code-graph, knowledge-base, graph-viz                                                                             |
| conductor  | 2   | conductor, conductor-web                                                                                          |
| peer       | 2   | peer                                                                                                              |
| local-pr   | 2   | local-pr, local-pr-web                                                                                            |
| viewer     | 2   | digest, lens, visual-system, architecture, research                                                               |
| apps       | 3   | cli, mcp, `src/index.ts`                                                                                          |

graph-viz는 코드 그래프를 그리는 뷰어라 code-graph 그룹에 넣었다. `bin/`은 `src` 밖이라 규칙이 보지 않지만 apps처럼 아무 그룹이나 import해도 된다.

## 방향

```
core ← engine ← 기능 그룹(code-graph, conductor, peer, local-pr, viewer) ← apps
```

- 층이 낮은 그룹만 import할 수 있다. engine이 code-graph를 부르거나 core가 engine을 부르면 걸린다.
- 같은 층의 기능 그룹끼리는 서로 import하지 않는다. conductor가 local-pr을 부르면 걸린다.
- 같은 그룹 안에서는 디렉토리끼리 자유롭게 import한다.

## 걸렸을 때 고치는 법

여러 그룹이 같이 쓰는 코드면 아래 층으로 내린다. 테마 토큰은 `src/core/theme/`로, 포트 찾기나 HTML 이스케이프 같은 유틸은 `src/utils/`로, 임베딩은 `src/llm/`으로 옮겼다.

아래 층이 위 층의 기능을 써야 하면 의존을 뒤집는다. 아래 층에 필요한 모양만 타입으로 정해 두고 구현은 apps에서 넣는다. 지금 이렇게 된 자리는 셋이다.

| 아래 층의 타입                                            | 구현                                 | 넣는 곳                                                     |
| --------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------- |
| `ExecuteCodeGraph` (`src/execute/code-graph-port.ts`)     | code-graph 엔진                      | `src/mcp/server.ts`                                         |
| `OpenCoChangeReader` (`src/harness-review/copy-drift.ts`) | `src/code-graph/co-change-reader.ts` | `src/cli/commands/harness-refs.ts`                          |
| `LocalPrLookup` (`src/ship/checkpoint.ts`)                | `src/local-pr/ship-lookup.ts`        | `src/cli/commands/ship.ts`, `src/cli/commands/conductor.ts` |

구현을 안 넣으면 그 기능만 건너뛴다. 예를 들어 co-change 조회가 없으면 copy-drift 결과에 건너뛰었다는 한계가 붙는다.

## 패키지 루트

패키지 루트 위치를 가정하는 코드는 `src/core/package-root.ts` 하나에만 둔다. `config.ts`의 자산 디렉토리 기본값 여섯 개와 버전 읽기, 스키마나 템플릿 경로가 모두 `packagePath()`를 거친다. 소스로 돌면 레포 루트, 빌드로 돌면 `dist/`가 루트다. 패키지를 나눌 때는 이 파일만 고치면 된다. `import.meta.url`에서 `..`을 세는 코드를 새로 만들지 않는다.

## 규칙 위치

규칙은 `eslint-rules/module-boundaries.js`에 있고 `eslint.config.js`가 `src/**/*.ts`에 건다. `pnpm gate`의 lint 단계가 돈다. 정적 import와 export, 동적 `import()`, 타입 import, `require`, `@/` 별칭까지 본다.

예외 목록은 없다. 걸리면 위 방법으로 고친다. `src` 아래에 디렉토리를 새로 만들면 그룹에 없다는 오류가 나는데, 이때는 `MODULE_GROUPS`와 이 문서의 표에 같이 넣는다.
