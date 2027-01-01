# 3단계: Execute

이 단계를 마치면 Spec을 게슈탈트 4원리로 분해하고, DAG 기반 실행 순서를 확정하며, 태스크마다 바뀐 파일이 보고와 계획에서 얼마나 벗어났는지 기록할 수 있어요.

Execute는 두 개의 Phase로 나뉘어요. Planning Phase에서 Spec을 ExecutionPlan으로 변환하고, Execution Phase에서 태스크를 위상 정렬 순서대로 실행해요.

---

## 게슈탈트 원리 적용

Planning Phase는 4개 원리를 순서대로 적용해요.

```
PLANNING_PRINCIPLE_SEQUENCE = [
  'figure_ground',  // 1단계: MVP vs 부가기능 분리
  'closure',        // 2단계: 불완전한 요구사항 채우기
  'proximity',      // 3단계: 관련 태스크 그룹핑
  'continuity',     // 4단계: 모순 제거 + 의존성 정리
]
```

소스: `packages/core/src/core/constants.ts`

| 단계 |      원리       | 역할                                                               |
| :--: | :-------------: | :----------------------------------------------------------------- |
|  1   | **전경과 배경** | AC를 core(MVP)와 enhancement로 분류해요. 실행 우선순위를 결정해요. |
|  2   |   **폐쇄성**    | 각 AC에서 암묵적 요구사항을 발굴해 원자 태스크로 변환해요.         |
|  3   |   **근접성**    | 연관 태스크를 그룹(병렬 실행 단위)으로 묶어 TaskGroup을 생성해요.  |
|  4   |   **연속성**    | 의존성 순환 여부를 검증하고 임계 경로(critical path)를 확정해요.   |

---

## DAG 검증

태스크 간 의존성은 DAG(Directed Acyclic Graph)로 표현하고, Kahn's Algorithm으로 검증해요.

```
1. in-degree 계산 (각 노드로 들어오는 간선 수)
2. in-degree === 0인 노드를 큐에 삽입
3. 큐에서 꺼내 topological order에 추가 → 인접 노드 in-degree 감소
4. 반복 → 처리된 노드 수 < 전체 노드 수 → 순환 감지
```

Critical Path는 위상 정렬 순서대로 `longest-path` DP로 계산해요.

소스: `packages/engine/src/execute/dag-validator.ts`

```typescript
interface DAGValidation {
  isValid: boolean;
  hasCycles: boolean;
  hasConflicts: boolean;
  topologicalOrder: string[];
  criticalPath: string[];
  cycleDetails: string[];
  conflictDetails: string[];
}
```

---

## 상태 전이 다이어그램

액션의 전체 흐름이에요.

