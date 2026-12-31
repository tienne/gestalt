# Gestalt — AI Development Harness

## Overview
게슈탈트 지각이론을 요구사항 명확화 프로세스에 매핑한 TypeScript 기반 AI 개발 하네스.
"전체는 부분의 합보다 크다" — 흩어진 요구사항 조각들을 모아 완전한 스펙(Spec)으로 결정화.

## 설계 전제
- Execute Engine은 설계상 **항상 Passthrough 모드**다. Claude Code가 도구(Bash/Edit 등)로 실제 파일 수정과 코드 실행을 하므로 LLM 주체가 되고, API 키 유무와 무관하다. MCP 서버도 API 키가 없으면 Passthrough가 자동으로 켜진다.
- Local PR은 에이전트끼리 레포 안에서 PR을 만들고 리뷰하고 머지하는 자리라 원격에 안 나간다. 워크트리 여럿이 `.gestalt/reviews.db` 하나를 공유한다.
- 현재 Gestalt 훅 통합은 Claude Code 전용이다. 컨덕터 봇의 파일 편집 차단만 Codex에도 별도 플러그인으로 있다. 코드 그래프 훅 자동 주입과 WebFetch 디스크 캐시 훅은 둘 다 기본 꺼짐이다. peer 보는 중 표시 훅은 늘 돌지만 Node를 안 띄운다. 세션에 보는 사람이나 승인 대기가 있거나 팀원의 에이전트가 요약을 가져갔을 때만 데몬이 상태 파일을 써 두고 훅은 그 세션에만 붙인다.

