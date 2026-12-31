<p align="center">
  <img src="assets/logo.svg" alt="Gestalt" width="600" />
</p>

<p align="center">
  <strong>Gestalt — AI 개발 하네스</strong><br/>
  흩어진 막연함을 하나의 실행 계획으로
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@tienne/gestalt"><img src="https://img.shields.io/npm/v/@tienne/gestalt" alt="npm version" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License" /></a>
  <a href="https://github.com/tienne/gestalt/actions/workflows/ci.yml"><img src="https://github.com/tienne/gestalt/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
</p>

<p align="center">
  <a href="./README.md">English</a>
</p>

---

## Gestalt는 무엇인가요?

Gestalt는 Claude Code 안에서 실행되는 MCP(Model Context Protocol) 서버예요. 요구사항을 인터뷰로 구체화해 **Spec**(목표·제약조건·완료 기준)을 만들고, 그 Spec을 바탕으로 실행 계획을 짜요.

> **시작 전 확인** — Node.js >= 22.0.0이 필요해요. `nvm install 22 && nvm use 22`로 설치할 수 있어요.

---

## 빠른 시작

플러그인을 설치하세요 (최초 1회):

```bash
# 1단계: 마켓플레이스 등록
/plugin marketplace add tienne/gestalt

# 2단계: 플러그인 설치
/plugin install gestalt@gestalt
```

설치가 끝나면 Claude Code에서 바로 사용할 수 있어요:

```bash
# 요구사항 인터뷰 시작
/interview "사용자 인증 시스템"

# 인터뷰 완료 후 Spec 생성
/spec

# Spec을 실행 계획으로 만들고 실행
/execute
```

---

## Gestalt가 해결하는 문제

AI에게 무엇을 만들지 설명하는 건 생각보다 어려워요. 방향은 맞는데 세부 구현이 기대와 달라 다시 처음부터 시작하게 되는 일이 생기죠.

Gestalt는 코드를 작성하기 전에 요구사항을 함께 구체화해줘요. 게슈탈트 심리학 원리를 토대로 인터뷰를 진행하면서 빠진 요구사항, 핵심 기능, 모순되는 조건을 체계적으로 짚어줘요.

인터뷰를 마치면 결과가 **Spec**으로 정리돼요. 목표, 제약조건, 완료 기준을 담은 이 문서가 실행 계획부터 코드 리뷰까지 이후 모든 단계의 기준이 돼요.

### 다섯 가지 게슈탈트 원리

- **Closure** — 빠진 요구사항과 암묵적 가정을 찾아요
- **Proximity** — 함께 묶여야 할 기능과 태스크를 식별해요
- **Similarity** — 요구사항 전반의 반복 패턴을 파악해요
- **Figure-Ground** — 핵심 MVP(전경)와 선택사항(배경)을 구분해요
- **Continuity** — 의존성 체인을 검증하고 모순을 감지해요

> "전체는 부분의 합보다 크다." — 아리스토텔레스

### Passthrough 모드는 어떻게 작동하나요?

Gestalt는 **MCP 서버**로 실행돼요. Claude Code나 Codex 같은 호스트 코딩 에이전트를 통해 사용할 경우 호스트가 LLM 역할을 담당해요 — Gestalt는 프롬프트와 컨텍스트를 반환하고, 실제 추론은 호스트가 해요.

> **참고해 주세요** — Execute 단계는 API 키 설정 여부와 무관하게 **항상 Passthrough 모드**로 동작해요. Execute는 호스트의 도구(Bash, Edit 등)로 실제 파일 수정과 코드 실행을 수행하기 때문에, 호스트가 LLM 주체가 되는 게 설계 의도예요. 자체 LLM으로 대체하는 모드는 따로 없어요(미구현이 아니라 설계상 그래요).

```
Claude Code
       │
       ▼ /interview "주제"
  Gestalt MCP 서버
  (컨텍스트 + 프롬프트 반환)
       │
       ▼
  Claude Code가 프롬프트 실행
  (질문 생성, 점수 산출, 계획 수립)
       │
       ▼
  Gestalt MCP 서버
  (검증, 상태 저장, 단계 진행)
       │
       ▼ 해상도 ≥ 0.8 될 때까지 반복
  최종 Spec → 실행 계획
```

> **참고해 주세요** — Claude Code 없이 터미널에서 LLM을 직접 부르는 CLI 명령(`interview`, `spec`, `explain-eval`, `explain-check --judge`)을 실행할 때만 `ANTHROPIC_API_KEY`가 필요해요. 나머지 CLI 명령은 키 없이 돌아요.

---

## 프로젝트 메모리

Spec과 실행 결과는 레포 루트의 `.gestalt/memory.json`에 자동으로 저장돼요.

```json
{
  "specHistory": [
    { "specId": "...", "goal": "Build a user auth system", "sourceType": "text" }
  ],
  "executionHistory": [],
  "architectureDecisions": []
}
```

- **커밋하세요** — `.gestalt/memory.json`은 일반 JSON 파일이에요. 커밋해두면 팀원도 `git pull` 후 이전 결정 사항을 그대로 이어받을 수 있어요. 충돌을 피하려면 [merge driver를 등록](docs/memory-team-sharing.md)하세요.
- **컨텍스트 반영** — 다음 Spec을 생성할 때 이전 목표와 아키텍처 결정 사항이 프롬프트에 자동으로 반영돼요. 인터뷰를 시작할 때는 최근 스펙 5개에 더해 주제와 단어가 겹치는 예전 스펙도 최대 3개까지 찾아 넣어요. 맞는 스펙이 없으면 넣지 않아요.

---

## 설치