```mermaid
stateDiagram-v2
  [*] --> Planning : start

  state Planning {
    start --> plan_submit : 네 단계를 한 번에 추론하는 프롬프트 반환
    plan_submit --> plan_submit : 거절되거나 의존 경고를 받아 고쳐 냄
    plan_submit --> plan_complete : 의존 경고를 그대로 받아들임
    start --> plan_step : 한 단계씩 낼 때
    plan_step --> plan_step : (closure / proximity / continuity 반복)
    plan_step --> plan_complete : isLastStep === true
  }

  Planning --> Execution : plan_submit 또는 plan_complete → ExecutionPlan 반환

  state Execution {
    execute_start --> execute_task : 첫 태스크 컨텍스트 반환
    execute_task --> execute_task : (다음 태스크 반복)
    execute_task --> [*] : allTasksCompleted
  }

  Execution --> RoleAgent : role_match (선택)
  Execution --> Evaluate : execute_task → allTasksCompleted
  Execution --> [*] : 막힌 태스크에 abort → failed (blocked_task_abort)
  Evaluate --> Execution : 평가 뒤 막힘 해제 (retry / manual / skip)

  state RoleAgent {
    role_match --> role_match : (matchResult 제출)
    role_match --> role_consensus : perspectivePrompts 반환
    role_consensus --> role_consensus : (consensus 제출)
  }

  RoleAgent --> Execution : roleGuidance → execute_task로 복귀

  state Evaluate {
    evaluate --> evaluate : structural → contextual (2-Call)
  }

  Evaluate --> [*] : score ≥ 0.85, 실패한 명령 검사와 미충족 humanEye AC, 남은 사람 확인 없음 → completed
  Evaluate --> EvolveStructural : structural 실패
  Evaluate --> Evolve : score < 0.85 또는 명령 검사 실패, humanEye AC 미충족, 사람 확인 거절

  state EvolveStructural {
    evolve_fix --> evolve_fix : (fixTasks 제출)
  }

  EvolveStructural --> Evaluate : fix_applied → evaluate 재실행

  state Evolve {
    evolve --> evolve_patch : evolveContext 반환
    evolve_patch --> evolve_re_execute : impactedTasks 있음
    evolve_re_execute --> evolve_re_execute : (재실행 반복)
    evolve_re_execute --> [*] : allTasksCompleted
    evolve --> evolve_lateral : stagnation 감지
    evolve_lateral --> evolve_lateral_result : lateralContext 반환
    evolve_lateral_result --> [*] : lateral patch 적용
  }

  Evolve --> Evaluate : re_execute_complete → evaluate 재실행
  Evolve --> AwaitingHuman : Lateral ×4 소진 → 게이트 열림

  state AwaitingHuman {
    gate_resolve
  }

  AwaitingHuman --> Evolve : patch_spec → evolve_patch
  AwaitingHuman --> Evaluate : manual_task → evaluate
  AwaitingHuman --> [*] : restart / abort → failed (human_escalation)
```