## Key Commands
```bash
pnpm gate          # 커밋 전 게이트 — 검사 목록은 CI가 도는 것과 같다 (typecheck, verify:skill-confusion, lint, format:check, build, test, test:plugin-install)
                   # Nx를 부르기 전에 scripts/verify-gate-targets.ts가 타깃 일곱 개에 package.json 스크립트가 다 있는지 본다 (Nx는 스크립트 없는 타깃을 건너뛰고 0으로 끝난다)
                   # Nx(nx run-many)를 거쳐 돈다. typecheck, verify:skill-confusion, lint, format:check, build는 .nx/cache에 캐시되고 test와 test:plugin-install은 매번 돈다
                   # 캐시를 지우려면 pnpm exec nx reset
                   # 로컬에서는 test의 vitest 워커를 3개로 줄여 돈다(CI는 그대로). 바꾸려면 VITEST_MAX_FORKS=5 pnpm gate (docs/nx.md의 "로컬 gate의 워커 수")
                   # verify:rules, verify:rule-overlap, verify:routing, verify:agents, verify:design-tokens, verify:design-hardcode, verify:silent-catch, verify:lint-hygiene, verify:changelog, verify:skill-size, verify:write-guard, verify:device-artifacts는 build의 postbuild가 돈다. 목록은 scripts/verify-gate-targets.ts의 POSTBUILD_VERIFY와 맞춘다
                   # verify:design-tokens는 design-system 밖의 하드코딩 색을 scripts/design-tokens-allowlist.json과 대조한다. 색을 토큰으로 옮겼으면 목록 count도 같이 줄인다
                   # verify:design-hardcode는 글자 크기, 굵기, 모서리, 그림자, 모션을 토큰 없이 적은 곳과 옛 토큰 이름을 파일별로 세어 scripts/design-hardcode-ratchet.json과 대조한다. 늘면 실패하고 줄면 기록도 내려야 통과한다(docs/design-system.md)
                   # verify:silent-catch는 packages/conductor에서 에러를 아무 처리 없이 넘기는 catch를, verify:lint-hygiene은 중첩 삼항과 이름 없는 큰 숫자, 상태 칸에 문자열을 바로 넣는 대입을 파일별로 세어 허용 목록(scripts/*-allowlist.json)과 대조한다
                   # 두 검사는 count가 늘어도 줄어도 실패하고 목록 합계가 origin/main보다 커도 실패한다. 고쳐서 줄었으면 목록 count도 같이 줄인다
                   # lint는 --quiet로 돌아 warn을 안 본다. 위생 규칙 세 개는 eslint.config.js에 warn으로 걸어 두고 verify:lint-hygiene이 강제한다. 이 검사는 eslint-disable 주석을 무시한다
                   # verify:changelog는 changelog.d/ 조각의 형식을 본다. 릴리스 때 pnpm changelog:assemble <버전>이 조각을 CHANGELOG.md에 합치고 지운다(형식은 changelog.d/README.md)
                   # verify:skill-size는 plugin/skills의 SKILL.md 바이트 수를 scripts/skill-size-ratchet.json과 대조한다. 기록보다 4096바이트 넘게 늘거나 줄면 실패한다. 기록에 없는 스킬은 20480바이트까지다
                   # 넘으면 기록을 올리지 말고 조건이 맞을 때만 읽는 절을 그 스킬의 references/로 옮긴다. 넘게 줄었으면 기록을 내린다
                   # 기록을 origin/main(PR이면 base)보다 올려도 실패한다. 기준에 없던 스킬의 기록은 기록 합계가 안 늘었을 때만 받는다
                   # verify:write-guard는 plugin/write-guard의 버전을 검사한다. 내용이 origin/main과 갈라진 자리에서 바뀌었으면 그 플러그인 version이 갈라진 자리와 지금 origin/main 둘 다보다 높아야 통과한다
                   # verify:device-artifacts는 npm 패키지에 실릴 파일에 서명된 앱, 인증서와 키, 프로비저닝 프로파일, 팀 ID가 섞였는지 본다. 허용 목록도 끄는 방법도 없다. 걸린 파일을 빼거나 고친다
                   # 강제하는 훅은 없다. 커밋 전에 사람이 부른다
                   # PR CI는 scripts/ci-plan.ts가 바뀐 파일과 nx affected로 검사와 테스트 범위를 좁힌다. 애매하면 전체를 돈다(docs/nx.md의 "PR CI의 affected")
                   # gate는 늘 전체를 돈다. main push와 nightly, 릴리스도 전체다
pnpm gate:fast     # 고치는 중에 쓰는 빠른 검사 — 바뀐 파일만 tsc(incremental), eslint, prettier, test:related 순으로 돌고 처음 실패한 단계에서 멈춘다
                   # Nx를 안 거친다. 캐시는 node_modules/.cache/gate-fast에 둔다. 캐시가 있으면 1분 안에 끝난다
                   # 빌드와 전체 테스트를 안 돌고 contract 테스트(*.contract.test.ts)도 빠지므로 gate를 대신하지 않는다. 푸시 전에는 pnpm gate가 필요하다
pnpm test:related  # 바뀐 파일(origin/main 대비 커밋분, 스테이징, 미스테이징, 새 파일)의 코드 파일만 vitest related --project unit으로 돈다
                   # plugin/ 아래 md가 바뀌면 verify:*(빌드가 필요한 verify:plugin과 레지스트리를 조회하는 verify:audit 제외)와 tests/unit/skills/, tests/unit/agent/, packages/engine/tests/unit/skills/도 돈다. 바뀐 파일이 없으면 0으로 끝난다
pnpm build:output-style  # 룰북 → ~/.claude/output-styles/tienne-voice.md 생성
pnpm build:routing # SKILL.md triggers → proactive-routing.md 스킬 표 생성 (verify:routing이 gate의 build 단계에서 검사)
pnpm build:agents  # 리뷰어와 role agent의 AGENT.md → 루트 agents/ Claude 플러그인 에이전트 생성 (verify:agents가 gate의 build 단계에서 검사)
pnpm verify:skill-confusion # 스킬 description끼리 헷갈리는지 검사 (gate에 포함). 걸리면 임계값 말고 description을 고친다
pnpm which-generated <경로>  # 생성물이면 원본과 다시 뽑는 명령을 알려주고 아니면 생성물이 아니라고 알려준다
```
나머지 스크립트는 `package.json`에, CLI 서브커맨드는 `pnpm tsx bin/gestalt.ts --help`에 있다.

## 상세 문서
MCP 도구 목록과 액션 스키마는 `src/mcp/`의 툴 정의가 기준이다.

