# Configuration Reference

## 우선순위

설정값은 다음 순서로 병합된다 (위로 갈수록 높은 우선순위).

1. `loadConfig(overrides)` — 코드에서 직접 전달
2. Shell 환경변수 (`export GESTALT_*`)
3. `.env` 파일 (dotenv)
4. `gestalt.json` 파일
5. 기본값

`.env`에서는 `GESTALT_`, `ANTHROPIC_`, `OPENAI_`로 시작하는 변수만 읽고 나머지는 무시한다. `GESTALT_HOME`과 `GESTALT_CONDUCTOR_STATE_DIR`, `GESTALT_LENS_PYTHON`도 무시한다. 레포가 명령 승인 기록이나 컨덕터 상태 저장소의 위치, git 동작, 게슈탈트가 실행할 프로그램을 바꾸지 못하게 하려는 것이다. 셸에서 준 값은 그대로 쓴다. 프록시 변수나 `GH_TOKEN`, 리서치 출처의 API 키처럼 이름이 다른 변수는 셸에서 준다.

리뷰와 출하 기본값을 정하는 사용자 프로필은 이 병합에 안 들어간다. 따로 읽는다 → [사용자 프로필](#사용자-프로필-gestaltprofilejson)

---

## `gestalt.json`

`gestalt init` 명령으로 생성된다. JSON Schema로 IDE 자동완성을 지원한다.

```json
{
  "$schema": "./node_modules/@tienne/gestalt/schemas/gestalt.schema.json",
  "llm": { "apiKey": "", "model": "claude-sonnet-5" },
  "interview": { "resolutionThreshold": 0.8, "maxRounds": 10, "rescore": "record" },
  "execute": { "successThreshold": 0.85, "goalAlignmentThreshold": 0.8, "taskBreakerThreshold": 3, "taskBaseline": "per_task", "changeCheckIgnore": [] },
  "reasoningModel": "fable",
  "reasoningModelFallback": "opus",
  "tierModels": { "frugal": "haiku", "standard": "sonnet", "frontier": "opus" },
  "relatedRepos": ["acme/widget-kit"],
  "codeGraph": { "hooks": { "enabled": false } },
  "webFetchCache": { "enabled": false },
  "outcome": { "reworkWindowDays": 14, "autoCollect": true },
  "conductor": {
    "workerLimits": { "lookup": 5, "review": 5, "work": 10 },
    "defaultScope": "approval"
  },
  "dbPath": ".gestalt/gestalt.db",
  "logLevel": "info"
}
```

---

## `GestaltConfig` 타입

```typescript
interface GestaltConfig {
  llm: { apiKey: string; model: string };
  interview: { resolutionThreshold: number; maxRounds: number; rescore: 'off' | 'record' | 'gate' };
  execute: {
    driftThreshold: number; // 더는 쓰지 않는다. 기존 설정을 읽으려고 남겼다
    successThreshold: number;
    goalAlignmentThreshold: number;
    taskBreakerThreshold: number; // 0 이상 정수, 0이면 끔
    taskBaseline: 'per_task' | 'session'; // 완료 보고를 견줄 기준점, 기본 per_task
    changeCheckIgnore: string[]; // 바뀐 파일 대조에서 뺄 경로, 기본 []
  };
  reasoningModel: string;
  reasoningModelFallback: string;
  tierModels: {
    frugal: string;
    standard: string;
    frontier: string;
  };
  relatedRepos: string[]; // 'owner/name' 형식, 최대 64개, 기본 []
  ruleSources: Array<{
    id: string;
    kind: 'mcp' | 'file' | 'skill';
    ref: string;
    scope: string[];
    trust: 'convention' | 'delegate';
    onMissing: 'skip' | 'warn' | 'stop';
  }>;
  /** 게슈탈트가 채운다. 비어 있지 않으면 ruleSources 선언이 깨진 것이다 */
  ruleSourceErrors: string[];
  ruleSourceWarnings: string[];
  notifications: boolean;
  trustedCommands: string[]; // 최대 128개, 항목당 500자, 줄바꿈 불가, 기본 []
  codeGraph: {
    hooks: { enabled: boolean }; // Claude Code 훅 자동 주입, 기본 false
  };
  webFetchCache: { enabled: boolean }; // WebFetch 디스크 캐시 훅, 기본 false
  outcome: {
    reworkWindowDays: number; // 마지막 머지 뒤 되돌림과 재작업 후보를 세는 기간(일), 1~90 정수, 기본 14
    autoCollect: boolean; // execute_start 때 앞선 스펙들의 머지 뒤 결과를 모은다, 기본 true
  };
  conductor: {
    workerLimits: { lookup: number; review: number; work: number }; // 유형별 동시 워커 상한, 기본 5, 5, 10. 전체 한도는 합계
    maxConcurrentWorkers?: number; // 옛 칸. 받아 두기만 하고 스케줄러는 안 본다
    pollIntervalSec: number; // 진행 감시 주기, 기본 60
    waitMaxSec: number; // conductor wait가 할 일 없이 기다리는 상한(초), 기본이자 최대 1500. 마지막 tick까지 스킬이 백그라운드로 띄울 때 주는 30분 제한(timeout: 1800000) 안에 끝나게 막았다
    maxResumeAttempts: number; // 체크포인트 재개 횟수 상한, 기본 3
    staleAfterSec: number; // 소식이 이만큼(초) 없으면 끊긴 워커로 본다, 기본 1800
    rateLimitEscalateAfterSec: number; // 오르카 워커가 세션 한도에 걸린 채 이만큼(초) 지나면 사람에게 올린다, 기본 21600
    waitingEscalateAfterSec: number; // 대기를 알린 워커가 이만큼(초) 넘게 기다리면 사람에게 올린다, 기본 21600
    gateStallAfterSec: number; // 백그라운드 gate 뒤 턴을 끝낸 워커에 이만큼(초) 지나면 포그라운드 재실행을 알린다, 기본 900
    overlapGateFiles: number; // 같은 레포 워커끼리 겹친 파일이 이 개수를 넘으면 뒤에 뜬 주문에 게이트를 연다, 기본 5
    deployWaitMaxSec: number; // 머지 뒤 배포 신호를 기다리는 상한(초), 기본 86400
    orcaReleaseRetryMaxSec: number; // 살아 있는 오르카 워커의 release 재시도 상한(초), 기본 7200
    defaultScope: 'merge-through' | 'approval' | 'interview-first'; // 기본 approval
    resultMaxChars: number; // 워커 결과 요약 글자 수 상한, 기본 2000
    stateDir?: string; // 실행 상태 저장소, 기본 ~/.gestalt/conductor
    accounts: Record<string, string>; // 레포별 인증 계정
    repoPaths: Record<string, string>; // 레포별 로컬 경로
    prWatchRepos: string[]; // PR 감시할 레포(owner/name), 기본 []
    removeMergedOrcaWorktrees: boolean; // 머지된 주문의 오르카 워크트리까지 지운다, 기본 false
    removeDoneOrcaWorktrees: boolean; // 머지 없이 done으로 끝난 주문의 오르카 워크트리를 브랜치는 남기고 지운다, 기본 false
    archive?: { enabled: boolean }; // tick이 하루 한 번 끝난 주문을 보관하고 운영 파일을 정리한다, 기본 true
    defaultAgent: string; // 기본 오르카 워커 에이전트 (claude)
    repoAgents: Record<string, string>; // 레포별 오르카 워커 에이전트
    humanOwnedPollSec: number; // 사람이 넘겨받은 주문의 PR을 gh로 볼 간격(초), 기본 900
    humanOwnedParkAfterSec: number; // 넘겨받은 뒤 이만큼(초) 머지나 닫힘이 없으면 parked로 내린다, 기본 86400
    handoffContextPercent: number; // 1차 컴팩트 뒤 이 사용량(%)이면 새 세션으로 인계, 기본 70
    contextWindowTokens?: number; // 사용량을 낼 컨텍스트 창 크기, 비우면 Claude settings의 autoCompactWindow, 그것도 없으면 200k나 1M을 고른다
    handoffEffort: 'low' | 'medium' | 'high' | 'xhigh' | 'max'; // 인계로 띄우는 새 지휘자 세션의 추론 수준, 기본 high
    handoffModel?: string; // 새 지휘자 세션의 모델, 비우면 이전 세션 모델을 잇는다
    writeGuard: boolean; // 컨덕터 세션과 봇 채팅의 파일 편집을 PreToolUse 훅으로 막는다, 기본 true
    handoffCloseAfterSec: number; // 인계 뒤 이만큼(초) 지나면 새 세션의 tick이 이전 지휘자 탭을 닫는다, 0이면 안 닫음, 기본 600
  };
  dbPath: string;
  skillsDir: string;
  agentsDir: string;
  roleAgentsDir: string;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  client: 'claude-code' | 'codex' | 'both' | 'grok';
  hostClient?: 'claude-code' | 'codex' | 'grok'; // 서버가 채우는 모델 기본값용 호스트
}
```

---

## 환경변수 레퍼런스

| 변수명                                    | 타입                                                 | 기본값                      | 설명                                                                                                                                                                                                                                          |
| ----------------------------------------- | ---------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ANTHROPIC_API_KEY`                       | string                                               | `""`                        | Anthropic API 키. 없으면 Interview/Spec에서 Passthrough 모드로 동작. `client`가 `"claude-code"`, `"codex"`, `"grok"`이면 API 키가 있어도 Interview/Spec은 Passthrough. `"both"`는 강제하지 않는다. Execute는 항상 Passthrough.                |
| `GESTALT_MODEL`                           | string                                               | `"claude-sonnet-5"`         | 기본 LLM 모델 이름 (`llm.model` 매핑)                                                                                                                                                                                                         |
| `GESTALT_RESOLUTION_THRESHOLD`            | number (0–1)                                         | `0.8`                       | 인터뷰 완료 기준 해상도 점수. 이 값 이상이면 인터뷰를 충분히 완료된 것으로 판단                                                                                                                                                               |
| `GESTALT_MAX_ROUNDS`                      | number (int)                                         | `10`                        | 인터뷰 최대 라운드 수                                                                                                                                                                                                                         |
| `GESTALT_DRIFT_THRESHOLD`                 | number (0–1)                                         | `0.6`                       | 더는 쓰지 않는다. 기존 설정을 읽을 때 실패하지 않게 받기만 한다 |
| `GESTALT_EVOLVE_SUCCESS_THRESHOLD`        | number (0–1)                                         | `0.85`                      | Evolve 성공 판정 기준 점수                                                                                                                                                                                                                    |
| `GESTALT_EVOLVE_GOAL_ALIGNMENT_THRESHOLD` | number (0–1)                                         | `0.80`                      | 목표 정렬도 최소 임계값. 미달 시 재실행 트리거                                                                                                                                                                                                |
| `GESTALT_TASK_BREAKER_THRESHOLD` | number (0 이상 정수) | `3` | 같은 태스크가 이만큼 연속으로 실패하면 막고 사람에게 묻는다. `0`이면 안 막는다. 세션을 시작할 때의 값이 세션에 기록돼서 바꿔도 이미 시작한 세션에는 적용되지 않는다(이 기록이 없는 예전 세션만 지금 설정을 쓴다). 동작은 [연속 실패 차단](./03-execute.md#연속-실패-차단) |
| `GESTALT_TASK_BASELINE` | `"per_task"` \| `"session"` | `"per_task"` | 완료 보고를 견줄 기준점. 세션을 시작할 때의 값이 세션에 기록돼서 바꿔도 이미 시작한 세션에는 적용되지 않는다(이 기록이 없는 예전 세션만 지금 설정을 쓴다). 동작은 [완료 보고 대조](#완료-보고-대조-executetaskbaseline-executechangecheckignore) |
| `GESTALT_REASONING_MODEL`                 | `"fable"` \| `"opus"` \| `"sonnet"` \| `"haiku"`     | `"fable"`                   | 스펙 생성과 실행 플래닝의 깊은 추론에 쓸 Agent 서브에이전트 모델. Interview는 대상이 아님                                                                                                                                                     |
| `GESTALT_REASONING_MODEL_FALLBACK`        | `"fable"` \| `"opus"` \| `"sonnet"` \| `"haiku"`     | `"opus"`                    | 위 모델을 Agent 도구가 지원하지 않을 때 쓸 폴백 모델                                                                                                                                                                                          |
| `GESTALT_NOTIFICATIONS`                   | boolean                                              | `false`                     | 완료/실패 시 OS 알림 전송 여부 (`"true"` 문자열로 설정)                                                                                                                                                                                       |
| `GESTALT_CODE_GRAPH_HOOKS`                | `"1"` \| `"true"` \| `"0"` \| `"false"`              | —                           | Claude Code 플러그인 훅의 코드 그래프 자동 주입을 켜고 끈다. `0`/`false`는 `gestalt.json` 설정보다 우선해서 끈다. 앞뒤 공백과 대소문자는 따지지 않는다. 동작은 [Claude Code 훅 (자동 주입)](./code-graph.md#claude-code-훅-자동-주입)                         |
| `GESTALT_WEBFETCH_CACHE`                  | `"1"` \| `"true"` \| `"0"` \| `"false"`              | —                           | WebFetch 디스크 캐시 훅을 켜고 끈다. `0`/`false`는 `gestalt.json` 설정보다 우선해서 끈다. 앞뒤 공백과 대소문자는 따지지 않는다. 동작은 [WebFetch 디스크 캐시](./webfetch-cache.md)                                                                            |
| `GESTALT_CONDUCTOR_WRITE_GUARD` | `"1"` \| `"true"` \| `"0"` \| `"false"` | — | 컨덕터 세션과 봇 채팅의 파일 편집 차단 훅을 켜고 끈다. 기본은 켜짐이고 `~/.gestalt/conductor.json`의 `writeGuard`보다 우선한다. 앞뒤 공백과 대소문자는 따지지 않는다. 동작은 [컨덕터 세션의 파일 편집 차단](./conductor/session.md#컨덕터-세션의-파일-편집-차단) |
| `GESTALT_CONDUCTOR_MAX_WORKERS`           | number                                               | —                           | 옛 동시 워커 상한. 받아 두기만 하고 스케줄러는 안 본다. 유형별 상한은 `conductor.workerLimits`로 정한다                                                                                                                                       |
| `GESTALT_DB_PATH`                         | string                                               | `"~/.gestalt/events.db"`    | SQLite 이벤트 스토어 파일 경로                                                                                                                                                                                                                |
| `GESTALT_SKILLS_DIR`                      | string                                               | `"skills"`                  | 스킬 SKILL.md 파일들이 위치한 디렉터리. 개인정보를 가리는 스크립트는 이 값과 상관없이 gestalt에 든 것을 쓴다 |
| `GESTALT_AGENTS_DIR`                      | string                                               | `"agents"`                  | 커스텀 에이전트 정의 디렉터리                                                                                                                                                                                                                 |
| `GESTALT_ROLE_AGENTS_DIR`                 | string                                               | `"role-agents"`             | Role Agent 정의 디렉터리                                                                                                                                                                                                                      |
| `GESTALT_REVIEW_AGENTS_DIR`               | string                                               | `"review-agents"`           | Review Agent 정의 디렉터리                                                                                                                                                                                                                    |
| `GESTALT_RESEARCH_SOURCES_DIR`            | string                                               | `"plugin/research-sources"` | 리서치 내장 출처(SOURCE.md) 디렉터리. 개인 출처는 `~/.gestalt/research-sources/`에서 따로 읽고 같은 이름이면 개인 쪽이 이긴다                                                                                                                 |
| `GESTALT_LOG_LEVEL`                       | `"debug"` \| `"info"` \| `"warn"` \| `"error"`       | `"info"`                    | 로그 출력 레벨                                                                                                                                                                                                                                |
| `GESTALT_CLIENT`                          | `"claude-code"` \| `"codex"` \| `"both"` \| `"grok"` | `"claude-code"`             | 액티브 세션 컨텍스트를 쓰는 호스트. `grok`는 `.grok/rules/gestalt-active.md`만 쓰고 Interview/Spec passthrough를 강제한다. `"both"`는 Claude와 Codex만 쓰며 Grok 경로는 쓰지 않는다                                                           |
| `GESTALT_NO_UPDATE_CHECK`                 | `"1"`                                                | —                           | `"1"` 로 설정하면 버전 업데이트 확인을 건너뜀                                                                                                                                                                                                 |
| `GESTALT_DIGEST_EXTERNAL_FONTS`           | `"0"` \| `"false"`                                   | —                           | 영상 요약과 읽기 렌즈 뷰어가 손글씨 제목 글꼴(Nanum Pen Script)을 구글 폰트에서 받는 링크를 싣지 않는다. 끄면 제목이 명조로 보이고 요약을 열 때 밖으로 나가는 요청이 없다. 이미 만든 `digest.html`에는 링크가 남아 있으니 끈 뒤 다시 렌더한다 |
| `GESTALT_LENS_MODELS`                     | string (절대 경로)                                   | —                           | 팟캐스트 화자를 가르는 모델(sherpa-onnx)을 둘 폴더. 없으면 `~/.local/share/gestalt/lens-models`를 쓴다. 모델이 없으면 처음 쓸 때 받고 sha256을 확인한다                                                                                       |
| `GESTALT_LENS_PYTHON`                     | string (절대 경로)                                   | —                           | 읽기 렌즈 추출(pdfplumber, trafilatura, faster-whisper)에 쓸 파이썬. 없으면 `~/.local/share/gestalt/lens-venv/bin/python`, 그것도 없으면 `python3`. 상대 경로는 거절한다. 동작은 [읽기 렌즈](#읽기-렌즈-lens)                                 |

잘못된 설정값은 경고를 출력하고 기본값으로 fallback한다 (에러를 throw하지 않음).

### Config 경로 매핑 (빠른 참조)

| 환경변수                                  | Config 경로                      |
| ----------------------------------------- | -------------------------------- |
| `ANTHROPIC_API_KEY`                       | `llm.apiKey`                     |
| `GESTALT_MODEL`                           | `llm.model`                      |
| `GESTALT_RESOLUTION_THRESHOLD`            | `interview.resolutionThreshold`  |
| `GESTALT_MAX_ROUNDS`                      | `interview.maxRounds`            |
| `GESTALT_DRIFT_THRESHOLD`                 | `execute.driftThreshold`         |
| `GESTALT_EVOLVE_SUCCESS_THRESHOLD`        | `execute.successThreshold`       |
| `GESTALT_EVOLVE_GOAL_ALIGNMENT_THRESHOLD` | `execute.goalAlignmentThreshold` |
| `GESTALT_TASK_BREAKER_THRESHOLD` | `execute.taskBreakerThreshold` |
| `GESTALT_TASK_BASELINE` | `execute.taskBaseline` |
| `GESTALT_REASONING_MODEL`                 | `reasoningModel`                 |
| `GESTALT_REASONING_MODEL_FALLBACK`        | `reasoningModelFallback`         |
| `GESTALT_TIER_MODEL_FRUGAL`               | `tierModels.frugal`              |
| `GESTALT_TIER_MODEL_STANDARD`             | `tierModels.standard`            |
| `GESTALT_TIER_MODEL_FRONTIER`             | `tierModels.frontier`            |
| `GESTALT_NOTIFICATIONS`                   | `notifications`                  |
| `GESTALT_CODE_GRAPH_HOOKS`                | `codeGraph.hooks.enabled`        |
| `GESTALT_WEBFETCH_CACHE`                  | `webFetchCache.enabled`          |
| `GESTALT_CONDUCTOR_MAX_WORKERS`           | `conductor.maxConcurrentWorkers` |
| `GESTALT_DB_PATH`                         | `dbPath`                         |
| `GESTALT_SKILLS_DIR`                      | `skillsDir`                      |
| `GESTALT_AGENTS_DIR`                      | `agentsDir`                      |
| `GESTALT_ROLE_AGENTS_DIR`                 | `roleAgentsDir`                  |
| `GESTALT_REVIEW_AGENTS_DIR`               | `reviewAgentsDir`                |
| `GESTALT_RESEARCH_SOURCES_DIR`            | `researchSourcesDir`             |
| `GESTALT_LOG_LEVEL`                       | `logLevel`                       |
| `GESTALT_CLIENT`                          | `client`                         |

---

## 완료 보고 대조 (`execute.taskBaseline`, `execute.changeCheckIgnore`)

`completed` 보고를 git 작업 트리와 견주는 방식을 정한다. 흐름은 [Execute 문서](./03-execute.md#완료-보고-대조)에 있다.

| `taskBaseline` | 동작 |
| --- | --- |
| `per_task` (기본) | 태스크가 처음 착수 가능해진 때의 작업 트리와 견준다. 워크트리를 나눴으면 결과를 낸 워크트리의 것과 견준다. 보고나 계획에 없는 파일이 바뀌었으면 이유를 요구한다 |
| `session` | 실행 시작 시점 하나와만 견주고 이유를 요구하지 않는다. 앞 태스크가 바꾼 파일을 적어도 통과한다. `evolve_re_execute`도 이 기준으로 견줘서 `noCodeChange: true` 없이 빈 `artifacts`를 내면 돌려보낸다 |

`changeCheckIgnore`에는 바뀐 파일을 셀 때 뺄 경로를 적는다. 생성물처럼 명령이 알아서 고치는 파일을 넣는 자리다.

```json
{ "execute": { "changeCheckIgnore": ["src/generated/", "docs/api.md"] } }
```

- 레포 루트 기준 경로다. `/`로 끝나면 그 폴더 아래 전부고 아니면 그 파일 하나다. 글롭은 안 된다.
- 처음 `execute_start`를 부른 커밋의 레포 루트 `gestalt.json`에서 읽는다. 뒤에 더한 워크트리에도 이 목록을 쓴다. 커밋해 두어야 적용되고 실행 도중 고쳐도 적용되지 않는다. 환경변수는 없다.
- 적지 않아도 늘 빠지는 것이 있다. 잠금 파일(`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `bun.lockb`, `bun.lock`), `.gestalt/` 아래, 서버가 쓰는 규칙 파일(`AGENTS.md`는 gestalt 구간만), gitignore에 걸린 파일이다. `package.json`은 빠지지 않는다.