Lateral Persona 4개를 다 써도 점수가 안 오르면 세션은 `awaiting_human`으로 멈추고 사람의 판단을 기다려요. 이 동안은 `status`, `resume`, `gate_resolve`, `evolution_viz`만 받아요. 선택지별 전이는 [`05-evolve.md`](./05-evolve.md#human-escalation--사람-판단-게이트)를 참고하세요.

---

## 처리 흐름 (Passthrough 모드)

### Planning Phase (2-Call)

```
// Call 1: 세션 시작
ges_execute({ action: "start", spec: { ...specObject } })
→ executeContext 반환 (systemPrompt, planSubmitPrompt, spec, ...)

// Call 2: 네 단계 결과를 한 번에 제출
ges_execute({
  action: "plan_submit",
  sessionId: "<id>",
  plan: { classifiedACs, atomicTasks, taskGroups, dagValidation, plannedStructure? }
})
→ ExecutionPlan 반환
  - planSummary: { totalTasks, groupCount, criticalPathLength, parallelGroupCount }
  - nextStep: 실행 시작 안내 메시지
```

네 단계는 여전히 figure_ground → closure → proximity → continuity 순서로 추론해요. 제출만 한 번에 해요.

- 검증에서 떨어지면 `status: "plan_rejected"`와 고칠 문제 목록(`problems`)이 오고 아무것도 저장하지 않아요. 고친 계획 전체를 다시 내요.
- 의존 경고가 있으면 네 단계만 저장하고 `status: "planning_complete"`로 멈춰요. 고친 계획을 다시 내거나 `plan_complete`를 불러 그대로 확정해요.

#### 한 단계씩 낼 때 (6-Call)

이미 `plan_step`으로 몇 단계를 낸 세션은 이 길로 이어 가요. 어느 쪽으로 내든 내용이 같으면 같은 계획과 이벤트가 남아요.

```
// 각 원리 단계 결과 제출 (isLastStep === true까지 반복)
ges_execute({
  action: "plan_step",
  sessionId: "<id>",
  stepResult: {
    principle: "figure_ground",
    classifiedACs: [{ acIndex: 0, acId: "AC-1", classification: "figure" }, ...]
  }
})
→ 다음 executeContext 반환

// 실행 계획 조립
ges_execute({ action: "plan_complete", sessionId: "<id>" })
→ ExecutionPlan 반환
```

### Execution Phase

```
// 실행 시작
ges_execute({ action: "execute_start", sessionId: "<id>", cwd: "/path/to/project" })
→ 첫 번째 태스크 컨텍스트 반환
  cwd를 전달하면 client 설정에 맞는 active context 파일과 .gestalt/active-session.json을 자동 생성해요.
  워크트리를 나눠 일하면 워크트리마다 그 경로를 cwd로 넣어 한 번씩 불러요.

// 태스크 결과 제출 (태스크가 남아있는 동안 반복)
ges_execute({
  action: "execute_task",
  sessionId: "<id>",
  cwd: "/path/to/project",   // 이 태스크를 구현한 워크트리. 빼면 처음 execute_start를 부른 곳
  taskResult: {
    taskId: "task-001",
    status: "completed",
    output: "...",
    artifacts: ["src/auth.ts"]
  }
})
→ 다음 태스크 컨텍스트 + driftScore 반환
  완료된 태스크가 5개를 초과하면 compressionAvailable: true 포함.
```

---

## 완료 보고 대조

`execute_task`와 `evolve_re_execute`에 `completed`를 내면 서버가 보고를 git 작업 트리와 견줘요. 기준점은 그 태스크가 처음 착수 가능해진 때의 작업 트리예요. 재실행 태스크는 Spec 패치를 낸 때 새로 잡고 앞 태스크를 기다리던 태스크는 열릴 때 잡아요. 워크트리를 나눠 일하면 그때 시작 기준이 있는 워크트리마다 하나씩 잡고 결과를 낸 워크트리의 것과 견줘요.

| 상황 | 결과 |
| :--- | :--- |
| `artifacts`의 파일이 기준점 뒤로 그대로예요 | 돌려보내요. 앞 태스크가 바꾼 파일을 적어도 여기 걸려요 |
| 바뀐 파일이 `artifacts`에 없어요(`unreported`) | 이유를 요구해요 |
| 바뀐 파일이 계획의 `files`에 없어요(`unplanned`) | 이유를 요구해요. `files`가 없는 옛 계획이면 안 따져요 |
| 바뀐 파일이 보고에는 없지만 함께 열려 있던 다른 태스크의 것일 수 있어요 | 통과시키고 `attribution: "shared"`로 알려요 |
| `artifacts`가 비었고 `noCodeChange: true`도 없어요 | 돌려보내요 |

이유를 요구받으면 그 파일을 `artifacts`에 넣고 `fileReasons`에 한 줄씩 적어 다시 내면 돼요. 사람 승인은 필요 없어요. 내가 바꿨는데 필요 없는 변경이면 되돌리고 내요. 다른 태스크나 사람이 바꾼 파일은 되돌리지 말고 같은 방법으로 내되 이유에 내가 바꾸지 않았다고 적어요. 누가 바꿨는지 모르면 되돌리기 전에 확인해요.

```
taskResult: {
  taskId: "task-001",
  status: "completed",
  output: "...",
  artifacts: ["src/auth.ts", "src/session.ts"],
  fileReasons: [{ path: "src/session.ts", reason: "토큰 만료 처리를 같이 옮겼어요" }]
}
```

git 레포가 아니면 대조하지 않아요. 실행 권한만 바뀐 파일은 못 잡고 태스크 도중 다른 브랜치를 merge하면 들어온 파일이 전부 바뀐 파일로 잡혀요. `evolve_fix`로 낸 결과는 대조하지 않아요.

### 워크트리를 나눠 일할 때

시작 기준은 워크트리마다 따로 잡아요. 워크트리에서 일을 시작하기 전에 그 경로를 `cwd`로 넣어 `execute_start`를 한 번 부르고 그곳에서 낸 `execute_task`에도 같은 `cwd`를 넣어요. 그러면 서버가 그 워크트리의 변경만 보고 대조해요. `execute_task`에서 `cwd`를 빼면 처음 `execute_start`를 부른 워크트리와 대조해요.

실행 중에 다시 부른 `execute_start`는 기준만 더하고 끝난 태스크나 다른 워크트리의 기준은 건드리지 않아요. 응답의 `artifactCheck.baseline`은 새로 잡았으면 `captured`, 이미 있으면 `already_captured`예요. 이미 있는 기준은 다시 불러도 안 바뀌어요. 이미 있지만 커밋 안 된 파일이 너무 많아 이 서버 프로세스가 기준을 불러오지 못했으면 `baseline_truncated`가 오고 그 워크트리는 대조하지 않아요. 처음 `execute_start`에서 git이 실패해 기준을 못 잡은 워크트리도 다시 부르면 `baseline_failed`만 오고 대조하지 않아요.

실행 중에는 `cwd`가 꼭 있어야 하고 처음 시작한 레포의 워크트리나 그 하위 모듈만 더할 수 있어요. `cwd`가 없거나 따로 clone한 폴더, 다른 레포를 넣으면 오류가 와요. git 밖의 폴더에서 시작한 실행이면 견줄 레포가 없어 어느 레포의 워크트리든 더할 수 있어요. 더하는 도중에 git이 실패해도 오류가 오니 다시 부르고 계속 실패하면 사람에게 알려요.

기준이 없는 워크트리에서 `completed`를 내면 기록하지 않고 이렇게 돌려줘요. 연속 실패로도 세지 않아요.

```json
{
  "status": "worktree_not_started",
  "sessionId": "<id>",
  "taskId": "task-001",
  "recorded": false,
  "message": "/path/to/worktree가 있는 워크트리는 시작 기준이 없어 완료 보고를 대조할 수 없습니다. ... 이 cwd로 execute_start를 부른 뒤 다시 제출하세요. ...",
  "nextAction": "execute_start",
  "nextActionParams": { "sessionId": "<id>", "cwd": "/path/to/worktree" }
}
```

기준은 `execute_start`를 부른 때의 작업 트리라서 이미 고친 파일은 바뀌지 않은 것으로 나와요. 이미 고쳤다면 변경을 WIP 커밋으로 옮겨 두고 고치기 전 커밋으로 돌아가 `execute_start`를 불러요. 그다음 WIP 커밋을 다시 가져온 뒤 제출해요. stash 목록은 워크트리끼리 공유해서 다른 세션의 변경과 섞일 수 있으니 `git stash`는 쓰지 않아요.

`cwd`가 git 작업 트리로 확인되지 않으면 `worktree_not_found`가 와요. 폴더가 지워졌거나 경로를 잘못 적었을 때예요. 이때도 기록하지 않고 연속 실패로 세지 않으니 `cwd`를 바로잡아 다시 내면 돼요. git 밖에서 시작한 실행은 git 작업 트리가 아닌 `cwd`의 결과를 전처럼 대조 없이 받아요. 그런 실행도 git 워크트리를 `cwd`로 넣으려면 그곳에서 `execute_start`를 먼저 불러야 해요.

컨덕터용 세션(`prepare_conductor`나 `conductor: true`로 준비했거나 워크트리를 배정받은 세션)은 달라요. `cwd`나 계획에 기록된 체크아웃에서 대상 레포를 확인하지 못하거나(폴더가 지워진 경우 포함) 다른 레포이면 `worktree_not_started`나 `worktree_not_found` 대신 `error`와 `nextStep`으로 거절해요. 배정된 워크트리가 아닌 `cwd`를 넘겨도 같아요. 이때는 `failed`와 `skipped`도 기록하지 않으니 `nextStep`에 적힌 대로 해요.

`noCodeChange: true`로 낸 결과는 바꾼 파일이 없다는 보고라 어느 워크트리의 것인지까지는 확인하지 못해요. 실제로 고친 태스크라면 `artifacts`를 적어서 내요.

`evolve_re_execute`는 `cwd`를 보지 않고 처음 `execute_start`를 부른 워크트리와 대조해요. 다른 머신에서 도는 워커는 이벤트 DB가 달라서 이 세션에 결과를 못 내요.

견주기에서 빼는 파일과 끄는 방법은 [설정 문서](./configuration.md#완료-보고-대조-executetaskbaseline-executechangecheckignore)를, 응답 칸은 [MCP 레퍼런스](./mcp-reference.md#execute_task--example-request--response)를 보세요.

소스: `packages/engine/src/execute/change-audit.ts`, `packages/engine/src/execute/task-checkpoint.ts`

---

## 연속 실패 차단

같은 태스크가 연속 3번 실패하면 서버가 그 태스크를 막고 사람에게 물어요. 직접이든 간접이든 거기에 의존하는 태스크는 착수 목록에서 빠지고 상관없는 태스크는 계속 돌아요. 횟수는 [`execute.taskBreakerThreshold`](./configuration.md#환경변수-레퍼런스)로 바꾸고 `0`이면 차단을 꺼요.

### 무엇을 세나요

| 세요 | 안 세요 |
| :--- | :------ |
| `execute_task`에 `status: "failed"`로 낸 결과 | 서버가 git을 못 불러 확인하지 못한 것(`serverError: true`) |
| `completed`로 냈지만 [대조](#완료-보고-대조)에서 돌아온 것(`verification_failed`). 이유를 안 적은 것도 세고 artifacts 문제와 겹쳐도 한 번이에요 | 바뀐 파일의 이탈 점수(`driftScore.code`) |
| `evolve_re_execute`에 `failed`로 냈거나 대조에서 돌아온 것 | structural fix 반복 |

같은 태스크가 `completed`로 기록되면 0으로 돌아가요. Spec 패치로 다시 돌게 된 태스크도 0부터 세요. `serverError: true`가 계속 나도 `failed`로 내면 실패로 세니 내지 말고 사람에게 오류를 알려요.

아직 안 막힌 `failed` 태스크는 착수 목록에 남아 다시 나오고 거기에 의존하는 태스크는 기다려요. `skipped`는 끝난 것으로 쳐서 뒤 태스크가 이어져요. 기준을 `0`으로 두면 `execute_task`는 실패한 태스크를 끝난 것으로 치고 넘어가요.

### 막힌 뒤

막힌 태스크가 있어도 평가 전의 세션은 `executing`이에요. 평가를 마치면 `completed`가 돼요. 그 뒤에 사람이 `abort`가 아닌 답을 했다면 `resume`을 불러 답을 반영해야 다시 `executing`이 돼요. `abort`로 답하면 세션이 끝나요. lateral persona를 다 써서 멈추는 `awaiting_human`과 달라서 `gate_resolve`를 부르지 않아요. 응답에 실리는 칸은 [MCP 레퍼런스](./mcp-reference.md#막힌-태스크-blockedtasks-taskattempts)를 보세요. 답은 사람이 CLI로 해요. 질문에 실리는 마지막 실패 사유는 저장하기 전에 비밀 값을 가리고 길면 줄여요.

```bash
gestalt conductor decision resolve <id> --choose <retry|manual|skip|abort>
```

| 선택 | 되는 일 |
| :--- | :------ |
| `retry` (다시 시도) | 막힘을 풀고 0부터 다시 세요 |
| `manual` (직접 고쳤어요) | 다시 제출하지 않아도 완료로 처리하고 뒤 태스크를 이어가요. 사람이 정했다는 `personDecision`이 남아요 |
| `skip` (건너뛰기) | 건너뛰고 뒤 태스크를 이어가요. 이 태스크의 요구사항은 미충족으로 남아요 |
| `abort` (실행 종료) | 평가 없이 바로 끝내요(`status: failed`, `terminationReason: "blocked_task_abort"`). 같은 세션의 다른 막힘 결정도 닫히고 그 뒤에는 `status`, `audit`, `evolution_viz`만 받아요 |

답은 대기 목록(`~/.gestalt/blocked-tasks/pending.json`)에 적히고 그 세션이 다음에 `ges_execute`를 부를 때(예: `resume`) 반영돼요. 답은 그 막힘 하나에만 먹혀서 다시 막히면 새 id로 다시 물어요. 워커 세션과 봇 채팅에서는 [답할 수 없어요](./configuration.md#워커-세션에서는-답하지-못한다).

막힌 태스크에 받은 사람 답(`retry`, `manual`, `skip`, `abort`)은 모두 `personDecidedTasks: [{ taskId, choice, answeredFrom }]` 칸으로 평가 완료 응답(구조 검사 실패로 일찍 끝난 응답 포함)과 사람 확인을 기다리는 응답에 실려요. 종료 사유(`terminationReason`)가 정해진 세션에서는 모든 응답에 이 칸이 실려요(`evolve`, `evolve_lateral`, `gate_resolve`가 세션을 끝낸 응답과 `abort`로 끝난 세션의 거절 응답 포함). 평가로 `completed`가 되기만 한 세션은 여기에 들지 않아요. `answeredFrom`은 답한 명령을 부른 폴더이고 기록이 없으면 `null`이에요. 사람은 이 칸을 보고 자기가 답한 게 맞는지 확인할 수 있어요.

건너뛴 태스크는 evolve의 재실행 대상에도 다시 들지 않아요. Spec 패치가 그 태스크의 AC를 고쳐도 사람의 결정이 먼저예요.

막힌 태스크가 남았는데 돌릴 태스크가 없으면 `nextAction: "evaluate"`로 넘어가요. 그 평가가 어떻게 달라지는지는 [Evaluate의 성공 판정 기준](./04-evaluate.md#성공-판정-기준)을 보세요. 평가 뒤에 답이 반영돼 다시 `executing`이 된 세션은 남은 태스크를 끝내고 다시 평가해요.

소스: `packages/engine/src/execute/task-breaker.ts`, `packages/engine/src/execute/blocked-task-pending.ts`

---

## Active Session Rule File

`execute_start`에 `cwd`를 전달하면 active context 파일과 세션 힌트를 자동으로 생성하고 관리해요. 다른 워크트리에서 다시 부르면 그 워크트리에도 같은 파일이 생겨요.

| 파일                              | 위치                   | 내용                                                                                     |
| :-------------------------------- | :--------------------- | :--------------------------------------------------------------------------------------- |
| `.claude/rules/gestalt-active.md` | `{cwd}/.claude/rules/` | `client: "claude-code"` 또는 `"both"`일 때 goal / constraints / 커밋 스펙 줄 지시 / 현재 태스크              |
| `AGENTS.md` 관리 섹션             | `{cwd}/AGENTS.md`      | `client: "codex"` 또는 `"both"`일 때 goal / constraints / 커밋 스펙 줄 지시 / 현재 태스크                    |
| `.grok/rules/gestalt-active.md`   | `{cwd}/.grok/rules/`   | `client: "grok"`일 때만 goal / constraints / 커밋 스펙 줄 지시 / 현재 태스크. `"both"`는 이 경로를 쓰지 않음 |
| `.gestalt/active-session.json`    | `{cwd}/.gestalt/`      | sessionId + specId                                                                       |

커밋 스펙 줄의 형식과 붙이는 범위는 [커밋에 붙이는 스펙 줄](./outcome.md#커밋에-붙이는-스펙-줄) 절을 보세요.

`.claude/rules/` 디렉토리의 파일은 Claude Code 세션 시작 시 자동으로 로드돼요. Codex에서는 `AGENTS.md`의 managed section이 새 세션의 지속 컨텍스트가 됩니다. Grok은 `.grok/rules/`를 항상 스캔해요. 실행 중인 현재 턴에서는 MCP 응답의 `taskContext`와 `executeContext`를 우선해서 따르세요. 실제 write 경로는 `src/mcp/host-adapter.ts`예요.

| 액션                                                        | 동작                                                                 |
| :---------------------------------------------------------- | :------------------------------------------------------------------- |
| `execute_start`                                             | 두 파일 생성                                                         |
| `execute_task`                                              | active context의 currentTask 업데이트                                |
| `evolve_patch`                                              | active context의 Spec 정보 업데이트                                  |
| 세션 종료 (`completed` / `terminated` / `human_escalation` / `blocked_task_abort`) | 두 파일 삭제 |
| `awaiting_human` (사람 판단 대기)                           | 그대로 둠. `gate_resolve`에서 `restart`나 `abort`를 고르면 그때 삭제 |

소스: `packages/engine/src/execute/rule-writer.ts`, `src/mcp/host-adapter.ts`

---

## 바뀐 파일의 이탈 점수

`execute_task`에 낸 `completed`가 기록되면 `driftScore.code`에 점수가 붙어요. [대조](#완료-보고-대조)에서 찾은 바뀐 파일 중 보고에 없었거나 계획에 없는 파일의 비율이에요. 0이면 안 벗어난 것이고 1이면 전부 벗어난 거예요.

- 보고와 계획 양쪽에 없는 파일은 한 번만 세요. 이유를 적어 받은 파일도 세요.
- 다른 태스크가 바꿨을 수 있는 파일은 바뀐 파일 수에만 넣고 벗어난 것으로 치지 않아요.
- `files`가 없는 옛 계획이면 보고에 없던 파일만 세요. 이때 벗어난 파일이 0개인데 다른 태스크가 바꿨을 수 있는 파일이 있으면, 빠뜨린 파일이 있는지 확인할 수 없어 0점 대신 `skipped: "unattributable"`로 건너뛰어요.
- 못 쟀으면 0으로 적지 않고 `status: "skipped"`와 사유를 남겨요.

기록만 하는 값이라 이 점수 때문에 할 일은 없어요. 경고를 띄우지 않고 대조를 통과시킬지, 어떤 태스크를 재실행할지 정할 때도 쓰지 않아요. `evolve_re_execute`는 이탈을 재지 않아서 이 점수도 없어요. 응답 칸은 [MCP 레퍼런스](./mcp-reference.md#execute_task--example-request--response)를 보세요.

### 없어진 텍스트 점수

예전에는 태스크의 `output` 문장을 Spec의 목표, 제약, 온톨로지와 견줘 `driftScore.overall`을 내고 임계값을 넘으면 `retrospectiveContext`를 붙였어요. 태스크 대부분이 임계값을 넘어 경고로 쓸 수 없어서 없앴어요. 이전 세션에 저장된 점수는 그대로 읽지만 아무 판단에도 쓰지 않아요. `execute.driftThreshold`와 `GESTALT_DRIFT_THRESHOLD`를 두어도 읽기만 하고 동작은 바뀌지 않아요.

소스: `packages/engine/src/execute/code-drift.ts`

---

## Role Agent 매칭

태스크 실행 전 관련 Role Agent를 자동으로 매칭해서 다중 관점 합의를 수행할 수 있어요.

```
// Call 1: 매칭 컨텍스트 요청
ges_execute({ action: "role_match", sessionId: "<id>" })
→ matchContext 반환 (후보 에이전트 목록 + 태스크 컨텍스트)

// Call 2: 매칭 결과 제출
ges_execute({
  action: "role_match",
  sessionId: "<id>",
  matchResult: [
    { agentName: "frontend-developer", domain: ["ui", "react"], relevanceScore: 0.9, reasoning: "..." },
    { agentName: "architect", domain: ["design", "api"], relevanceScore: 0.7, reasoning: "..." }
  ]
})
→ perspectivePrompts 반환

// Call 3: 각 에이전트 관점 제출
ges_execute({
  action: "role_consensus",
  sessionId: "<id>",
  perspectives: [
    { agentName: "frontend-developer", perspective: "...", confidence: 0.85 }
  ]
})
→ synthesisContext 반환

// Call 4: 합성 합의 제출
ges_execute({
  action: "role_consensus",
  sessionId: "<id>",
  consensus: { consensus: "...", conflictResolutions: [...], perspectives: [...] }
})
→ roleGuidance 반환 → execute_task 시 참조
```

### 내장 Role Agent (8개)

`role-agents/` 디렉토리에 있어요. 사용자 `agents/`의 `role: true` 에이전트와 병합해서 로드하고, 이름이 같으면 커스텀 에이전트가 우선해요.

| 에이전트             | 도메인             |
| :------------------- | :----------------- |
| `architect`          | 시스템 설계, API   |
| `backend-developer`  | 서버, DB           |
| `frontend-developer` | UI, React          |
| `designer`           | UX, 접근성         |
| `devops-engineer`    | CI/CD, 인프라      |
| `product-planner`    | 요구사항, 비즈니스 |
| `qa-engineer`        | 테스트, 품질       |
| `researcher`         | 기술 조사          |

---

## MCP 액션 요약

| 액션             | 설명                                                                                            |
| :--------------- | :---------------------------------------------------------------------------------------------- |
| `start`          | Spec 제출 → Planning 세션 시작                                                                  |
| `plan_submit`    | 네 단계 결과를 한 번에 제출 → 검증 뒤 ExecutionPlan 반환                                        |
| `plan_step`      | 각 원리 단계 결과를 하나씩 제출                                                                 |
| `plan_complete`  | 네 단계를 다 낸 세션의 계획 확정 → ExecutionPlan 반환                                           |
| `plan_amend`     | 확정한 계획에 빠진 공개 API 이름을 이유와 함께 추가                                             |
| `execute_start`  | Execution Phase 시작 → 첫 태스크 컨텍스트. `cwd` 전달 시 client에 맞는 active context 자동 생성. 실행 중에 다른 워크트리에서 부르면 그곳의 기준을 더함 |
| `execute_task`   | `cwd`의 워크트리와 대조하며 태스크 결과 제출 → driftScore + 다음 태스크. 완료 5개 초과 시 `compressionAvailable: true`      |
| `role_match`     | Role Agent 매칭 (2-Call)                                                                        |
| `role_consensus` | 다중 관점 합의 (2-Call)                                                                         |
| `status`         | 세션 상태 조회                                                                                  |

---

## 설계 결정

**왜 Planning을 4단계 순서로 고정했나요?**

각 원리가 다음 단계의 입력을 만들어요. 전경과 배경(무엇)이 없으면 폐쇄성(어떻게)이 방향을 잃어요. 근접성(어디서 같이)이 없으면 연속성(어떤 순서로)이 기준점이 없어요. 병렬 처리보다 순차 의존이 더 정확한 계획을 만들어요.

**왜 결과 문장이 아니라 바뀐 파일을 보나요?**

`output`은 에이전트가 했다고 말한 내용이라, 예전 텍스트 점수는 Spec과 겹치는 단어가 적으면 제대로 구현해도 나쁘게 나왔어요. 바뀐 파일은 git에서 바로 확인할 수 있어서 보고나 계획과 그대로 견줄 수 있어요.

---

## 소스 코드 참조

| 파일                                                 | 역할                                                                                           |
| :--------------------------------------------------- | :--------------------------------------------------------------------------------------------- |
| `packages/engine/src/execute/passthrough-engine.ts`  | Passthrough 모드 Execute 핸들러                                                                |
| `packages/engine/src/execute/dag-validator.ts`       | Kahn's Algorithm DAG 검증                                                                      |
| `packages/engine/src/execute/code-drift.ts`          | 바뀐 파일이 보고와 계획에서 벗어난 비율 계산                                                   |
| `packages/engine/src/execute/task-breaker.ts` | 연속 실패 집계와 차단, 착수 목록 |
| `packages/engine/src/execute/session-manager.ts`     | ExecuteSession 상태 관리                                                                       |
| `packages/engine/src/agent/role-agent-registry.ts`   | RoleAgentRegistry                                                                              |
| `packages/engine/src/agent/role-match-engine.ts`     | 에이전트 매칭 컨텍스트 생성                                                                    |
| `packages/engine/src/agent/role-consensus-engine.ts` | 다중 관점 합성                                                                                 |
| `packages/core/src/core/constants.ts`                | PLANNING_PRINCIPLE_SEQUENCE                                                                    |
| `packages/engine/src/execute/rule-writer.ts`         | `active-session.json` 라이프사이클, 규칙 내용 포맷, `AGENTS.md` 구간 헬퍼, 규칙 파일 경로 상수 |
| `src/mcp/host-adapter.ts`                            | 클라이언트별 규칙 파일 쓰기와 삭제                                                             |
| `src/mcp/tools/execute-passthrough.ts`               | MCP 핸들러                                                                                     |