상세 플로우 → [`docs/mcp-reference.md`](./docs/mcp-reference.md)
설정 레퍼런스 → [`docs/configuration.md`](./docs/configuration.md)
코드 그래프 → [`docs/code-graph.md`](./docs/code-graph.md)
구조 추출과 비교 → [`docs/structure.md`](./docs/structure.md)
구조 규칙(이름 바뀜, 위험 등급, 의존 금지)과 구조 변경 요약 → [`docs/structure-rules.md`](./docs/structure-rules.md)
로컬 PR → [`docs/local-pr.md`](./docs/local-pr.md)
실행 기록 → [`docs/outcome.md`](./docs/outcome.md)
세션 공유 → [`docs/peer.md`](./docs/peer.md)
컨덕터 → [`docs/conductor.md`](./docs/conductor.md)
기기 제어 → [`docs/device.md`](./docs/device.md)
아키텍처 그림 → [`docs/architecture-view.md`](./docs/architecture-view.md)
WebFetch 캐시 훅 → [`docs/webfetch-cache.md`](./docs/webfetch-cache.md)
Blick 뷰어 (세션 탭과 컨덕터 browse 주문 탭) → [`docs/blick.md`](./docs/blick.md)
온보딩 화면 → [`docs/onboarding.md`](./docs/onboarding.md)
Codex 훅 지원 범위 → [`docs/codex-hooks.md`](./docs/codex-hooks.md)
규칙과 스킬 동기화 → [`docs/agent-sync.md`](./docs/agent-sync.md)
Nx 태스크 러너 → [`docs/nx.md`](./docs/nx.md)
모듈 경계 → [`docs/module-boundaries.md`](./docs/module-boundaries.md)
디자인 시스템 ui 조각의 약속 → [`docs/design-system.md`](./docs/design-system.md)
설계 제안 → [docs/proposals/](./docs/proposals/README.md)

## Role Agent 자동 라우팅

아래 상황에서는 사용자가 명시적으로 에이전트를 지정하지 않아도 해당 에이전트를 proactively 사용한다. 기준 표는 [`plugin/skills/_shared/proactive-routing.md`](./plugin/skills/_shared/proactive-routing.md)에 있다 — 이 파일은 플러그인과 함께 배포되므로 다른 레포에 설치된 세션도 같은 표를 본다. `/agent [이름] "태스크"` 또는 `ges_agent` MCP 도구로 호출한다.

## Project Structure
디렉토리 구성은 `ls src packages/*/src plugin`으로 본다. 코드만 봐선 헷갈리는 자리만 적는다.
- core 그룹(core, utils, events, resilience, llm, memory, registry, gestalt)은 워크스페이스 패키지 `packages/core`에 있고 밖에서는 `#core/` 접두어로 import한다. 따로 배포하지 않고 `@tienne/gestalt`에 함께 실린다. core 테스트는 `packages/core/tests`에 있고 core가 쓰는 의존성은 루트와 core `package.json` 양쪽에 같은 범위로 적는다. 그룹과 방향 규칙은 [`docs/module-boundaries.md`](./docs/module-boundaries.md)에 있다.
- design-system 그룹(theme, visual, ui)은 테마 토큰과 공통 시각화 렌더러, 일반 UI로 `packages/design-system`에 있고 밖에서는 `#design-system/` 접두어로 import한다. 패키지 구성과 배포는 core와 같다. core 위, engine과 기능 그룹 아래 층이라 device를 뺀 기능 그룹 다섯이 다 같이 쓴다. 문서 사이트와 이행표처럼 digest 렌더러를 부르는 코드는 viewer의 `visual-system/`에 남아 있다.
- engine 그룹(interview, spec, execute, agent, skills, review, review-loop, ship, humanize, explain, harness-review, agent-sync)은 `packages/engine`에 있고 밖에서는 `#engine/` 접두어로 import한다. 패키지 구성은 core와 같다. engine 안에서 core는 `packages/engine/package.json`의 `imports`가 `@gestalt/core/src/*`로 잇는다. 패키지 `src` 안에서는 상대 경로를, 패키지 `tests`에서는 접두어를 쓴다.
- 기능 그룹 여섯은 같은 방식으로 떼어낸 패키지다. local-pr(local-pr, local-pr-web)은 `packages/local-pr`, peer는 `packages/peer`, code-graph(code-graph, knowledge-base, graph-viz, structure)는 `packages/code-graph`, conductor(conductor, conductor-web)는 `packages/conductor`, viewer(digest, lens, visual-system, architecture, research, blick, explain-view, onboarding, shared)는 `packages/viewer`, device는 `packages/device`에 있고 밖에서는 그룹 이름 접두어(`#local-pr/`, `#peer/`, `#code-graph/`, `#conductor/`, `#viewer/`, `#device/`)로 import한다. 기능 그룹끼리는 서로 부르지 않고 루트 `src`도 부르지 않는다. 루트 `src`에는 apps(cli, mcp)만 남아 있다.
- `packages/engine/src/skills/`는 Skill System 엔진(SKILL.md 파서와 실행기)이고 최상위 `skills/`와는 별개다.
- `packages/engine/src/agent/`의 레지스트리는 tier→모델 해석을 하지 않는다. 그건 MCP 핸들러가 담당한다.
- `packages/engine/src/explain/`은 판정 구조만 humanize에서 빌려 쓴다.
- 읽기 렌즈(`/lens`)는 저장소와 뷰어를 영상 요약과 같이 쓴다. 리포트 칸과 lint, 렌더는 `packages/viewer/src/digest/`의 `lens-*`, `lint-lens*`, `render-lens.ts`, `render-widgets.ts`에 있고 `packages/viewer/src/lens/`에는 수집(PDF, 웹, 팟캐스트)만 있다. `gestalt lens` 명령은 루트 `src/cli/commands/lens.ts`에 있다.
- `plugin/`은 배포 자산 전부다. Claude Code와 Codex 플러그인이 이 디렉토리 하나를 공유한다.
- `plugin/role-agents/_shared/references/`(룰북과 리뷰 절차 문서)와 `plugin/skills/_shared/`는 에이전트나 스킬이 아니다. 레지스트리가 건너뛴다.