> **Windows 호스트는 지원하지 않아요.** 플러그인이 MCP 서버를 `sh -c`로 띄우는데 Windows 호스트에서는 이게 안 돌고 CI도 Ubuntu와 macOS에서만 돌려요. 그래도 Windows에서 써보려면 `npm i -g @tienne/gestalt`로 전역 설치한 다음 MCP 설정에 `"command": "gestalt"`, `"args": ["serve"]`, `"env": { "GESTALT_FOLLOW_PLUGIN": "0" }`을 직접 넣으세요. [옵션 3](#옵션-3-claude-code-cli)과 같은 방식이에요.

### 옵션 1: Claude Code 플러그인 (권장)

설치 한 번에 MCP 서버, 슬래시 커맨드, Gestalt 에이전트, 프로젝트 컨텍스트를 모두 쓸 수 있어요.

**터미널에서:**

```bash
claude plugin install gestalt@gestalt
```

**Claude Code 세션 내에서:**

```bash
# 1단계: 마켓플레이스 등록 (최초 1회)
/plugin marketplace add tienne/gestalt

# 2단계: 플러그인 설치
/plugin install gestalt@gestalt
```

기본 제공 항목:

| 항목 | 내용 |
|------|------|
| **MCP 도구** | `ges_interview`, `ges_generate_spec`, `ges_execute`, `ges_create_agent`, `ges_agent`, `ges_status`, `ges_code_graph`, `ges_graph_visualize`, `ges_benchmark`, `ges_generate_kb`, `ges_search`, `ges_sync`, `ges_pr`, `ges_peer`, `ges_architecture`, `ges_blick`, `ges_research`, `ges_digest`, `ges_prd`, `ges_onboarding`, `ges_device` — [MCP 레퍼런스](./docs/mcp-reference.md) 참고 |
| **슬래시 커맨드** | 워크플로 스킬 — `/interview`, `/spec`, `/execute`, `/review`, `/pr`, `/brief`, `/jira-create`, `/slack-send` 등. 전체 목록은 [스킬](#스킬) |
| **에이전트** | 파이프라인 에이전트, [Role 에이전트와 Review 에이전트](#6단계--code-review-코드-리뷰) |
| **CLAUDE.md** | 프로젝트 컨텍스트 및 MCP 사용 가이드 자동 추가 |

> **Node.js >= 22.0.0** 필요 — [nvm](https://github.com/nvm-sh/nvm) 사용 시: `nvm install 22 && nvm use 22`

---

### 옵션 2: Claude Code Desktop

먼저 전역 설치한 다음, 설정이 그 바이너리를 가리키게 하세요:

```bash
npm install -g @tienne/gestalt
```

```json
{
  "mcpServers": {
    "gestalt": {
      "command": "gestalt",
      "args": ["serve"],
      "env": { "GESTALT_FOLLOW_PLUGIN": "0" }
    }
  }
}
```

Claude Code Desktop을 재시작하면 MCP 도구가 즉시 사용 가능해요. 슬래시 커맨드는 플러그인 설치 또는 별도 스킬 설정이 필요해요.

`npx -y @tienne/gestalt`도 되긴 하는데, 그 전에 [기동 타임아웃](#기동-타임아웃)을 읽어보세요. 데스크톱 앱이 이 문제에 제일 잘 걸립니다.

---

### 옵션 3: Claude Code CLI

```bash
npm install -g @tienne/gestalt
claude mcp add gestalt -e GESTALT_FOLLOW_PLUGIN=0 -- gestalt serve
```

또는 `~/.claude/settings.json`을 직접 편집하세요:

```json
{
  "mcpServers": {
    "gestalt": {
      "command": "gestalt",
      "args": ["serve"],
      "env": { "GESTALT_FOLLOW_PLUGIN": "0" }
    }
  }
}
```

---

### 기동 타임아웃

서버가 붙을 때는 붙고 어떨 때는 `Connection closed`로 끊긴다면, 원인은 대개 Gestalt가 아니라 `npx`입니다. 알아둘 게 셋입니다.

**npx는 기동할 때마다 레지스트리를 조회합니다.** 버전을 정확히 박아도 마찬가지예요. npm 상대로 재봤더니 캐시가 데워졌을 때 1.9초, 비었을 때 20초, 레지스트리에 못 닿으면 70초를 매달린 뒤 실패했습니다. Claude Code는 stdio 서버에 `initialize` 응답까지 30초를 주므로 콜드 상태와 오프라인 상태가 둘 다 끊긴 연결로 나타납니다. 전역 설치해서 `gestalt serve`를 직접 부르면 이 과정이 통째로 사라집니다.

**GUI로 띄운 세션은 PATH가 다릅니다.** 터미널 밖에서 시작한 것들 — 데스크톱 앱, 런처, launchd — 은 버전 매니저가 빠진 PATH를 물려받아서 `npx`를 아예 못 찾고 즉시 죽습니다. `command`에 절대 경로를 주거나 서버 항목에 `env.PATH`를 지정하세요.

**Claude Code에서 `startup_timeout_sec`는 아무 일도 안 합니다.** 그건 Codex 키예요. Claude Code는 `MCP_TIMEOUT` 환경변수(밀리초)를 읽으므로 `settings.json`에 넣어야 Claude Code 프로세스까지 전달됩니다:

```json
{
  "env": { "MCP_TIMEOUT": "180000" }
}
```

플러그인 설치(옵션 1)는 앞의 둘을 `scripts/mcp-serve.sh`가 알아서 처리해요. Node는 nvm, fnm, Volta, Homebrew 밑에서 찾고요. 전역 설치된 `gestalt`는 버전이 플러그인 핀과 같을 때만 씁니다. 핀과 다른 버전이 깔려 있으면 경고만 남기고 무시해서 플러그인만 업데이트해도 최신으로 뜨고요. 그 외에는 핀된 버전을 npm 캐시에서 바로 해석합니다.

터미널의 `gestalt`도 같은 식으로 플러그인을 따라가요. `npm i -g`로 깐 전역 설치본은 설치된 gestalt 플러그인을 찾아서 버전이 다르면 그 플러그인의 런처로 명령을 넘겨요. 그래서 플러그인만 업데이트해도 CLI가 같이 올라가요.

찾는 자리는 Claude Code에서 사용자 범위로 설치한 `gestalt@gestalt`와 Codex에서 켜 둔 gestalt 마켓플레이스 플러그인(`CODEX_HOME`이나 `~/.codex`)이에요. Claude Code는 `CLAUDE_CONFIG_DIR`과 `~/.claude`의 `installed_plugins.json`을 모두 보고 그 자리의 `settings.json`에서 플러그인을 꺼 뒀으면 건너뛰어요. 설치가 여럿이면 가장 높은 버전을 따르고 전역 쪽이 더 새 버전이어도 플러그인을 따라요.

레포 체크아웃이나 프로젝트 의존성, npx 캐시에서 도는 실행은 그 버전 그대로 돌아요. 다만 버전을 고정하지 않은 `npx -y @tienne/gestalt`는 전역에 어떤 버전이 깔려 있든 전역 실행 파일을 부르니, 버전을 꼭 고정해야 하면 `GESTALT_FOLLOW_PLUGIN=0`을 함께 주세요. 플러그인 매니페스트의 MCP 기동과 `gestalt update`, 이 문서의 Claude Code와 Codex 예시는 이미 그렇게 해 뒀어요. Grok이나 Gemini 명령처럼 다른 방법으로 등록하면 그 env에도 같은 값을 넣어 주세요. 이미 등록해 둔 Codex는 `config.toml`(`CODEX_HOME`이나 `~/.codex`)의 `[mcp_servers.gestalt.env]`에 `GESTALT_FOLLOW_PLUGIN = "0"`을 직접 넣어 주세요. `gestalt update`는 npx 등록을 건드리지 않아요. 넘길 때 npm 캐시를 한 번 거쳐서 전역 버전이 플러그인과 다시 같아질 때까지 호출마다 2초쯤 더 걸려요.

---

### 옵션 4: OpenAI Codex 플러그인

Claude Code 플러그인과 똑같이 MCP 서버랑 워크플로 스킬 전부를 한 번에 받아요.

```bash
codex plugin marketplace add tienne/gestalt
codex plugin add gestalt@gestalt
```

기본 제공 항목:

| 항목 | 내용 |
|------|------|
| **MCP 도구** | `ges_*` 전부 — [MCP 레퍼런스](./docs/mcp-reference.md) 참고 |
| **스킬** | [스킬](#스킬)에 있는 것 전부 (`gestalt:review`, `gestalt:pr` 포함) |
| **에이전트** | [Role 에이전트와 Review 에이전트](#6단계--code-review-코드-리뷰) (스킬이 읽을 수 있게 같이 들어감) |

스킬은 다음 Codex 세션부터 잡혀요. 슬래시 커맨드랑 Claude Code Task 패널은 Claude Code 전용이라, Codex에서는 하려는 일을 말로 설명하면 Codex가 해당 `SKILL.md`를 읽어 진행해요.

설치 후 새 세션에서 “Gestalt 상태 확인해줘” 또는 “이 프로젝트를 Codex용 Gestalt로 초기화해줘”라고 요청하면 돼요.
MCP 초기화 때 Codex를 인식해서 실행 컨텍스트는 기본으로 `AGENTS.md`에 기록하고 에이전트 모델은 현재
Codex 세션을 상속해요. 명시한 `client`와 모델 설정은 유지하며 `client: "both"`면 두 호스트 파일에 계속 기록해요.
프로젝트에 Codex 설정을 남기려면 초기화 스킬에 요청하면 돼요. 스킬이 아래의 버전 고정 런처로
`setup --client codex`를 실행해요. 코드 그래프와 Git 훅까지 설정하려면 `init --client codex`를
실행하고 고정된 CLI가 아직 이 옵션을 지원하지 않으면 호환 절차를 적용해요.

스킬은 [호스트 어댑터](./plugin/skills/_shared/host-runtime.md)로 Claude 도구 예시를 현재 Codex 도구에 맞춰 실행해요.
CLI 검사는 [버전 고정 런처](./plugin/skills/_shared/cli-launcher.md)를 거쳐서 전역 `gestalt` 설치가 필요 없어요.
첫 CLI 실행은 플러그인과 같은 npm 버전을 내려받을 수 있으니 Node.js >=22와 npm이 PATH에 있어야 해요.

연결이 실패하면 MCP 상태와 Node/npm부터 확인해요. 호스트나 모델이 예상과 다르면 `ges_status`의 `hostClient`,
`client`, `tierModels`를 먼저 확인해요. Claude Task 패널과 Gestalt의 현재 Claude Code 훅 통합은 Codex 실행을 막지 않아요.

Gestalt는 코드 그래프 자동 주입, WebFetch 캐시, peer 보는 중 표시 훅을 아직 Codex에 통합하지 않았어요.
Codex desktop 자체는 수동 설치한 플러그인의 훅을 지원하지만 명시적 trust가 필요하고
훅이 포함된 플러그인은 public directory에 제출할 수 없어요.
Codex에도 훅이 하나 있어요. 컨덕터를 맡은 Orca 봇이 파일을 직접 고치지 못하게 막는 훅이고 `gestalt-write-guard`라는 별도 플러그인으로 설치해요.
필요할 때만 설치하면 되고 `/hooks`에서 승인하기 전에는 아무것도 안 막아요.

```bash
codex plugin add gestalt-write-guard@gestalt
```

[Codex 훅 지원 범위](./docs/codex-hooks.md)에 2026-11-05 확인한
[공식 근거](https://developers.openai.com/plugins/build/plugins)와 Orca를 포함한 호스트별 경계를 정리했어요.

---

### 옵션 5: OpenAI Codex CLI (MCP만)

스킬 없이 MCP 도구만 쓰려면 이렇게 해요.

```bash
codex mcp add gestalt --env GESTALT_FOLLOW_PLUGIN=0 -- npx -y @tienne/gestalt serve
```

그리고 프로젝트의 `gestalt.json`에 `"client": "codex"`를 넣으면 실행 컨텍스트가 `AGENTS.md`에 기록돼요 (Codex가 자동으로 읽는 파일이에요).

```json
{
  "$schema": "./node_modules/@tienne/gestalt/schemas/gestalt.schema.json",
  "client": "codex"
}
```

환경변수 `GESTALT_CLIENT=codex`로도 됩니다.

Codex는 호스트 패스스루로 동작해요 — Gestalt가 프롬프트와 구조화된 컨텍스트를 돌려주고, 추론이랑 파일 수정, 명령 실행은 Codex가 해요. `client`가 `"codex"`면 셸에 `ANTHROPIC_API_KEY`가 있어도 이 동작은 그대로예요.

---

### 옵션 6: Grok Build 플러그인

Grok Build TUI/CLI용으로 MCP 서버랑 워크플로 스킬을 한 번에 받아요. Grok은 `.grok-plugin/marketplace.json`을 읽어요. Claude 마켓플레이스는 레포 루트를 복사하니 여기서 쓰지 마세요.

```bash
grok plugin marketplace add tienne/gestalt
grok plugin install gestalt --trust
```

그리고 프로젝트의 `gestalt.json`에 `"client": "grok"`를 넣으면 실행 컨텍스트가 `.grok/rules/gestalt-active.md`에 기록돼요 (Grok이 항상 읽는 경로예요).

```json
{
  "$schema": "./node_modules/@tienne/gestalt/schemas/gestalt.schema.json",
  "client": "grok"
}
```

환경변수 `GESTALT_CLIENT=grok`로도 됩니다.

Grok도 호스트 패스스루로 동작해요 — Gestalt가 프롬프트와 구조화된 컨텍스트를 돌려주고, 추론이랑 파일 수정, 명령 실행은 Grok이 해요. `client`가 `"grok"`면 셸에 `ANTHROPIC_API_KEY`가 있어도 이 동작은 그대로예요. `"both"`는 Claude랑 Codex만 쓰고 Grok 경로는 쓰지 않아요.

---

### 옵션 7: Grok Build CLI (MCP만)

스킬 없이 MCP 도구만 쓰려면 이렇게 해요.

```bash
grok mcp add gestalt -- npx -y @tienne/gestalt serve
```

`gestalt`를 전역에도 깔았다면 버전과 상관없이 이 서버 env에 `GESTALT_FOLLOW_PLUGIN=0`을 넣어 주세요.

그리고 옵션 6처럼 `"client": "grok"`를 넣으면 실행 컨텍스트가 `.grok/rules/gestalt-active.md`에 기록돼요. 워크플로 스킬이 필요하면 옵션 6을 쓰세요.

---

## 사용법: 전체 파이프라인

### 1단계 — 인터뷰

주제를 입력해 인터뷰를 시작하세요. 한 줄짜리 문장도 충분해요.

```bash
/interview "Stripe로 결제 플로우를 만들고 싶어"
```

각 라운드는 모호한 부분을 집중적으로 파악해요:

- **Closure** — 빠진 요구사항과 말하지 않고 가정한 것을 찾아요
- **Proximity** — 함께 묶여야 할 기능을 식별해요
- **Similarity** — 요구사항에 반복되는 패턴을 파악해요
- **Figure-Ground** — 핵심 MVP와 선택사항을 구분해요
- **Continuity** — 모순이나 충돌을 검증해요

**해상도가 ≥ 0.8에 도달할 때까지** 인터뷰가 계속돼요:

```
1라운드 → 해상도: 0.28  (모르는 것이 많음)
4라운드 → 해상도: 0.55  (점점 명확해짐)
8라운드 → 해상도: 0.81  ✓ Spec 생성 준비 완료
```

#### 인터뷰가 길어질 때 (Context Compression)

라운드가 5개를 초과하면 Gestalt가 자동으로 압축을 제안해요. `compress` action을 쓰면 이전 대화를 요약해 컨텍스트를 줄일 수 있어요:

```
1. respond 응답에 needsCompression: true + compressionContext 포함
2. ges_interview({ action: "compress", sessionId }) → compressionContext 반환
3. caller가 요약 생성 후 제출 → 세션에 저장
```

이후 라운드에서 압축된 요약이 자동으로 반영돼요.

---

### 2단계 — Spec 생성

**옵션 A — 텍스트로 바로 생성 (인터뷰 불필요):**

```bash
ges_generate_spec({ text: "Stripe로 결제 플로우 구현" })
```

**옵션 A-2 — 내장 템플릿 사용:**

3가지 내장 템플릿으로 빠르게 시작할 수 있어요:

| 템플릿 ID | 설명 |
|-----------|------|
| `rest-api` | REST API 서버 (인증, CRUD, OpenAPI) |
| `react-dashboard` | React 대시보드 앱 (차트, 필터, 반응형) |
| `cli-tool` | CLI 도구 (서브커맨드, 설정, 배포) |

```bash
ges_generate_spec({ text: "JWT 인증이 포함된 API", template: "rest-api" })
```

**옵션 B — 완료된 인터뷰에서 생성:**

```bash
/spec
```

이후 단계 전체의 기준이 되는 **Spec**을 생성해요:

```
goal                → 명확한 프로젝트 목표
constraints         → 기술적·비즈니스적 제약 조건
acceptanceCriteria  → 측정 가능한 완료 기준
ontologySchema      → 엔티티-관계 모델 (entities + relations)
gestaltAnalysis     → 게슈탈트 원리별 핵심 발견 사항
```

---

### 3단계 — Execute (계획 + 실행)

Spec에서 실행 계획을 만들어 실행해요:

```bash
/execute
```

> Execute는 **항상 Passthrough 모드**로 동작해요 — 실제 파일 수정과 코드 실행은 호스트 코딩 에이전트가 도구(Bash, Edit 등)로 수행해요. API 키를 설정해도 Execute가 자체 LLM 모드로 바뀌지 않아요. 그런 모드는 설계상 존재하지 않아요.

**Planning 단계**에서 4가지 게슈탈트 원리를 고정 순서로 적용해요:

| 단계 | 원리 | 역할 |
|:---:|-----------|-------------|
| 1 | **Figure-Ground** | 완료 조건(AC)을 핵심(전경) vs. 보조(배경)로 분류 |
| 2 | **Closure** | AC를 원자적 태스크로 분해 (암묵적 태스크 포함) |
| 3 | **Proximity** | 관련 태스크를 도메인별 그룹으로 묶음 |
| 4 | **Continuity** | 의존성 DAG 검증 — 순환 없음, 위상 정렬 순서 확인 |

**Execution 단계**에서 위상 정렬 순서대로 태스크를 실행해요. 태스크를 완료할 때마다 실제로 바뀐 파일을 태스크 보고나 계획과 견줘 벗어난 비율을 `driftScore.code`에 남겨요. 기록만 하는 값이라 경고를 띄우거나 재실행 대상을 정하는 데 쓰지 않아요.

#### 병렬 실행 (Parallel Groups)

계획을 확정한 응답(`plan_submit`이나 `plan_complete`)에 `parallelGroups: string[][]`이 포함돼요. 의존성이 없는 태스크를 같은 그룹으로 묶어 동시에 실행해요:

```json
"parallelGroups": [
  ["setup-db", "setup-env"],   // 동시 실행 가능
  ["create-schema"],           // 위 그룹 완료 후 실행
  ["seed-data", "run-tests"]   // 동시 실행 가능
]
```

#### 실행 이어하기 (Resume)

실행 중 세션이 중단되어도 이어서 계속할 수 있어요:

```bash
ges_execute({ action: "resume", sessionId: "<id>" })
```

`ResumeContext`를 반환해요: 완료된 태스크 목록, 다음 태스크, 진행률(%). `ges_status` 응답에도 `resumeContext`가 자동으로 포함돼요.

#### Brownfield 감사 (Audit)

기존 코드베이스가 있을 때 Spec 대비 구현 현황을 분석할 수 있어요:

```bash
# 1단계: 감사 컨텍스트 요청
ges_execute({ action: "audit", sessionId: "<id>" })
→ auditContext (systemPrompt, auditPrompt) 반환

# 2단계: 코드베이스 스냅샷 + 감사 결과 제출
ges_execute({
  action: "audit",
  sessionId: "<id>",
  codebaseSnapshot: "...",
  auditResult: { implementedACs: [0,2], partialACs: [1], missingACs: [3], gapAnalysis: "..." }
})
```

#### 실행 진행 패널

`/execute` 실행 중 Claude Code Task 패널에 진행 상태가 실시간으로 표시돼요. Planning 단계부터 Evaluate까지 완료 태스크 수, 현재 태스크 이름, 실패 수, 병렬 그룹 구조가 자동으로 갱신돼요.

#### 하위 에이전트 생성 (Spawn)

실행 중에 복잡한 태스크를 하위 태스크로 나눌 수 있어요:

```bash
ges_execute({
  action: "spawn",
  sessionId: "<id>",
  parentTaskId: "task-3",
  subTasks: [
    { title: "DB 스키마 작성", description: "..." },
    { title: "마이그레이션 실행", description: "...", dependsOn: ["spawned-<id>"] }
  ]
})
```

---

### 4단계 — Evaluate (평가)

실행 후 2단계 평가가 자동으로 실행돼요:

| 단계 | 방식 | 실패 시 |
|:---:|-------|-----------|
| 1 | **Structural** — lint → build → test 실행 | 조기 종료(short-circuit); 2단계 건너뜀 |
| 2 | **Contextual** — LLM이 각 AC + goal alignment 검증 | Evolution Loop 진입 |

**성공 조건:** `score ≥ 0.85` AND `goalAlignment ≥ 0.80` AND 실패한 명령 검사 없음 AND `humanEye` AC는 모두 사람이 승인 AND 막힌 태스크 없음 AND 막힘이 풀렸으면 그 뒤에 다시 평가했음

---

### 5단계 — Evolve (진화)

평가가 실패하면 Evolution Loop가 동작해요. 세 가지 복구 흐름을 제공해요:

**Flow A — Structural Fix** (lint/build/test 실패 시)
```
evolve_fix → 수정 태스크 제출 → 재평가
```

**Flow B — Contextual Evolution** (AC 점수 미달 시)
```
evolve → Spec 패치 (AC/constraints) → 영향받은 태스크 재실행 → 재평가
```

Spec 패치 범위: AC와 constraints는 자유롭게 수정할 수 있어요. ontology는 추가/변경만 가능하고, **goal은 변경할 수 없어요**.

**Flow C — Lateral Thinking** (답보 상태 감지 시)

종료하는 대신 Lateral Thinking Persona를 순서대로 적용하며 다른 접근을 시도해요:

| 답보 상태 패턴 | Persona | 전략 |
|--------------------|---------|---------|
| Hard cap 도달 | **Multistability** | 다른 각도로 보기 |
| 진동하는 점수 | **Simplicity** | 단순하게 줄이고 수렴 |
| 진전 없음 (no drift) | **Reification** | 빠진 것 채우기 |
| 효과 감소 | **Invariance** | 성공한 패턴 복제 |

4개 Persona를 모두 소진하면 세션이 끝나지 않고 **Human Escalation** 게이트에서 멈춰요(`awaiting_human`). 막힌 지점과 선택지(스펙 수정, 직접 처리, 재시작, 중단)를 보여주고 사람의 결정과 이유를 `gate_resolve`로 받아요. 스펙 수정이나 직접 처리를 고르면 세션이 이어져요. 결정은 Memory에 남아 다음 인터뷰에 반영돼요.

**종료 조건:**

| 조건 | 트리거 |
|-----------|---------|
| `success` | score ≥ 0.85 AND goalAlignment ≥ 0.80 AND 실패한 명령 검사 없음 AND `humanEye` AC는 모두 사람이 승인 AND 막힌 태스크 없음 AND 막힘이 풀렸으면 그 뒤에 다시 평가했음 |
| `stagnation` | 2회 연속 delta < 0.05 |
| `oscillation` | 2회 연속 점수 역전 |
| `hard_cap` | structural 3회 + contextual 3회 실패 |
| `caller` | 수동 종료 |
| `blocked_task_abort` | 막힌 태스크에서 사람이 실행 종료를 선택 |
| `human_escalation` | 4개 lateral persona 소진 후 게이트에서 재시작이나 중단을 고름 |

---

### 6단계 — Code Review (코드 리뷰)

Evolution 완료 후 코드 리뷰 파이프라인이 자동으로 실행돼요:

```
review_start → 에이전트 관점 제출 → 합의 → 자동 수정
```

내장 **Role 에이전트**가 각자 맡은 영역의 관점으로 리뷰해요. 표에는 대표 에이전트만 실었고 `jira-writer`나 `code-review-writer`처럼 스킬이 쓰는 에이전트도 같은 `plugin/role-agents/` 디렉토리에 들어 있어요:

| 에이전트 | 도메인 |
|-------|--------|
| `architect` | 시스템 설계, 확장성 |
| `frontend-developer` | UI, React, 접근성 |
| `backend-developer` | API, 데이터베이스, 서버 |
| `devops-engineer` | CI/CD, 인프라, 모니터링 |
| `qa-engineer` | 테스팅, 품질, 자동화 |
| `designer` | UX/UI, 디자인 시스템 |
| `product-planner` | 로드맵, 사용자 스토리, 지표 |
| `researcher` | 분석, 데이터, 벤치마크 |
| `technical-writer` | 문서화, API 문서, 가이드, README |

내장 **Review 에이전트**가 각자 한 관점으로 코드를 집중 분석해요:

| 에이전트 | 집중 영역 |
|-------|-------|
| `security-reviewer` | 인젝션, XSS, 인증 취약점, 시크릿 |
| `performance-reviewer` | 메모리 누수, N+1 쿼리, 번들 크기, 비동기 |
| `quality-reviewer` | 가독성, SOLID, 에러 핸들링, DRY, 코드와 어긋난 문서 |
| `correctness-reviewer` | 분기와 경계값, 상태 수명, 비동기 순서와 늦은 응답, 호출자와 피호출자의 계약 |
| `test-reviewer` | 테스트가 동작을 실제로 지키는지 — 약한 단언, 가드를 지워도 통과하는 테스트, 실제 계약과 어긋난 mock |
| `spec-alignment-reviewer` | diff와 지라 티켓 AC, 기획서 최신본, 연관 백엔드 PR 대조 (그 자료가 있을 때만 돈다) |
| `frontend-reviewer` | UI·React 리뷰, 접근성, 번들 최적화 |
| `comment-reviewer` | 주석 위생 — 코드 반복, 죽은 코드, 어긋난 주석, 티켓 없는 TODO |
| `writing-reviewer` | 바뀐 문서와 사용자에게 보이는 문자열의 문장, 어투와 어휘 |
| `harness-reviewer` | 스킬과 에이전트 문서, 레포 간 참조, 자기오염, 사본 어긋남 |

파이프라인 밖에서도 `/agent`로 언제든 에이전트를 쓸 수 있어요:

```bash
# 사용 가능한 에이전트 목록 조회
/agent

# 특정 에이전트로 원하는 태스크 실행
/agent architect "이 코드베이스의 모듈 경계를 리뷰해줘"
/agent security-reviewer "이 인증 코드의 취약점을 확인해줘"
/agent technical-writer "이 모듈의 README를 작성해줘"
```

인터뷰 결과에서 커스텀 Role 에이전트를 만들 수도 있어요:

```
# 인터뷰 완료 후 커스텀 에이전트 생성

# 1단계: 에이전트 생성 컨텍스트 요청
ges_create_agent  →  action: "start", sessionId: "<id>"
                  →  agentContext 반환 (systemPrompt, creationPrompt, schema)

# 2단계: 생성한 AGENT.md 내용 제출
ges_create_agent  →  action: "submit", sessionId: "<id>", agentContent: "..."
                  →  agents/{name}/AGENT.md 생성
```

---

### 스킬

Claude Code에서는 스킬마다 슬래시 커맨드로 불러요. Codex에서는 같은 스킬이 `gestalt:<이름>`이고 하려는 일을 말로 설명하면 Codex가 골라 읽어요. 비슷한 스킬 중 뭘 써야 할지 헷갈리면 [스킬 고르기](./docs/choosing-skills.md)를 보세요.

| 스킬 | 언제 쓰나요 |
|------|-------------|
| `/interview` | 게슈탈트 원리 기반 문답으로 해상도 점수가 0.8에 닿을 때까지 요구사항을 구체화해요. Spec은 만들지 않아요 |
| `/spec` | 끝난 인터뷰로 Spec을 만들어요 |
| `/execute` | 이미 있는 Spec을 검증된 실행 계획으로 바꾸고 실행, 평가, 진화까지 이어가요 |
| `/solve` | 인터뷰, 스펙, 실행을 중간에 멈추지 않고 한 루프로 돌려요 |
| `/dispatch` | 실행 세션에서 착수할 수 있는 태스크를 외부 에이전트 런타임(Orca)의 터미널로 나눠 보내요. 선택 기능이라 외부 런타임이 없으면 `/execute`의 기본 병렬 경로가 나아요 |
| `/handoff` | 일을 어디에 맡길지(메인, 서브에이전트, 하위 워크트리, 독립 워크트리) 고르고 model과 effort를 쌍으로 정해 실제로 넘겨요. 워크트리 위임은 오르카가 있으면 오르카를 먼저 써요 |
| `/setup` | 레포를 처음 설정해요. `gestalt.json`을 만들고 코드 그래프를 빌드하고 post-commit 훅을 깔아요 |
| `/build-graph` | 코드 지식 그래프만 빌드하거나 다시 빌드해요 |
| `/blast-radius` | 코드를 고치기 전에 영향받을 파일을 찾아 그 파일만 컨텍스트에 올려요 |
| `/diff-radius` | 커밋 안 한 변경과 스테이징한 변경이 어디까지 영향을 주는지 봐요 |
| `/architecture` | 화면에서 DB까지, 또는 배포 경로를 그림으로 그려요. 실선은 전부 코드나 API 명세 근거가 있고 확인 못 한 연결은 점선이나 미해결 질문으로 남아요 |
| `/doubt` | 만드는 중에 내린 결정 하나(분기 로직, 되돌리기 어려운 작업, 보안 성질 주장)를 산출물과 계약만 붙여 맥락 없는 서브에이전트에게 넘기고 반박부터 받아요. 세 번 안에 멈춰요 |
| `/test-write` | 파일이나 diff에 단위 테스트를, 여러 화면을 지나는 흐름에 e2e 테스트를 써요. e2e는 레포에 있는 러너로 써요. 케이스마다 기대값의 출처를 달아 보여주고 승인받은 뒤에 써요. 제품 코드를 한 군데씩 깨서 테스트가 실패하는지 확인하고 되돌려요 |
| `/recurring-mistake` | 두 번 나온 리뷰 의견을 타입이나 린트 규칙, 테스트로 막아요. 직접 알려준 것과 로컬 PR 리뷰, GitHub 리뷰 코멘트에서 반복을 찾고 승인받기 전에는 아무것도 고치지 않아요. 검사는 임시 워크트리에 과거 실수를 되살렸을 때 실패하고 지금 코드에서는 통과하는 것을 확인한 뒤에만 추가해요 |
| `/review` | PR이나 브랜치, 커밋을 [Review 에이전트](#6단계--code-review-코드-리뷰)로 검토해요. 대상이 PR이면 인라인 코멘트까지 남겨요 |
| `/review-loop` | 남의 GitHub PR을 리뷰어로 끝까지 따라가요. 리뷰하고 판정을 남긴 뒤 작성자 대응을 기다렸다가 approve가 날 때까지 재리뷰해요 |
| `/review-reply` | 내 PR에 달린 리뷰 코멘트를 처리해요. 고치고 커밋한 뒤 `code-review-responder`가 쓴 답글을 남겨요 |
| `/pr` | diff와 레포 규칙으로 PR 본문을 써서 GitHub에 `gh`로 올려요 |
| `/local-pr` | 레포 밖으로 안 나가는 PR이에요. 에이전트끼리 코드를 주고받을 때 쓰고 `gh`도 인증도 원격도 필요 없어요 |
| `/ship` | 로컬 PR로 리뷰를 수렴시킨 뒤 GitHub에 draft PR로 올리고 Copilot 리뷰까지 받아요 |
| `/brief` | 성과 보고, 제안서, RFC, 의사결정 메모를 이해관계자가 읽을 산문으로 써요 |
| `/presentation` | 발표 자료를 만들어요. `presentation-writer`가 콘텐츠를 쓰고 `presentation-designer`가 Reveal.js HTML로 조립해요 |
| `/promo` | 프로젝트나 사이트, PR, 지라 티켓, 체인지로그로 20초 안팎의 홍보 영상(MP4)과 공유 문구를 만들어요. 기본은 렌더 프레임워크 없이 헤드리스 브라우저와 ffmpeg로 그리고 음악도 코드로 합성해요. 원하면 HyperFrames나 Remotion도 써요. 장면마다 출처를 달아 지어낸 주장을 걸러요 |
| `/video-digest` | 유튜브 영상이나 영상 파일로 요약 뷰어를 만들어요. 불릿마다 근거가 된 스크립트 문장이 달리고 목차와 플레이어, 재생 위치를 따라가는 스크립트가 붙어요. 마크다운으로도 내요. [영상 요약 뷰어](./docs/video-digest.md) 참고 |
| `/lens` | 논문 PDF나 웹 글, 팟캐스트를 같이 읽어 주는 뷰어를 만들어요. 문장마다 원문 쪽과 문단 출처가 달리고 원문 표 숫자와 어긋나는 주장에는 의심 표시가, 끝에는 검증 안 된 부분이 붙어요. 선행 연구 카드와 내 노트 연결, 원문 표로 그린, 눌러 보면 바뀌는 그림도 붙여요. [읽기 렌즈](./docs/lens.md) 참고 |
| `/prd-view` | 이미 있는 PRD 마크다운을 카드형 HTML 한 장으로 바꿔요. 섹션은 원문을 따르고 블록마다 원문 줄 범위가 달리며, 화면에 옮기지 못한 줄을 알려 줘요. [PRD 뷰](./docs/prd-view.md) 참고 |
| `/onboarding` | 레포 하나를 처음 온 팀원용 소개 화면 한 장으로 만들어요. 무엇을 하는지, 어떻게 도는지, 왜 이렇게 만들었는지, 어디서 시작하는지를 담고 개발자 말과 쉬운 말을 토글로 바꿔요. 근거 없는 설명에는 "확인 안 됨"이 붙어요. 읽을 파일 순서가 필요하면 `/architecture`를 쓰세요. [온보딩 화면](./docs/onboarding.md) 참고 |
| `/research` | 경쟁사 조사부터 화면 캡처, 비교표, 판단, 열린 질문까지 한 문서로 내요. 근거 없는 칸은 채우지 않고 확인 못함으로 적어요. [경쟁사 리서치](./docs/research-pipeline.md) 참고 |
| `/market-scan` | 같은 기능을 하는 서비스 지형을 훑어 레퍼런스 후보를 골라요. 화면 캡처와 분석은 하지 않아요 |
| `/screen-ref` | 경쟁 서비스의 화면만 수집해요. 화면 지도를 만들고 개인정보를 가짜 값으로 바꿔 캡처하며 결제나 확정 직전에서 멈춰요. 해석은 쓰지 않아요 |
| `/device` | 실기기나 에뮬레이터, 시뮬레이터에서 모바일 앱 화면을 읽고 조작해요. 용도와 OS 버전으로 도구(gestalt device, iph, mobile-mcp, Maestro, idb)를 고르고 승인받아 설치한 뒤 읽고 누르고 다시 읽어요. 시키지 않은 결제나 예약 확정, 삭제, 게시 앞에서 멈춰요. `research`와 `screen-ref`가 앱 화면이 필요할 때 이 스킬을 불러요 |
| `/ux-research` | 모아 둔 화면을 사용자와 비즈니스 관점으로 읽고 와우 포인트와 페인 포인트를 써요. 관찰은 캡처에 연결하고 효과 예측에는 해석 표시를 붙여요 |
| `/reverse-plan` | 경쟁 서비스의 화면이 왜 그렇게 만들어졌는지 본업에서 거꾸로 짚고 가져올 것과 안 가져올 것을 갈라요. 전부 해석으로 써요 |
| `/explain` | 개념이나 에러, 코드를 정한 대상에게 맞춰 설명하고 `explain-check`로 판정해요 |
| `/jira-create` | `jira-writer`로 지라 티켓을 쓰고 미리보기를 승인하면 생성해요 |
| `/slack-send` | 슬랙 메시지를 작성자 어투로 다듬고 승인하면 보내거나 예약해요 |
| `/share` | 지금 세션의 [세션 공유](./docs/peer.md)를 열고 닫아요. 기다리는 팀원을 받아 주거나 거절하고 보던 사람을 끊어요. peer 데몬이 없으면 한 번 묻고 세션과 떨어진 프로세스로 띄워요(`gestalt peer daemon --detach`). 사람이 직접 칠 때만 돌고 모델이 스스로 부르지 못해요 |
| `/agent` | 전용 스킬이 없는 일에 에이전트를 직접 불러요 |

---

### CLI 모드 (Claude Code 없이 사용하기)

Claude Code 없이 터미널에서 바로 쓰고 싶다면 CLI 모드를 이용할 수 있어요. `interview`, `spec`, `explain-eval`은 LLM을 직접 부르기 때문에 **`ANTHROPIC_API_KEY`가 필요해요.** `explain-check`는 `--judge`를 켤 때만 키를 써요. 나머지 명령은 키 없이 돌아요.

```bash
# 레포 최초 설정: gestalt.json + 코드 그래프 + post-commit 훅
npx @tienne/gestalt init

# 인터랙티브 인터뷰 시작
npx @tienne/gestalt interview "주제"

# 완료된 세션에서 Spec 생성
npx @tienne/gestalt spec <session-id>

# 전체 세션 목록 확인
npx @tienne/gestalt status

# MCP 서버 수동 시작 (stdio)
npx @tienne/gestalt serve
```

| 명령 | 하는 일 |
|------|---------|
| `serve` | MCP 서버를 stdio로 띄워요. 명령을 안 주면 이게 돌아요 |
| `interview [topic]` | 인터랙티브 인터뷰. `ANTHROPIC_API_KEY` 필요 |
| `spec <session-id>` | 끝난 인터뷰로 Spec 생성. `--force`면 해상도 기준을 건너뛰어요. `ANTHROPIC_API_KEY` 필요 |
| `status [session-id]` | 세션 하나의 상태, id를 안 주면 전체 세션 목록 |
| `init` | `gestalt.json` 생성, 코드 그래프 빌드, post-commit 훅 설치. `--skip-graph`, `--skip-hook` |
| `setup` | `gestalt.json`만 생성 |
| `update` | 최신 버전을 확인하고 설치 |
| `graph-visualize` | 코드 지식 그래프를 브라우저로 열어요. `--port`, `--no-browser` |
| `pr <하위 명령>` | 레포 안에서 끝나는 로컬 PR — `create`, `list`, `show`, `diff`, `comment`, `review`, `merge`, `serve`(읽기 전용 웹 UI) 등. [로컬 PR 문서](./docs/local-pr.md) 참고 |
| `review-loop <하위 명령>` | `review-loop` 스킬이 쓰는 조회 (PR 상태, 리뷰 라운드, approve 게이트) |
| `harness-refs <하위 명령>` | `review`와 `ship` 스킬이 쓰는 레포 간 참조 검사 |
| `humanize-scan`, `humanize-check` | 문장을 AI-tell 룰북으로 검사 |
| `explain-check`, `explain-eval` | 설명본이 대상에게 읽히는지 판정하고 설명 프롬프트 두 벌을 비교. `explain-eval`과 `explain-check --judge`는 `ANTHROPIC_API_KEY` 필요 |
| `usage-report` | 이벤트 종류별 발생 횟수 |

전체 명령은 `gestalt --help`, 명령별 옵션은 `gestalt <명령> --help`로 볼 수 있어요.

---

## 설정

다음 명령어로 `gestalt.json`을 생성하세요. IDE 자동완성을 지원해요.

```bash
npx @tienne/gestalt setup
```

```json
{
  "$schema": "./node_modules/@tienne/gestalt/schemas/gestalt.schema.json",
  "llm": {
    "model": "claude-sonnet-4-20250514"
  },
  "interview": {
    "resolutionThreshold": 0.8,
    "maxRounds": 10
  },
  "execute": {
    "successThreshold": 0.85,
    "goalAlignmentThreshold": 0.80,
    "taskBreakerThreshold": 3
  }
}
```

**설정 우선순위** (높음 → 낮음): 코드 override → 쉘 환경변수 → `.env` → `gestalt.json` → 기본값

`.env`에서는 `GESTALT_`, `ANTHROPIC_`, `OPENAI_`로 시작하는 변수만 읽어요. `GESTALT_HOME`과 `GESTALT_CONDUCTOR_STATE_DIR`, `GESTALT_LENS_PYTHON`은 `GESTALT_`로 시작해도 무시해요. 레포가 명령 승인 기록이나 컨덕터 상태 저장소 위치, git 동작, 게슈탈트가 실행할 프로그램을 바꾸지 못하게 하려는 거예요. 셸에서 준 값은 그대로 써요.

잘못된 값은 경고를 출력하고 기본값을 사용해요.

### 멀티 프로바이더 설정 (LLM Tier)

작업 복잡도에 따라 서로 다른 LLM 프로바이더를 tier별로 지정할 수 있어요.

| Tier | 용도 | 예시 | 지금 쓰이는 자리 |
|------|------|------|-----------------|
| **frugal** | 가벼운 작업 — 점수 산정, 분류, 짧은 응답 | `llama3.2`, `claude-haiku-4-5` | 인터뷰 해상도 점수 산정(CLI와 `client: "both"` 한정), KB 파일별 요약(`summarize: true`일 때만) |
| **standard** | 일반 작업 — 인터뷰, 스펙 생성 | `claude-sonnet-4-20250514` | 질문 생성, Spec 생성 |
| **frontier** | 고난도 추론 | `claude-opus-4-20250514` | 아직 직접 호출 경로 없음 |

`frugal`을 설정하면 위 두 자리가 그쪽으로 내려가요. 설정하지 않으면 점수 산정은 기존처럼 standard가 맡고 KB 요약 단계는 아예 건너뜁니다. KB 요약은 tier만 설정한다고 켜지지 않아요 — `ges_generate_kb`를 `summarize: true`로 불러야 돌아갑니다.

Claude Code나 Codex로 쓰면 인터뷰가 Passthrough로 돌아서 점수를 호스트가 매겨요. 그때는 어댑터를 안 거치니 frugal 점수 산정은 CLI에서만 걸립니다. 품질 영향은 아직 안 쟀어요. `scripts/verify-frugal-scoring.ts`로 두 tier를 비교해볼 수 있습니다.

Anthropic(standard/frontier)과 Ollama(frugal)를 혼합하는 예시예요:

```json
{
  "$schema": "./node_modules/@tienne/gestalt/schemas/gestalt.schema.json",
  "llm": {
    "apiKey": "",
    "model": "claude-sonnet-4-20250514",
    "frugal": {
      "provider": "openai",
      "baseURL": "http://localhost:11434/v1",
      "apiKey": "ollama",
      "model": "llama3.2"
    },
    "standard": {
      "provider": "anthropic",
      "model": "claude-sonnet-4-20250514"
    },
    "frontier": {
      "provider": "anthropic",
      "model": "claude-opus-4-20250514"
    }
  }
}
```

> tier를 설정하지 않으면 `llm.apiKey` + `llm.model` 조합으로 모든 tier에 Anthropic을 사용해요. 기존 설정과 완전히 호환돼요.

### 환경변수

| 변수 | Config 경로 | 기본값 | 설명 |
|----------|-------------|---------|-------------|
| `ANTHROPIC_API_KEY` | `llm.apiKey` | `""` | LLM을 직접 부르는 CLI 명령(`interview`, `spec`, `explain-eval`, `explain-check --judge`)에서만 필요 |
| `GESTALT_MODEL` | `llm.model` | `claude-sonnet-4-20250514` | LLM 모델 (provider 모드) |
| `GESTALT_RESOLUTION_THRESHOLD` | `interview.resolutionThreshold` | `0.8` | 인터뷰 완료 임계값 |
| `GESTALT_MAX_ROUNDS` | `interview.maxRounds` | `10` | 최대 인터뷰 라운드 수 |
| `GESTALT_DRIFT_THRESHOLD` | `execute.driftThreshold` | `0.6` | 더는 쓰지 않아요. 기존 설정이 있어도 그대로 읽혀요 |
| `GESTALT_EVOLVE_SUCCESS_THRESHOLD` | `execute.successThreshold` | `0.85` | Evolution 성공 점수 |
| `GESTALT_EVOLVE_GOAL_ALIGNMENT_THRESHOLD` | `execute.goalAlignmentThreshold` | `0.80` | Goal alignment 임계값 |
| `GESTALT_TASK_BREAKER_THRESHOLD` | `execute.taskBreakerThreshold` | `3` | 태스크를 막는 연속 실패 횟수 (0이면 끔) |
| `GESTALT_DB_PATH` | `dbPath` | `~/.gestalt/events.db` | SQLite 이벤트 스토어 경로 |
| `GESTALT_SKILLS_DIR` | `skillsDir` | `skills` | 커스텀 스킬 디렉토리 |
| `GESTALT_AGENTS_DIR` | `agentsDir` | `agents` | 커스텀 에이전트 디렉토리 |
| `GESTALT_LOG_LEVEL` | `logLevel` | `info` | 로그 레벨 (`debug`/`info`/`warn`/`error`) |
| `GESTALT_LLM_FRUGAL_PROVIDER` | `llm.frugal.provider` | — | frugal tier 프로바이더 (`anthropic`/`openai`) |
| `GESTALT_LLM_FRUGAL_API_KEY` | `llm.frugal.apiKey` | — | frugal tier API 키 |
| `GESTALT_LLM_FRUGAL_BASE_URL` | `llm.frugal.baseURL` | — | frugal tier API 엔드포인트 (Ollama 등) |
| `GESTALT_LLM_FRUGAL_MODEL` | `llm.frugal.model` | — | frugal tier 모델 |
| `GESTALT_LLM_STANDARD_PROVIDER` | `llm.standard.provider` | — | standard tier 프로바이더 |
| `GESTALT_LLM_STANDARD_API_KEY` | `llm.standard.apiKey` | — | standard tier API 키 |
| `GESTALT_LLM_STANDARD_BASE_URL` | `llm.standard.baseURL` | — | standard tier API 엔드포인트 |
| `GESTALT_LLM_STANDARD_MODEL` | `llm.standard.model` | — | standard tier 모델 |
| `GESTALT_LLM_FRONTIER_PROVIDER` | `llm.frontier.provider` | — | frontier tier 프로바이더 |
| `GESTALT_LLM_FRONTIER_API_KEY` | `llm.frontier.apiKey` | — | frontier tier API 키 |
| `GESTALT_LLM_FRONTIER_BASE_URL` | `llm.frontier.baseURL` | — | frontier tier API 엔드포인트 |
| `GESTALT_LLM_FRONTIER_MODEL` | `llm.frontier.model` | — | frontier tier 모델 |

---

## 아키텍처

```
Claude Code
     │
     ▼  MCP / stdio transport
┌──────────────────────────────────┐
│        Gestalt MCP 서버           │
│                                  │
│  Interview Engine                │
│  ├─ GestaltPrincipleSelector     │
│  ├─ ResolutionScorer              │
│  ├─ SessionManager               │
│  └─ ContextCompressor            │
│                                  │
│  Spec Generator                  │
│  ├─ PassthroughSpecGenerator     │
│  └─ SpecTemplateRegistry         │
│                                  │
│  Execute Engine                  │
│  ├─ DAG Validator                │
│  ├─ ParallelGroupsCalculator     │
│  ├─ CodeDrift                    │
│  ├─ EvaluationEngine             │
│  ├─ AuditEngine                  │
│  └─ ExecuteSessionManager        │
│                                  │
│  Resilience Engine               │
│  ├─ StagnationDetector           │
│  ├─ LateralThinkingPersonas      │
│  └─ HumanEscalation              │
│                                  │
│  Review Pipeline                 │
│  ├─ AgentMatcher                 │
│  ├─ ContextCollector (blastRadius)│
│  └─ ReportGenerator              │
│                                  │
│  Agent System                    │
│  ├─ RoleAgentRegistry            │
│  ├─ RoleMatchEngine              │
│  └─ RoleConsensusEngine          │
│                                  │
│  Knowledge Base + Memory          │
│  ├─ KB Generator/Search/Sync     │
│  └─ ProjectMemoryStore           │
│                                  │
│  Code Graph Viz (D3.js, 로컬 HTTP)│
│                                  │
│  EventStore (SQLite WAL)         │
└──────────────────────────────────┘
```

---

## 라이선스

MIT © [tienne](https://github.com/tienne)