---

## 다시 채점하기 (`interview.rescore`)

인터뷰 점수가 `resolutionThreshold`를 넘으면 그 채점을 한 번 더 받는다. `record`는 처음 넘을 때 한 번만 요청하고 `gate`는 받을 때까지 넘을 때마다 요청한다. 같은 대화를 다시 물었을 때 점수가 얼마나 바뀌는지 남기려는 것이다. 환경변수는 없고 `gestalt.json`에서만 정한다.

| 값              | 동작                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `off`           | 다시 채점하지 않는다                                                                                                                                                                                                                                                                                                                                                                                                            |
| `record` (기본) | 다시 채점해서 기록만 한다. `isReady`는 다시 채점 직전 점수 그대로 둔다                                                                                                                                                                                                                                                                                                                                                          |
| `gate`          | 다시 채점을 받기 전까지 `isReady`를 `false`로 둔다. 받은 뒤에는 두 overall 중 낮은 쪽으로 정하고 차원 하나라도 0.2보다 크게 흔들렸으면 `false`로 둔다. 다시 채점은 인터뷰마다 한 번이라 보류된 뒤 다시 기준값을 넘은 채점은 기본 규칙(overall ≥ 기준값)으로 정한다. `rescoreMode`가 `same-context`여도 같은 규칙으로 정하고 이걸 그대로 둘지는 [제안서 열린 질문 6](./proposals/resolution-calibration.md#열린-질문)에서 정한다 |

흐름과 응답 필드는 [`mcp-reference.md`](./mcp-reference.md#다시-채점하기)에 있다.

---

## Reasoning Model (`reasoningModel` / `reasoningModelFallback`)

게슈탈트는 Passthrough 모드라 인터뷰→스펙→실행 플래닝의 추론을 호스트 세션 모델이 수행한다. 이 중 상위 추론 모델이 진짜 값을 하는 곳은 leaf 실행 태스크가 아니라 **스펙 생성과 실행 플래닝(스펙→태스크 DAG 분해)의 깊은 one-shot 추론**이다. 그래서 spec 스킬과 execute 스킬의 Phase 1 플래닝은 `reasoningModel`(기본 `fable`)을 Agent 서브에이전트 `model` 파라미터로 스폰한다.

- **적용 대상**: 스펙 생성(spec 스킬), 실행 플래닝(execute 스킬의 `plan_submit`에 실을 계획. 서브에이전트는 한 번만 띄운다).
- **비대상**: 인터뷰(Phase 1 Q&A는 대화형이라 제외), execute Phase 2 실행 태스크(기존 태스크별 `model` 힌트를 각 호스트의 `tierModels`로 해석).
- **값**: 호스트가 받는 모델 ID, Claude 별칭 또는 `inherit`. 영문/숫자로 시작하는 최대 128자 토큰이며 `. _ : / @ + -`를 포함할 수 있다. 서버는 모델 가용성을 검사하지 않는다.
- **Codex 기본값**: `reasoningModel`, `reasoningModelFallback`, `tierModels`의 세 tier 모두 `inherit`. 스킬은 모델 인자를 생략해 현재 세션 모델을 상속한다. 명시적으로 지정한 모델은 이 기본값보다 우선한다.
- **Claude 기본값**: reasoning은 `fable`, fallback은 `opus`, tier는 `haiku`/`sonnet`/`opus`를 유지한다.

`ges_status`는 sessionId 없이 호출해도 resolve된 `reasoningModel` / `reasoningModelFallback`을 노출한다. 스킬은 `gestalt.json`을 직접 파싱하지 않고 이 값을 읽는다.

### MCP 호스트와 초기 설정

MCP 초기화의 `clientInfo.name`이 알려진 Codex/Grok 이름이면 해당 호스트를 기본 `client`로 사용한다. `gestalt.json`, `GESTALT_CLIENT`, 코드 override에 적은 `client`가 감지값보다 우선하고, 실행 요청의 `client`는 그 요청에만 우선한다. 호스트 이름을 인식하지 못했거나 CLI로 실행했을 때는 명시한 `client`가 `codex`나 `grok`이면 해당 모델 기본값을 사용한다. 그 밖에는 Claude 기본값을 사용한다.

`ges_status`의 `client`는 컨텍스트 파일을 기록할 대상이고 `hostClient`는 모델 기본값을 선택한 호스트다. 예를 들어 Codex에서 `client: "both"` 프로젝트를 열면 두 파일 기록은 유지하면서 모델 기본값은 Codex의 `inherit`를 쓴다. 알 수 없는 호스트는 Claude 호환 기본값을 사용한다.

`ges_status.clientDetection`은 MCP initialize 때 받은 클라이언트 이름과
`nameTruncated`, `detectedHost`, `warning`을 보여 준다. 표시하는 이름은 유니코드
코드포인트 128개까지다. 제어 문자와 보이지 않는 서식 글자는 공백으로 바꾼다.
상한을 넘으면 `nameTruncated: true`로 알린다. 감지는 원문 이름으로 한다.
`hostClient`는 설정에서 복구된 기본값일 수도 있으므로 자동 감지 성공 여부는
`clientDetection.detectedHost`로 확인한다. 이름이 없을 때와 인식하지 못했을 때는
각각 다른 경고를 표시한다. 명시한 `client` 설정은 유지한다.
MCP `initialized` 알림을 받기 전에 상태를 만들면 `clientDetection`은 `null`이다.
클라이언트 이름이 없으면 `name: null`과 `warning`을 담은 객체를 보여 준다.
CLI `gestalt status`는 이 진단 필드를 출력하지 않는다.
Codex CLI 0.166.0이 initialize 때 보낸 이름 `codex-mcp-client`는 fixture로 검증한다.
Desktop/IDE의 이름은 캡처하지 않았다.

`ges_status.modelWarnings`는 문서의 모델 별칭(`inherit`, `fable`, `haiku`,
`sonnet`, `opus`)과 비슷한 값을 찾아 필드 경로와 함께 알려 준다.
한 글자가 빠지거나 더해지거나 다른 글자로 바뀐 값, 이웃한 두 글자가 서로 바뀐
값이 대상이다. 예를 들어 `opuss`를 찾으면 `opus`를 제안한다.
사용자 별칭일 수 있어 모델 값은 유지한다. 영문 알파벳으로만 된 별칭을 검사한다.
숫자나 기호가 섞인 전체 모델 ID는 검사에서 뺀다. 실제 모델 가용성은 호스트가 판단한다.

새 프로젝트는 `gestalt setup --client codex` 또는 `gestalt init --client codex`로 설정할 수 있다. `setup`은 기존 파일을 덮어쓰지 않고 `init`은 기존 확인 절차를 유지한다. client 옵션은 `claude-code`, `codex`, `both`, `grok` 중 하나다.

### 폴백 발동 지점

`reasoningModelFallback`은 폴백 **대상**일 뿐이다. 서버는 모델 가용성을 감지하지 않으며, 폴백을 발동하지도 않는다. 실제 발동은 **스킬 런타임**에서 일어난다. Claude에서 `fable` 스폰이 거부되면 기본 fallback인 `opus`로 한 번 재시도한다. Codex의 기본 fallback은 `inherit`이므로 모델 인자를 생략한다. 호스트가 모델 선택을 지원하지 않으면 해당 도구의 스키마에 맞게 세션 모델을 상속한다.

---

## 코드 그래프 훅 (`codeGraph.hooks`)

`codeGraph.hooks.enabled`를 `true`로 두면 Claude Code 플러그인 훅이 세션에 코드 그래프 컨텍스트를 넣는다. 세션을 열 때 레포 맵, 프롬프트마다 관련 심볼 위치, 파일을 고친 뒤 영향 범위가 들어간다. Claude만 지원한다.

```json
{
  "codeGraph": { "hooks": { "enabled": true } }
}
```

- 기본은 `false`다. 플러그인 훅은 게슈탈트 플러그인이 깔린 모든 레포의 모든 프롬프트에 걸리므로 쓰려는 레포에서만 켠다
- 환경변수 `GESTALT_CODE_GRAPH_HOOKS=1`(또는 `true`)로도 켠다. `0`이나 `false`는 `gestalt.json` 설정보다 우선해서 끈다. 앞뒤 공백과 대소문자는 따지지 않는다
- 그래프 DB(`.gestalt/code-graph.db`)가 있어야 동작한다. 훅은 그래프를 새로 만들지 않으니 처음에는 `gestalt init`이나 `ges_code_graph build`로 빌드한다

이벤트별로 넣는 내용과 랭킹, 타임아웃은 [Claude Code 훅 (자동 주입)](./code-graph.md#claude-code-훅-자동-주입)에 있다.

---

## WebFetch 디스크 캐시 (`webFetchCache`)

`webFetchCache.enabled`를 `true`로 두면 Claude Code 플러그인 훅이 WebFetch 결과를 디스크에 저장한다. 같은 요청이 다시 오면 원본 서버가 "바뀌지 않았다(304)"고 답할 때만 저장본을 돌려준다. Claude만 지원한다.

```json
{
  "webFetchCache": { "enabled": true }
}
```

- 기본은 `false`다. 플러그인 훅은 게슈탈트 플러그인이 깔린 모든 레포의 모든 WebFetch에 걸리므로 쓰려는 레포에서만 켠다
- 환경변수 `GESTALT_WEBFETCH_CACHE=1`(또는 `true`)로도 켠다. `0`이나 `false`는 `gestalt.json` 설정보다 우선해서 끈다
- 캐시는 레포 밖 `${XDG_CACHE_HOME:-$HOME/.cache}/gestalt/webfetch-cache/<프로젝트 해시>/`에 쌓인다. `jq`와 `curl`이 없으면 훅은 아무것도 하지 않고 지나간다

저장 규칙과 한계는 [WebFetch 디스크 캐시](./webfetch-cache.md)에 있다.

---

## 머지 뒤 결과 수집 (`outcome`)

`ges_execute`로 실행한 스펙이 머지된 뒤의 리뷰 수치와 되돌림, 재작업 후보를 `.gestalt/outcomes.json`에 모으는 방식을 정한다.

```json
{
  "outcome": { "reworkWindowDays": 14, "autoCollect": true }
}
```

- `reworkWindowDays`는 마지막 머지 뒤 되돌림과 재작업 후보를 세는 기간이다. 1에서 90 사이 정수이고 기본은 `14`다. 관찰이 끝난 결과에는 바꾼 값이 적용되지 않는다. 다시 세려면 `gestalt outcome collect --refresh`를 부른다
- `autoCollect`는 `execute_start` 때 앞선 스펙들의 결과를 모을지 정한다. 기본은 `true`다. `false`로 두면 `gestalt outcome collect`를 부를 때만 모은다
- 자동 수집은 MCP 서버를 띄운 폴더의 `gestalt.json`을, `gestalt outcome collect`는 명령을 부른 폴더의 `gestalt.json`을 읽는다
- 환경변수는 없다

커밋을 스펙에 잇는 근거와 세는 기준은 [머지 뒤 결과](./outcome.md#머지-뒤-결과)에 있다.

---

## 화면 변경 리뷰 (`visualReview`)

`review` 스킬은 PR에 화면 변경이 있으면 수정 전(base)과 수정 후(head) 화면을 찍어 비교한다. 이 칸은 두 화면을 어디서 띄울지 정한다.

```json
{
  "visualReview": {
    "preview": {
      "head": "https://pr-{pr}.preview.example.com",
      "base": "https://stage.example.com"
    },
    "local": {
      "install": "pnpm install --frozen-lockfile",
      "dev": "pnpm dev --port {port} --host 127.0.0.1",
      "ports": { "base": 4310, "head": 4320 },
      "readyPath": "/",
      "readyTimeoutSec": 300
    },
    "routes": [{ "files": "src/pages/list/**", "path": "/list", "states": ["빈 목록", "항목 20개"] }],
    "viewport": "1280x800"
  }
}
```

- `preview.head`와 `preview.base`가 둘 다 풀리고 응답하면 프리뷰로 찍는다. 한쪽이라도 없으면 둘 다 로컬로 띄운다. 한쪽만 프리뷰로 찍으면 데이터가 달라 전후를 견줄 수 없어서다
- 로컬은 base와 head를 임시 워크트리에 따로 꺼내 `install`과 `dev`를 동시에 돌린다. `{port}`에 `ports` 값이 들어간다. 쪽마다 `readyPath`가 응답할 때까지 `readyTimeoutSec`를 넘기면 시각 리뷰만 건너뛴다. 캡처와 녹화까지 합친 전체 상한은 `readyTimeoutSec`에 10분을 더한 값이고 넘기면 그때까지 찍은 화면만 판정한다
- `dev`는 루프백(`127.0.0.1`)에 바인딩하게 적는다. 외부 인터페이스에 바인딩하면 같은 네트워크의 다른 기기가 PR 코드를 띄운 서버에 접근할 수 있다
- `routes`는 바뀐 파일을 찍을 화면 경로와 잇는다. 없으면 스킬이 PR 본문의 주소와 라우트 파일 위치로 찾고 그래도 못 찾은 화면은 찍지 않고 `주소 모름`으로 남긴다
- 자리 표시는 `{pr}`, `{branch}`, `{sha}`, `{baseBranch}`, `{baseSha}`, `{port}`다. `{baseSha}`는 base 브랜치 끝이 아니라 PR이 갈라진 지점이다. 브랜치 이름은 PR 작성자가 정하는 값이라 `install`과 `dev`에서는 `{branch}`, `{baseBranch}`를 풀지 않는다. 두 자리가 남은 명령은 돌리지 않는다. 프리뷰 주소에서는 영문, 숫자, `._/-`로만 된 브랜치 이름만 푼다
- `routes`의 `path`는 `/` 하나로 시작해야 한다. `//`로 시작하면 다른 호스트를 가리킬 수 있어서 받지 않는다
- **스킬은 이 칸을 PR head가 아니라 base 커밋의 `gestalt.json`에서 읽는다.** head에서 읽으면 PR 하나로 리뷰하는 사람 머신에서 돌 명령을 바꿀 수 있다
- 쓰기 권한이 없는 사람이 올린 PR은 로컬로 띄우기 전에 묻는다. head 코드를 내 머신에서 돌리는 일이라서다
- `enabled`를 `false`로 두면 시각 리뷰를 아예 안 한다

절차는 [`plugin/skills/review/references/visual-review.md`](../plugin/skills/review/references/visual-review.md)에 있다.

`ges_status` 응답의 `visualReview`로 이 작업 트리 설정이 어떻게 읽혔는지 본다. `captureMode`가 `preview`, `local`, `none` 중 무엇인지와 화면 경로를 몇 개 이어 뒀는지가 나온다. 실행 명령은 있는지만 나오고 문자열은 안 나온다. 리뷰할 때는 PR의 base 커밋 설정을 다시 읽으므로 여기 값과 다를 수 있다.

---

## 브라우저 도구 순서 (`browser`)

화면 캡처, 파일 올리기, 화면 녹화처럼 브라우저를 다루는 스킬이 어느 도구를 먼저 쓸지 정한다. 용도마다 순서가 따로 있다. 스킬은 앞에서부터 보면서 이 세션에 연결돼 있고 그 일을 할 수 있는 첫 도구를 고른다. 고르는 규칙과 도구마다 되는 일은 [`plugin/skills/_shared/browser-choice.md`](../plugin/skills/_shared/browser-choice.md)에 있다.

```json
{
  "browser": {
    "capture": ["aside", "chrome-devtools"],
    "upload": ["aside", "chrome-devtools"],
    "record": ["chrome-devtools"]
  }
}
```

위 값이 기본값이다. 받는 도구 이름은 `aside`, `chrome-devtools`, `playwright`, `claude-in-chrome`, `orca`이고 모르는 이름은 경고와 함께 그 칸만 빠진다.

사용자 전역 `~/.gestalt/browser.json`에 적으면 레포 값보다 앞선다. `GESTALT_HOME`을 바꿨으면 그 아래 `.gestalt/browser.json`이다. 이 파일은 `browser` 블록 없이 용도를 바로 적는다. 덮는 단위는 용도 하나라서 `capture`만 적으면 `upload`와 `record`는 레포 값이나 기본값을 쓴다.

`ges_status` 응답의 `browser`에 합친 결과가 나온다. 스킬은 이 값을 읽고 두 파일을 직접 파싱하지 않는다. `promo` 스킬은 일부러 따로 띄운 headless 브라우저를 써서 이 순서를 안 본다.

## 컨덕터 (`conductor`)

설정은 두 자리에 나뉜다. 레포의 `gestalt.json`은 클론한 레포가 쓰는 파일이라 감시 주기와 상한 같은 조율 값만 받는다.

```json
{
  "conductor": {
    "workerLimits": { "lookup": 5, "review": 5, "work": 10 },
    "pollIntervalSec": 60,
    "waitMaxSec": 1500,
    "maxResumeAttempts": 3,
    "staleAfterSec": 1800,
    "rateLimitEscalateAfterSec": 21600,
    "waitingEscalateAfterSec": 21600,
    "gateStallAfterSec": 900,
    "overlapGateFiles": 5,
    "resultMaxChars": 2000,
    "humanOwnedPollSec": 900,
    "humanOwnedParkAfterSec": 86400,
    "handoffContextPercent": 70
  }
}
```

머지 승인 범위와 워커 에이전트, 상태 저장소, 계정, 레포 경로, PR 감시 대상, 오르카 워크트리 삭제 여부, 인계 세션의 모델과 추론 수준, 이전 지휘자 탭을 닫는 시간, 배포 신호 대기와 오르카 release 재시도 상한, tick의 자동 보관(`archive.enabled`), 컨덕터 세션과 봇 채팅의 파일 편집 차단(`writeGuard`)은 사용자 전역 `~/.gestalt/conductor.json`에만 적는다. `GESTALT_HOME`을 바꿨으면 그 아래 `.gestalt/conductor.json`이다. 이 파일은 `conductor` 블록 없이 칸을 바로 적고 조율 값도 함께 둘 수 있다. 같은 칸이 두 파일에 다 있으면 이 파일이 앞선다.

```json
{
  "defaultScope": "approval",
  "defaultAgent": "claude",
  "repoAgents": { "acme/widget-kit": "codex" },
  "stateDir": "/path/to/conductor-state",
  "accounts": { "acme/widget-kit": "work" },
  "repoPaths": { "acme/widget-kit": "/path/to/widget-kit" },
  "prWatchRepos": ["acme/widget-kit"],
  "removeMergedOrcaWorktrees": true,
  "removeDoneOrcaWorktrees": true,
  "deployWaitMaxSec": 86400,
  "orcaReleaseRetryMaxSec": 7200,
  "handoffEffort": "high",
  "handoffCloseAfterSec": 600,
  "writeGuard": true
}
```

레포 `gestalt.json`에 이 칸들을 적으면 버리고 버린 칸 이름을 경고로 알린다. 남이 만든 레포 안에서 컨덕터 세션을 열었다고 머지 승인이 꺼지거나 워커가 남이 정한 경로와 계정으로 뜨면 안 되기 때문이다.

- `workerLimits`는 조회, 리뷰, 작업 유형마다 동시 워커 상한을 정하고 전체 한도는 그 합이다. 적지 않은 유형은 기본값(5, 5, 10)을 쓴다. 자기 유형 상한을 넘는 주문은 큐에 쌓였다가 자리가 나면 뜬다. 0으로 두면 그 유형 주문은 계속 큐에 남는다. 컨덕터가 진행을 볼 때마다 다시 읽으므로 돌고 있는 중에 바꿔도 다음 감시부터 적용된다. 유형을 고르는 규칙은 [컨덕터](./conductor/workers.md#동시-상한과-큐)에 있다
- 옛 `maxConcurrentWorkers`는 받아 두기만 하고 스케줄러는 보지 않는다. 남아 있으면 `conductor status`와 `conductor tick`이 경고를 띄운다
- `defaultScope`는 주문에 범위를 안 적었을 때 쓴다. `merge-through`는 머지까지 승인 없이 가고 `approval`은 머지 전에 사람 승인을 받는다. `interview-first`는 인터뷰 답을 사람이 직접 한다
- `defaultAgent`(기본 `claude`)와 `repoAgents`는 오르카 워커의 에이전트를 고른다. 주문의 `--agent`가 있으면 가장 먼저 쓰고 재개는 앞 워커의 에이전트를 유지한다. ID는 영문자나 숫자로 시작하고 영문자, 숫자, `.`, `_`, `:`, `-`만 쓴 64자 이하여야 한다. subagent와 git-worktree에서는 무시한다
- `accounts`에 적힌 레포는 워커를 띄우기 전에 그 계정으로 맞춘다. 맞추는 절차가 없으면 사람에게 올린다. 키는 아래 `repoPaths`와 같은 규칙으로 찾는다. 대소문자만 다른 키 여럿에 서로 다른 계정이 적혀 있으면 전역 계정으로 넘어가지 않는다. 그 레포의 워커를 띄우지 않고 겹친 키를 적어 사람에게 올리며 PR 감시에서도 뺀다. 적지 않은 레포는 전역 계정을 쓴다
- `repoPaths`는 오르카가 없을 때 git 워크트리를 만들 원본 체크아웃 경로다. 오르카가 있으면 레포를 가리키는 데 쓰고 비어 있으면 레포 이름으로 찾는다. 주문에 부모 워크트리를 주면 그 워크트리가 이 경로와 같은 레포인지도 여기로 확인한다. 비어 있으면 `origin` 주소로 확인한다. PR 감시는 켜지 않는다. 키는 철자가 같은 것을 먼저 쓰고 없으면 대소문자를 무시하고 찾는다. 대소문자만 다른 키 여럿이 서로 다른 경로를 가리키면 경로가 없는 것으로 본다
- `prWatchRepos`에 적은 레포만 tick이 열린 PR을 감시해 리뷰 답글과 재리뷰 주문을 만든다. 기본은 빈 배열이라 감시하지 않는다. gh를 그 레포 체크아웃에서 부르므로 `repoPaths`에도 그 레포의 경로가 있어야 하고 없으면 tick 보고의 `errors`에 이유를 남긴다. `owner/name` 꼴이 아닌 항목도 빼고 `errors`에 남긴다. 자세한 조건은 [PR 감시](./conductor/jira-deploy.md#pr-감시)에 있다
- `removeMergedOrcaWorktrees`(기본 `false`)를 켜면 머지된 주문의 오르카 워커는 정리 단계에서 터미널을 거둔 뒤 워크트리까지 지운다. 끄면 지금처럼 워크트리를 남긴다. 머지 안 된 주문의 워크트리는 켜도 남긴다. 자세한 조건은 [워커 정리](./conductor/workers.md#워커-정리)에 있다
- `removeDoneOrcaWorktrees`(기본 `false`)를 켜면 머지 없이 `done`으로 끝난 주문의 오르카 워크트리도 지운다. 머지를 확인 못 해서 브랜치는 남긴다. `failed`, `cancelled`, `parked` 주문은 켜도 남긴다
- `archive.enabled`(기본 `true`)를 끄면 tick이 끝난 주문을 보관하지 않는다. 그때는 `gestalt conductor archive`를 사람이 부른다. 파일을 지우는 일이라 레포 `gestalt.json`의 값은 받지 않는다. 자세한 동작은 [tick이 하루 한 번 보관](./conductor/state-store.md#tick이-하루-한-번-보관)에 있다
- `staleAfterSec`(기본 1800초) 동안 보고도 체크포인트도 없는 워커는 끊긴 것으로 보고 마지막 체크포인트부터 다시 띄운다. 사람 결정을 기다리는 `waiting-gate` 주문의 워커와 `--status waiting`으로 대기를 알린 워커는 이 셈에서 빠진다. CI 대기처럼 15분 넘게 걸릴 수 있는 대기는 워커가 앞뒤로 체크포인트를 남긴다. 오르카 워커는 이 시간이 지나면 터미널을 먼저 확인해서 출력 중이면 그대로 두고 세션 한도 표시가 보이면 재개하지 않는다
- `rateLimitEscalateAfterSec`(기본 21600초, 600~604800)는 세션 한도에 걸린 오르카 워커를 기다려 주는 상한이다. 넘으면 게이트로 사람에게 올린다. 자세한 흐름은 [오르카 워커의 세션 한도](./conductor/workers.md#오르카-워커의-세션-한도)에 있다
- `waitingEscalateAfterSec`(기본 21600초, 600~604800)는 `--status waiting`으로 대기를 알린 워커를 기다려 주는 상한이다. 넘거나 워커가 적은 기한이 지나고 `staleAfterSec`만큼 더 소식이 없으면 게이트로 사람에게 올린다
- `gateStallAfterSec`(기본 900초, 60~86400)는 워커가 gate를 백그라운드로 띄우고 턴을 끝낸 채 멈춰 있을 때 알리기까지 기다리는 시간이다. 트랜스크립트로 그 상태를 보고 넘으면 포그라운드로 다시 돌리라는 말을 워커당 한 번 보낸다
- `overlapGateFiles`(기본 5개, 1~10000)는 같은 레포에서 도는 워커 둘이 함께 고친 파일 수의 상한이다. 겹치기만 하면 tick `warnings`에 한 줄이 남고 이 수를 넘으면 뒤에 뜬 주문에 파일 겹침 확인 게이트를 연다.
- `deployWaitMaxSec`(기본 86400초, 양의 정수)는 머지 뒤 배포 신호를 기다리는 상한이다. `mergedAt`을 기준으로 센다. 그 값이 없는 주문은 `updatedAt`을 쓴다. 기한에 배포가 여전히 대기 중이면 지라 이동 없이 주문을 `done`으로 바꾸고 tick에 경고를 남긴다
- `orcaReleaseRetryMaxSec`(기본 7200초, 양의 정수)는 살아 있는 오르카 워커의 release가 처음 거절된 때부터 재시도를 이어가는 상한이다. 그때까지 거절이 이어지면 게이트를 연다. 오르카가 생존 여부를 확인하지 못하면 바로 게이트를 연다
- `humanOwnedPollSec`(기본 900초, 60~86400)는 사람이 넘겨받은 `human-owned` 주문의 PR을 tick이 gh로 다시 볼 간격이다. 주문마다 따로 센다. `humanOwnedParkAfterSec`(기본 86400초, 600~2592000)가 지나도 머지나 닫힘이 없으면 `parked`로 내리고 더 안 본다. 자세한 전이는 [주문 상태](./conductor/workers.md#주문-상태)에 있다
- `handoffContextPercent`(기본 70)는 컨덕터 세션이 컴팩트를 한 번 거친 뒤 컨텍스트를 이 비율 이상 쓰면 다음 tick을 마친 자리에서 새 세션으로 인계하는 기준이다. `contextWindowTokens`를 비우면 Claude settings의 `autoCompactWindow`를 창으로 쓰고(모델 창보다 크면 모델 창) 그것도 없으면 모델 id와 사용량으로 200k나 1M 창을 고른다. 새 지휘자에 `[1m]`을 붙일지는 이 창과 따로 모델 창으로만 가른다. 자세한 흐름은 [세션 인계](./conductor/session.md#세션-인계)에 있다
- `handoffEffort`(기본 `high`)는 인계로 띄우는 새 지휘자 세션의 추론 수준이고 `low`, `medium`, `high`, `xhigh`, `max`를 받는다. 오르카가 `--effort`를 `--model`과 함께만 받아서 `handoffModel`을 같이 싣는다. `handoffModel`은 적힌 그대로 쓰므로 1M 창이 필요하면 `opus[1m]`처럼 접미까지 적는다. 비우면 이전 세션 트랜스크립트의 모델을 잇고 그것도 모르면 effort 없이 띄운 뒤 직접 맞추라고 알린다. 새 세션 에이전트가 claude일 때만 싣는다. 쓰는 모델이 비용을 정하므로 레포 `gestalt.json`으로는 못 바꾼다
- `handoffCloseAfterSec`(기본 600, 0~86400)는 인계로 새 세션을 띄운 뒤 이전 지휘자 탭을 닫기까지 기다리는 초다. 새 세션이 이 시간 안에 첫 tick을 돌렸을 때만 기한 뒤 tick이 이전 터미널 탭을 닫는다. 0이면 닫지 않는다. 채팅 탭은 오르카 CLI로 닫을 수 없어 경고만 남긴다. 남의 레포가 탭을 닫게 하면 안 돼서 레포 `gestalt.json`으로는 못 바꾼다. 자세한 조건은 [세션 인계](./conductor/session.md#세션-인계)의 6번에 있다
- `writeGuard`(기본 `true`)를 끄면 컨덕터 세션이나 봇 채팅이 파일 편집 도구로 코드를 고치려 해도 막지 않는다. 훅 런처가 이 파일을 직접 읽으므로 `true`나 `false`를 따옴표 없이 적는다. 환경변수 `GESTALT_CONDUCTOR_WRITE_GUARD`가 있으면 그 값이 앞선다. 한 세션이나 채팅에서만 풀 때는 `gestalt conductor allow-edits`를 쓴다. 자세한 동작은 [컨덕터 세션의 파일 편집 차단](./conductor/session.md#컨덕터-세션의-파일-편집-차단)에 있다
- `resultMaxChars`를 넘는 결과 요약이나 diff, 스택 트레이스가 섞인 결과는 받지 않고 요약을 다시 달라고 돌려보낸다

동작 전체는 [컨덕터](./conductor.md)에 있다.

---

## 읽기 렌즈 (`lens`)

`/lens` 스킬이 연결 카드 후보를 찾을 내 노트 폴더는 세 군데서 합친다.

1. 사용자 설정 `~/.gestalt/lens.json`. 처음 렌즈를 쓸 때 스킬이 노트 폴더 후보를 찾아 묻고 고른 폴더를 여기 적는다. 레포가 아니라 사용자 설정이라 한 번 연결하면 어느 레포에서든 쓴다. 손으로 고치려면 `gestalt lens notes` 명령을 쓴다
2. 레포의 `gestalt.json` `lens.knowledgeSources`. 팀이 함께 보는 레포 안 문서 폴더처럼 레포에 묶인 자리만 적는다. 레포 안 경로만 받는다. 레포 밖을 가리키면 버리고 경고한다. 남의 레포를 열었을 때 그 레포의 설정이 내 개인 폴더를 읽기 대상으로 정하지 못하게 하려는 것이다. 레포 밖 폴더는 1이나 3으로 연결한다
3. 부를 때 넘긴 폴더(스킬 입력 `knowledge`, `gestalt lens knowledge --source`)

```bash
gestalt lens notes list                 # 연결한 폴더와 노션 사용 여부
gestalt lens notes detect [--scan <dir>]  # 후보 찾기
gestalt lens notes add <폴더>...          # 연결
gestalt lens notes remove <폴더>
gestalt lens notes notion-on|notion-off  # 노션 MCP로도 찾기
gestalt lens notes decline              # 쓰지 않음. 다음부터 묻지 않는다
```

후보 찾기는 Orca 없이 돈다. 이 레포와 옆 레포(상위 폴더), 홈의 흔한 작업 폴더와 문서 폴더(`~/Documents`, `~/Desktop`, `~/Downloads`, `~/notes`, `~/work`, `~/projects`, `~/code`, `~/dev`, `~/src`, `~/repos`, `~/github`, iCloud Obsidian)를 3단까지 훑는다. 이름이 notes, kb, wiki, journal 꼴인 폴더와 Obsidian 보관함(`.obsidian`), Logseq 그래프(`logseq/config.edn`), 노션 내보내기 폴더(`제목 <32자리 id>.md` 파일)를 찾고 노트가 셋 넘게 든 폴더만 낸다. 후보는 10개까지만 보인다. 그보다 많으면 사람용 출력에 "후보 N개 중 10개만 보여요"를 붙이고 `--json`에는 자르기 전 후보 수를 `totalCandidates`로 낸다. Orca가 있으면 스킬이 등록된 레포를 `--scan`으로 더 넘긴다.

노션은 파일이 아니라 노션 MCP가 붙은 세션에서만 찾는다. 스킬이 노션 페이지를 받아 리포트 폴더의 `knowledge-snapshots/`에 스냅샷으로 두고 다른 노트처럼 검사한다. 연결 카드에는 노션 원래 주소가 붙는다.

```json
{
  "lens": { "knowledgeSources": ["docs/notes", "kb"] }
}
```

- 상대 경로는 레포 루트 기준이다. 절대 경로도 레포 안이면 받는다. `../notes`처럼 레포 밖으로 나가는 경로는 버리고 경고한다
- 없는 폴더는 조용히 빠지고 `knowledge.json`의 `roots`에 안 실린다
- 노트 파일 수와 읽는 바이트, 후보 줄(40개), 검색어(30개)에 상한이 있고 1MB를 넘는 노트는 건너뛴다. 상한에 닿거나 큰 노트를 건너뛰면 `knowledge.json`의 `truncated`(`{ files, bytes, hits, terms, large }`)에 어느 쪽인지 적고 `totalHits`에 자르기 전 후보 줄 수를 적는다
- `.md`, `.markdown`, `.txt`만 읽고 숨김 폴더와 `node_modules`는 건너뛴다
- 노트 폴더는 읽기만 한다. 연결 카드의 인용은 그 폴더 안 파일에 글자 그대로 있어야 merge를 통과한다

추출 도구는 파이썬 패키지라 렌즈 전용 가상환경을 권한다. 시스템 파이썬의 pip가 오래돼 새 휠을 못 받는 머신이 있어서다.

```bash
python3 -m venv ~/.local/share/gestalt/lens-venv
~/.local/share/gestalt/lens-venv/bin/python -m pip install --upgrade pip
~/.local/share/gestalt/lens-venv/bin/python -m pip install pdfplumber trafilatura faster-whisper sherpa-onnx
```

팟캐스트 화자 구분은 sherpa-onnx가 내준 두 모델(pyannote segmentation 3.0의 ONNX판, wespeaker ResNet34)을 쓴다. Hugging Face 토큰 없이 GitHub 릴리스에서 받고 `gestalt lens ingest`가 처음 쓸 때 `~/.local/share/gestalt/lens-models`에 받아 둔다. 받은 파일은 코드에 박아 둔 sha256과 맞을 때만 모델 폴더로 옮긴다. 맞지 않으면 그 모델을 쓰지 않고 화자 없이 시각만 출처로 단다.

PDF는 300쪽을 넘으면 읽지 않고 멈춘다. 추출 프로세스에는 타임아웃만 있고 메모리 상한이 없다. 신뢰할 수 없는 PDF는 격리된 환경(컨테이너나 별도 계정)에서 돌린다.

다른 파이썬을 쓰려면 셸에서 `GESTALT_LENS_PYTHON`에 절대 경로를 준다. `.env`에 적은 값은 무시한다.

---

## 구조 추출 (`.gestalt-structure/config.json`, `~/.gestalt/structure-trust.json`)

`gestalt structure`와 `ges_code_graph`의 구조 추출 액션은 `gestalt.json`을 안 읽는다. 레포에 커밋하는 등록 파일과 사용자 홈에 두는 신뢰 파일 두 개를 쓴다.

### 등록 파일

내장 추출기의 sources와 exclude, 옵션을 레포마다 바꾸고 레포 전용 추출기(사용자 추출기)를 붙이는 파일이다.

| 항목      | 값                                                                                  |
| --------- | ----------------------------------------------------------------------------------- |
| 위치      | 레포 루트의 `.gestalt-structure/config.json`                                        |
| 만드는 법 | 손으로 만든다. 없으면 내장 기본값으로 돈다                                          |
| 최상위 키 | `extractors`(추출기 ID별 덮어쓰기), `userExtractors`(사용자 추출기 배열)            |
| 틀렸을 때 | JSON이 아니거나 칸이 틀렸거나 모르는 추출기 ID를 적었으면 구조 명령 전체가 실패한다 |

```json
{
  "extractors": {
    "frontend-routes": { "options": { "pathKeys": ["path", "link"] } }
  },
  "userExtractors": [
    { "id": "lists", "command": ["node", "tools/structure-lists.cjs"], "sources": ["lists/*.txt"] }
  ]
}
```

`gestalt.json`에 `structure` 칸을 두지 않고 따로 뺀 까닭은 두 가지다.

- 구조 추출에만 쓰는 설정이고 같은 디렉토리의 스냅샷(`.gestalt-structure/snapshots/`)과 함께 리뷰에 올라간다. 추출 규칙을 바꾸면 스냅샷이 같이 바뀌므로 한 디렉토리에 두는 게 읽기 쉽다
- `gestalt.json` 스키마는 최상위에 `additionalProperties: false`를 걸어 둔다. 모르는 칸은 에디터에서 걸리고 런타임은 조용히 버린다. 추출기마다 옵션이 제각각이라 그 스키마에 다 담기 어렵다

칸 설명과 요청, 응답 형식은 [구조 추출의 등록 파일과 사용자 추출기](./structure.md#등록-파일과-사용자-추출기)에 있다.

### 신뢰 파일

외부 명령을 돌리는 추출기를 믿는다고 승인한 기록이다. 사용자 추출기와 툴체인을 돌리는 내장 추출기는 여기 기록이 있거나 `--trust`를 줬을 때만 돈다.

| 항목      | 값                                                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------ |
| 위치      | `~/.gestalt/structure-trust.json`. `GESTALT_HOME`을 절대 경로로 주면 `$GESTALT_HOME/.gestalt/structure-trust.json` |
| 만드는 법 | 터미널에서 `gestalt structure` 명령이 묻고 승인하면 쓴다. 손으로 만들 일은 없다                                    |
| 키        | 레포 실제 경로 → 추출기 ID → 지문과 승인 시각                                                                      |
| 지우기    | 거두는 명령이 없다. 파일에서 칸을 지운다                                                                           |

신뢰를 레포 밖에 두는 건 신뢰를 주는 쪽이 레포 작성자가 아니라 그 레포를 돌리는 사람이어서다. 등록 파일처럼 레포에 두면 남의 레포가 신뢰 기록까지 커밋해 두고 클론한 사람의 머신에서 명령을 돌리게 할 수 있다. 같은 이유로 MCP 액션은 신뢰를 새로 주지 못하고 기억한 신뢰만 쓴다.

묻는 조건과 지문 규칙은 [구조 추출의 신뢰 장치](./structure.md#신뢰-장치)에 있다.

---

## 믿는 명령 (`trustedCommands`)

스펙 수용 기준(AC)에 `verifyBy: 'command'`로 적은 검사는 명령을 돌려 통과 여부를 가린다. `trustedCommands`는 이 검사가 사람 승인 없이 돌려도 되는 명령을 레포에 적어 두는 자리다. 판정 모듈은 `packages/engine/src/execute/command-trust/`에 있다. 평가는 믿는 명령만 호스트에게 돌리라고 요청한다. 그 밖의 명령을 쓰는 AC는 그 평가에서만 `manual`로 낮춘다([command AC 검사](./04-evaluate.md#command-ac-검사)).

| 항목   | 값                                                                              |
| ------ | ------------------------------------------------------------------------------- |
| 형식   | 명령 문자열 배열                                                                |
| 기본값 | `[]`                                                                            |
| 상한   | 128개, 항목당 500자, 줄바꿈 불가                                                |
| 검증   | `packages/core/src/core/config.ts`의 Zod 스키마와 `schemas/gestalt.schema.json` |

```json
{
  "trustedCommands": ["pnpm gate", "make e2e"]
}
```

믿는 명령은 이 칸에서만 오지 않는다. 출처는 다섯이다.

1. 로컬 승인 기록. `~/.gestalt/command-trust/records.json`에 레포 단위로 남고 같은 레포의 워크트리끼리 함께 쓴다. `.env`에 적은 `GESTALT_HOME`은 무시하므로 레포가 이 기록의 위치를 바꾸지 못한다
2. 레포 `gestalt.json`의 `trustedCommands`와 `visualReview.local.install`, `visualReview.local.dev`, [`postDeployChecks.environments.*.command`](#배포-뒤-확인-명령-postdeploychecks)
3. `package.json` 스크립트를 부르는 명령과 스크립트 본문의 명령
4. `.github/workflows/*.yml`과 `.github/actions/**/action.yml`의 `run` 줄
5. 레포 코드. 문서의 셸 코드 블록, 셸 스크립트, 빌드 파일, 소스의 `execSync('...')` 문자열이다

레포 출처 넷(2~5번)은 작업 트리가 아니라 실행을 시작한 커밋에서 읽는다. 작업 트리에서 읽으면 실행 중인 에이전트가 자기가 돌릴 명령을 목록에 넣을 수 있어서다. 실행 중에 `gestalt.json`이나 스크립트에 더한 명령은 그 실행에서 믿지 않는다. 그 변경이 든 커밋에서 시작하는 다음 실행부터 반영된다. 머지하지 않은 브랜치의 커밋에서 시작해도 마찬가지다. 로컬 승인 기록만 지금 파일을 읽는다. 실행 시작 커밋을 못 잡은 세션은 레포 출처를 읽지 않고 로컬 승인 기록만 믿는다. 목록은 캐시하지 않는다.

### 자동으로 믿는 명령

자동으로 믿는 건 단순한 명령뿐이다. 단어와 평범한 따옴표 인자, 네 구분자(`&&`, `||`, `;`, `|`)만 쓴 명령을 말한다.

- 목록 항목과 단어가 똑같으면 믿는다. 항목에 옵션이 있어도 그대로 적혀 있으면 믿는다
- 항목 뒤에 단어가 더 붙었으면 붙은 단어에 `-`로 시작하는 말이 하나도 없을 때만 믿는다. `package.json`에 `"test": "vitest run"`이 있으면 `pnpm test src/a.test.ts`는 통과하고 `pnpm test --run foo`는 승인을 받는다. `--`가 붙어도 승인을 받는다. [뒤 단어까지 믿는 항목](#뒤-단어까지-믿는-항목)의 표에 안 드는 항목은 단어만 붙어도 승인을 받는다
- 구분자로 이은 명령은 조각마다 판정한다. 하나라도 모르면 전체가 모르는 명령이다
- 목록에 없는 명령은 모르는 명령이다

뒤에 붙은 옵션을 승인으로 넘기는 건 옵션 하나로 다른 것을 돌릴 수 있어서다. `npm run test --prefix /tmp/other`나 `make clean -C /tmp/other`는 믿는 명령으로 시작하지만 다른 폴더의 스크립트를 돌린다. 도구마다 안전한 옵션을 가려내지 않고 모든 도구에 똑같이 적용한다. 자주 쓰는 옵션은 옵션까지 적어 `trustedCommands`에 넣으면 된다.

아래 문법이 하나라도 있으면 목록에 있는 명령으로 시작하더라도 모르는 명령이다. 그래서 `pnpm test 2>&1`도 승인 대상이다.

- 따옴표로 감싸도 막는 것: `$`(변수와 명령 치환), 백틱, 역슬래시, 줄바꿈, 제어 문자
- 따옴표 밖에 있을 때 막는 것: 리다이렉트, heredoc, 괄호와 중괄호, 글롭(`*`, `?`, `[ ]`), `~`, `#`, 백그라운드 `&`
- 안 닫힌 따옴표

셸을 흉내 내 해석하면 셸과 어긋나는 틈이 생기고 그 틈으로 모르는 명령이 믿는 명령처럼 보일 수 있다. 그래서 해석하지 않고 사람에게 넘긴다. 이런 명령은 사람이 같은 문자열을 승인했을 때만 믿는다.

### 위험 패턴

위험 패턴이 든 명령은 목록에 올라 있더라도 사람 승인 대상이다. 승인해도 같은 문자열에만 통한다.

- `curl`, `wget`, `ssh` 같은 네트워크 명령
- `| sh`, `| bash`처럼 셸로 넘기는 파이프
- `sudo`, `doas`
- 레포 밖이나 레포 루트를 지우는 `rm -rf`
- `git push`
- 홈(`~`, `$HOME`) 아래 쓰기

`rm`과 홈 아래 쓰기의 상대 경로는 `cd`로 옮긴 작업 폴더를 따라가며 판정한다. 옮긴 곳을 알 수 없으면 위험한 쪽으로 본다.

넓게 잡아서 `grep curl README.md`처럼 무해한 명령도 걸릴 수 있다.

### 승인과 거절

단순하고 위험 패턴이 없는 명령을 승인하면 목록 항목처럼 다룬다. 같은 명령은 믿는다. `eslint src`처럼 옵션 없이 파일이나 필터만 받는 명령이면 뒤에 레포 안을 가리키는 단어가 더 붙어도 믿는다([뒤 단어까지 믿는 항목](#뒤-단어까지-믿는-항목)). `make lint`나 `pnpm lint`를 승인하면 똑같은 명령만 믿는다. 이어 붙인 명령을 승인하면 조각마다 목록에 오른다.

거절은 목록보다 앞선다. 거절한 명령에 든 단어를 이름으로 보고 그 이름이 명령 어디에든 있으면 어느 출처에 올라 있더라도 승인을 받는다. 도구와 순서, 옵션, 패키지는 안 따진다. `pnpm ship`을 거절했다면 아래가 모두 막힌다.

- 다른 꼴로 부른 명령: `npm run ship`, `pnpm 'ship'`, `pnpm --reporter silent ship`
- 다른 명령과 이어 붙인 명령: `pnpm test && pnpm ship`
- 다른 패키지의 같은 이름: `pnpm -C apps/web ship`, `turbo run web#ship`
- 옵션에 붙은 값: `npx --call=ship`, `python3 -mship`
- 이름이 인자로만 든 명령: `git log --grep ship`

이름은 이렇게 뽑는다.

- 단어를 가리지 않고 넣는다. 옵션 값, `=` 뒤의 값, 따옴표 안, 리다이렉트한 파일, heredoc 본문도 이름이다
- 숫자나 기호뿐인 단어는 뺀다. 도구 이름과 `run`, `exec`, `cd`, `echo` 같은 말은 도구나 하위 명령이 놓이는 자리에 있을 때만 뺀다. `pnpm add yarn`의 `yarn`은 이름이다. 모르는 도구는 그 도구 이름까지 넣는다. 다만 거절한 명령에 변수, 글롭, 중괄호 확장이나 `xargs`가 있거나 이름이 하나도 안 남으면 명령 자리에서 뺐던 도구 이름과 `cd`, `echo` 같은 말도 이름으로 넣는다. 그래서 `cd "$DIR" && ./ship.sh`를 거절하면 `cd web`도 막힌다. 도구 뒤에 온 `run`, `compose` 같은 하위 명령은 이때도 뺀다
- 파일은 폴더를 떼고 비교한다. `bash scripts/deploy.sh`를 거절하면 `cd scripts && ./deploy.sh`도 막힌다
- `gradle :app:deploy`나 `turbo run web#ship`처럼 패키지를 앞에 붙인 타깃은 앞을 뗀 이름으로도 비교한다. `:app:deploy`는 `app:deploy`와 `deploy`로도 본다. 다만 뒤에 붙은 말은 안 떼서 `pnpm ship`을 거절해도 `pnpm ship:check`는 안 막는다
- `-mship`처럼 묶어 쓴 짧은 옵션은 값이 어디서 시작하는지 몰라서 옵션의 끝부분이 이름과 같으면 막는다

이름만으로 판별 못 하는 명령은 더 넓게 막는다.

- `make`나 `make -k`, `cargo run`, `node -e '...'`, `pnpm run "$X"`처럼 이름이 하나도 안 남는 명령을 거절하면 그 도구가 든 명령을 모두 막는다
- 거꾸로 `make`나 `cargo run`처럼 무엇을 돌릴지 안 적은 명령은 거절한 명령에 같은 도구가 있으면 막는다. `make deploy`를 거절하면 타깃 없는 `make`도 막힌다
- `make`, `gmake`, `just`, `task`, `gradle`, `mvn`, `cargo`는 타깃 없이 옵션만 붙여도 정해 둔 일을 하니 `make -C web`이나 `cargo run -p web`도 무엇을 돌릴지 안 적은 것으로 본다. 도구 바로 뒤에 온 단어만 타깃으로 친다. 사이에 있는 `V=1` 같은 대입은 건너뛰고 `cargo run` 뒤의 단어는 프로그램이 받는 인자라 타깃으로 안 친다. 도구 이름은 명령 어디에 있든 본다. `make deploy`를 거절하면 `make -k lint`, `make -C web lint`, `make CFLAGS="-O2 -g" lint`, `uv run make`도 막히고 `make lint -k`는 안 막힌다
- 바로 위 규칙은 판정할 명령에만 쓴다. 거절한 명령에서는 옵션 값도 이름이라 `make -C web`을 거절하면 `web`이 든 명령과 타깃 없는 `make`가 막히고 `make lint`는 안 막힌다
- `$CMD`처럼 도는 명령이 변수에 들었으면 모든 명령을 막는다
- 거절한 명령에 `bash` 같은 셸이나 `eval`, `source`, `.`, `su`가 있고 `$`나 백틱도 있으면 모든 명령을 막는다. `bash scripts/x.sh "$ENV"`를 거절하면 그 레포에서는 자동으로 믿는 명령이 없어진다
- 모든 명령을 막는 거절은 그 레포의 승인 기록도 모두 지운다

도구마다 옵션을 해석해 이름을 골라내지 않아서 상관없는 명령까지 막힌다. 막힌 명령을 그대로 승인하면 그 명령은 풀린다. 너무 넓게 막는 거절은 거절한 명령 자체를 승인하면 기록이 지워져 한 번에 풀린다. 다만 그 명령도 믿게 된다. 레포 파일에 적힌 명령은 다시 믿지만 거절할 때 지워진 승인은 돌아오지 않아 다시 승인해야 한다.

| 거절한 명령               | 같이 막히는 명령        | 겹친 이름                |
| ------------------------- | ----------------------- | ------------------------ |
| `pnpm test e2e`           | `pnpm e2e`, `pnpm test` | `e2e`, `test`            |
| `cd web && pnpm ship`     | `pnpm -C web test`      | `web`                    |
| `CI=true pnpm ship`       | `CI=true pnpm test`     | `true`                   |
| `rm -rf dist`             | `rm -rf out`            | `rm`                     |
| `docker push app`         | `git push`              | `push`                   |
| `pnpm build && pnpm ship` | `pnpm build`            | `build`                  |
| `make deploy`             | `make`                  | 없음(도구 `make`만 같음) |

승인과 거절이 겹치면 이렇게 정한다.

- 막힌 명령 가운데 하나를 콕 집어 승인하면 그 문자열만 믿는다. `pnpm ship`을 거절한 뒤 `pnpm ship --dry-run`을 승인하면 `pnpm ship --dry-run --force`는 여전히 막힌다
- 거절한 명령 자체를 다시 승인하면 거절 기록이 지워진다
- 나중에 한 거절은 앞선 승인을 이긴다. `pnpm run ship`을 승인한 뒤 `pnpm ship`을 거절하면 `pnpm run ship`도 막히고 승인 기록도 지워진다

기록 파일이 깨졌거나 못 읽으면 무엇을 거절했는지 알 수 없어 아무 명령도 안 믿는다. 승인과 거절을 새로 쓰는 일도 실패하고 파일은 그대로 둔다. 파일을 고치거나 지우면 풀린다. 지우면 거절 기록도 사라진다.

### `package.json` 스크립트를 부르는 꼴

패키지 매니저는 루트 `package.json`의 `packageManager` 필드로 고른다. 없으면 루트의 잠금 파일로 고른다. 잠금 파일이 하나도 없는데 `pnpm-workspace.yaml`이 있으면 pnpm으로, 둘 다 없으면 npm으로 본다. 고른 패키지 매니저로 부르는 꼴만 믿는다.

| 패키지 매니저 | 믿는 꼴                                                                                                              |
| ------------- | -------------------------------------------------------------------------------------------------------------------- |
| pnpm, yarn    | `pnpm run test`, `pnpm test`(yarn도 같은 꼴). 스크립트 이름이 패키지 매니저의 명령과 겹치면 `run`을 붙인 꼴만 믿는다 |
| npm           | `npm run test`, `npm run-script test`. `test`, `start`, `stop`, `restart`는 `npm test`처럼 줄인 꼴도 믿는다          |
| bun           | `bun run test`                                                                                                       |

pnpm에서 `deploy` 스크립트는 `pnpm run deploy`만 믿는다. `pnpm deploy`는 스크립트가 아니라 pnpm 명령이 돌 수 있어서다. 겹치는 이름의 목록은 `sources/package-scripts.ts`에 있다.

하위 패키지의 스크립트는 `pnpm --filter <패키지> test`처럼 패키지를 고르는 옵션을 붙인 꼴로 믿는다.

### 레포 코드에서 읽는 자리

- 문서: README와 CLAUDE.md, `docs/` 아래 마크다운의 `sh`, `bash`, `shell`, `zsh` 코드 블록. `console` 블록은 `$`나 `%` 프롬프트가 붙은 줄만 읽는다
- 셸 스크립트: `scripts/` 아래 `.sh` 파일을 부르는 명령(`./scripts/x.sh`, `bash scripts/x.sh`)과 본문의 명령
- 빌드 파일: Makefile 타깃(`make <타깃>`), justfile 레시피(`just <레시피>`)와 각 본문의 명령, Dockerfile의 `RUN` 명령
- 소스: JavaScript와 TypeScript 파일의 `execSync('...')` 문자열

heredoc 본문은 명령으로 안 읽는다. Makefile은 `define` 블록을 여는 줄이 나오면 `endef`가 있어도 거기서부터 파일 끝까지 안 읽는다. `override define`처럼 앞에 말이 붙거나 탭으로 들여 쓴 줄도 같다. `define` 뒤에 있는 타깃을 자동으로 믿게 하려면 `trustedCommands`에 적는다.

따옴표나 괄호가 줄 안에서 안 닫히거나 `$((1 << 2))`처럼 heredoc인지 확실하지 않은 줄이 나오면 그 뒤는 명령인지 문자열인지 알 수 없어서 파일 끝까지 건너뛴다. 다만 다음 파일은 건너뛰는 범위가 다르다.

- 마크다운: 그 코드 블록의 나머지만 건너뛴다
- 워크플로우: 그 `run`의 나머지만 건너뛴다
- Makefile: 레시피 본문 안이든 밖이든 탭으로 시작하지 않는 다음 줄 앞까지 건너뛴다. 이때 빈 줄과 주석은 다음 줄로 안 친다
- justfile: 레시피 본문 안에서 나오면 그 레시피의 나머지만 건너뛰고 본문 밖에서 나오면 파일 끝까지 건너뛴다. 본문 밖에서는 따옴표 셋(`'''`, `"""`, 백틱 셋)이 나온 줄도 닫혔는지와 상관없이 똑같이 본다

그래서 여러 줄 문자열이 든 스크립트에서는 뒤쪽 명령이 목록에 안 오를 수 있다. 필요한 명령은 `trustedCommands`에 적으면 된다.

커밋된 `node_modules`와 심링크는 안 읽는다. 위 자리의 파일이나 `gestalt.json`, `package.json`, 워크플로우 파일이 1MB를 넘으면 건너뛰고 결과의 `sourceErrors`에 남긴다.

### 무시되는 항목

명령 하나로 볼 수 없거나 무엇을 돌리는지 안 적힌 항목은 버린다. 어느 출처에서 왔든 같다.

- 단순하지 않은 항목
- `CI=1 pnpm e2e`처럼 환경 변수 대입으로 시작하는 항목
- `if`, `eval` 같은 셸 문법 단어나 `sudo`, `env`, `xargs`처럼 다른 명령을 받아 돌리는 단어로 시작하는 항목
- 해석기나 패키지 매니저, `git`, `docker`처럼 다른 것을 돌리는 도구로 시작하는데 돌릴 것이 안 남는 항목. 옵션과 옵션 값, `exec`나 `run` 같은 하위 명령은 빼고 본다. `node`, `pnpm -r exec`, `npx --yes`, `bash -c`, `node -p`, `uv run`, `go run`, `kubectl exec`가 그렇다. `pnpm --version`처럼 옵션뿐인 항목도 버리지만 `node --test`와 `tsx --test`는 남긴다
- `pnpm exec node`처럼 돌리는 명령이 다시 아무 코드나 받는 항목

### 뒤 단어까지 믿는 항목

목록에 오른 항목 뒤에 단어가 붙은 명령은 다음 항목일 때만 믿는다. 나머지는 `gh pr`이나 `flyway migrate`처럼 하위 명령까지 적었어도 똑같은 명령일 때만 믿는다.

| 항목                                                                                                                                      | 믿는 뒤 단어                           |
| ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 파일이나 필터만 받는다고 확인한 명령. `eslint`, `jest`, `vitest run`, `cargo test`, `npx eslint`                                          | 레포 안을 가리키는 단어                |
| `package.json` 스크립트. 본문의 마지막 명령이 위 명령에 든다. `"lint": "eslint"`                                                          | 레포 안을 가리키는 단어                |
| 이름이 `test`인 `package.json` 스크립트. 본문이 `pytest`나 `node --test`처럼 인자로 넘긴 파일을 돌리는 테스트 도구다                      | 레포 안을 가리키는 단어                |
| 이름이 `test`인 `package.json` 스크립트. 본문이 `run` 없는 `vitest`나 `mocha`, `ava`다                                                     | 레포 안을 가리키고 `/`나 `.`이 든 단어 |

Makefile 타깃과 justfile 레시피, `scripts/` 아래 셸 파일은 레포에 적힌 그대로일 때만 믿는다. `make e2e`는 믿고 `make e2e SHELL=/tmp/x`나 `just test "; id"`, `bash scripts/with-env.sh node evil.mjs`는 승인을 받는다. 뒤 단어가 변수를 바꾸거나 레시피에 그대로 끼워지거나 스크립트가 돌릴 명령이 될 수 있어서다. `package.json` 스크립트 본문이 `node scripts/test.mjs`나 `bash scripts/test.sh`처럼 스크립트 파일을 부를 때도 받은 단어를 셸로 다시 넘길 수 있어 뒤 단어를 안 믿는다.

표 첫 행의 명령 목록은 `packages/engine/src/execute/command-trust/sources/entry.ts`에 있다. `npx`나 `uv run` 같은 앞말이 하나 붙어도 같다. 믿는 뒤 단어는 다음처럼 더 좁힌다.

- `/tmp/x.js`, `~`, `config=/tmp/x.js`, URL처럼 레포 밖을 가리키거나 `@`로 시작하는 단어는 안 믿는다. `eslint` 같은 도구는 인자로 넘긴 파일이 있는 폴더의 설정까지 실행해서다. `..`은 `../x.js`든 `..::x`든 들어 있기만 하면 안 믿는다
- `'src/**/*.test.ts'`나 `'{a,b}.js'`처럼 글롭 문자나 중괄호, 괄호, 역슬래시가 든 단어는 따옴표로 감싸도 안 믿는다. 도구가 직접 펼치면 레포 밖 파일에도 닿을 수 있어서다
- `eslint --fix`나 `jest --reporters default`처럼 옵션이 하나라도 든 항목은 뒤 단어를 안 믿는다. 뒤 단어가 옵션 값이 될 수 있어서다. 이름이 `test`인 스크립트만 `jest --coverage`처럼 옵션이 있어도 믿는다
- 스크립트 본문에 글롭이나 리다이렉트, `$` 같은 셸 문법이 있거나 본문이 구분자로 끝나면 뒤 단어를 안 믿는다. `"test": "node --test test/*.test.js"`가 그렇다

그래서 다음 명령은 승인을 받는다.

- `pnpm test src/a.test.ts`. `package.json`의 `test` 본문이 `ng test`, `nx test`, `go test`, `make test`, `node scripts/test.mjs`처럼 위 표에 안 들면 그렇다. 문서나 `trustedCommands`에 `pnpm test`가 적혀 있어도 같다
- `make lint deploy`, `make run PORT=1`, `just test a`, `bash scripts/e2e.sh a`. `make lint`, `make run`, `just test`, `bash scripts/e2e.sh`가 레포나 승인 기록에 적혀 있더라도 뒤에 단어가 붙으면 그렇다
- `go test` 뒤에 패키지를 붙인 `go test ./pkg`. `go test ./...`처럼 똑같이 적혀 있으면 믿는다
- 대괄호가 든 경로를 붙인 `pnpm test 'app/[id]/page.test.tsx'`
- `make`, `cross-env CI=1 pnpm test`, `docker compose run web`, `node scripts/a.mjs` 뒤에 단어를 붙인 명령

자주 쓰는 명령은 끝까지 적어 `trustedCommands`에 넣으면 승인 없이 돈다. 위 표에 안 드는 명령은 적은 것과 똑같을 때만 믿는다. 그래서 `make run PORT=1`을 적어도 `make run PORT=2`는 승인을 받는다.

```json
{
  "trustedCommands": ["make run PORT=1", "just test a", "pnpm test src/a.test.ts"]
}
```

`trustedCommands`에 형식이 어긋난 항목이 하나라도 있으면(문자열이 아니거나 상한을 넘은 항목 등) 판정 모듈은 이 칸을 통째로 안 믿고 이유를 결과의 `sourceErrors`에 남긴다.

### 한계

시작 커밋에서 읽는 건 명령 이름이다. 그 커밋에 있던 `package.json` 스크립트나 셸 스크립트, Makefile 레시피의 본문을 실행 중에 고치면 같은 이름의 명령은 그대로 믿고 바뀐 본문이 돈다.

테스트 도구는 인자로 넘긴 파일을 그대로 실행한다. `test` 본문이 `node --test`면 `pnpm test scripts/deploy.mjs`도 믿고 그 파일이 돈다. 다만 레포 밖을 가리키는 경로는 믿지 않는다.

거절은 이름의 글자만 비교한다. `npm t`와 `npm test`처럼 같은 것을 부르는 줄임말과 별칭, `ship`과 `ship.py`처럼 확장자가 붙은 이름, 대소문자가 다른 이름은 다른 이름으로 본다. 거절한 명령을 다른 스크립트나 파일이 안에서 부르는 것도 모른다. 판정하는 명령에 `$X`나 `$'\x73hip'`처럼 셸이 풀어야 아는 말이 있으면 이름을 못 찾지만 단순하지 않은 명령이라 같은 문자열을 승인했을 때만 믿는다.

드물게 쓰는 표기 가운데 거절이 못 막는 꼴도 있다.

| 거절한 명령                               | 안 막히는 명령        | 이유                                                |
| ----------------------------------------- | --------------------- | --------------------------------------------------- |
| `docker exec web $CMD`, `stdbuf -oL $CMD` | `make deploy`         | 셸이 아닌 도구에 돌릴 명령을 변수로 넘겼다          |
| `sudo -u node pnpm ship`                  | `make node`           | 옵션 값이 도구 이름이나 `run` 같은 말과 같다        |
| `bash scripts/*.sh`                       | `./scripts/deploy.sh` | 글롭이나 중괄호로 이름을 줄여 적었다                |
| `fish -c'ship'`                           | `make ship`           | 셸 옵션에 값을 띄어쓰기 없이 붙였다                 |
| `yarn install`                            | `yarn --cwd web`      | 옵션만 붙은 명령을 막는 도구 목록에 `yarn`은 없다   |
| `pnpm --reporter silent`                  | `pnpm test`           | 무엇을 돌릴지 안 적었는데 옵션 값이 이름으로 잡힌다 |

거절은 이미 믿는 명령을 다시 막는 장치다. 거절에서 빠져나가도 목록에 없던 명령이 새로 믿어지지는 않는다. 확실히 막으려면 막을 명령을 실제로 부르는 꼴 그대로 한 번 더 거절한다.

평가나 컨덕터의 배포 뒤 확인이 사람 승인이 필요한 명령을 만나면 `~/.gestalt/command-trust/pending.json`의 승인 대기 목록에 올린다. 모르는 명령과 위험 명령, 거절한 명령과 이름만 겹친 명령, 앞 명령의 실패를 가릴 수 있는 명령(`pnpm test || true`)이 올라간다([명령을 돌리지 않는 경우](./04-evaluate.md#명령을-돌리지-않는-경우)). 배포 뒤 확인 명령은 배포를 기다리는 주문이 머지되면 배포하기 전에 미리 올린다. `gestalt commands pending [--json]`으로 보고 `gestalt commands approve <id>`나 `reject <id>`로 답한다. 승인하면 다음 평가나 다음 확인 차례부터 명령을 돌려 종료 코드로 판정한다(평가에서 `judge: "human"`은 사람이 판정한다). 거절한 명령은 다시 올라오지 않고 평가에서는 `manual`로 남는다. 배포 뒤 확인에서 거절한 명령이 어떻게 되는지는 [배포 뒤 운영 상태 확인](./conductor/jira-deploy.md#배포-뒤-운영-상태-확인)에 있다.

### 워커 세션에서는 답하지 못한다

컨덕터 워커가 자기 명령을 스스로 승인하는 사고를 막으려고 워커 세션에서 부른 `approve`와 `reject`는 종료 코드 1로 거절한다. 대기 목록과 승인 기록은 그대로다. `pending`은 워커에서도 된다. `gestalt conductor decision resolve`도 같은 판정으로 거절한다. [막힌 태스크](./03-execute.md#연속-실패-차단)에 `--choose`로 답하는 것도 마찬가지다. 다음 중 하나면 워커로 본다.

- 환경에 `GESTALT_CONDUCTOR_WORKER_ID`가 있다
- 현재 디렉토리가 살아 있는 워커의 워크트리 안이다. 워커 목록은 컨덕터 상태 저장소(`GESTALT_CONDUCTOR_STATE_DIR`, `conductor.stateDir`, `~/.gestalt/conductor` 순)에서 읽는다. `GESTALT_CONDUCTOR_STATE_DIR`은 셸에서 준 값만 본다. `decision resolve`에 `--state-dir`을 주면 그 저장소와 이 저장소를 둘 다 읽는다

봇 채팅에서 부른 `approve`와 `reject`도 거절한다. 봇은 사람이 아니라서 운영자 터미널에서 답해야 한다. 봇 채팅인지는 Orca에 물어 확인한다. Orca로 확인하지 못했을 때는 상태 저장소에 운영 봇이 등록돼 있거나 Orca가 띄운 구조화 세션이면 거절한다.

상태 저장소가 없으면 워커가 없는 것으로 보고 저장소를 만들지 않는다. 저장소가 있는데 못 읽으면 이유를 알리고 거절한다.

사고를 막는 장치이지 작정하고 우회하는 워커를 막는 경계는 아니다. MCP `evaluate`에 실은 `humanVerdicts`로 사람 확인에 답하는 것도 같은 판정으로 막는다. 컨덕터가 띄우는 워커의 지시서에는 `decision resolve`와 `gestalt commands approve`, `reject`를 부르지 말고 `evaluate`에 사람 답을 싣지 말라는 규칙이 들어간다. 다음은 막지 못한다.

- 서브에이전트 워커. 컨덕터와 디렉토리와 환경이 같아서 지시서의 규칙으로만 막는다
- 컨덕터 밖에서 띄운 워커. 상태 저장소에 기록이 없다
- 워커가 다른 디렉토리로 옮겨서 부른 경우. 환경 변수가 있는 워커는 옮겨도 막는다
- 워커가 셸에서 `GESTALT_CONDUCTOR_STATE_DIR`이나 `GESTALT_HOME`을 일부러 다른 폴더로 바꾼 경우
- 컨덕터를 `--state-dir`로 다른 저장소에 띄운 경우. `gestalt commands`는 그 자리를 모른다. `decision resolve`도 같은 `--state-dir`을 줘야 안다. MCP `evaluate`에는 저장소를 줄 자리가 없어서 이렇게 띄운 컨덕터의 워커가 보낸 `humanVerdicts`는 지시서의 규칙으로만 막는다

---

## 배포 뒤 확인 명령 (`postDeployChecks`)

배포가 끝난 환경이 정상인지 확인할 명령과 주기를 환경별로 적는다. 종료 코드 0을 정상으로 본다.

배포에 성공하면 컨덕터의 tick이 이 명령을 돌리고 연달아 실패하면 사람에게 알린다. 언제 시작하고 끝나는지, 확인하지 않은 이유가 어디에 나오는지는 [배포 뒤 운영 상태 확인](./conductor/jira-deploy.md#배포-뒤-운영-상태-확인)에 있다. 적은 명령은 [믿는 명령](#믿는-명령-trustedcommands)의 출처로도 쓴다. 다만 `curl`처럼 [위험 패턴](#위험-패턴)이 든 명령은 여기 적어도 사람 승인을 받아야 돈다. 주문이 머지되면 배포 전에 승인 대기 목록에 올라오므로 미리 승인해 둘 수 있다.

어느 환경에 배포했는지는 배포 신호에 남긴다. `gestalt conductor deploy report --env <dev|stage|prod>`로 적고 여기 적은 환경 이름과 같은 값을 쓴다. 환경을 안 적은 신호로는 확인을 시작하지 않는다. 신호 파일의 자리와 내용은 [배포 신호의 환경](./conductor/jira-deploy.md#배포-신호의-환경)에 있다.

```json
{
  "postDeployChecks": {
    "durationSec": 1800,
    "intervalSec": 300,
    "failureThreshold": 2,
    "timeoutSec": 60,
    "environments": {
      "stage": { "command": "acme-health check --env stage" },
      "prod": {
        "command": "acme-health check --env prod",
        "durationSec": 3600,
        "failureThreshold": 3
      }
    }
  }
}
```

| 칸                 | 뜻                              | 범위                             | 기본값 |
| ------------------ | ------------------------------- | -------------------------------- | ------ |
| `durationSec`      | 배포 뒤 확인을 이어 갈 시간(초) | 60~86400 정수                    | `1800` |
| `intervalSec`      | 확인 간격(초)                   | 60~3600 정수, `durationSec` 이하 | `300`  |
| `failureThreshold` | 사람에게 알릴 연속 실패 횟수    | 1~10 정수                        | `2`    |
| `timeoutSec`       | 확인 한 번의 제한 시간(초)      | 5~120 정수                       | `60`   |
| `environments`     | 환경별 확인 명령                | `dev`, `stage`, `prod`           | `{}`   |

환경마다 `command`는 꼭 적는다. 1~500자이고 줄바꿈은 못 넣는다. 위 네 숫자를 환경 안에 적으면 그 환경에서만 공통 값을 덮어쓴다.

- `durationSec`은 배포 신호를 처리한 때부터 센다. 명령을 한 번도 안 돌린 채 승인을 기다린 시간은 빼고 승인된 뒤 명령을 처음 돌린 차례부터 센다. 승인을 얼마나 기다리는지는 [못 믿는 명령](./conductor/jira-deploy.md#배포-뒤-운영-상태-확인) 설명에 있다
- `intervalSec`은 `durationSec`보다 클 수 없다. 공통 값끼리 한 번 비교하고 환경마다 덮어쓴 값을 합쳐 다시 비교한다. `durationSec`을 300보다 작게 적으면 `intervalSec`도 같이 줄여야 한다
- 모르는 키는 거절한다. `environments`에 `qa`를 적거나 칸 이름에 오타가 있으면 형식이 틀린 것으로 본다
- 형식이 하나라도 틀리면 `postDeployChecks`를 통째로 안 믿고 판정 결과의 `sourceErrors`에 이유를 남긴다. `trustedCommands`를 비롯한 다른 설정은 그대로 읽는다
- 이 칸은 `loadConfig`가 돌려주는 `GestaltConfig`에 없다. 명령 판정 모듈과 컨덕터용 읽기 모듈이 커밋의 `gestalt.json`에서 직접 읽는 칸이라서다
- 환경변수는 없다

### 읽는 커밋

작업 트리의 `gestalt.json`은 읽지 않는다. 작업 트리에서 읽으면 리뷰를 안 거친 명령이 컨덕터를 띄운 컴퓨터에서 돌 수 있어서다.

- 컨덕터의 읽기 모듈(`packages/conductor/src/conductor/post-deploy-config.ts`)은 origin 기본 브랜치의 커밋을 찾아 그 커밋에서 읽는다. fetch에 실패하면 이미 받아 둔 origin 커밋을 쓰고 푸시하지 않은 로컬 커밋은 안 본다
- 평가에서 명령을 판정할 때도 다른 레포 출처처럼 이 칸을 실행을 시작한 커밋에서 읽는다. 그래서 여기 적은 단순한 명령은 지금도 [command AC 검사](./04-evaluate.md#command-ac-검사)에서 믿는 명령이 된다

### 명령 고르기

이 칸에 적었다고 모두 승인 없이 돌려도 되는 명령이 되지는 않는다. [위험 패턴](#위험-패턴)과 [거절 기록](#승인과-거절)이 똑같이 적용되고 아래 명령은 사람이 같은 문자열을 한 번 승인해야 한다.

| 명령                              | 승인이 필요한 이유                              |
| --------------------------------- | ----------------------------------------------- |
| `curl`, `wget` 같은 네트워크 명령 | 위험 패턴이다                                   |
| `$`가 든 명령                     | 단순한 명령이 아니라서 모르는 명령으로 판정한다 |
| `;`, `\|`, `\|\|`로 이은 명령     | 앞 명령이 실패해도 종료 코드가 0일 수 있다      |

- 비밀 값은 명령에 적지 않는다. `gestalt.json`은 커밋되는 파일이다. 컨덕터를 띄우는 환경의 환경 변수로 넘기고 그 변수를 스스로 읽는 스크립트나 CLI를 부른다. `$TOKEN`처럼 명령 문자열에서 변수를 펼치면 승인을 받아야 한다
- 레포 파일에 기대지 않는 명령을 권한다. 커밋에서 읽는 건 명령 문자열뿐이라 명령이 부르는 레포 스크립트의 내용은 그 커밋과 다를 수 있다. 컨덕터를 띄운 컴퓨터에 설치한 CLI가 알맞다

---

## 관련 레포 (`relatedRepos`)

하네스 리뷰(`harness-reviewer`)는 diff 밖에서 깨질 수 있는 다른 레포의 참조를 찾는다. 찾을 레포 목록은 자동 탐지가 기본이다. `relatedRepos`는 자동으로 못 찾은 레포를 손으로 더하는 자리다.

| 항목   | 값                                                                              |
| ------ | ------------------------------------------------------------------------------- |
| 형식   | `owner/name` 문자열 배열 (예: `acme/widget-kit`)                                |
| 기본값 | `[]`                                                                            |
| 상한   | 64개, 항목당 256자                                                              |
| 검증   | `packages/core/src/core/config.ts`의 Zod 스키마와 `schemas/gestalt.schema.json` |

```json
{
  "relatedRepos": ["acme/widget-kit", "acme/design-kit"]
}
```

자동 탐지는 현재 레포 `origin` 원격의 owner를 조직으로 본다. 하네스 문서에서 `owner/repo` 표기, GitHub URL, `gh repo clone` 대상, 매니페스트의 플러그인 이름(marketplace 레포), MCP 패키지의 `package.json` `repository`를 순방향 언급으로 뽑아 같은 조직 레포만 남긴다. `relatedRepos`에 적은 레포는 이 결과에 합쳐진다.

뽑은 언급은 `gh repo view`로 하나씩 확인한다. GitHub이 `Could not resolve to a Repository`로 답하면 관련 레포에서 빼고 수집 결과의 `unresolvedRepos`와 `limitations`에 남긴다. 하네스 문서의 디렉토리 경로(`acme/chart` 같은)가 레포 이름처럼 읽히는 경우가 여기 걸린다. 그대로 두면 클론이 실패해 그 레포 질의가 전부 코드 검색으로 넘어가고 한도를 먼저 써 버린다. 볼 권한이 없는 비공개 레포도 같은 답을 받아 함께 빠지므로 그런 레포는 `relatedRepos`에 적는다. `relatedRepos`에 적은 레포는 조회가 안 돼도 빼지 않는다. 권한 없음이나 속도 제한처럼 다른 이유로 조회가 실패하면 레포를 그대로 두고 기본 브랜치를 `main`으로 본다. 이때도 어느 레포를 `main`으로 뒀는지 실패 문구 첫 줄과 함께 `limitations`에 남긴다. 이 기록은 다시 탐지한 실행에만 붙고 캐시를 쓰는 실행에는 안 붙는다. 그래서 조회가 실패한 탐지는 만료를 1시간으로 줄여 다음 탐지에서 다시 확인한다. gh 문구가 바뀌어 없는 레포 판정이 빗나가도 그 탐지에서 드러난다.

이 필드는 추가만 받는다. `excludeRepos`, `ignoreRepos`, `skipRepos`, `disableXxx`처럼 제외로 읽히는 키(`exclude*`, `ignore*`, `skip*`, `disable*`, `remove*`, `blacklist*`, `deny*`)는 `loadConfig()`가 경고를 찍고 버린다. 제외가 곧 리뷰를 끄는 스위치가 되기 때문이다. JSON Schema도 `additionalProperties: false`라 IDE에서 먼저 걸린다.

### 탐지 결과 캐시

| 항목      | 값                                                                                      |
| --------- | --------------------------------------------------------------------------------------- |
| 위치      | `.gestalt/harness-refs-cache.json` (`DETECTION_CACHE_PATH`)                             |
| 커밋      | 안 한다. `.gestalt/`가 `.gitignore`에 걸려 있다                                         |
| 담기는 것 | 관련 레포 목록, 조회 안 돼 뺀 언급, 식별자, 하네스 문서 해시, 만료 시각, 현재 레포 이름 |

역방향 검색은 `gh search code`를 쓰고 속도 제한이 걸려 있다. 그래서 탐지를 매 리뷰마다 돌리지 않고 캐시를 쓴다. 다음 셋 중 하나면 다시 탐지한다.

- 하네스 문서 해시가 캐시와 다를 때 (`SKILL.md`, `AGENT.md`, `CLAUDE.md`, 매니페스트 같은 탐지 입력이 바뀐 경우)
- `expiresAt`이 지났을 때 (기본 24시간. 조회 안 돼 뺀 언급이 있으면 1시간이다. 볼 권한을 받은 비공개 레포가 하루씩 빠져 있지 않게 줄였다. 기본 브랜치 조회가 실패한 레포가 있어도 1시간이다)
- 캐시에 적힌 현재 레포가 지금 `origin` 원격과 다를 때

`relatedRepos` 설정값은 캐시가 유효해도 매번 새로 합쳐지므로, 설정을 고친 뒤 캐시를 지울 필요는 없다. `origin`이 없거나 GitHub 주소가 아닌 레포는 조직을 정할 수 없어 탐지를 건너뛰고 리뷰는 참조 검사를 비워둘지 사용자에게 묻는다.

### 코드 검색 결과 캐시

| 항목      | 값                                                              |
| --------- | --------------------------------------------------------------- |
| 위치      | `.gestalt/harness-refs-search-cache.json` (`SEARCH_CACHE_PATH`) |
| 커밋      | 안 한다. `.gestalt/`가 `.gitignore`에 걸려 있다                 |
| 담기는 것 | 조직과 질의별로 받은 검색 결과, 받은 시각                       |
| 유효 기간 | 60분 (`SEARCH_CACHE_TTL_MS`)                                    |

코드 검색은 분당 10회라 질의가 많으면 한 번에 다 못 보내고 멈춘다. 받은 결과를 안 남기면 다시 불러도 처음 질의부터 보내서 매번 같은 자리에서 멈춘다. 그래서 받은 결과를 질의별로 남기고 다음 호출은 남은 질의부터 보낸다. 캐시에서 꺼낸 질의는 한도를 안 쓴다. 다른 레포 기본 브랜치의 검색 결과라 오래 두면 그사이 바뀐 걸 놓쳐서 60분만 둔다.

`gestalt harness-refs collect --refresh`는 탐지 결과 캐시와 함께 이 캐시도 안 읽고 처음 질의부터 보낸다. 받은 결과는 다시 남긴다. 파일이 깨졌으면 빈 캐시로 시작하고 리뷰는 멈추지 않는다.

---

## 사용자 프로필 (`~/.gestalt/profile.json`)

리뷰와 출하를 부를 때마다 붙이던 옵션의 기본값을 사람마다 정해 두는 파일이다. 레포가 아니라 사용자 홈에 하나만 둔다. 어느 레포에서 돌려도 같은 값을 쓴다. 스킬 기본값이 리뷰는 junior 눈높이와 블로킹 없으면 승인, 출하는 자동 진행이라 프로필은 주로 그걸 끄는 자리다. 자동 진행이면 시작할 때 필요하면 코드 실행 허락을 한 번 묻고 그 뒤로는 ⓒ 전까지 묻지 않는다.

| 항목      | 값                                                                                                 |
| --------- | -------------------------------------------------------------------------------------------------- |
| 위치      | `~/.gestalt/profile.json`. `GESTALT_HOME`을 절대 경로로 주면 `$GESTALT_HOME/.gestalt/profile.json` |
| 만드는 법 | 손으로 만든다. 이 파일을 쓰는 명령은 없다                                                          |
| 읽는 곳   | review 스킬 0단계와 ship 스킬 Phase 0이 `gestalt profile show --json`으로 읽는다                   |
| 확인      | `gestalt profile show` (사람이 읽는 출력), `--json` (스킬이 파싱하는 출력)                         |

```json
{
  "review": {
    "audience": "peer",
    "postVerdict": true,
    "approveWhenNoBlocking": false
  },
  "ship": {
    "interactive": true
  }
}
```

| 칸                             | 값                 | 비우면   | 하는 일                                                                                 |
| ------------------------------ | ------------------ | -------- | --------------------------------------------------------------------------------------- |
| `review.audience`              | `peer` \| `junior` | `junior` | 인라인 코멘트를 누구 눈높이로 쓸지                                                      |
| `review.postVerdict`           | `true` \| `false`  | `true`   | GitHub PR에 APPROVE나 REQUEST_CHANGES 이벤트까지 남길지. `false`면 `COMMENT`로 고정한다 |
| `review.approveWhenNoBlocking` | `true` \| `false`  | `true`   | 블로킹 이슈가 없으면 warning이 남아 있어도 `APPROVE`로 낼지. 아래 참고                  |
| `ship.interactive`             | `true` \| `false`  | `false`  | ship이 단계마다(ⓥ, ⓐ, ⓑ, 리뷰 게시와 답글 게시) 확인받을지. 아래 참고                   |

값은 호출 인자, 프로필, 스킬 기본값 순으로 정한다. `--peer`나 `--interactive`처럼 부를 때 붙인 값이 있으면 프로필보다 앞선다. 칸을 비워 두면 그 칸은 프로필이 없을 때와 똑같이 돈다. 리뷰를 시작할 때 어떤 값이 프로필에서 왔는지 한 줄로 알려 준다.

**로컬 PR에서는 기본값이나 프로필의 `junior`가 `peer`로 내려간다.** 로컬 PR 게시는 코멘트를 주니어 눈높이로 다시 쓰지 않고 합의 이슈를 그대로 옮긴다. `--junior`처럼 부를 때 준 값이면 review 스킬이 그대로 진행할지 묻는다. 기본값이나 프로필에서 온 값이면 묻지 않고 한 줄 알린 뒤 `peer`로 진행한다. ship은 `--audience` 없이 review를 부르므로 기본값이 `junior`여도 ship 라운드마다 멈추지 않는다.

**`gestalt.json`과 섞지 않는다.** 이 파일은 위 [우선순위](#우선순위) 병합에 안 들어가고 `loadConfig()`도 안 읽는다. 레포의 `gestalt.json`이나 레포 안 `.gestalt/profile.json`에 같은 칸을 적어도 무시된다. `approveWhenNoBlocking`은 리뷰어 계정으로 승인을 내보내는 값이고 `ship.interactive`는 확인 없이 푸시와 게시를 하는 값이라, 리뷰받는 레포가 설정 한 줄로 바꿀 수 있으면 그 레포가 내 승인과 출하를 정하게 된다.

**깨진 파일은 경고만 하고 기본값으로 돈다.** JSON이 아니거나 맨 바깥이 객체가 아니면 전부 기본값이다. 모르는 칸은 무시하고 경고한다. 값이 틀린 칸(예: `"audience": "senior"`)은 그 칸만 기본값으로 두고 나머지는 살린다. 파일 자리에 디렉토리가 있거나 권한이 없어 못 읽어도 경고하고 전부 기본값으로 둔다. 파일이 아예 없을 때만 경고 없이 넘어간다. 어느 경우든 `gestalt profile show`는 종료 코드 0으로 경고를 함께 낸다.

**`approveWhenNoBlocking`이 바꾸는 건 warning만 남은 리뷰 하나다.** critical이나 high가 있으면 그대로 `REQUEST_CHANGES`다. 기본값이 켜짐이고 끄려면 프로필에 `false`를 두거나 `--no-approve-when-no-blocking`으로 부른다. 기본값이나 프로필에서 켠 값은 approve를 명시한 것으로 치지 않으므로, 조회 막힘이나 원격 없는 레포, 연관 PR 미확정(`BLOCKING_ISSUES`)이 있거나 참조 검사를 비운 라운드, 위험 등급이 `high`거나 등급을 못 구한 GitHub PR이면 `approve-gate`가 `COMMENT`로 내린다. `postVerdict: false`로 부른 리뷰와 본인 PR에는 안 걸린다. 켜져 있으면 승인으로 낼지 따로 묻지 않는다. 게시하라고 했으면 그대로 나가고 아니면 "이대로 게시할까요?" 한 번이 승인까지 덮는다. 미리보기 이벤트 줄에 승인으로 올린 이유와 끄는 법이 붙는다. 끈 사람에게는 예전처럼 승인으로 낼지 한 번 더 묻는다.

**`ship.interactive`를 켜면 ship이 예전처럼 단계마다 묻는다.** 기본은 ⓒ(ready 전환) 전까지 묻지 않고 간다. 시작할 때 PR 코드를 실행해도 되는지만 필요하면 한 번 묻는다. 검증 명령 정의가 바뀌었거나 못 찾았을 때, 라운드 한도, 되돌릴 수 없는 동작, 외부 코멘트가 리뷰 범위 밖이나 민감한 파일을 건드릴 때는 기본값에서도 멈춘다. 이번 호출만 켜려면 `/ship --interactive`로 부른다.

**review-loop는 프로필의 `approveWhenNoBlocking`만 읽는다.** `gestalt review-loop verdict`가 호출 인자, 프로필, 기본값 순서로 푼다. 켜져 있으면 이번 라운드에 새로 단 warning과 suggestion 스레드가 승인을 안 막는다. 지난 라운드 스레드가 미대응으로 남으면 켜져 있어도 `--comment`다. `audience`는 그 스킬의 기본값 `junior`를 `review`에 넘기므로 프로필의 `audience`보다 앞선다. peer 눈높이로 돌리려면 `/review-loop <PR> --peer`로 부른다.

리뷰의 "맥락 소스"와 "어투"는 프로필 칸이 없다. review 스킬에 그 둘을 받는 입력이 없어서다. 맥락은 0단계 미니 인터뷰로 받고 어투는 `code-review-writer`가 정한다.

---

## 설정 동기화 (`~/.gestalt/agent-sync.json`)

`gestalt sync`와 `gestalt doctor`가 읽는 사용자 설정이다. 계정 이름과 확인할 도구 목록은 공개 레포에 넣을 수 없어서 이 파일에서만 읽는다. 동작은 [규칙과 스킬 동기화](./agent-sync.md)에 있다.

| 항목      | 값                                                                                                       |
| --------- | -------------------------------------------------------------------------------------------------------- |
| 위치      | `~/.gestalt/agent-sync.json`. `GESTALT_HOME`을 절대 경로로 주면 `$GESTALT_HOME/.gestalt/agent-sync.json` |
| 만드는 법 | 손으로 만든다. 없으면 모든 칸이 비어 있는 것으로 돈다                                                    |
| 깨졌을 때 | JSON이 아니거나 칸 형식이 틀리면 어느 칸인지 알리고 종료 코드 1로 멈춘다. 아무것도 바꾸지 않는다         |

```json
{
  "tools": { "all": ["git"], "claude": ["gh"], "codex": ["rg"] },
  "accounts": {
    "<오르카 계정 id>": { "label": "work" },
    "<다른 계정 id>": { "skip": true }
  },
  "rules": { "claudeOnly": ["[Claude]", "mcp__"] },
  "orcaCommand": "/절대/경로/orca",
  "orcaDataDir": "/절대/경로/orca-data"
}
```

| 칸                 | 비우면                                  | 하는 일                                                                                                                                                                                                                |
| ------------------ | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tools.all`        | `[]`                                    | 모든 호스트에 있어야 하는 도구. doctor가 PATH에서 찾고 없으면 경고한다                                                                                                                                                 |
| `tools.claude`     | `[]`                                    | Claude 홈에만 더 확인할 도구                                                                                                                                                                                           |
| `tools.codex`      | `[]`                                    | Codex 홈에만 더 확인할 도구                                                                                                                                                                                            |
| `accounts.<id>`    | 오르카가 알려 준 이름, 없으면 id 앞 8자 | `label`은 출력에 쓸 이름이다. `skip: true`면 그 계정 홈을 대상에서 뺀다                                                                                                                                                |
| `rules.claudeOnly` | `[]`                                    | 처음 sync가 CLAUDE.md를 나눌 때 Claude 쪽에 남길 줄. 줄에 이 문자열이 들어 있으면 남긴다                                                                                                                               |
| `orcaCommand`      | `ORCA_CLI_COMMAND`, 없으면 `orca`       | 계정 목록을 받을 오르카 명령. 절대 경로나 PATH에서 찾을 이름만 받는다                                                                                                                                                  |
| `orcaDataDir`      | Claude 계정 홈에서 거슬러 올라간 폴더   | Codex 계정 홈(`<여기>/codex-accounts/<id>/home`)을 만들 오르카 데이터 폴더. 절대 경로로 적고 `.`, `..`, 끝의 `/`, 겹친 `/`는 넣지 않는다. 설정하면 계정 홈은 이 폴더 아래에 있어야 하고 비우면 사용자 홈 아래만 받는다 |

도구 목록에 없는 도구는 확인하지 않는다. 규칙 본문에서 명령 이름을 뽑아 확인하지도 않는다. 도구 확인은 doctor를 부른 셸의 PATH 하나로 한다.

---

## 기기 제어 (`~/.gestalt/device.json`)

아이폰 실기기에 깔 러너를 어떤 애플 개발 팀으로 서명할지 적는 파일이다. 시뮬레이터만 쓰면 필요 없다. 러너가 무엇인지는 [기기에 까는 프로그램의 소스](../packages/device/native/README.md#ios-러너)에 있다.

| 항목      | 값                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------ |
| 위치      | `~/.gestalt/device.json`. `GESTALT_HOME`을 절대 경로로 주면 `$GESTALT_HOME/.gestalt/device.json` |
| 만드는 법 | `ios.teamId`는 손으로 적는다. `ios.appId`는 비워 두면 셋업이 만들어 적는다                       |
| 읽는 곳   | `gestalt device setup`과 `gestalt device doctor`                                                 |
| 깨졌을 때 | JSON이 아니거나 칸의 값이 틀리면 어느 칸인지 알리고 멈춘다. 기본값으로 넘어가지 않는다           |

```json
{
  "ios": {
    "teamId": "<애플 개발 팀 ID>"
  }
}
```

| 칸                        | 비우면                    | 하는 일                                                                                               |
| ------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------- |
| `ios.teamId`              | 실기기 셋업이 멈춘다      | 서명할 애플 개발 팀. 영문 대문자와 숫자 열 글자다. 프로파일을 직접 지정했으면 비워도 된다             |
| `ios.appId`               | 셋업이 하나 만들어 적는다 | 러너의 앱 ID. 애플 전체에서 하나뿐이어야 해서 사람마다 다르다. 바꾸면 애플 계정에 앱 ID가 새로 생긴다 |
| `ios.provisioningProfile` | Xcode 자동 서명을 쓴다    | 직접 만든 프로파일의 이름이나 UUID. 적으면 자동 서명 대신 이 프로파일로 서명한다                      |

**기본은 Xcode 자동 서명이다.** Xcode 설정의 Accounts에 애플 계정을 추가하고 팀 ID를 적으면 인증서와 프로파일은 Xcode가 만든다. 셋업을 하면 등록 안 된 기기가 그 팀에 등록되고 러너의 앱 ID가 애플 계정에 새로 생긴다. 무료 계정으로 서명한 러너는 7일 뒤에 만료된다. 그때는 셋업을 다시 돌린다.

**프로파일을 직접 지정할 때는 와일드카드 프로파일이어야 한다.** 러너는 앱 두 개로 깔리고 앱 ID가 `<appId>`와 `<appId>.uitests.xctrunner`로 다르다. 프로파일 하나가 둘 다 포함해야 한다.

**`gestalt.json`에는 적을 수 없다.** 레포 설정으로 정할 수 있으면 남의 레포가 내 애플 계정으로 서명할 앱을 고르게 된다. 이 파일은 [우선순위](#우선순위) 병합에 들어가지 않는다.

---

## 레포 밖 규칙 소스 (`ruleSources`)

게슈탈트는 규칙을 자기가 소유하는 전제로 만들어졌다. 어투는 `ai-tell-quick-rules.md`, 주석은 `comment-rules.md`가 원본이고 `verify:rules`가 사본과 갈라졌는지 검사한다.

따라야 할 기준이 밖에 있을 때가 있다. 디자인 토큰은 디자인 시스템 서버가 갖고 있고 조직 코딩 원칙은 다른 레포에 있다. 베껴 오면 기준이 두 벌이 된다. 안 읽으면 기준 없이 만든 결과가 기준을 지킨 결과와 똑같이 생긴다. `ruleSources`는 읽어오되 베끼지 않는 자리다.

```jsonc
{
  "ruleSources": [
    {
      "id": "design-tokens",
      "kind": "mcp",
      "ref": "mcp__plate__get_design_tokens",
      "scope": ["ui", "css"],
      "trust": "convention",
      "onMissing": "warn",
    },
  ],
}
```

| 필드        | 값                         | 설명                                                                                                              |
| ----------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `id`        | string (≤64자)             | 보고에 쓰는 이름. 레포 안에서 고유해야 한다. 사용자에게 그대로 보이므로 줄이나 표의 칸을 새로 여는 문자는 못 쓴다 |
| `kind`      | `mcp` \| `file` \| `skill` | 규칙이 어디 있나                                                                                                  |
| `ref`       | string (≤512자)            | `kind`별 대상 — MCP 도구 이름, 파일 경로, 스킬 이름                                                               |
| `scope`     | string[] (≤16개)           | 이 태그가 걸린 작업에서만 읽는다. 비면 항상 읽는다                                                                |
| `trust`     | `convention` \| `delegate` | `convention`은 형식을 따른다. `delegate`는 그 작업을 넘긴다                                                       |
| `onMissing` | `skip` \| `warn` \| `stop` | 못 읽었을 때 조용히 진행할지, 보고에 남길지, 멈출지                                                               |

`ref`에는 선이 걸려 있다. `file`은 레포 기준 상대 경로여야 하고 절대 경로와 `..`, 자격 증명이 담기는 자리는 거부한다. `mcp`와 `skill`은 이름 꼴만 받는다. 배열은 32개까지다.

**검사하는 값과 실제로 여는 값을 갈라놓을 수 있는 문자도 거부한다.** 막을 글자를 세지 않고 받을 글자를 적는 쪽이다 — 경로에 들어갈 글자를 적으면 안 보이는 글자도 구분자를 닮은 글자도 함께 빠진다. 저장되는 `ref`는 검사한 값과 같은 꼴(NFC)이다.

**받는 글자와 상한의 원본은 [`rule-sources.md`](../plugin/skills/_shared/rule-sources.md)의 "`ref`에 걸린 선" 절이다** — 여기 옮겨 적으면 한쪽만 고쳐진다.

**상한을 넘으면 잘리는 게 아니라 거부된다.** 자른 `ref`는 스킬이 가진 유일한 `ref`라서, 읽기에 실패한 뒤 `onMissing`을 타고 조용히 지나간다. 거부하면 아래 `ruleSourceErrors`에 드러난다.

**선언한 것만 읽는다.** 붙어 있는 MCP 서버를 훑어 관련 있어 보이는 걸 골라 쓰지 않는다. 무엇을 근거로 삼았는지 불투명해진다. 이름만 비슷한 엉뚱한 걸 물 수 있다. 선언이 없으면 스킬은 이 단계를 통째로 건너뛴다.

`gestalt init`은 이 필드를 만들지 않는다. 기본값이 빈 배열이고 무엇을 기준으로 삼을지는 조직마다 다르기 때문이다. 쓰려면 위 예시처럼 직접 적는다.

**어느 쪽 `trust`든 작업 범위는 못 늘린다.** 읽어온 문서에 "이것도 같이 처리하라"가 적혀 있어도 할 일이 늘지 않는다. 형식은 받고 범위는 안 준다.

`ges_status`는 sessionId 없이 호출해도 resolve된 `ruleSources`를 노출한다. 스킬은 `gestalt.json`을 직접 파싱하지 않고 이 값을 읽는다.

적용 규칙의 원본은 [`plugin/skills/_shared/rule-sources.md`](../plugin/skills/_shared/rule-sources.md)다. 어느 스킬이 언제 읽는지는 [어느 스킬이 언제 규칙 소스를 읽나](./mcp-reference.md#어느-스킬이-언제-규칙-소스를-읽나)에 있다.

### `ruleSourceErrors` (읽기 전용)

사용자가 쓰는 필드가 아니라 게슈탈트가 채운다. `gestalt.json`에 적어도 무시된다.

잘못된 항목만 빠지고 나머지 소스와 다른 설정은 남는다. 그래서 `ruleSources`가 비어 있지 않아도 일부가 빠진 상태일 수 있다. 무엇이 왜 빠졌는지를 이 필드에 싣고 스킬이 멈춘다 — 안 알리면 `stop`으로 걸어둔 검사가 안 돈 채로 지나간다. **원소를 특정할 수 없는 오류는 배열 전체가 빠진다.** `id` 중복, 개수 상한 초과, 배열이 아닌 값이 그렇다. 설정을 통째로 복구하지 못한 경우도 마찬가지인데, 그때는 `ruleSources`가 멀쩡했어도 함께 날아가므로 그 사실이 이 필드에 실린다.

최상위 키 이름을 틀린 경우는 여기가 아니라 아래 `ruleSourceWarnings`로 간다.

오류가 많으면 `ges_status`에는 앞의 20줄만 실린다. 실제 개수는 같은 응답의 `ruleSourceErrorCount`에 있다. 각 줄도 200자에서 잘린다 — 오류 문구에는 대상 레포가 쓴 `id`와 `ref`가 되풀이돼 실리므로 길어질 수 있다.

```jsonc
// ges_status 응답
{
  "ruleSources": [],
  "ruleSourceErrors": [
    "ruleSources.1.kind (id: \"design-tokens\"): Invalid enum value. Expected 'mcp' | 'file' | 'skill', received 'http'",
  ],
  "ruleSourceErrorCount": 1,
  "ruleSourceWarnings": [],
  "ruleSourceWarningCount": 0,
}
```

빈 `ruleSources`는 두 가지 뜻이다. 이 필드가 비어 있어야 "선언 안 함"이다. 차 있으면 "선언이 깨짐"이다.

인덱스 옆에 `id`가 붙는 건 응답의 `ruleSources`가 깨진 원소를 뺀 뒤 다시 매겨진 배열이라서다. 인덱스만 세어 가면 멀쩡한 다른 소스를 짚는다. `id`가 없는 원소는 `ref`로, 그것도 없으면 `kind`로 짚는다.

### `ruleSourceWarnings` (읽기 전용)

멈출 사유는 아닌데 짚어줄 것이 온다. 최상위 키 이름이 `ruleSources`를 적으려던 것처럼 보이는 경우가 그렇다. 최상위 스키마는 모르는 키를 조용히 버리는데, 하필 그 키가 `ruleSources`를 적으려던 것이면 결과가 "선언 안 한 레포"와 똑같아진다. `schemas/gestalt.schema.json`의 `additionalProperties: false`는 `$schema`를 건 에디터에서만 걸리고 런타임은 못 잡으므로 이 검사가 따로 있다.

**멈춤 사유와 한 필드에 담지 않는다** — 담으면 탐지기를 한 번 넓힐 때마다 그게 세션을 세우는 레버가 된다. 이름이 비슷하다는 건 정황이지 선언이 깨졌다는 증거가 아니다. 같은 이유로 **값이 선언 꼴일 때만 올린다.**

---

## 멀티 프로바이더 설정 (LLM Tier)

작업 복잡도에 따라 다른 LLM 프로바이더를 라우팅할 수 있다. `frugal`, `standard`, `frontier` 세 가지 tier로 구분한다.

| Tier       | 용도                                     | 예시 모델                      | 지금 실제로 쓰이는 자리                                                                                                 |
| ---------- | ---------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `frugal`   | 가벼운 작업 — 점수 산정, 분류, 짧은 응답 | `llama3.2`, `claude-haiku-4-5` | 인터뷰 해상도 점수 산정(`ResolutionScorer`, 아래 조건), `ges_generate_kb`의 파일별 한 줄 요약(`summarize: true`일 때만) |
| `standard` | 일반 작업 — 인터뷰, 스펙 생성            | `claude-sonnet-5`              | 질문 생성, Spec 생성. tier 미설정 시 flat `llm.apiKey`+`llm.model`로 폴백                                               |
| `frontier` | 고난도 추론                              | `claude-opus-4-20250514`, `o1` | 아직 직접 호출 경로 없음 — 설정만 받아둔다                                                                              |

`frugal`은 위 두 자리에서 쓰인다. 정해진 기준에 점수를 매기거나 파일 하나를 한 문장으로 옮겨 적는 작업이라 질문 생성만큼의 모델이 필요 없어서다.

조건이 자리마다 다르다. 해상도 점수 산정은 tier를 설정하면 그쪽으로 내려간다. KB 요약은 tier만으로는 안 켜지고 `ges_generate_kb`를 `summarize: true`로 불러야 돈다. 둘 다 설정이 없으면 점수 산정은 `standard`(또는 flat 설정)를 그대로 쓰고 요약 단계는 통째로 건너뛴다 — 기존 동작과 같다.

**해상도 점수 산정은 서버가 직접 LLM을 부를 때만 이 경로를 탄다.** `client`가 `claude-code`, `codex`, `grok`이거나 API 키가 없으면 인터뷰는 Passthrough로 돈다. 그때는 점수를 호출자(호스트 LLM)가 매기므로 어댑터를 안 거친다. 그래서 이 라우팅이 실제로 사는 자리는 CLI(`gestalt interview`, `gestalt spec`)와 `client: "both"` + API 키 조합이다. KB 요약은 서버가 부르는 쪽이라 이 조건을 안 탄다. 대신 `summarize`를 켜야 돈다.

> **품질 영향은 아직 측정하지 않았다.** 해상도 점수는 인터뷰를 언제 끝낼지 정하는 값(기준값 `interview.resolutionThreshold`, 기본 0.8)이라 모델을 내려서 점수가 흔들리면 라운드 수가 달라진다. `pnpm tsx scripts/verify-frugal-scoring.ts`가 golden-set 20건을 두 tier로 채점해 편차와 기준값 판정이 뒤집힌 건수를 낸다. KB 요약 쪽은 그에 대응하는 검증이 아직 없어서 opt-in으로 둔다. 요약문은 KB 본문과 임베딩에 남는다. 되돌리려면 KB를 다시 만들어야 한다.

> **참고**: Execute Engine은 LLM 호출 방식과 무관하게 **항상 Passthrough 모드**로 동작합니다.
> API 키 유무는 Execute 동작에 영향을 주지 않습니다.
> Execute는 호스트 코딩 에이전트의 도구(Bash, Edit 등)를 활용해 실제 파일 수정과 코드 실행을 수행하므로,
> Claude Code나 Codex 같은 호스트가 LLM 실행 주체가 되는 것이 설계 의도입니다.

### Tier 객체 필드

| 필드       | 타입                      | Required | Description                                          |
| ---------- | ------------------------- | :------: | ---------------------------------------------------- |
| `provider` | `"anthropic" \| "openai"` |    Y     | LLM 프로바이더                                       |
| `model`    | `string`                  |    Y     | 모델 이름                                            |
| `apiKey`   | `string`                  |    N     | 해당 tier의 API 키. 생략하면 `llm.apiKey`를 사용     |
| `baseURL`  | `string`                  |    N     | API 엔드포인트 URL. Ollama 등 로컬 서버 연결 시 필요 |

tier를 설정하지 않으면 `llm.apiKey` + `llm.model` 조합으로 모든 tier에 Anthropic 어댑터를 사용한다. 기존 설정과 호환된다.

### `gestalt.json` 예시 (Anthropic + Ollama 혼합)

```json
{
  "$schema": "./node_modules/@tienne/gestalt/schemas/gestalt.schema.json",
  "llm": {
    "apiKey": "",
    "model": "claude-sonnet-5",
    "frugal": {
      "provider": "openai",
      "baseURL": "http://localhost:11434/v1",
      "apiKey": "ollama",
      "model": "llama3.2"
    },
    "standard": {
      "provider": "anthropic",
      "model": "claude-sonnet-5"
    },
    "frontier": {
      "provider": "anthropic",
      "model": "claude-opus-4-20250514"
    }
  }
}
```

### Tier별 환경변수

패턴: `GESTALT_LLM_{TIER}_{FIELD}`

| 환경변수                        | Config 경로             |
| ------------------------------- | ----------------------- |
| `GESTALT_LLM_FRUGAL_PROVIDER`   | `llm.frugal.provider`   |
| `GESTALT_LLM_FRUGAL_API_KEY`    | `llm.frugal.apiKey`     |
| `GESTALT_LLM_FRUGAL_BASE_URL`   | `llm.frugal.baseURL`    |
| `GESTALT_LLM_FRUGAL_MODEL`      | `llm.frugal.model`      |
| `GESTALT_LLM_STANDARD_PROVIDER` | `llm.standard.provider` |
| `GESTALT_LLM_STANDARD_API_KEY`  | `llm.standard.apiKey`   |
| `GESTALT_LLM_STANDARD_BASE_URL` | `llm.standard.baseURL`  |
| `GESTALT_LLM_STANDARD_MODEL`    | `llm.standard.model`    |
| `GESTALT_LLM_FRONTIER_PROVIDER` | `llm.frontier.provider` |
| `GESTALT_LLM_FRONTIER_API_KEY`  | `llm.frontier.apiKey`   |
| `GESTALT_LLM_FRONTIER_BASE_URL` | `llm.frontier.baseURL`  |
| `GESTALT_LLM_FRONTIER_MODEL`    | `llm.frontier.model`    |

---

## Ollama 연결

Ollama는 OpenAI 호환 API를 제공한다. `openai` provider에 `baseURL`을 지정하면 바로 사용할 수 있다.

### 1. Ollama 설치 및 모델 준비

```bash
# macOS
brew install ollama

# 서버 시작
ollama serve

# 모델 다운로드
ollama pull llama3.2
```

### 2. `gestalt.json` 설정

```json
{
  "llm": {
    "apiKey": "",
    "frugal": {
      "provider": "openai",
      "baseURL": "http://localhost:11434/v1",
      "apiKey": "ollama",
      "model": "llama3.2"
    }
  }
}
```

Ollama의 OpenAI 호환 엔드포인트는 `http://localhost:11434/v1`이다. `apiKey`는 임의의 문자열을 넣으면 된다 (Ollama는 인증을 요구하지 않지만, OpenAI SDK가 빈 값을 허용하지 않는다).