## 플러그인 배포 구조

네 클라이언트가 같은 스킬을 본다. 실물은 `plugin/skills/` 한 곳에 있고 복사본은 없다. 루트 `skills`만 심링크다.

```
skills → plugin/skills            루트 심링크 — Claude와 Orca가 읽는다
.claude-plugin/plugin.json        skills 필드 없음 (다시 넣으면 스킬이 두 번 로드된다)
.agents/plugins/marketplace.json  path: "./plugin"        ← Codex. gestalt-write-guard는 "./plugin/write-guard"
.grok-plugin/marketplace.json     source: "./plugin"      ← Grok
plugin/.codex-plugin/plugin.json  "skills": "./skills/"
plugin/.mcp.json                  Grok MCP (plugin/mcp.json과 동일)
hooks/hooks.json                  Claude 플러그인 훅 (코드 그래프 자동 주입, WebFetch 캐시, peer 보는 중 표시, 컨덕터 컴팩트 횟수, 컨덕터의 파일 편집 차단). Claude만 읽는다
plugin/write-guard/                Codex 플러그인 gestalt-write-guard. 파일 편집 차단 스크립트가 여기 있고 Claude 훅도 같은 파일을 부른다
agents/                           Claude 플러그인 에이전트 (gestalt:<이름>). pnpm build:agents 생성물. Claude만 읽는다
```

- Orca는 `plugin.json`을 안 읽는다. 설치 경로 뒤에 `skills`를 하드코딩해 붙이고 그 아래만 훑는다. 루트 `skills` 심링크를 지우면 Orca 채팅의 스킬 피커에서 gestalt 스킬이 하나도 안 뜬다.
- Claude는 `.claude-plugin/plugin.json`의 `skills` 필드와 루트 `skills/`를 둘 다 훑는다. 둘 다 있으면 같은 스킬을 두 번 로드한다 (스킬 목록에 같은 이름이 두 번씩 뜨고 상시 토큰이 3k 늘어난다). 그래서 필드는 비워두고 심링크 한 곳만 남긴다.
- 그 심링크는 `plugin/` 밖이라 Codex와 Grok이 복사하는 범위에 안 들어간다. 둘은 `plugin/skills/` 실물을 그대로 읽으므로 심링크와 무관하다.
- Codex는 마켓플레이스 매니페스트를 `.agents/plugins/marketplace.json`에서만 찾는다. `.codex-plugin/marketplace.json`은 인식하지 않는다.
- Grok은 `.grok-plugin/marketplace.json`만 읽는다. 마켓플레이스를 고칠 일이 있으면 여기를 고친다. source는 반드시 `./plugin`이다. Claude 매니페스트(`source: "./"`)를 바꾸지 말 것.
- Grok은 `plugin/.mcp.json`(점 파일)을 읽는다. `plugin/mcp.json`과 내용을 같게 유지한다.
- Codex는 `path`가 가리킨 디렉토리를 통째로 복사한다. 레포 루트를 가리키면 `.git`과 `node_modules`까지 딸려가 1.6GB가 되므로 반드시 `plugin/`으로 좁힌다.
- Codex는 심링크를 따라가지 않는다. 자산은 실물 파일로 `plugin/` 안에 있어야 한다.
- `plugin/skills/review/SKILL.md`가 `../../role-agents/`를 참조한다. 스킬과 에이전트를 함께 옮겨야 이 상대 깊이가 유지된다.
- Claude Code 훅은 루트 `hooks/hooks.json` 하나만 두고 `plugin.json`에 `hooks` 필드를 넣지 않는다. Claude Code 문서상 필드와 기본 파일은 merge된다. 같은 파일을 가리키면 실제로는 한 번만 걸리는 걸 확인했지만 그래도 한 곳만 둔다.
- Gestalt의 코드 그래프 자동 주입, WebFetch 캐시, peer 보는 중 표시, 컨덕터 컴팩트 횟수 훅은 현재 Claude Code 전용이며 Codex와 Grok에는 통합하지 않았다. 파일 편집 차단 훅만 `plugin/write-guard/`를 Codex 플러그인으로 따로 올렸다. Codex는 플러그인 폴더 내용이 바뀔 때마다 훅 승인을 다시 받으므로 이 폴더에는 차단에 필요한 파일만 두고 고치면 그 폴더의 `.codex-plugin/plugin.json` version을 올린다. 이 version은 릴리스 버전과 따로 세고 `sync-version.ts`가 안 건드린다. `plugin/hooks/hooks.json`은 Codex와 Grok이 저절로 읽으므로 만들지 않는다. Codex 자체는 수동 설치한 desktop 플러그인의 훅을 지원하지만 명시적 trust가 필요하고 훅 포함 플러그인은 public directory 대상이 아니다. 근거와 호스트별 경계는 [`docs/codex-hooks.md`](./docs/codex-hooks.md)에 있다(공식 문서 확인: 2026-11-05).
- 루트 `agents/`는 리뷰어 전부와 스킬이 `subagent_type: "gestalt:<이름>"`으로 띄우는 에이전트만 뽑은 생성물이다. 에이전트마다 설명이 모든 세션의 Agent 도구 설명에 붙어서 대상을 좁히고 설명도 빌드 스크립트의 한 줄짜리로 바꿔 싣는다. 고칠 곳은 원본 AGENT.md이고 도구와 `omitClaudeMd`는 `scripts/build-claude-agents.ts`의 표에서 정한다. 타입을 못 찾는 런타임은 Explore와 `ges_agent`로 폴백한다(`plugin/skills/_shared/agent-delegation.md`).
- `plugin.json`에 `agents` 필드를 넣지 않는다. 배열로 넣으면 기본 `agents/` 디렉토리를 대체한다. 디렉토리 문자열을 넣으면 플러그인 로드가 통째로 깨진다(2.1.302에서 확인). 원리 에이전트가 있는 `plugin/agents/`는 Claude가 직접 읽는 자리가 아니다. 빌드가 continuity-judge만 여기서 읽어 루트 `agents/`로 뽑는다.
- 생성물 본문의 룰북 경로는 `${CLAUDE_PLUGIN_ROOT}/plugin/...`이다. Claude Code가 에이전트 본문의 이 변수를 설치 경로로 치환해서 서브에이전트가 남의 레포에서 돌아도 풀린다.
- 훅 런처는 `scripts/code-graph-hook.sh`와 `scripts/webfetch-cache-hook.sh`, `scripts/peer-watching-hook.sh`, `scripts/conductor-compact-hook.sh`, `plugin/write-guard/write-guard.sh` 다섯 개다. WebFetch 캐시 런처는 Node 없이 bash와 jq, curl로만 돈다. peer 런처는 Node 없이 bash와 cat, ps로만 돌고 데몬이 써 둔 세션별 파일을 읽는다([`docs/peer.md`](./docs/peer.md#보는-중-표시)). 컨덕터 세션이 컴팩트한 횟수를 세는 런처는 Node 없이 bash와 cat, mv로만 돌고 tick이 등록한 세션만 센다([`docs/conductor/session.md`](./docs/conductor/session.md#세션-인계)). 컨덕터의 파일 편집을 거절하는 런처도 Node 없이 bash와 cat, sed, grep으로만 돌고 tick이 등록한 세션과 운영권을 가진 Orca 봇 채팅만 막는다([`docs/conductor/session.md`](./docs/conductor/session.md#컨덕터-세션의-파일-편집-차단)). 컨덕터 런처 둘은 상태 저장소를 `plugin/write-guard/conductor-state.sh`로 찾는다. 코드 그래프 런처의 Node 탐색은 `scripts/lib/pick-node.sh`를 `mcp-serve.sh`와 함께 쓴다. npx bin 경로 해석(`scripts/lib/resolve-bin.sh`)도 둘이 함께 쓴다. `scripts/lib/hook-common.sh`는 켜고 끄는 필터(`hook_switch`, code-graph와 webfetch 런처), stdin 읽기(`hook_read_input`, webfetch와 peer, 컴팩트 런처), session_id 읽기(`hook_session_id`, peer와 컴팩트 런처)를 모아 두고 bash 내장과 cat, grep만 쓴다. 자세한 동작은 [`docs/code-graph.md`](./docs/code-graph.md#claude-code-훅-자동-주입)에 있다.
- 자산 디렉토리 기본값은 `packages/core/src/core/config.ts`에 `skillsDir`, `agentsDir`, `roleAgentsDir`, `reviewAgentsDir`, `personasDir`, `researchSourcesDir` 여섯 개로 있다. 경로를 바꾸면 전부 함께 고친다.

### MCP 기동 경로

클라이언트별 서버 기동 방식과 매니페스트 버전 핀 규칙은 [`scripts/CLAUDE.md`](./scripts/CLAUDE.md)에 있다. `.mcp.json`, `.claude-plugin/.mcp.json`, `plugin/mcp.json`, `plugin/.mcp.json`, `.grok/config.toml`을 고치기 전에 먼저 읽는다. 매니페스트의 `GESTALT_LAUNCHER`는 **절대 경로만** 받는다. 상대 경로를 허용하면 남의 레포의 동명 실행 파일이 서버 대신 돈다.

### 버전이 뒤처졌을 때 알리는 자리

`ges_*` 도구를 처음 부를 때 붙는 버전 알림은 `src/mcp/server.ts`의 `toolReply()`가 만든다. 상세 규칙은 [`src/mcp/CLAUDE.md`](./src/mcp/CLAUDE.md)에 있고 `src/mcp/` 아래를 고칠 때 자동으로 로드된다.

## Conventions
- MCP 서버에서 `console.log` 금지 → `log()` stderr 유틸 사용
- `noUncheckedIndexedAccess` 환경 → 배열 인덱스·regex 캡처그룹에 `!` 단언 필수
- `glob` 패키지 미사용 → `readdirSync({ recursive: true })` + `Dirent.parentPath`
- LLM 호출: temperature 0.3, JSON 응답 파싱 + fallback
- 해상도 점수 ≥ 0.8 = 요구사항 충분히 명확
- 테스트 DB: `.gestalt-test/xxx-${randomUUID()}.db` 고유 경로 (병렬 안전)
- blast-radius 결과에서 테스트 러너 인자로 넘기는 건 `impactedFiles`다. `rankedFiles`에는 git 이력으로만 걸린 md나 json이 섞여 있어 그대로 넘기면 vitest 인자가 오염된다
- 한글 산문에서 가운뎃점(·) 나열 절제 → 쉼표나 "A랑 B하고 C"로 (표·용어 목록은 예외). 룰은 `ai-tell-quick-rules.md` C-12, `style-guide.md`에 정의

## 커밋 메시지, PR 제목

제목은 명사로 끝낸다. 목록에서 한 줄씩 훑는 자리라 서술형으로 끝내면 길어지고 덜 읽힌다. 본문은 반대로 서술체다.

| 자리 | 꼴 | 예 |
|---|---|---|
| 커밋 제목 | `type(scope): 명사구` | `refactor(chat): 이전 대화 목록의 세션 스토리지 이전` |
| PR 제목 (티켓 있음) | `[티켓ID] 명사구` | `[PROJ-123] 이전 대화 목록의 세션 스토리지 이전` |
| PR 제목 (티켓 없음) | `type(scope): 명사구` | `refactor(chat): 이전 대화 목록의 세션 스토리지 이전` |
| 본문 | 서술체 | 이전 대화 목록을 메모리 캐싱에서 세션 스토리지로 옮겼다. |

- 명사로 끝낸다고 조사까지 걷지는 않는다. "대화 목록 세션 스토리지 이전"처럼 조사를 다 빼면 무엇을 무엇으로 바꿨는지가 안 읽힌다 (ai-tell F-6).
- 명사구 종결을 막는 E-8은 본문에만 적용한다. 제목은 예외이고 근거는 `author-voice.md`의 "제목은 개조식, 본문은 서술체" 절에 있다.
- 기존 커밋과 PR 제목은 서술형이 섞여 있다. 소급해 안 고친다.
